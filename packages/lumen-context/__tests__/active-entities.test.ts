import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ActiveEntitiesSet } from '../src/recall/active-entities.ts';

describe('ActiveEntitiesSet', () => {
  let aes: ActiveEntitiesSet;

  beforeEach(() => {
    aes = new ActiveEntitiesSet({});
  });

  it('mention adds entity with weight 1.0', () => {
    aes.mention('entity-a', 0);
    assert.equal(aes.getWeight('entity-a', 0), 1.0);
    assert.equal(aes.size, 1);
  });

  it('decay reduces weight over turns (weight at turn 7 ≈ 0.478)', () => {
    aes.mention('entity-a', 0);
    // weight = 0.9^7 = 0.4782969
    const weight = aes.getWeight('entity-a', 7);
    assert.ok(
      Math.abs(weight - 0.4782969) < 0.0001,
      `Expected weight ~0.478, got ${weight}`
    );
  });

  it('re-mention resets weight to 1.0 and updates lastMentionTurn', () => {
    aes.mention('entity-a', 0);
    // Decay to ~0.478 at turn 7
    assert.ok(aes.getWeight('entity-a', 7) < 0.5);
    // Re-mention at turn 7
    aes.mention('entity-a', 7);
    // Now weight should be 1.0 at turn 7
    assert.equal(aes.getWeight('entity-a', 7), 1.0);
    // And should decay from turn 7 onward
    const weightAfter = aes.getWeight('entity-a', 14);
    assert.ok(
      Math.abs(weightAfter - 0.4782969) < 0.0001,
      `Expected weight ~0.478 after re-mention, got ${weightAfter}`
    );
  });

  it('prune removes entities below eviction threshold', () => {
    aes.mention('entity-a', 0);
    aes.mention('entity-b', 0);
    // Default evictionThreshold = 0.05; 0.9^x = 0.05 → x ≈ 28.4 turns
    // At turn 30: 0.9^30 ≈ 0.0424 < 0.05 → should be evicted
    aes.prune(30);
    assert.equal(aes.size, 0, 'Both entities should be evicted at turn 30');
  });

  it('prune keeps entities above eviction threshold', () => {
    aes.mention('entity-a', 0);
    aes.mention('entity-b', 25); // 0.9^5 ≈ 0.590 at turn 30 → kept
    // At turn 30: entity-a has 0.9^30 ≈ 0.042 → evicted; entity-b has 0.9^5 ≈ 0.590 → kept
    aes.prune(30);
    assert.equal(aes.size, 1, 'Only entity-b should survive');
    assert.ok(aes.getWeight('entity-b', 30) > 0.05);
    assert.equal(aes.getWeight('entity-a', 30), 0, 'entity-a should be gone');
  });

  it('hard cap enforced — 200 entities max, lowest-weight evicted', () => {
    // Fill up to 200 entities all mentioned at turn 0
    for (let i = 0; i < 200; i++) {
      aes.mention(`entity-${i}`, 0);
    }
    assert.equal(aes.size, 200);

    // The 201st mention: entity-new is added at turn 5 (weight 1.0)
    // All existing entities at turn 5 have weight 0.9^5 ≈ 0.590 < 1.0
    // So entity-new is highest weight; the one evicted should be the lowest-weight one
    // (all existing have equal weight at turn 5, so any one gets evicted)
    aes.mention('entity-new', 5);
    assert.equal(aes.size, 200, 'Size should remain capped at 200');
    // entity-new should be present
    assert.equal(aes.getWeight('entity-new', 5), 1.0);
  });

  it('getActive returns sorted by weight descending', () => {
    aes.mention('entity-a', 0);  // lowest weight at turn 5
    aes.mention('entity-b', 3);  // middle weight at turn 5: 0.9^2
    aes.mention('entity-c', 5);  // highest weight at turn 5: 1.0

    const active = aes.getActive(5);
    assert.equal(active.length, 3);
    // Should be sorted descending
    for (let i = 0; i < active.length - 1; i++) {
      assert.ok(
        active[i].weight >= active[i + 1].weight,
        `Weight at index ${i} (${active[i].weight}) should be >= index ${i + 1} (${active[i + 1].weight})`
      );
    }
    // Verify the order: entity-c > entity-b > entity-a
    assert.equal(active[0].entityId, 'entity-c');
    assert.equal(active[1].entityId, 'entity-b');
    assert.equal(active[2].entityId, 'entity-a');
  });

  it('getActive returns correct entityId and lastMentionTurn fields', () => {
    aes.mention('entity-x', 3);
    const active = aes.getActive(5);
    assert.equal(active.length, 1);
    assert.equal(active[0].entityId, 'entity-x');
    assert.equal(active[0].lastMentionTurn, 3);
    assert.ok(Math.abs(active[0].weight - Math.pow(0.9, 2)) < 0.0001);
  });

  it('getWeight returns 0 for unknown entities', () => {
    assert.equal(aes.getWeight('does-not-exist', 0), 0);
    assert.equal(aes.getWeight('does-not-exist', 100), 0);
  });

  it('clear() empties the set', () => {
    aes.mention('entity-a', 0);
    aes.mention('entity-b', 0);
    aes.mention('entity-c', 0);
    assert.equal(aes.size, 3);
    aes.clear();
    assert.equal(aes.size, 0);
    assert.equal(aes.getWeight('entity-a', 0), 0);
    assert.deepEqual(aes.getActive(0), []);
  });

  it('size getter reflects current entity count', () => {
    assert.equal(aes.size, 0);
    aes.mention('a', 0);
    assert.equal(aes.size, 1);
    aes.mention('b', 0);
    assert.equal(aes.size, 2);
    aes.clear();
    assert.equal(aes.size, 0);
  });

  it('custom config values are respected', () => {
    const custom = new ActiveEntitiesSet({
      maxEntities: 3,
      decayRate: 0.5,
      evictionThreshold: 0.1,
    });
    custom.mention('a', 0);
    custom.mention('b', 0);
    custom.mention('c', 0);
    assert.equal(custom.size, 3);

    // decayRate=0.5: at turn 4, weight = 0.5^4 = 0.0625 > 0.1? No, 0.0625 < 0.1 → evict
    custom.prune(4);
    assert.equal(custom.size, 0);
  });
});
