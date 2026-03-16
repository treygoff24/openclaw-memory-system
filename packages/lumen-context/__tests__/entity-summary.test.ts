import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildEntityStateSummary, type ActiveEntityInfo } from '../src/compaction/entity-summary.ts';
import type { EntityIndex } from '../src/recall/entity-lookup.ts';

// Helper to create a mock entity index with optional summary support
function createMockEntityIndex(overrides: Partial<EntityIndex> = {}): EntityIndex {
  return {
    entities: {},
    entityDisplayNames: {},
    tags: {},
    summaries: {},
    priorities: {},
    related: {},
    buildTime: '2026-01-01T00:00:00Z',
    fileCount: 0,
    ...overrides,
  };
}

describe('buildEntityStateSummary', () => {
  // Test 1: Returns empty string for empty activeEntities
  it('returns empty string for empty activeEntities', () => {
    const result = buildEntityStateSummary({
      activeEntities: [],
      entityIndex: null,
    });
    assert.equal(result, '');
  });

  // Test 2: Returns section with correct heading
  it('returns section with correct heading', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'entity-1', weight: 1.0, lastMentionTurn: 5 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    assert.ok(result.includes('## Active Entities'));
  });

  // Test 3: Sorts by weight descending
  it('sorts by weight descending', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'low-weight', weight: 0.5, lastMentionTurn: 10 },
      { entityId: 'high-weight', weight: 2.0, lastMentionTurn: 1 },
      { entityId: 'medium-weight', weight: 1.0, lastMentionTurn: 5 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    // High weight should appear first
    assert.ok(result.indexOf('high-weight') < result.indexOf('medium-weight'));
    assert.ok(result.indexOf('medium-weight') < result.indexOf('low-weight'));
  });

  // Test 4: Breaks ties by lastMentionTurn descending (most recent first)
  it('breaks ties by lastMentionTurn descending', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'older', weight: 1.0, lastMentionTurn: 5 },
      { entityId: 'recent', weight: 1.0, lastMentionTurn: 10 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    // Recent should appear first since same weight but higher lastMentionTurn
    assert.ok(result.indexOf('recent') < result.indexOf('older'));
  });

  // Test 5: Caps at maxEntities (default 15)
  it('caps at maxEntities default 15', () => {
    // Create 20 entities
    const activeEntities: ActiveEntityInfo[] = Array.from({ length: 20 }, (_, i) => ({
      entityId: `entity-${i}`,
      weight: 1.0 - (i * 0.01), // descending weights
      lastMentionTurn: i,
    }));
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    // Should only have 15 entries (plus the header)
    const entityLines = result.split('\n').filter(line => line.startsWith('- **'));
    assert.equal(entityLines.length, 15);
  });

  // Test 6: Uses displayName from entityIndex when available
  it('uses displayName from entityIndex when available', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'entity-1', weight: 1.0, lastMentionTurn: 5 },
    ];
    const entityIndex = createMockEntityIndex({
      entityDisplayNames: { 'entity-1': 'Display Name Here' },
    });
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex,
    });
    assert.ok(result.includes('**Display Name Here**'));
    assert.ok(!result.includes('**entity-1**'));
  });

  // Test 7: Falls back to entityId when no displayName
  it('falls back to entityId when no displayName', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'fallback-entity', weight: 1.0, lastMentionTurn: 5 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    assert.ok(result.includes('**fallback-entity**'));
  });

  // Test 8: Includes summary from entity data when available
  it('includes summary from entity data when available', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'entity-with-summary', weight: 1.0, lastMentionTurn: 5 },
    ];
    // EntityIndex.entities maps entityId -> file paths; summaries maps file path -> summary
    const entityIndex = createMockEntityIndex({
      entityDisplayNames: { 'entity-with-summary': 'Test Entity' },
      entities: { 'entity-with-summary': ['test-file.txt'] },
      summaries: { 'test-file.txt': 'This is a summary of the entity' },
    });
    
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex,
    });
    assert.ok(result.includes('This is a summary of the entity'));
  });

  // Test 9: Truncates long summaries at 100 chars
  it('truncates long summaries at 100 chars', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'long-summary-entity', weight: 1.0, lastMentionTurn: 5 },
    ];
    const longSummary = 'A'.repeat(150); // 150 character summary
    // EntityIndex.entities maps entityId -> file paths; summaries maps file path -> summary
    const entityIndex = createMockEntityIndex({
      entityDisplayNames: { 'long-summary-entity': 'Long Entity' },
      entities: { 'long-summary-entity': ['long-file.txt'] },
      summaries: { 'long-file.txt': longSummary },
    });
    
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex,
    });
    // Should be truncated to 97 chars + '...'
    assert.ok(result.includes('...'));
    // The truncated part should be 100 chars total
    const summaryPart = result.split('— ')[1];
    assert.ok(summaryPart && summaryPart.length <= 100);
  });

  // Test 10: Weight formatted to 2 decimal places
  it('weight formatted to 2 decimal places', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'decimals', weight: 1.5, lastMentionTurn: 5 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    assert.ok(result.includes('weight: 1.50'));
  });

  // Test 11: Handles null entityIndex gracefully
  it('handles null entityIndex gracefully', () => {
    const activeEntities: ActiveEntityInfo[] = [
      { entityId: 'test', weight: 1.234, lastMentionTurn: 5 },
    ];
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
    });
    assert.ok(result.includes('**test**'));
    assert.ok(result.includes('weight: 1.23'));
  });

  // Test 12: Custom maxEntities overrides default
  it('custom maxEntities overrides default 15', () => {
    const activeEntities: ActiveEntityInfo[] = Array.from({ length: 10 }, (_, i) => ({
      entityId: `entity-${i}`,
      weight: 1.0,
      lastMentionTurn: i,
    }));
    const result = buildEntityStateSummary({
      activeEntities,
      entityIndex: null,
      maxEntities: 5,
    });
    const entityLines = result.split('\n').filter(line => line.startsWith('- **'));
    assert.equal(entityLines.length, 5);
  });
});