/**
 * salvage.test.ts
 * TDD tests for C2: pre-compression salvage manager
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { SalvageManager } from '../src/compaction/salvage.js';

describe('SalvageManager — shouldFireSalvage', () => {
  let manager: SalvageManager;

  beforeEach(() => {
    manager = new SalvageManager();
  });

  it('returns true when at threshold with enough headroom', () => {
    // budget=20000, current=15200 (76%), headroom=4800 >= 4000 ✓
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 15200,
      tokenBudget: 20000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, true);
  });

  it('returns false when below threshold', () => {
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 7400, // 74% of 10000
      tokenBudget: 10000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, false);
  });

  it('returns false when already fired this cycle', () => {
    manager.markFired('sess-1');
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 8000,
      tokenBudget: 10000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, false);
  });

  it('returns false when headroom is less than 4000 tokens', () => {
    // 9000 / 10000 = 90%, threshold met, but only 1000 tokens headroom
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 9000,
      tokenBudget: 10000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, false);
  });

  it('returns true when headroom is exactly 4000 tokens', () => {
    // tokenBudget - currentTokenCount = 4000 exactly
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 7600,
      tokenBudget: 11600,
      salvageThreshold: 0.75,
    });
    // 7600 / 11600 ≈ 65.5% — below threshold, so false
    // Let's use a case that's exactly at threshold with exactly 4000 headroom:
    // currentTokenCount = 0.75 * budget, headroom = budget - currentTokenCount = 0.25 * budget >= 4000
    // budget = 16000, current = 12000 (75%), headroom = 4000 exactly
    const result2 = manager.shouldFireSalvage({
      sessionId: 'sess-2',
      currentTokenCount: 12000,
      tokenBudget: 16000,
      salvageThreshold: 0.75,
    });
    assert.equal(result2, true);
  });

  it('returns false when headroom is 3999 tokens (just under limit)', () => {
    // budget = 16000, current = 12001 (>75%), headroom = 3999 < 4000
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 12001,
      tokenBudget: 16000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, false);
  });

  it('returns true for fresh session ID', () => {
    // Different sessions are independent
    // budget=20000, current=15500 (77.5%), headroom=4500 >= 4000 ✓
    manager.markFired('sess-fired');
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-fresh',
      currentTokenCount: 15500,
      tokenBudget: 20000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, true);
  });
});

// ── One-shot behavior ──────────────────────────────────────────────────────

describe('SalvageManager — one-shot behavior', () => {
  let manager: SalvageManager;

  beforeEach(() => {
    manager = new SalvageManager();
  });

  it('markFired prevents subsequent firing', () => {
    manager.markFired('sess-1');
    const fired = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 9000,
      tokenBudget: 10000,
      salvageThreshold: 0.75,
    });
    assert.equal(fired, false);
  });

  it('resetAfterCompaction re-enables firing for next cycle', () => {
    manager.markFired('sess-1');
    manager.resetAfterCompaction('sess-1');
    // budget=20000, current=15500 (77.5%), headroom=4500 >= 4000 ✓
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 15500,
      tokenBudget: 20000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, true);
  });

  it('resetAfterCompaction on unknown session is a no-op', () => {
    // Should not throw
    assert.doesNotThrow(() => manager.resetAfterCompaction('unknown-session'));
  });
});

// ── clear ──────────────────────────────────────────────────────────────────

describe('SalvageManager — clear', () => {
  it('clear removes all session state', () => {
    const manager = new SalvageManager();
    manager.markFired('sess-1');
    manager.markFired('sess-2');
    manager.clear();

    // After clear, session should be treated as fresh
    // budget=20000, current=15500 (77.5%), headroom=4500 >= 4000 ✓
    const result = manager.shouldFireSalvage({
      sessionId: 'sess-1',
      currentTokenCount: 15500,
      tokenBudget: 20000,
      salvageThreshold: 0.75,
    });
    assert.equal(result, true);
  });
});

// ── buildSalvagePrompt ─────────────────────────────────────────────────────

describe('SalvageManager — buildSalvagePrompt', () => {
  it('returns a non-empty string', () => {
    const manager = new SalvageManager();
    const prompt = manager.buildSalvagePrompt();
    assert.ok(typeof prompt === 'string');
    assert.ok(prompt.length > 0);
  });

  it('mentions saving facts to memory', () => {
    const manager = new SalvageManager();
    const prompt = manager.buildSalvagePrompt();
    assert.ok(
      prompt.toLowerCase().includes('memory') ||
        prompt.toLowerCase().includes('save')
    );
  });

  it('mentions compression or context', () => {
    const manager = new SalvageManager();
    const prompt = manager.buildSalvagePrompt();
    assert.ok(
      prompt.toLowerCase().includes('compress') ||
        prompt.toLowerCase().includes('context')
    );
  });

  it('is deterministic (same output each call)', () => {
    const manager = new SalvageManager();
    assert.equal(manager.buildSalvagePrompt(), manager.buildSalvagePrompt());
  });
});
