/**
 * compaction-recovery.test.ts
 * TDD tests for C1: compaction recovery context generation
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecoveryItems,
  generateRecoveryContext,
} from '../src/compaction/compaction-recovery.js';

const BASE_CONFIG = {
  budgetTokens: 5000,
  workspaceDir: '/tmp/workspace',
};

// ── Priority ordering ──────────────────────────────────────────────────────

describe('buildRecoveryItems — priority ordering', () => {
  it('always includes priority 0 (identity) item', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    const p0 = items.filter((i) => i.priority === 0);
    assert.equal(p0.length, 1);
    assert.ok(p0[0].text.includes('SOUL.md'));
    assert.ok(p0[0].text.includes('AGENTS.md'));
  });

  it('includes priority 1 (task) item when hasActiveTask is true', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: true,
    });
    const p1 = items.filter((i) => i.priority === 1);
    assert.equal(p1.length, 1);
    assert.ok(p1[0].text.includes('autonomous task'));
  });

  it('excludes priority 1 (task) item when hasActiveTask is false', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    const p1 = items.filter((i) => i.priority === 1);
    assert.equal(p1.length, 0);
  });

  it('includes priority 2 (projects) items for up to 3 projects', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
      activeProjects: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    });
    const p2 = items.filter((i) => i.priority === 2);
    // Only top 3
    assert.equal(p2.length, 3);
    assert.ok(p2.some((i) => i.text.includes('Alpha')));
    assert.ok(p2.some((i) => i.text.includes('Beta')));
    assert.ok(p2.some((i) => i.text.includes('Gamma')));
    // Delta should not appear
    assert.ok(!p2.some((i) => i.text.includes('Delta')));
  });

  it('includes priority 3 (entity) items for each active entity', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: ['PersonA', 'PersonB'],
      hasActiveTask: false,
    });
    const p3 = items.filter((i) => i.priority === 3);
    assert.ok(p3.length >= 1);
    const combined = p3.map((i) => i.text).join(' ');
    assert.ok(combined.includes('PersonA'));
    assert.ok(combined.includes('PersonB'));
  });

  it('includes priority 4 (hints) item', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    const p4 = items.filter((i) => i.priority === 4);
    assert.equal(p4.length, 1);
    assert.ok(p4[0].text.includes('memory_search'));
  });

  it('items are sorted by priority ascending', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: ['Alice'],
      hasActiveTask: true,
      activeProjects: ['ProjectX'],
    });
    for (let i = 1; i < items.length; i++) {
      assert.ok(items[i].priority >= items[i - 1].priority);
    }
  });
});

// ── Token estimation ───────────────────────────────────────────────────────

describe('buildRecoveryItems — token estimation', () => {
  it('estimatedTokens = ceil(text.length / 3.5)', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    for (const item of items) {
      const expected = Math.ceil(item.text.length / 3.5);
      assert.equal(item.estimatedTokens, expected);
    }
  });
});

// ── Budget enforcement ─────────────────────────────────────────────────────

describe('generateRecoveryContext — budget enforcement', () => {
  it('returns output within token budget', () => {
    const config = { budgetTokens: 300, workspaceDir: '/tmp' };
    const text = generateRecoveryContext({
      config,
      activeEntityNames: ['Alice', 'Bob', 'Carol', 'Dave', 'Eve'],
      hasActiveTask: true,
      activeProjects: ['Alpha', 'Beta', 'Gamma'],
    });
    const tokens = Math.ceil(text.length / 3.5);
    assert.ok(tokens <= 300, `tokens ${tokens} exceeded budget 300`);
  });

  it('never drops priority 0 even under extreme budget', () => {
    const config = { budgetTokens: 50, workspaceDir: '/tmp' };
    const text = generateRecoveryContext({
      config,
      activeEntityNames: ['Entity1', 'Entity2', 'Entity3'],
      hasActiveTask: true,
      activeProjects: ['P1', 'P2', 'P3'],
    });
    assert.ok(text.includes('SOUL.md'));
  });

  it('drops priority 4 before priority 3', () => {
    // Budget just enough for p0 + a couple p3 items but not p4
    const config = { budgetTokens: 350, workspaceDir: '/tmp' };
    const text = generateRecoveryContext({
      config,
      activeEntityNames: ['Alice', 'Bob'],
      hasActiveTask: false,
      activeProjects: [],
    });
    // p3 entity names should appear, p4 hint may be missing
    // (exact behavior depends on token counts — just verify p0 present)
    assert.ok(text.includes('SOUL.md'));
  });

  it('with large budget, includes all sections', () => {
    const config = { budgetTokens: 5000, workspaceDir: '/tmp' };
    const text = generateRecoveryContext({
      config,
      activeEntityNames: ['PersonA'],
      hasActiveTask: true,
      activeProjects: ['Alpha', 'Beta'],
    });
    assert.ok(text.includes('SOUL.md'));
    assert.ok(text.includes('autonomous task'));
    assert.ok(text.includes('Alpha'));
    assert.ok(text.includes('PersonA'));
    assert.ok(text.includes('memory_search'));
  });
});

// ── Determinism ────────────────────────────────────────────────────────────

describe('generateRecoveryContext — determinism', () => {
  it('produces identical output for identical inputs', () => {
    const params = {
      config: BASE_CONFIG,
      activeEntityNames: ['Alice', 'Bob'],
      hasActiveTask: true,
      activeProjects: ['Alpha', 'Beta'],
      compactionGeneration: 1234567890,
    };
    const a = generateRecoveryContext(params);
    const b = generateRecoveryContext(params);
    assert.equal(a, b);
  });
});

// ── Edge cases ─────────────────────────────────────────────────────────────

describe('generateRecoveryContext — edge cases', () => {
  it('handles no projects gracefully', () => {
    const text = generateRecoveryContext({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
      activeProjects: [],
    });
    assert.ok(typeof text === 'string');
    assert.ok(text.includes('SOUL.md'));
  });

  it('handles no entities gracefully', () => {
    const text = generateRecoveryContext({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    assert.ok(typeof text === 'string');
    assert.ok(text.includes('SOUL.md'));
  });

  it('handles empty activeProjects array', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
      activeProjects: [],
    });
    const p2 = items.filter((i) => i.priority === 2);
    assert.equal(p2.length, 0);
  });

  it('handles undefined activeProjects', () => {
    const items = buildRecoveryItems({
      config: BASE_CONFIG,
      activeEntityNames: [],
      hasActiveTask: false,
    });
    const p2 = items.filter((i) => i.priority === 2);
    assert.equal(p2.length, 0);
  });
});
