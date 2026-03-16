import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as binding from '../src/compaction/identifier-binding.ts';

describe('bindIdentifiersToEntities', () => {
  it('binds identifier to co-occurring entity', () => {
    const identifiers = ['abc123', 'xyz789'];
    const messages = [
      { content: 'User abc123 mentioned project Alpha' },
      { content: 'User xyz789 mentioned project Beta' },
    ];
    const activeWeights = new Map([
      ['project-alpha', 0.8],
      ['project-beta', 0.6],
    ]);
    const entityMatchers = new Map([
      ['project-alpha', /Alpha/i],
      ['project-beta', /Beta/i],
    ]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('abc123'), 'project-alpha');
    assert.strictEqual(result.get('xyz789'), 'project-beta');
  });

  it('binds to highest-weight entity when multiple co-occur', () => {
    const identifiers = ['session-42'];
    const messages = [
      { content: 'session-42 related to Alpha and Beta' },
    ];
    const activeWeights = new Map([
      ['project-alpha', 0.3],
      ['project-beta', 0.9], // higher weight
    ]);
    const entityMatchers = new Map([
      ['project-alpha', /Alpha/i],
      ['project-beta', /Beta/i],
    ]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('session-42'), 'project-beta');
  });

  it('returns empty map for no identifiers', () => {
    const identifiers: string[] = [];
    const messages = [{ content: 'test message' }];
    const activeWeights = new Map([['entity1', 0.5]]);
    const entityMatchers = new Map([['entity1', /test/i]]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.size, 0);
  });

  it('returns empty map for no entity matches', () => {
    const identifiers = ['id123'];
    const messages = [{ content: 'Some content with id123' }];
    const activeWeights = new Map([['entity1', 0.5]]);
    const entityMatchers = new Map([['entity1', /nonexistent/i]]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.size, 0);
  });

  it('handles multiple messages', () => {
    const identifiers = ['tokenA', 'tokenB'];
    const messages = [
      { content: 'First message with tokenA about Alpha' },
      { content: 'Second message with tokenB about Beta' },
    ];
    const activeWeights = new Map([
      ['project-alpha', 0.7],
      ['project-beta', 0.5],
    ]);
    const entityMatchers = new Map([
      ['project-alpha', /Alpha/i],
      ['project-beta', /Beta/i],
    ]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('tokenA'), 'project-alpha');
    assert.strictEqual(result.get('tokenB'), 'project-beta');
  });

  it('first binding wins (does not overwrite)', () => {
    const identifiers = ['myId'];
    const messages = [
      { content: 'myId appears in first message with Alpha' },
      { content: 'myId appears in second message with Beta' },
    ];
    const activeWeights = new Map([
      ['project-alpha', 0.4],
      ['project-beta', 0.9],
    ]);
    const entityMatchers = new Map([
      ['project-alpha', /Alpha/i],
      ['project-beta', /Beta/i],
    ]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    // First message binds to alpha (lower weight) and wins
    assert.strictEqual(result.get('myId'), 'project-alpha');
  });

  it('handles string content', () => {
    const identifiers = ['abc'];
    const messages = [{ content: 'Message with abc and Alpha' }];
    const activeWeights = new Map([['entity-alpha', 0.8]]);
    const entityMatchers = new Map([['entity-alpha', /Alpha/i]]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('abc'), 'entity-alpha');
  });

  it('handles array content with text blocks', () => {
    const identifiers = ['xyz'];
    const messages = [
      {
        content: [
          { type: 'text', text: 'First part with xyz' },
          { type: 'text', text: 'Second part with Alpha' },
        ],
      },
    ];
    const activeWeights = new Map([['entity-alpha', 0.8]]);
    const entityMatchers = new Map([['entity-alpha', /Alpha/i]]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('xyz'), 'entity-alpha');
  });

  it('ignores non-text blocks in array content', () => {
    const identifiers = ['testId'];
    const messages = [
      {
        content: [
          { type: 'image', url: 'http://example.com/img.png' },
          { type: 'text', text: 'testId in text block with Beta' },
        ],
      },
    ];
    const activeWeights = new Map([['entity-beta', 0.7]]);
    const entityMatchers = new Map([['entity-beta', /Beta/i]]);

    const result = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(result.get('testId'), 'entity-beta');
  });
});

describe('filterIdentifiersByEntityRelevance', () => {
  it('keeps identifiers above minWeight', () => {
    const bindings = new Map([
      ['id1', 'entity-a'],
      ['id2', 'entity-b'],
    ]);
    const activeWeights = new Map([
      ['entity-a', 0.8],
      ['entity-b', 0.3],
    ]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.5,
    });

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0], 'id1');
  });

  it('drops identifiers below minWeight', () => {
    const bindings = new Map([
      ['id1', 'entity-a'],
      ['id2', 'entity-b'],
    ]);
    const activeWeights = new Map([
      ['entity-a', 0.8],
      ['entity-b', 0.3],
    ]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.5,
    });

    assert.strictEqual(result.includes('id2'), false);
  });

  it('drops unbound identifiers', () => {
    const bindings = new Map([['id1', 'entity-a']]);
    const activeWeights = new Map([['entity-a', 0.8]]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.1,
    });

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0], 'id1');
  });

  it('default minWeight is 0.1', () => {
    const bindings = new Map([
      ['id1', 'entity-a'], // weight 0.15 - above default 0.1
      ['id2', 'entity-b'], // weight 0.05 - below default 0.1
    ]);
    const activeWeights = new Map([
      ['entity-a', 0.15],
      ['entity-b', 0.05],
    ]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
    });

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0], 'id1');
  });

  it('handles empty bindings', () => {
    const bindings = new Map<string, string>();
    const activeWeights = new Map([['entity-a', 0.8]]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.1,
    });

    assert.strictEqual(result.length, 0);
  });

  it('handles unknown entity in bindings', () => {
    const bindings = new Map([['id1', 'unknown-entity']]);
    const activeWeights = new Map([['entity-a', 0.8]]);

    const result = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.1,
    });

    // Unknown entity has weight 0, so should be filtered out
    assert.strictEqual(result.length, 0);
  });
});

describe('integration: bind + filter pipeline', () => {
  it('full pipeline preserves relevant identifiers', () => {
    const identifiers = ['session-001', 'session-002', 'session-003', 'orphan-id'];
    const messages = [
      { content: 'session-001 used in Alpha project context' },
      { content: 'session-002 used in Beta project context' },
      { content: 'session-003 used in Alpha project context' },
      { content: 'orphan-id appears in a message with no known entity' },
    ];
    const activeWeights = new Map([
      ['project-alpha', 0.9],
      ['project-beta', 0.4], // below minWeight threshold
    ]);
    const entityMatchers = new Map([
      ['project-alpha', /Alpha/i],
      ['project-beta', /Beta/i],
    ]);

    // Step 1: Bind identifiers to entities
    const bindings = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    // Step 2: Filter by relevance
    const relevantIdentifiers = binding.filterIdentifiersByEntityRelevance({
      bindings,
      activeWeights,
      minWeight: 0.5,
    });

    // session-001 and session-003 bound to project-alpha (weight 0.9) → kept
    // session-002 bound to project-beta (weight 0.4) → filtered out
    // orphan-id has no binding → filtered out
    assert.strictEqual(relevantIdentifiers.length, 2);
    assert.strictEqual(relevantIdentifiers.includes('session-001'), true);
    assert.strictEqual(relevantIdentifiers.includes('session-003'), true);
    assert.strictEqual(relevantIdentifiers.includes('session-002'), false);
    assert.strictEqual(relevantIdentifiers.includes('orphan-id'), false);
  });

  it('returns empty when no active entities', () => {
    const identifiers = ['some-id'];
    const messages = [{ content: 'some-id with content' }];
    const activeWeights = new Map<string, number>(); // empty
    const entityMatchers = new Map<string, RegExp>([[/Alpha/i]]); // has pattern but no active

    const bindings = binding.bindIdentifiersToEntities({
      identifiers,
      messages,
      activeWeights,
      entityMatchers,
    });

    assert.strictEqual(bindings.size, 0);
  });
});