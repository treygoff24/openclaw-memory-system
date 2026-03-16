/**
 * Tests for src/subagent-context.ts
 * TDD: written before implementation.
 */

import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  loadPsmFile,
  extractAgentId,
  buildSubagentContext,
  selectRelevantEntities,
  type SubagentContextConfig,
  type ParentContext,
} from '../src/subagent/subagent-context.ts';

// ── helpers ────────────────────────────────────────────────────────────────

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-ctx-test-'));
}

// ── loadPsmFile ────────────────────────────────────────────────────────────

describe('loadPsmFile', () => {
  let tmpDir: string;

  before(() => {
    tmpDir = makeTmpDir();
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. returns file content when PSM file exists', () => {
    const agentId = 'codex';
    const content = '# Codex PSM\nYou are Codex.';
    fs.writeFileSync(path.join(tmpDir, `${agentId}.md`), content, 'utf8');

    const result = loadPsmFile(tmpDir, agentId);
    assert.equal(result, content);
  });

  test('2. returns null for missing PSM', () => {
    const result = loadPsmFile(tmpDir, 'nonexistent-agent');
    assert.equal(result, null);
  });

  test('2b. returns null when psmDir does not exist', () => {
    const result = loadPsmFile('/tmp/this-dir-does-not-exist-xyz', 'codex');
    assert.equal(result, null);
  });
});

// ── extractAgentId ─────────────────────────────────────────────────────────

describe('extractAgentId', () => {
  test('3a. extracts agent ID from full session key: agent:codex:subagent:<uuid>', () => {
    const result = extractAgentId('agent:codex:subagent:abc-123-def');
    assert.equal(result, 'codex');
  });

  test('3b. extracts agent ID from agent:<id>:<channel>:<rest>', () => {
    const result = extractAgentId('agent:gemini:discord:channel:<YOUR_ID>');
    assert.equal(result, 'gemini');
  });

  test('3c. returns the value itself for a plain agent ID (no colons)', () => {
    const result = extractAgentId('codex');
    assert.equal(result, 'codex');
  });

  test('3d. returns null for empty string', () => {
    const result = extractAgentId('');
    assert.equal(result, null);
  });

  test('3e. returns null for agent: prefix with no ID segment', () => {
    const result = extractAgentId('agent:');
    assert.equal(result, null);
  });

  test('3f. handles agent:claudecode:subagent:<uuid>', () => {
    const result = extractAgentId('agent:claudecode:subagent:uuid-goes-here');
    assert.equal(result, 'claudecode');
  });
});

// ── buildSubagentContext ───────────────────────────────────────────────────

describe('buildSubagentContext', () => {
  let tmpDir: string;

  before(() => {
    tmpDir = makeTmpDir();
    // Write a PSM for "codex"
    fs.writeFileSync(
      path.join(tmpDir, 'codex.md'),
      '# Codex PSM\nYou are Codex, a coding assistant.\n',
      'utf8',
    );
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const baseConfig: SubagentContextConfig = {
    psmDir: '', // overridden in tests
    budgetTokens: 3000,
  };

  const baseParent: ParentContext = {
    activeProject: 'ContextEngine V2',
    activeEntityNames: ['ContextEngine', 'PersonA', 'Arcadia'],
    taskDescription: 'Implementing subagent context injection.',
    taskGraphPosition: 'Wave D / Task D1',
  };

  test('4. builds context with PSM + parent context within budget', () => {
    const result = buildSubagentContext({
      config: { ...baseConfig, psmDir: tmpDir },
      childSessionKey: 'agent:codex:subagent:some-uuid',
      parentContext: baseParent,
    });

    assert.ok(result !== null);
    assert.ok(result.includes('Codex PSM'));
    assert.ok(result.includes('BEGIN PARENT CONTEXT'));
    assert.ok(result.includes('ContextEngine V2'));
  });

  test('5. PSM takes priority when budget is tight — parent context truncated or omitted', () => {
    const psmText = 'X'.repeat(9000); // ~2571 tokens at ceil/3.5
    fs.writeFileSync(path.join(tmpDir, 'bigagent.md'), psmText, 'utf8');

    const result = buildSubagentContext({
      config: { ...baseConfig, psmDir: tmpDir, budgetTokens: 2600 },
      childSessionKey: 'agent:bigagent:subagent:some-uuid',
      parentContext: baseParent,
    });

    // PSM fills the budget; parent context block should be absent or minimal
    assert.ok(result !== null);
    assert.ok(result.includes('X'.repeat(100))); // PSM content is there
    // Parent context should not appear (or only partially appear)
    const hasFullParent =
      result.includes('ContextEngine V2') &&
      result.includes('Wave D / Task D1') &&
      result.includes('BEGIN PARENT CONTEXT');
    assert.ok(
      !hasFullParent || result.length < psmText.length + 500,
      'Parent context should be excluded or minimal when PSM fills budget',
    );
  });

  test('6. boundary markers wrap parent context section', () => {
    const result = buildSubagentContext({
      config: { ...baseConfig, psmDir: tmpDir },
      childSessionKey: 'agent:codex:subagent:some-uuid',
      parentContext: baseParent,
    });

    assert.ok(result !== null);
    assert.ok(result.includes('--- BEGIN PARENT CONTEXT'));
    assert.ok(result.includes('--- END PARENT CONTEXT'));
  });

  test('8. returns null (or minimal) when no PSM and empty parent context', () => {
    const result = buildSubagentContext({
      config: { ...baseConfig, psmDir: tmpDir },
      childSessionKey: 'agent:unknownagent:subagent:uuid',
      parentContext: {
        activeEntityNames: [],
      },
    });

    // No PSM, no parent content — should return null
    assert.equal(result, null);
  });

  test('8b. returns content even with no PSM when parent context is non-empty', () => {
    const result = buildSubagentContext({
      config: { ...baseConfig, psmDir: tmpDir },
      childSessionKey: 'agent:unknownagent:subagent:uuid',
      parentContext: {
        activeEntityNames: ['ContextEngine'],
        activeProject: 'SomeProject',
      },
    });

    assert.ok(result !== null);
    assert.ok(result.includes('SomeProject'));
    assert.ok(result.includes('BEGIN PARENT CONTEXT'));
  });
});

// ── selectRelevantEntities ─────────────────────────────────────────────────

describe('selectRelevantEntities', () => {
  const entities = ['ContextEngine', 'PersonA', 'Arcadia', 'Codex', 'PersonB'];

  test('7a. selects entities that appear in task text, ranked first', () => {
    const result = selectRelevantEntities({
      activeEntityNames: entities,
      taskText: 'PersonA asked Codex to fix the Arcadia onboarding flow.',
      maxEntities: 3,
    });

    // PersonA, Codex, Arcadia all appear in taskText
    assert.equal(result.length, 3);
    assert.ok(result.includes('PersonA'));
    assert.ok(result.includes('Codex'));
    assert.ok(result.includes('Arcadia'));
  });

  test('7b. falls back to list order when no overlap with task text', () => {
    const result = selectRelevantEntities({
      activeEntityNames: entities,
      taskText: 'Nothing relevant here.',
      maxEntities: 3,
    });

    assert.deepEqual(result, ['ContextEngine', 'PersonA', 'Arcadia']);
  });

  test('7c. defaults to top 5 when maxEntities not specified', () => {
    const result = selectRelevantEntities({
      activeEntityNames: entities,
    });

    assert.equal(result.length, 5);
  });

  test('7d. handles empty entity list', () => {
    const result = selectRelevantEntities({
      activeEntityNames: [],
      taskText: 'PersonA is great.',
    });

    assert.deepEqual(result, []);
  });

  test('7e. handles no taskText — returns top N by list order', () => {
    const result = selectRelevantEntities({
      activeEntityNames: entities,
      maxEntities: 2,
    });

    assert.deepEqual(result, ['ContextEngine', 'PersonA']);
  });

  test('7f. partial overlap — matching entities first, then list-order fill', () => {
    const result = selectRelevantEntities({
      activeEntityNames: entities,
      taskText: 'ContextEngine is doing the work.',
      maxEntities: 3,
    });

    // ContextEngine matches, then fill from list: PersonA, Arcadia
    assert.equal(result[0], 'ContextEngine');
    assert.equal(result.length, 3);
    assert.ok(result.includes('PersonA') || result.includes('Arcadia'));
  });
});
