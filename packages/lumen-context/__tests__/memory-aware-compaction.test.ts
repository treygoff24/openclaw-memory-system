import { describe, it } from 'node:test';
import assert from 'node:assert';
import { resolveEntityBackups, buildMemoryAwareInstructions } from '../src/compaction/memory-aware-compaction.js';
import type { EntityIndex } from '../src/recall/entity-lookup.js';

describe('resolveEntityBackups', () => {
  const createMockIndex = (entityFiles: Record<string, string[]>): EntityIndex => ({
    entities: entityFiles,
    entityDisplayNames: {},
    tags: {},
    summaries: {},
    priorities: {},
    related: {},
    buildTime: '2026-01-01T00:00:00Z',
    fileCount: 0,
  });

  it('returns hasFile: true for entities with files in index', () => {
    const index = createMockIndex({
      'Alice': ['memory/alice.md'],
      'Bob': ['memory/bob.md', 'memory/bob-2.md'],
    });

    const result = resolveEntityBackups({
      activeEntityIds: ['Alice', 'Bob'],
      entityIndex: index,
    });

    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].entityId, 'Alice');
    assert.strictEqual(result[0].hasFile, true);
    assert.strictEqual(result[0].filePath, 'memory/alice.md');
    assert.strictEqual(result[1].entityId, 'Bob');
    assert.strictEqual(result[1].hasFile, true);
    assert.strictEqual(result[1].filePath, 'memory/bob.md');
  });

  it('returns hasFile: false for entities without files', () => {
    const index = createMockIndex({
      'Alice': [],
      'Bob': [],
    });

    const result = resolveEntityBackups({
      activeEntityIds: ['Alice', 'Bob'],
      entityIndex: index,
    });

    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].hasFile, false);
    assert.strictEqual(result[0].filePath, undefined);
    assert.strictEqual(result[1].hasFile, false);
    assert.strictEqual(result[1].filePath, undefined);
  });

  it('returns hasFile: false for all when no index', () => {
    const result = resolveEntityBackups({
      activeEntityIds: ['Alice', 'Bob'],
      entityIndex: null,
    });

    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].hasFile, false);
    assert.strictEqual(result[0].filePath, undefined);
    assert.strictEqual(result[1].hasFile, false);
    assert.strictEqual(result[1].filePath, undefined);
  });

  it('handles entities not in index', () => {
    const index = createMockIndex({
      'Alice': ['memory/alice.md'],
    });

    const result = resolveEntityBackups({
      activeEntityIds: ['Alice', 'Bob', 'Charlie'],
      entityIndex: index,
    });

    assert.strictEqual(result.length, 3);
    assert.strictEqual(result[0].entityId, 'Alice');
    assert.strictEqual(result[0].hasFile, true);
    assert.strictEqual(result[1].entityId, 'Bob');
    assert.strictEqual(result[1].hasFile, false);
    assert.strictEqual(result[2].entityId, 'Charlie');
    assert.strictEqual(result[2].hasFile, false);
  });

  it('includes filePath when file exists', () => {
    const index = createMockIndex({
      'TestEntity': ['memory/test-entity-2026.md'],
    });

    const result = resolveEntityBackups({
      activeEntityIds: ['TestEntity'],
      entityIndex: index,
    });

    assert.strictEqual(result[0].hasFile, true);
    assert.strictEqual(result[0].filePath, 'memory/test-entity-2026.md');
  });
});

describe('buildMemoryAwareInstructions', () => {
  it('includes backed-up entities in brief section', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: ['Alice', 'Bob'],
      orphanEntities: [],
    });

    assert.ok(result.includes('Summarize briefly'));
    assert.ok(result.includes('- Alice'));
    assert.ok(result.includes('- Bob'));
    assert.ok(!result.includes('ONLY record'));
  });

  it('includes orphan entities in preserve section', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: [],
      orphanEntities: ['Charlie', 'Diana'],
    });

    assert.ok(result.includes('ONLY record'));
    assert.ok(result.includes('Preserve full context'));
    assert.ok(result.includes('- Charlie'));
    assert.ok(result.includes('- Diana'));
    assert.ok(!result.includes('Summarize briefly'));
  });

  it('handles empty backed-up list', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: [],
      orphanEntities: ['Alice'],
    });

    assert.ok(result.includes('ONLY record'));
    assert.ok(!result.includes('Summarize briefly'));
  });

  it('handles empty orphan list', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: ['Alice'],
      orphanEntities: [],
    });

    assert.ok(result.includes('Summarize briefly'));
    assert.ok(!result.includes('ONLY record'));
  });

  it('returns empty string when both lists empty', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: [],
      orphanEntities: [],
    });

    assert.strictEqual(result, '');
  });

  it('combines both sections when both lists have entries', () => {
    const result = buildMemoryAwareInstructions({
      backedUpEntities: ['Alice', 'Bob'],
      orphanEntities: ['Charlie', 'Diana'],
    });

    assert.ok(result.includes('Summarize briefly'));
    assert.ok(result.includes('- Alice'));
    assert.ok(result.includes('- Bob'));
    assert.ok(result.includes('ONLY record'));
    assert.ok(result.includes('- Charlie'));
    assert.ok(result.includes('- Diana'));
    // Should have two sections separated by double newline
    const sections = result.split('\n\n');
    assert.strictEqual(sections.length, 2);
  });
});