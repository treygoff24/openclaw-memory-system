/**
 * entity-scoring.test.ts
 *
 * Tests for entity-weighted message scoring.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ScoredMessage } from '../src/compaction/entity-scoring.js';
import { scoreMessagesByEntities, partitionByEntityScore } from '../src/compaction/entity-scoring.js';

describe('scoreMessagesByEntities', () => {
  // Helper to create test matchers
  function createMatchers(entities: string[]): Map<string, RegExp> {
    const matchers = new Map<string, RegExp>();
    for (const entity of entities) {
      matchers.set(entity, new RegExp(entity, 'i'));
    }
    return matchers;
  }

  it('returns scored array same length as input', () => {
    const messages = [
      { content: 'Hello world' },
      { content: 'Test message' },
      { content: 'Another one' },
    ];
    const activeWeights = new Map<string, number>([['entity1', 0.5]]);
    const matchers = createMatchers(['entity1']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    assert.strictEqual(result.length, messages.length);
  });

  it('messages mentioning high-weight entities get high scores', () => {
    const messages = [
      { content: 'I love talking about projectX all day' },
      { content: 'Just a random message about weather' },
    ];
    const activeWeights = new Map<string, number>([
      ['projectX', 1.0],
      ['topicA', 0.3],
    ]);
    const matchers = createMatchers(['projectX', 'topicA']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.5,
    });

    // First message should have high score (1.0 / 1.3 ≈ 0.77)
    assert.ok(result[0].entityScore > result[1].entityScore);
    assert.ok(result[0].entityScore > 0.5);
    assert.strictEqual(result[0].matchedEntities.includes('projectX'), true);
  });

  it('messages with no entity mentions get score 0', () => {
    const messages = [
      { content: 'This message has no important entities' },
      { content: 'Just random text here' },
    ];
    const activeWeights = new Map<string, number>([
      ['projectX', 1.0],
      ['topicA', 0.5],
    ]);
    const matchers = createMatchers(['projectX', 'topicA']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    assert.strictEqual(result[0].entityScore, 0);
    assert.strictEqual(result[1].entityScore, 0);
    assert.strictEqual(result[0].matchedEntities.length, 0);
  });

  it('score is normalized between 0 and 1', () => {
    const messages = [
      { content: 'entityA entityB entityC' },
    ];
    const activeWeights = new Map<string, number>([
      ['entityA', 0.5],
      ['entityB', 0.3],
      ['entityC', 0.2],
    ]);
    const matchers = createMatchers(['entityA', 'entityB', 'entityC']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    // Total weight = 1.0, matched = 1.0, score = 1.0
    assert.ok(result[0].entityScore >= 0 && result[0].entityScore <= 1);
  });

  it('verbatimThreshold correctly sets preserveVerbatim flag', () => {
    const messages = [
      { content: 'high score message with entityA' }, // score ≈ 0.77
      { content: 'low score message' }, // score = 0
    ];
    const activeWeights = new Map<string, number>([
      ['entityA', 1.0],
      ['entityB', 0.3],
    ]);
    const matchers = createMatchers(['entityA', 'entityB']);

    const resultHighThreshold = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.8, // high threshold - no verbatim
    });

    const resultLowThreshold = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.5, // low threshold - first is verbatim
    });

    assert.strictEqual(resultHighThreshold[0].preserveVerbatim, false);
    assert.strictEqual(resultLowThreshold[0].preserveVerbatim, true);
  });

  it('empty messages array returns empty', () => {
    const messages: Record<string, unknown>[] = [];
    const activeWeights = new Map<string, number>([['entity1', 0.5]]);
    const matchers = createMatchers(['entity1']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    assert.strictEqual(result.length, 0);
  });

  it('empty activeWeights returns all scores 0', () => {
    const messages = [
      { content: 'This mentions entity1 but weights are empty' },
    ];
    const activeWeights = new Map<string, number>();
    const matchers = createMatchers(['entity1']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    assert.strictEqual(result[0].entityScore, 0);
    assert.strictEqual(result[0].preserveVerbatim, false);
  });

  it('multiple entities in one message accumulate score', () => {
    const messages = [
      { content: 'Talking about projectX and topicA and entityZ' },
    ];
    const activeWeights = new Map<string, number>([
      ['projectX', 0.5],
      ['topicA', 0.3],
      ['entityZ', 0.2],
    ]);
    const matchers = createMatchers(['projectX', 'topicA', 'entityZ']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.5,
    });

    // All three match, total = 1.0, max = 1.0, score = 1.0
    assert.strictEqual(result[0].entityScore, 1.0);
    assert.strictEqual(result[0].matchedEntities.length, 3);
  });

  it('matches are case-insensitive', () => {
    const messages = [
      { content: 'I love PROJECTX and TopicA' },
    ];
    const activeWeights = new Map<string, number>([
      ['projectX', 0.5],
      ['topicA', 0.5],
    ]);
    const matchers = createMatchers(['projectX', 'topicA']);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.5,
    });

    assert.strictEqual(result[0].entityScore, 1.0);
  });

  it('preserves index in scored output', () => {
    const messages = [
      { content: 'First' },
      { content: 'Second' },
      { content: 'Third' },
    ];
    const activeWeights = new Map<string, number>();
    const matchers = createMatchers([]);

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    assert.strictEqual(result[0].index, 0);
    assert.strictEqual(result[1].index, 1);
    assert.strictEqual(result[2].index, 2);
  });
});

describe('partitionByEntityScore', () => {
  // Simple token estimator
  function estimateTokens(msg: Record<string, unknown>): number {
    const text = msg.content as string || '';
    return Math.ceil(text.length / 4);
  }

  it('puts high-score messages in verbatim', () => {
    const scored: ScoredMessage[] = [
      { message: { content: 'High entity content' }, index: 0, entityScore: 0.9, matchedEntities: ['e1'], preserveVerbatim: true },
      { message: { content: 'Low entity content' }, index: 1, entityScore: 0.1, matchedEntities: [], preserveVerbatim: false },
      { message: { content: 'Medium entity' }, index: 2, entityScore: 0.5, matchedEntities: ['e2'], preserveVerbatim: false },
    ];

    const result = partitionByEntityScore({
      scored,
      maxVerbatimTokens: 100,
      estimateTokensFn: estimateTokens,
    });

    // High score should be in verbatim
    assert.strictEqual(result.verbatim.length, 1);
    assert.strictEqual(result.verbatim[0].content, 'High entity content');
  });

  it('respects maxVerbatimTokens budget', () => {
    const scored: ScoredMessage[] = [
      { message: { content: 'A'.repeat(50) }, index: 0, entityScore: 0.9, matchedEntities: ['e1'], preserveVerbatim: true },
      { message: { content: 'B'.repeat(50) }, index: 1, entityScore: 0.85, matchedEntities: ['e2'], preserveVerbatim: true },
      { message: { content: 'C'.repeat(50) }, index: 2, entityScore: 0.8, matchedEntities: ['e3'], preserveVerbatim: true },
      { message: { content: 'D'.repeat(50) }, index: 3, entityScore: 0.75, matchedEntities: ['e4'], preserveVerbatim: true },
      { message: { content: 'E'.repeat(50) }, index: 4, entityScore: 0.7, matchedEntities: ['e5'], preserveVerbatim: true },
    ];

    const result = partitionByEntityScore({
      scored,
      maxVerbatimTokens: 30, // Only fit ~2 messages (50 chars / 4 = 13 tokens each, so ~2 fit)
      estimateTokensFn: estimateTokens,
    });

    // Should only fit ~2 messages due to budget (30 tokens / 13 ≈ 2)
    assert.ok(result.verbatim.length <= 2, `Expected <= 2, got ${result.verbatim.length}`);
  });

  it('preserves order within each partition', () => {
    const scored: ScoredMessage[] = [
      { message: { content: 'msg0' }, index: 0, entityScore: 0.3, matchedEntities: [], preserveVerbatim: false },
      { message: { content: 'msg1' }, index: 1, entityScore: 0.9, matchedEntities: ['e1'], preserveVerbatim: true },
      { message: { content: 'msg2' }, index: 2, entityScore: 0.2, matchedEntities: [], preserveVerbatim: false },
      { message: { content: 'msg3' }, index: 3, entityScore: 0.8, matchedEntities: ['e2'], preserveVerbatim: true },
    ];

    const result = partitionByEntityScore({
      scored,
      maxVerbatimTokens: 100,
      estimateTokensFn: estimateTokens,
    });

    // Verbatim should preserve original order (by index)
    assert.strictEqual(result.verbatim[0].content, 'msg1');
    assert.strictEqual(result.verbatim[1].content, 'msg3');

    // Summarizable should preserve original order
    assert.strictEqual(result.summarizable[0].content, 'msg0');
    assert.strictEqual(result.summarizable[1].content, 'msg2');
  });

  it('only includes preserveVerbatim=true messages in verbatim', () => {
    const scored: ScoredMessage[] = [
      { message: { content: 'high score but not verbatim' }, index: 0, entityScore: 0.8, matchedEntities: ['e1'], preserveVerbatim: false },
      { message: { content: 'low score not verbatim' }, index: 1, entityScore: 0.1, matchedEntities: [], preserveVerbatim: false },
      { message: { content: 'actually verbatim' }, index: 2, entityScore: 0.9, matchedEntities: ['e2'], preserveVerbatim: true },
    ];

    const result = partitionByEntityScore({
      scored,
      maxVerbatimTokens: 100,
      estimateTokensFn: estimateTokens,
    });

    // Only the verbatim=true message should be in verbatim partition
    assert.strictEqual(result.verbatim.length, 1);
    assert.strictEqual(result.verbatim[0].content, 'actually verbatim');
  });

  it('handles empty scored array', () => {
    const result = partitionByEntityScore({
      scored: [],
      maxVerbatimTokens: 100,
      estimateTokensFn: estimateTokens,
    });

    assert.strictEqual(result.verbatim.length, 0);
    assert.strictEqual(result.summarizable.length, 0);
  });

  it('handles zero token budget', () => {
    const scored: ScoredMessage[] = [
      { message: { content: 'test' }, index: 0, entityScore: 1.0, matchedEntities: ['e1'], preserveVerbatim: true },
    ];

    const result = partitionByEntityScore({
      scored,
      maxVerbatimTokens: 0,
      estimateTokensFn: estimateTokens,
    });

    // Nothing should fit in verbatim with 0 budget
    assert.strictEqual(result.verbatim.length, 0);
    assert.strictEqual(result.summarizable.length, 1);
  });
});

describe('performance', () => {
  it('200 messages × 50 entities completes in <100ms', () => {
    // Create 50 entities with weights
    const activeWeights = new Map<string, number>();
    const matchers = new Map<string, RegExp>();
    for (let i = 0; i < 50; i++) {
      const entityId = `entity${i}`;
      activeWeights.set(entityId, 0.5 + (i % 10) * 0.05);
      matchers.set(entityId, new RegExp(`entity${i}|keyword${i}`, 'i'));
    }

    // Create 200 messages with varied content
    const messages: Record<string, unknown>[] = [];
    for (let i = 0; i < 200; i++) {
      const content = `Message ${i} mentions entity${i % 50} and keyword${i % 25} in it.`;
      messages.push({ content });
    }

    const start = performance.now();

    const result = scoreMessagesByEntities({
      messages,
      activeWeights,
      entityMatchers: matchers,
      verbatimThreshold: 0.7,
    });

    const elapsed = performance.now() - start;

    assert.ok(elapsed < 100, `Performance test took ${elapsed.toFixed(2)}ms, expected <100ms`);
    assert.strictEqual(result.length, 200);
  });
});