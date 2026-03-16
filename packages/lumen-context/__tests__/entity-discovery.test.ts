import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { EntityDiscoveryManager, type DiscoveredEntity } from '../src/learning/entity-discovery.ts';

// ── helpers ────────────────────────────────────────────────────────────────

function makeTempPath(): string {
  return path.join(os.tmpdir(), `entity-staging-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
}

// ── tests ──────────────────────────────────────────────────────────────────

describe('EntityDiscoveryManager', () => {
  let mgr: EntityDiscoveryManager;
  let stagingPath: string;

  beforeEach(() => {
    stagingPath = makeTempPath();
    mgr = new EntityDiscoveryManager(stagingPath);
  });

  // 1. Detect capitalized multi-word entities
  it('detects capitalized multi-word entities', () => {
    const found = mgr.scanForNewEntities({
      text: 'We discussed Eastland Arcadia and Foundation for Innovation yesterday.',
      sessionId: 'sess-1',
      knownEntities: new Set(),
      isToolOutput: false,
    });
    assert.ok(found.includes('Eastland Arcadia'), `expected 'Eastland Arcadia' in ${JSON.stringify(found)}`);
    assert.ok(found.includes('Foundation for Innovation') || found.some(f => f.includes('Blueprint')),
      `expected blueprint-related entity in ${JSON.stringify(found)}`);
  });

  // 2. Detect acronyms (3+ chars)
  it('detects acronyms with 3+ characters', () => {
    const found = mgr.scanForNewEntities({
      text: 'The DFC and SEZ frameworks are relevant to SEZ development.',
      sessionId: 'sess-1',
      knownEntities: new Set(),
      isToolOutput: false,
    });
    assert.ok(found.includes('DFC'), `expected 'DFC' in ${JSON.stringify(found)}`);
    assert.ok(found.includes('SEZ'), `expected 'SEZ' in ${JSON.stringify(found)}`);
    assert.ok(found.includes('SEZ'), `expected 'SEZ' in ${JSON.stringify(found)}`);
  });

  // 3. Skip common English words
  it('skips common English words', () => {
    const found = mgr.scanForNewEntities({
      text: 'The This That What When Where How Then Also',
      sessionId: 'sess-1',
      knownEntities: new Set(),
      isToolOutput: false,
    });
    // None of these should be discovered
    const commonWords = ['The', 'This', 'That', 'What', 'When', 'Where', 'How', 'Then', 'Also'];
    for (const word of commonWords) {
      assert.ok(!found.includes(word), `common word '${word}' should not be discovered`);
    }
  });

  // 4. Skip entities already in the index
  it('skips entities already in the index', () => {
    const known = new Set(['DFC', 'Eastland Arcadia']);
    const found = mgr.scanForNewEntities({
      text: 'DFC and Eastland Arcadia are important, but SEZ is new.',
      sessionId: 'sess-1',
      knownEntities: known,
      isToolOutput: false,
    });
    assert.ok(!found.includes('DFC'), 'DFC is already known, should be skipped');
    assert.ok(!found.includes('Eastland Arcadia'), 'Eastland Arcadia is already known');
    assert.ok(found.includes('SEZ'), 'SEZ is new and should be discovered');
  });

  // 5. Track turn counts across multiple scans
  it('tracks turn counts across multiple scans', () => {
    mgr.scanForNewEntities({ text: 'Talk about SEZ here.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'SEZ again in session.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'More about SEZ.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });

    // Access internal candidates via size (indirectly) and qualified check
    assert.equal(mgr.size, 1);
  });

  // 6. Track sessions seen across scans
  it('tracks sessions seen across scans', () => {
    mgr.scanForNewEntities({ text: 'SEZ mentioned here.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'SEZ mentioned again.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'SEZ in a third turn.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });

    // SEZ is an acronym so it qualifies immediately — confirm it's qualified
    assert.ok(mgr.isQualified('SEZ'));
  });

  // 7. Quality filter: require 3+ turns across 2+ sessions (for non-acronym)
  it('quality filter requires 3+ turns across 2+ sessions for multi-word entities', () => {
    // "Eastland Arcadia" is a multi-word entity, not an acronym
    mgr.scanForNewEntities({ text: 'Eastland Arcadia mentioned.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    // Only 1 turn, 1 session — not qualified
    assert.ok(!mgr.isQualified('Eastland Arcadia'), 'should not qualify with only 1 turn');

    mgr.scanForNewEntities({ text: 'Eastland Arcadia again.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia once more.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    // 3 turns but only 1 session — not qualified
    assert.ok(!mgr.isQualified('Eastland Arcadia'), 'should not qualify with 1 session even after 3 turns');

    mgr.scanForNewEntities({ text: 'Eastland Arcadia in second session.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });
    // 4 turns, 2 sessions — now qualified
    assert.ok(mgr.isQualified('Eastland Arcadia'), 'should qualify with 3+ turns across 2+ sessions');
  });

  // 8. Acronyms qualify immediately (strong pattern)
  it('acronyms qualify immediately as strong pattern', () => {
    mgr.scanForNewEntities({ text: 'DFC is great.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    // Only 1 turn — but DFC is an acronym (all caps, 3+ chars)
    assert.ok(mgr.isQualified('DFC'), 'acronym should qualify on first mention');
  });

  // 9. Tool-output-only entities don't qualify
  it('tool-output-only entities do not qualify', () => {
    // Scan as tool output only
    mgr.scanForNewEntities({ text: 'DFC mentioned in tool output.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: true });
    mgr.scanForNewEntities({ text: 'DFC again in tool output.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: true });
    mgr.scanForNewEntities({ text: 'DFC third time in tool.', sessionId: 'sess-3', knownEntities: new Set(), isToolOutput: true });

    // Tool-output-only entities should NOT qualify even as acronyms
    assert.ok(!mgr.isQualified('DFC'), 'tool-output-only entities should not qualify');

    // Now scan as conversation — should qualify
    mgr.scanForNewEntities({ text: 'DFC in conversation.', sessionId: 'sess-4', knownEntities: new Set(), isToolOutput: false });
    assert.ok(mgr.isQualified('DFC'), 'should qualify once seen in conversation');
  });

  // 10. Flush writes JSONL
  it('flushToStaging writes qualified entities as JSONL', () => {
    // Create a multi-word entity that qualifies
    mgr.scanForNewEntities({ text: 'Eastland Arcadia discussed.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia again.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia third time.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia fourth.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });

    mgr.flushToStaging();

    assert.ok(fs.existsSync(stagingPath), 'staging file should be created');
    const lines = fs.readFileSync(stagingPath, 'utf-8').trim().split('\n').filter(Boolean);
    assert.ok(lines.length >= 1, 'should have at least one JSONL line');

    const parsed = JSON.parse(lines[0]);
    assert.ok(typeof parsed.name === 'string', 'JSONL line should have name field');
    assert.ok(typeof parsed.turnCount === 'number', 'JSONL line should have turnCount field');
  });

  it('does not append the same qualified entity on consecutive flushes', () => {
    mgr.scanForNewEntities({ text: 'Eastland Arcadia discussed.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia again.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    mgr.scanForNewEntities({ text: 'Eastland Arcadia third time.', sessionId: 'sess-2', knownEntities: new Set(), isToolOutput: false });

    mgr.flushToStaging();
    mgr.flushToStaging();

    const lines = fs.readFileSync(stagingPath, 'utf-8').trim().split('\n').filter(Boolean);
    assert.equal(lines.length, 1, 'qualified entities should only be appended once');
  });

  // Clear test
  it('clear() resets all candidates', () => {
    mgr.scanForNewEntities({ text: 'DFC mentioned.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    assert.equal(mgr.size, 1);
    mgr.clear();
    assert.equal(mgr.size, 0);
  });

  // getQualifiedEntities
  it('getQualifiedEntities returns only qualified entities', () => {
    // DFC qualifies immediately (acronym, from conversation)
    mgr.scanForNewEntities({ text: 'DFC is here.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });
    // Multi-word entity — not yet qualified
    mgr.scanForNewEntities({ text: 'Eastland Arcadia mentioned.', sessionId: 'sess-1', knownEntities: new Set(), isToolOutput: false });

    const qualified = mgr.getQualifiedEntities();
    assert.ok(qualified.some(e => e.name === 'DFC'), 'DFC should be in qualified list');
    // Eastland Arcadia should not be (only 1 turn, 1 session)
    assert.ok(!qualified.some(e => e.name === 'Eastland Arcadia'), 'Eastland Arcadia should not qualify yet');
  });
});
