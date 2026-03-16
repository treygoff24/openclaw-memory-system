import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { RecencyContextCache, getRecencyContext } from '../src/recall/recency.ts';

// ── helpers ────────────────────────────────────────────────────────────────

function makeTmpWorkspace(): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recency-test-'));
  fs.mkdirSync(path.join(tmp, 'memory', 'episodic'), { recursive: true });
  return tmp;
}

function writeEpisodic(workspaceDir: string, dateStr: string, content: string): void {
  fs.writeFileSync(
    path.join(workspaceDir, 'memory', 'episodic', `${dateStr}.md`),
    content,
    'utf-8',
  );
}

// ── date formatting ────────────────────────────────────────────────────────

describe('date formatting', () => {
  it('returns null when no episodic files exist', async () => {
    const dir = makeTmpWorkspace();
    const result = await getRecencyContext(dir);
    assert.equal(result, null);
  });

  it('result text includes today label and date', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nWorked on ContextEngine today.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Today'));
    assert.ok(result.text.includes('2026-03-08'));
  });

  it('result text includes Yesterday label and date', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-07',
      '## TL;DR\nYesterday was productive.\n',
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Yesterday'));
    assert.ok(result.text.includes('2026-03-07'));
  });

  it('result text includes 2d ago label', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-06', '## TL;DR\nTwo days back.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('2d ago'));
    assert.ok(result.text.includes('2026-03-06'));
  });
});

// ── token estimation ───────────────────────────────────────────────────────

describe('token estimation', () => {
  it('result has positive estimatedTokens', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nSome summary today.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.estimatedTokens > 0);
  });

  it('estimatedTokens is consistent with text length', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nShort.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    const expected = Math.ceil(result.text.length / 3.5);
    assert.equal(result.estimatedTokens, expected);
  });
});

// ── token budget clamping ──────────────────────────────────────────────────

describe('day budget clamping', () => {
  it('returns null when tokenBudget is 0', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nAnything.\n');
    const result = await getRecencyContext(dir, { now, tokenBudget: 0 });
    assert.equal(result, null);
  });

  it('truncates text when it exceeds budget', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    const longText = 'A'.repeat(2000);
    writeEpisodic(dir, '2026-03-08', `## TL;DR\n${longText}\n`);
    const result = await getRecencyContext(dir, { now, tokenBudget: 50 });
    assert.ok(result !== null);
    assert.ok(result.estimatedTokens <= 55, `tokens ${result.estimatedTokens} should be near 50`);
  });

  it('honors caller budgets above the old 255-token cap', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    const longText = 'B'.repeat(5000);
    writeEpisodic(dir, '2026-03-08', `## TL;DR\n${longText}\n`);
    writeEpisodic(dir, '2026-03-07', `## TL;DR\n${longText}\n`);
    writeEpisodic(dir, '2026-03-06', `## TL;DR\n${longText}\n`);
    const result = await getRecencyContext(dir, { now, tokenBudget: 500 });
    assert.ok(result !== null);
    assert.ok(result.estimatedTokens > 255, 'larger explicit budgets should now be reachable');
    assert.ok(result.estimatedTokens <= 500, 'result should still respect the requested budget');
  });
});

// ── section extraction ─────────────────────────────────────────────────────

describe('section extraction', () => {
  it('extracts TL;DR section as base summary', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-08',
      `## TL;DR\nBuilt the context engine.\n\n## Other Section\nNot relevant.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Built the context engine'));
    assert.ok(!result.text.includes('Not relevant'));
  });

  it('extracts Session Handoff for today', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-08',
      `## TL;DR\nGood session.\n\n## Session Handoff\nNext: finish tests.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Last handoff:'));
    assert.ok(result.text.includes('finish tests'));
  });

  it('extracts first sentence of Session Handoff for yesterday (Continuity)', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-07',
      `## TL;DR\nYesterday progress.\n\n## Session Handoff\nNext: finish tests. And more stuff.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Continuity:'));
  });

  it('uses Key Events for yesterday when no Session Handoff present', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-07',
      `## TL;DR\nYesterday.\n\n## Key Events\n- Shipped the widget.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Continuity:'));
    assert.ok(result.text.includes('Shipped the widget'));
  });

  it('does NOT include Continuity/Handoff for 2-days-ago (includeHandoff=false)', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-06',
      `## TL;DR\nTwo days ago.\n\n## Session Handoff\nDon't include this.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(!result.text.includes('Last handoff:'));
    assert.ok(!result.text.includes('Continuity:'));
  });
});

// ── frontmatter stripping ──────────────────────────────────────────────────

describe('frontmatter stripping', () => {
  it('strips YAML frontmatter before processing', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-08',
      `---\ntags: [daily]\nupdated: 2026-03-08\n---\n## TL;DR\nFrontmatter stripped correctly.\n`,
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Frontmatter stripped correctly'));
    assert.ok(!result.text.includes('tags:'));
    assert.ok(!result.text.includes('updated:'));
  });

  it('handles file with no frontmatter', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nNo frontmatter here.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('No frontmatter here'));
  });
});

// ── cache behavior ─────────────────────────────────────────────────────────

describe('cache behavior', () => {
  it('serves cached summaries from memory until refreshed', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nOriginal summary.\n');

    const cache = new RecencyContextCache(dir);
    await cache.refresh({ now });

    const cached = cache.getContext({ now, tokenBudget: 100 });
    assert.ok(cached !== null);
    assert.ok(cached.text.includes('Original summary'));

    writeEpisodic(dir, '2026-03-08', '## TL;DR\nUpdated summary.\n');

    const stillCached = cache.getContext({ now, tokenBudget: 100 });
    assert.ok(stillCached !== null);
    assert.ok(stillCached.text.includes('Original summary'));
    assert.ok(!stillCached.text.includes('Updated summary'));

    await cache.refresh({ now });
    const refreshed = cache.getContext({ now, tokenBudget: 100 });
    assert.ok(refreshed !== null);
    assert.ok(refreshed.text.includes('Updated summary'));
  });
});

// ── empty / missing files ──────────────────────────────────────────────────

describe('empty / missing files', () => {
  it('skips missing episodic files gracefully', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-06', '## TL;DR\nOld file.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('2d ago'));
  });

  it('returns null when all episodic files are empty / yield no summary', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '');
    writeEpisodic(dir, '2026-03-07', '');
    writeEpisodic(dir, '2026-03-06', '');
    const result = await getRecencyContext(dir, { now });
    assert.equal(result, null);
  });

  it('returns null when workspace has no episodic dir', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recency-nodir-'));
    const result = await getRecencyContext(tmp);
    assert.equal(result, null);
  });

  it('handles episodic file with only frontmatter', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '---\ntags: [empty]\n---\n');
    const result = await getRecencyContext(dir, { now });
    assert.equal(result, null);
  });

  it('handles episodic file with no TL;DR — falls back to excerpt', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(
      dir,
      '2026-03-08',
      '# Daily Log\nSpent time debugging the plugin.\nMade progress on tests.\n',
    );
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.length > 0);
  });
});

// ── multi-day output ───────────────────────────────────────────────────────

describe('multi-day output', () => {
  it('combines multiple days in a single result', async () => {
    const dir = makeTmpWorkspace();
    const now = new Date('2026-03-08T12:00:00');
    writeEpisodic(dir, '2026-03-08', '## TL;DR\nToday summary.\n');
    writeEpisodic(dir, '2026-03-07', '## TL;DR\nYesterday summary.\n');
    writeEpisodic(dir, '2026-03-06', '## TL;DR\nTwo days summary.\n');
    const result = await getRecencyContext(dir, { now });
    assert.ok(result !== null);
    assert.ok(result.text.includes('Today'));
    assert.ok(result.text.includes('Yesterday'));
    assert.ok(result.text.includes('2d ago'));
  });
});
