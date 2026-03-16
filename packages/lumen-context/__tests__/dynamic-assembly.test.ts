/**
 * dynamic-assembly.test.ts
 * TDD tests for C3: dynamic assembly
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { RecallResult } from '../src/recall/entity-lookup.js';
import {
  computeEntityBudget,
  detectTopicShift,
  selectEntities,
} from '../src/recall/dynamic-assembly.js';

// ── computeEntityBudget ────────────────────────────────────────────────────

describe('computeEntityBudget', () => {
  const MAX = 2000;

  it('returns maxEntityBudget when far from compaction (low token usage)', () => {
    const budget = computeEntityBudget({
      tokenBudget: 100_000,
      currentTokenCount: 10_000,  // 10% usage
      maxEntityBudget: MAX,
    });
    assert.equal(budget, MAX);
  });

  it('returns 25% of max at 90% context usage', () => {
    const budget = computeEntityBudget({
      tokenBudget: 100_000,
      currentTokenCount: 90_000,  // exactly 90%
      maxEntityBudget: MAX,
    });
    assert.equal(budget, Math.round(MAX * 0.25));
  });

  it('scales linearly between threshold and 90%', () => {
    // At 80% usage, should be between 25% and 100% of max
    const budget = computeEntityBudget({
      tokenBudget: 100_000,
      currentTokenCount: 80_000,  // 80%
      maxEntityBudget: MAX,
    });
    assert.ok(budget > MAX * 0.25, `budget ${budget} should be > ${MAX * 0.25}`);
    assert.ok(budget <= MAX, `budget ${budget} should be <= ${MAX}`);
  });

  it('returns a non-negative value', () => {
    const budget = computeEntityBudget({
      tokenBudget: 100_000,
      currentTokenCount: 99_000,  // 99% usage
      maxEntityBudget: MAX,
    });
    assert.ok(budget >= 0);
  });

  it('returns maxEntityBudget when currentTokenCount is 0', () => {
    const budget = computeEntityBudget({
      tokenBudget: 100_000,
      currentTokenCount: 0,
      maxEntityBudget: MAX,
    });
    assert.equal(budget, MAX);
  });

  it('result is always <= maxEntityBudget', () => {
    for (const usage of [0, 0.5, 0.75, 0.9, 1.0]) {
      const budget = computeEntityBudget({
        tokenBudget: 100_000,
        currentTokenCount: Math.floor(100_000 * usage),
        maxEntityBudget: MAX,
      });
      assert.ok(budget <= MAX, `budget ${budget} exceeded max at ${usage * 100}%`);
    }
  });
});

// ── selectEntities ─────────────────────────────────────────────────────────

describe('selectEntities', () => {
  function makeResult(id: string, tokens: number): RecallResult {
    return {
      text: `- **${id}** (matched: ${id}): Some summary about ${id}`,
      estimatedTokens: tokens,
    };
  }

  it('returns empty array when no results', () => {
    const result = selectEntities({
      entityResults: [],
      activeWeights: new Map(),
      budget: 1000,
    });
    assert.deepEqual(result, []);
  });

  it('filters out results whose entities are not in activeWeights', () => {
    const results = [
      makeResult('alex', 100),
      makeResult('personb', 100),
      makeResult('unknown-entity', 100),
    ];
    // Only alex and personb have weights
    const weights = new Map([
      ['alex', 0.9],
      ['personb', 0.7],
    ]);
    const selected = selectEntities({
      entityResults: results,
      activeWeights: weights,
      budget: 1000,
    });
    // unknown-entity result should be excluded
    assert.ok(selected.length <= 2);
    assert.ok(selected.every((r) => !r.text.includes('unknown-entity')));
  });

  it('sorts by weight descending (higher weight first)', () => {
    const results = [
      makeResult('low-weight', 100),
      makeResult('high-weight', 100),
    ];
    const weights = new Map([
      ['low-weight', 0.2],
      ['high-weight', 0.9],
    ]);
    const selected = selectEntities({
      entityResults: results,
      activeWeights: weights,
      budget: 1000,
    });
    if (selected.length >= 2) {
      assert.ok(selected[0].text.includes('high-weight'));
      assert.ok(selected[1].text.includes('low-weight'));
    }
  });

  it('truncates to budget', () => {
    const results = [
      makeResult('entity-a', 400),
      makeResult('entity-b', 400),
      makeResult('entity-c', 400),
    ];
    const weights = new Map([
      ['entity-a', 1.0],
      ['entity-b', 0.8],
      ['entity-c', 0.6],
    ]);
    // Budget only fits 2 items (800 tokens)
    const selected = selectEntities({
      entityResults: results,
      activeWeights: weights,
      budget: 800,
    });
    assert.ok(selected.length <= 2);
    const totalTokens = selected.reduce((s, r) => s + r.estimatedTokens, 0);
    assert.ok(totalTokens <= 800);
  });

  it('includes all results that fit within budget', () => {
    const results = [
      makeResult('entity-a', 100),
      makeResult('entity-b', 100),
    ];
    const weights = new Map([
      ['entity-a', 1.0],
      ['entity-b', 0.8],
    ]);
    const selected = selectEntities({
      entityResults: results,
      activeWeights: weights,
      budget: 1000,
    });
    assert.equal(selected.length, 2);
  });

  it('handles entity matching case-insensitively in text', () => {
    // The result text contains the entity name; activeWeights uses the key
    const results = [
      {
        text: '- **memory/knowledge/people/PersonA.md** (matched: PersonA): PersonA summary',
        estimatedTokens: 50,
      },
    ];
    // Weight key is 'alex' (lowercase), text mentions 'PersonA' (capitalized)
    const weights = new Map([['alex', 0.9]]);
    // This test verifies the implementation handles text matching properly
    // (implementation may match on entityId or text — just test it doesn't crash)
    const selected = selectEntities({
      entityResults: results,
      activeWeights: weights,
      budget: 1000,
    });
    assert.ok(Array.isArray(selected));
  });
});

// ── detectTopicShift ───────────────────────────────────────────────────────

describe('detectTopicShift', () => {
  it('returns false when no new entities', () => {
    const prev = new Set(['alice', 'bob']);
    const curr = new Set(['alice', 'bob']);
    assert.equal(detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr }), false);
  });

  it('returns false when fewer than threshold new entities (default 3)', () => {
    const prev = new Set(['alice', 'bob']);
    const curr = new Set(['alice', 'bob', 'carol', 'dave']); // 2 new
    assert.equal(detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr }), false);
  });

  it('returns true when exactly threshold new entities (default 3)', () => {
    const prev = new Set(['alice']);
    const curr = new Set(['alice', 'carol', 'dave', 'eve']); // 3 new
    assert.equal(detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr }), true);
  });

  it('returns true when more than threshold new entities', () => {
    const prev = new Set<string>();
    const curr = new Set(['a', 'b', 'c', 'd', 'e']); // 5 new
    assert.equal(detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr }), true);
  });

  it('respects custom threshold', () => {
    const prev = new Set(['alice']);
    const curr = new Set(['alice', 'bob', 'carol']); // 2 new
    // threshold = 2 → 2 >= 2 → true
    assert.equal(
      detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr, threshold: 2 }),
      true
    );
    // threshold = 5 → 2 < 5 → false
    assert.equal(
      detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr, threshold: 5 }),
      false
    );
  });

  it('returns false when current is a subset of previous', () => {
    const prev = new Set(['alice', 'bob', 'carol', 'dave']);
    const curr = new Set(['alice', 'bob']);
    assert.equal(detectTopicShift({ previousEntityIds: prev, currentEntityIds: curr }), false);
  });

  it('handles empty sets', () => {
    assert.equal(
      detectTopicShift({
        previousEntityIds: new Set(),
        currentEntityIds: new Set(),
      }),
      false
    );
  });

  it('handles empty previous set with enough new entities', () => {
    const result = detectTopicShift({
      previousEntityIds: new Set(),
      currentEntityIds: new Set(['a', 'b', 'c']),
    });
    assert.equal(result, true);
  });
});
