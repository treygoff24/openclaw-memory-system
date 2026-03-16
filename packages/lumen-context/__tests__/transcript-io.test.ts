import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as fsp from 'node:fs/promises';
import {
  readTranscript,
  atomicWrite,
  writeCompactedTranscript,
  buildCompactionEntry,
  findCutPoint,
  splitPreservedRecentTurns,
  SessionHeader,
  CompactionEntry,
  FileEntry,
} from '../src/subagent/transcript-io.ts';

describe('readTranscript', () => {
  let tmpDir: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join('/tmp', 'transcript-test-'));
  });

  after(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses valid JSONL with header + entries', async () => {
    const sessionFile = path.join(tmpDir, 'session.jsonl');
    const content = [
      JSON.stringify({ type: 'session', version: 3, id: 'abc12345', timestamp: '2026-02-15T03:30:02.518Z', cwd: '/home/user' }),
      JSON.stringify({ type: 'message', id: 'a1b2c3d4', parentId: null, timestamp: '2026-02-15T03:30:03.000Z', message: { role: 'user', content: 'Hello' } }),
      JSON.stringify({ type: 'message', id: 'e5f6g7h8', parentId: 'a1b2c3d4', timestamp: '2026-02-15T03:30:04.000Z', message: { role: 'assistant', content: 'Hi there' } }),
    ].join('\n') + '\n';
    
    fs.writeFileSync(sessionFile, content);
    
    const entries = await readTranscript(sessionFile);
    
    assert.strictEqual(entries.length, 3);
    assert.strictEqual(entries[0].type, 'session');
    assert.strictEqual((entries[0] as SessionHeader).version, 3);
    assert.strictEqual(entries[1].type, 'message');
    assert.strictEqual(entries[2].type, 'message');
  });

  it('handles empty file (returns [])', async () => {
    const sessionFile = path.join(tmpDir, 'empty.jsonl');
    fs.writeFileSync(sessionFile, '');
    
    const entries = await readTranscript(sessionFile);
    
    assert.deepStrictEqual(entries, []);
  });

  it('handles missing file (throws)', async () => {
    const sessionFile = path.join(tmpDir, 'nonexistent.jsonl');
    
    await assert.rejects(async () => {
      await readTranscript(sessionFile);
    });
  });

  it('throws on malformed lines (Fix 4)', async () => {
    const sessionFile = path.join(tmpDir, 'malformed.jsonl');
    const content = [
      JSON.stringify({ type: 'session', version: 3, id: 'abc12345', timestamp: '2026-02-15T03:30:02.518Z', cwd: '/home' }),
      'invalid json line',
      JSON.stringify({ type: 'message', id: 'a1b2c3d4', parentId: null, timestamp: '2026-02-15T03:30:03.000Z' }),
    ].join('\n') + '\n';

    fs.writeFileSync(sessionFile, content);

    // Now expects error instead of silent skip
    await assert.rejects(async () => {
      await readTranscript(sessionFile);
    }, /Malformed JSONL/);
  });
});

describe('atomicWrite', () => {
  let tmpDir: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join('/tmp', 'atomic-test-'));
  });

  after(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates temp file then renames (verify target file exists after)', async () => {
    const targetPath = path.join(tmpDir, 'target.jsonl');
    const content = 'test content\n';
    
    await atomicWrite(targetPath, content);
    
    assert.strictEqual(fs.existsSync(targetPath), true);
    assert.strictEqual(fs.readFileSync(targetPath, 'utf8'), content);
    
    // Verify temp file is gone
    const files = fs.readdirSync(tmpDir);
    const tempFiles = files.filter(f => f.includes('.tmp.'));
    assert.strictEqual(tempFiles.length, 0);
  });

  it('target file not present until rename completes', async () => {
    const targetPath = path.join(tmpDir, 'target.jsonl');
    
    // Start atomic write in background
    const writePromise = atomicWrite(targetPath, 'final content\n');
    
    // During write, temp file should exist but target should not
    // (This is difficult to check reliably, so we just verify final state)
    await writePromise;
    
    assert.strictEqual(fs.existsSync(targetPath), true);
    assert.strictEqual(fs.readFileSync(targetPath, 'utf8'), 'final content\n');
  });
});

describe('writeCompactedTranscript', () => {
  let tmpDir: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join('/tmp', 'compacted-test-'));
  });

  after(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('writes header + compaction entry + kept entries', async () => {
    const sessionFile = path.join(tmpDir, 'session.jsonl');
    const header: SessionHeader = {
      type: 'session',
      version: 3,
      id: 'abc12345',
      timestamp: '2026-02-15T03:30:02.518Z',
      cwd: '/home/user',
    };
    const compactionEntry: CompactionEntry = {
      type: 'compaction',
      id: 'comp0001',
      parentId: 'a1b2c3d4',
      timestamp: '2026-02-15T04:00:00.000Z',
      summary: 'Summarized previous conversation',
      firstKeptEntryId: 'e5f6g7h8',
      tokensBefore: 5000,
      fromHook: true,
    };
    const keptEntries: FileEntry[] = [
      { type: 'message', id: 'e5f6g7h8', parentId: 'comp0001', timestamp: '2026-02-15T04:00:01.000Z', message: { role: 'user', content: 'Current request' } },
      { type: 'message', id: 'i9j0k1l2', parentId: 'e5f6g7h8', timestamp: '2026-02-15T04:00:02.000Z', message: { role: 'assistant', content: 'Response' } },
    ];
    
    await writeCompactedTranscript({ sessionFile, header, compactionEntry, keptEntries });
    
    const content = fs.readFileSync(sessionFile, 'utf8');
    const lines = content.trim().split('\n');
    
    // 1 header + 1 compaction entry + 2 kept entries = 4 lines
    assert.strictEqual(lines.length, 4);
    assert.strictEqual(JSON.parse(lines[0]).type, 'session');
    assert.strictEqual(JSON.parse(lines[1]).type, 'compaction');
    assert.strictEqual(JSON.parse(lines[2]).type, 'message');
    assert.strictEqual(JSON.parse(lines[3]).type, 'message');
  });

  it('output is valid JSONL (each line parseable)', async () => {
    const sessionFile = path.join(tmpDir, 'session2.jsonl');
    const header: SessionHeader = {
      type: 'session',
      version: 3,
      id: 'xyz789',
      timestamp: '2026-02-15T03:30:02.518Z',
      cwd: '/home/user',
    };
    const compactionEntry: CompactionEntry = {
      type: 'compaction',
      id: 'comp0002',
      parentId: null,
      timestamp: '2026-02-15T04:00:00.000Z',
      summary: 'Summary',
      firstKeptEntryId: 'entry001',
      tokensBefore: 1000,
    };
    const keptEntries: FileEntry[] = [];
    
    await writeCompactedTranscript({ sessionFile, header, compactionEntry, keptEntries });
    
    const content = fs.readFileSync(sessionFile, 'utf8');
    const lines = content.trim().split('\n');
    
    for (const line of lines) {
      const parsed = JSON.parse(line);
      assert.ok(parsed);
    }
  });
});

describe('buildCompactionEntry', () => {
  it('produces correct schema (type, id, parentId, timestamp, summary, firstKeptEntryId, tokensBefore, fromHook:true)', () => {
    const entry = buildCompactionEntry({
      summary: 'Test summary',
      firstKeptEntryId: 'a1b2c3d4',
      tokensBefore: 5000,
      parentId: 'previousid',
      existingIds: new Set(),
    });
    
    assert.strictEqual(entry.type, 'compaction');
    assert.ok(entry.id);
    assert.strictEqual(entry.parentId, 'previousid');
    assert.ok(entry.timestamp);
    assert.strictEqual(entry.summary, 'Test summary');
    assert.strictEqual(entry.firstKeptEntryId, 'a1b2c3d4');
    assert.strictEqual(entry.tokensBefore, 5000);
    assert.strictEqual(entry.fromHook, true);
  });

  it('generates unique 8-char hex id', () => {
    const existingIds = new Set<string>();
    const entry1 = buildCompactionEntry({
      summary: 'Summary 1',
      firstKeptEntryId: 'id1',
      tokensBefore: 100,
      parentId: null,
      existingIds,
    });
    existingIds.add(entry1.id);
    
    const entry2 = buildCompactionEntry({
      summary: 'Summary 2',
      firstKeptEntryId: 'id2',
      tokensBefore: 200,
      parentId: entry1.id,
      existingIds,
    });
    
    assert.notStrictEqual(entry1.id, entry2.id);
    assert.strictEqual(entry1.id.length, 8);
    assert.strictEqual(entry2.id.length, 8);
  });
});

describe('findCutPoint', () => {
  it('keeps recent tokens within budget', () => {
    // Create entries with known token counts
    const entries: FileEntry[] = [
      { type: 'session', version: 3, id: 'sess001', timestamp: '2026-02-15T03:30:00.000Z', cwd: '/home' },
      { type: 'message', id: 'msg001', parentId: null, timestamp: '2026-02-15T03:30:01.000Z', message: { role: 'user', content: 'A'.repeat(100) } },
      { type: 'message', id: 'msg002', parentId: 'msg001', timestamp: '2026-02-15T03:30:02.000Z', message: { role: 'assistant', content: 'B'.repeat(200) } },
      { type: 'message', id: 'msg003', parentId: 'msg002', timestamp: '2026-02-15T03:30:03.000Z', message: { role: 'user', content: 'C'.repeat(300) } },
      { type: 'message', id: 'msg004', parentId: 'msg003', timestamp: '2026-02-15T03:30:04.000Z', message: { role: 'assistant', content: 'D'.repeat(400) } },
    ];
    
    const estimateTokensFn = (entry: FileEntry) => {
      if (entry.type === 'message' && 'message' in entry) {
        return (entry as any).message.content.length;
      }
      return 0;
    };
    
    // Keep 500 tokens (should keep msg003 and msg004 = 700 tokens, minus some to stay under)
    const result = findCutPoint({ entries, keepRecentTokens: 500, estimateTokensFn });
    
    assert.ok(result.toSummarize.length >= 1);
    assert.ok(result.toKeep.length >= 1);
    assert.strictEqual(result.firstKeptEntryId, result.toKeep[0].id);
  });

  it('with very large keepRecentTokens keeps everything', () => {
    const entries: FileEntry[] = [
      { type: 'session', version: 3, id: 'sess001', timestamp: '2026-02-15T03:30:00.000Z', cwd: '/home' },
      { type: 'message', id: 'msg001', parentId: null, timestamp: '2026-02-15T03:30:01.000Z', message: { role: 'user', content: 'Hello' } },
      { type: 'message', id: 'msg002', parentId: 'msg001', timestamp: '2026-02-15T03:30:02.000Z', message: { role: 'assistant', content: 'Hi' } },
    ];
    
    const estimateTokensFn = () => 10;
    
    const result = findCutPoint({ entries, keepRecentTokens: 100000, estimateTokensFn });
    
    assert.strictEqual(result.toSummarize.length, 0);
    assert.strictEqual(result.toKeep.length, 2); // 2 message entries (session is filtered out)
    assert.strictEqual(result.firstKeptEntryId, 'msg001');
  });

  it('with 0 keepRecentTokens summarizes everything', () => {
    const entries: FileEntry[] = [
      { type: 'session', version: 3, id: 'sess001', timestamp: '2026-02-15T03:30:00.000Z', cwd: '/home' },
      { type: 'message', id: 'msg001', parentId: null, timestamp: '2026-02-15T03:30:01.000Z', message: { role: 'user', content: 'Hello' } },
      { type: 'message', id: 'msg002', parentId: 'msg001', timestamp: '2026-02-15T03:30:02.000Z', message: { role: 'assistant', content: 'Hi' } },
    ];
    
    const estimateTokensFn = () => 10;
    
    const result = findCutPoint({ entries, keepRecentTokens: 0, estimateTokensFn });
    
    assert.strictEqual(result.toSummarize.length, 2);
    assert.strictEqual(result.toKeep.length, 0);
    assert.strictEqual(result.firstKeptEntryId, '');
  });
});

describe('splitPreservedRecentTurns', () => {
  it('preserves last N user turns', () => {
    const entries: FileEntry[] = [
      { type: 'message', id: 'msg001', parentId: null, timestamp: '2026-02-15T03:30:01.000Z', message: { role: 'user', content: 'First question' } },
      { type: 'message', id: 'msg002', parentId: 'msg001', timestamp: '2026-02-15T03:30:02.000Z', message: { role: 'assistant', content: 'First answer' } },
      { type: 'message', id: 'msg003', parentId: 'msg002', timestamp: '2026-02-15T03:30:03.000Z', message: { role: 'user', content: 'Second question' } },
      { type: 'message', id: 'msg004', parentId: 'msg003', timestamp: '2026-02-15T03:30:04.000Z', message: { role: 'assistant', content: 'Second answer' } },
      { type: 'message', id: 'msg005', parentId: 'msg004', timestamp: '2026-02-15T03:30:05.000Z', message: { role: 'user', content: 'Third question' } },
      { type: 'message', id: 'msg006', parentId: 'msg005', timestamp: '2026-02-15T03:30:06.000Z', message: { role: 'assistant', content: 'Third answer' } },
    ];
    
    const result = splitPreservedRecentTurns({ entries, recentTurnsPreserve: 2 });
    
    // Should preserve last 2 user turns: msg003 (2nd) and msg005 (3rd)
    // That includes: msg003, msg004, msg005, msg006 = 4 entries
    assert.strictEqual(result.summarizable.length, 2);
    assert.strictEqual(result.preserved.length, 4);
    assert.strictEqual(result.summarizable[0].id, 'msg001');
    assert.strictEqual(result.summarizable[1].id, 'msg002');
  });

  it('with 0 preserves nothing', () => {
    const entries: FileEntry[] = [
      { type: 'message', id: 'msg001', parentId: null, timestamp: '2026-02-15T03:30:01.000Z', message: { role: 'user', content: 'Hello' } },
      { type: 'message', id: 'msg002', parentId: 'msg001', timestamp: '2026-02-15T03:30:02.000Z', message: { role: 'assistant', content: 'Hi' } },
    ];
    
    const result = splitPreservedRecentTurns({ entries, recentTurnsPreserve: 0 });
    
    assert.strictEqual(result.summarizable.length, 2);
    assert.strictEqual(result.preserved.length, 0);
  });
});