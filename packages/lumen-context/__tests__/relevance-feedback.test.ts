import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { RelevanceFeedbackTracker, type RelevanceEntry } from '../src/learning/relevance-feedback.ts';

// ── helpers ────────────────────────────────────────────────────────────────

function makeTempPath(): string {
  return path.join(os.tmpdir(), `relevance-log-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
}

// ── tests ──────────────────────────────────────────────────────────────────

describe('RelevanceFeedbackTracker', () => {
  let tracker: RelevanceFeedbackTracker;
  let logPath: string;

  beforeEach(() => {
    logPath = makeTempPath();
    tracker = new RelevanceFeedbackTracker(logPath);
  });

  // 1. Record surfaced increments count
  it('recordSurfaced increments surfacedCount', () => {
    tracker.recordSurfaced(['entity-a', 'entity-b']);
    assert.equal(tracker.getScore('entity-a'), 0); // 0 referenced / 1 surfaced = 0
    tracker.recordSurfaced(['entity-a']);
    // surfaced twice, still 0 referenced
    assert.equal(tracker.getScore('entity-a'), 0);
  });

  // 2. Record referenced increments count and score
  it('recordReferenced increments referencedCount and updates score', () => {
    tracker.recordSurfaced(['entity-a']);
    tracker.recordReferenced(['entity-a']);
    assert.equal(tracker.getScore('entity-a'), 1.0); // 1/1 = 1.0
  });

  // 3. Score is referencedCount / surfacedCount
  it('score is referencedCount / surfacedCount', () => {
    tracker.recordSurfaced(['entity-x']);
    tracker.recordSurfaced(['entity-x']);
    tracker.recordSurfaced(['entity-x']);
    tracker.recordReferenced(['entity-x']);
    // 1 referenced / 3 surfaced = 0.333...
    const score = tracker.getScore('entity-x');
    assert.ok(Math.abs(score - 1/3) < 0.001, `expected ~0.333 but got ${score}`);
  });

  // 4. Unknown entities return 0.5
  it('unknown entities return 0.5 as neutral default', () => {
    assert.equal(tracker.getScore('unknown-entity'), 0.5);
    assert.equal(tracker.getScore('another-unknown'), 0.5);
  });

  // 5. getLeastRelevant returns sorted ascending
  it('getLeastRelevant returns entries sorted by score ascending', () => {
    // entity-low: surfaced 4x, referenced 1x → score 0.25
    tracker.recordSurfaced(['entity-low', 'entity-low', 'entity-low', 'entity-low']);
    tracker.recordReferenced(['entity-low']);

    // entity-high: surfaced 2x, referenced 2x → score 1.0
    tracker.recordSurfaced(['entity-high', 'entity-high']);
    tracker.recordReferenced(['entity-high', 'entity-high']);

    // entity-mid: surfaced 2x, referenced 1x → score 0.5
    tracker.recordSurfaced(['entity-mid', 'entity-mid']);
    tracker.recordReferenced(['entity-mid']);

    const sorted = tracker.getLeastRelevant();
    assert.ok(sorted.length >= 3, 'should have 3 entries');
    assert.equal(sorted[0].entityId, 'entity-low', 'least relevant should be first');
    assert.equal(sorted[sorted.length - 1].entityId, 'entity-high', 'most relevant should be last');
    // Verify ascending order
    for (let i = 1; i < sorted.length; i++) {
      assert.ok(sorted[i].score >= sorted[i-1].score, 'scores should be ascending');
    }
  });

  it('getLeastRelevant respects optional limit', () => {
    tracker.recordSurfaced(['a', 'b', 'c', 'd', 'e']);
    tracker.recordReferenced(['a']);

    const result = tracker.getLeastRelevant(2);
    assert.ok(result.length <= 2, 'should respect limit');
  });

  // 6. Flush writes JSONL mutations
  it('flushLog writes JSONL mutations to the log file', () => {
    tracker.recordSurfaced(['entity-a', 'entity-b']);
    tracker.recordReferenced(['entity-a']);
    tracker.flushLog();

    assert.ok(fs.existsSync(logPath), 'log file should be created');
    const lines = fs.readFileSync(logPath, 'utf-8').trim().split('\n').filter(Boolean);
    assert.ok(lines.length >= 3, `expected at least 3 lines (2 surfaced + 1 referenced), got ${lines.length}`);

    const parsed = lines.map(l => JSON.parse(l));

    // Check for surfaced actions
    const surfacedLines = parsed.filter(l => l.action === 'surfaced');
    assert.ok(surfacedLines.length >= 2, 'should have surfaced entries for entity-a and entity-b');

    // Check for referenced action
    const referencedLines = parsed.filter(l => l.action === 'referenced');
    assert.ok(referencedLines.length >= 1, 'should have referenced entry for entity-a');

    // Each line should have entityId and timestamp
    for (const line of parsed) {
      assert.ok(typeof line.entityId === 'string', 'should have entityId');
      assert.ok(typeof line.timestamp === 'string', 'should have timestamp');
    }
  });

  it('flushLog appends (does not overwrite) on multiple calls', () => {
    tracker.recordSurfaced(['entity-a']);
    tracker.flushLog();

    tracker.recordSurfaced(['entity-b']);
    tracker.flushLog();

    const lines = fs.readFileSync(logPath, 'utf-8').trim().split('\n').filter(Boolean);
    assert.ok(lines.length >= 2, 'should have lines from both flush calls');
  });

  // Clear test
  it('clear() removes all entries', () => {
    tracker.recordSurfaced(['entity-a']);
    tracker.recordReferenced(['entity-a']);
    tracker.clear();
    // After clear, entity-a is unknown → default 0.5
    assert.equal(tracker.getScore('entity-a'), 0.5);
  });

  // Score stays 0 if never referenced
  it('score is 0 for surfaced-but-never-referenced entity', () => {
    tracker.recordSurfaced(['entity-z']);
    assert.equal(tracker.getScore('entity-z'), 0);
  });

  // recordReferenced for unknown entity (should not crash, score stays at 0)
  it('recordReferenced on never-surfaced entity does not crash', () => {
    assert.doesNotThrow(() => {
      tracker.recordReferenced(['never-surfaced']);
    });
  });

  // getLeastRelevant on empty tracker
  it('getLeastRelevant on empty tracker returns empty array', () => {
    assert.deepEqual(tracker.getLeastRelevant(), []);
  });
});
