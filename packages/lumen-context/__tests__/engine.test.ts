import { describe, it, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

import { LumenContextEngine } from '../src/engine.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { LumenContextConfig } from '../src/config.js';
import type { EntityIndex } from '../src/recall/entity-lookup.js';

// ── Test fixtures ─────────────────────────────────────────────────────────

const TEST_INDEX: EntityIndex = {
  entities: {
    alex: ['memory/knowledge/people/alex.md'],
    openclaw: ['memory/projects/active.md'],
  },
  entityDisplayNames: {
    alex: 'PersonA',
    openclaw: 'OpenClaw',
  },
  tags: {},
  summaries: {
    'memory/knowledge/people/alex.md': 'PersonA Smith - Lead engineer at Arcadia Corp',
    'memory/projects/active.md': 'Active projects tracker',
  },
  priorities: {
    'memory/knowledge/people/alex.md': 'high',
    'memory/projects/active.md': 'normal',
  },
  related: {},
  buildTime: '2026-03-08',
  fileCount: 2,
};

function makeUserMsg(text: string): { role: 'user'; content: string } {
  return { role: 'user' as const, content: text };
}

function makeAssistantMsg(
  text: string,
): { role: 'assistant'; content: { type: 'text'; text: string }[] } {
  return {
    role: 'assistant' as const,
    content: [{ type: 'text' as const, text }],
  };
}

// ── Test setup helpers ────────────────────────────────────────────────────

let tmpDir: string;
let indexPath: string;

function setupTmpDir(): void {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-engine-test-'));
  indexPath = path.join(tmpDir, 'memory', 'entity-index.json');
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(TEST_INDEX), 'utf8');
}

function cleanupTmpDir(): void {
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function makeConfig(overrides?: Partial<LumenContextConfig>): LumenContextConfig {
  return {
    ...DEFAULT_CONFIG,
    phases: { ...DEFAULT_CONFIG.phases },
    entityIndexPath: 'memory/entity-index.json',
    psmDir: 'memory/agents',
    metricsPath: path.join(tmpDir, 'metrics.jsonl'),
    relevanceLogPath: path.join(tmpDir, 'relevance.jsonl'),
    ...overrides,
  };
}

function createEngine(configOverrides?: Partial<LumenContextConfig>): LumenContextEngine {
  return new LumenContextEngine(makeConfig(configOverrides), tmpDir);
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('LumenContextEngine', () => {
  before(() => setupTmpDir());
  after(() => cleanupTmpDir());

  describe('construction', () => {
    it('creates with default config', () => {
      const engine = createEngine();
      assert.ok(engine);
      assert.equal(engine.info.id, 'lumen-context');
      assert.equal(engine.info.name, 'ContextEngine Context Engine');
      // Fix 1: ownsCompaction is dynamic based on compactionTakeover config
      // Default config has compactionTakeover: false, so ownsCompaction should be false
      assert.equal(engine.info.ownsCompaction, false);
    });

    it('creates with compactionTakeover enabled', () => {
      const engine = createEngine({ phases: { compactionTakeover: true } });
      assert.equal(engine.info.ownsCompaction, true);
    });

    it('has a version string', () => {
      const engine = createEngine();
      assert.ok(engine.info.version);
    });
  });

  describe('ingest()', () => {
    it('returns { ingested: false } (pass-through)', async () => {
      const engine = createEngine();
      const result = await engine.ingest({
        sessionId: 'test-session',
        message: makeUserMsg('Hello'),
      });
      assert.deepEqual(result, { ingested: false });
    });
  });

  describe('compact()', () => {
    it('returns a truthful non-compacting result', async () => {
      const engine = createEngine();
      const result = await engine.compact({
        sessionId: 'test-session',
        sessionFile: '/tmp/test.json',
      });
      assert.equal(result.ok, true);
      assert.equal(result.compacted, false);
      assert.match(result.reason ?? '', /not supported/i);
      assert.equal(result.result, undefined);
    });
  });

  describe('assemble()', () => {
    it('returns messages unchanged', async () => {
      const engine = createEngine();
      const messages = [
        makeUserMsg('Hello'),
        makeAssistantMsg('Hi there!'),
      ];
      const result = await engine.assemble({
        sessionId: 'test-session-1',
        messages,
      });
      assert.equal(result.messages, messages);
      assert.equal(result.estimatedTokens, 0);
    });

    it('handles empty messages', async () => {
      const engine = createEngine();
      const result = await engine.assemble({
        sessionId: 'test-empty',
        messages: [],
      });
      assert.deepEqual(result.messages, []);
      assert.equal(result.estimatedTokens, 0);
    });

    it('generates systemPromptAddition with entity matches', async () => {
      const engine = createEngine();
      const messages = [makeUserMsg('Tell me about PersonA and OpenClaw')];
      const result = await engine.assemble({
        sessionId: 'test-entities',
        messages,
      });
      assert.ok(result.systemPromptAddition, 'should have systemPromptAddition');
      assert.ok(result.systemPromptAddition!.includes('Passive Recall'));
      assert.ok(result.systemPromptAddition!.includes('PersonA'));
    });

    it('updates active entities across multiple calls without aging turns', async () => {
      const engine = createEngine();
      const sessionId = 'test-multi-turn';

      const result1 = await engine.assemble({
        sessionId,
        messages: [makeUserMsg('Talk to PersonA')],
      });
      assert.ok(result1.systemPromptAddition?.includes('PersonA'));
      assert.equal((engine as any).turnCounters.get(sessionId) ?? 0, 0);

      const result2 = await engine.assemble({
        sessionId,
        messages: [
          makeUserMsg('Talk to PersonA'),
          makeAssistantMsg('Sure!'),
          makeUserMsg('What about OpenClaw?'),
        ],
      });
      assert.ok(result2.systemPromptAddition?.includes('OpenClaw'));
      assert.ok(result2.systemPromptAddition?.includes('PersonA'));
      assert.equal(
        (engine as any).turnCounters.get(sessionId) ?? 0,
        0,
        'assemble should not advance completed-turn counters',
      );

      await engine.afterTurn!({
        sessionId,
        sessionFile: '/tmp/session.jsonl',
        messages: [
          makeUserMsg('Talk to PersonA'),
          makeAssistantMsg('Sure!'),
          makeUserMsg('What about OpenClaw?'),
          makeAssistantMsg('Both matter.'),
        ],
        prePromptMessageCount: 3,
      });
      assert.equal((engine as any).turnCounters.get(sessionId), 1);
    });

    it('injects learning nudges on the next assemble after a completed turn', async () => {
      const engine = createEngine({ nudgeTurnThreshold: 1 });
      const sessionId = 'test-nudge-cycle';
      const baseMessages = [makeUserMsg('Tell me about PersonA')];

      const firstAssemble = await engine.assemble({
        sessionId,
        messages: baseMessages,
        tokenBudget: 10000,
      });
      assert.ok(!(firstAssemble.systemPromptAddition ?? '').includes('Learning Nudge'));

      await engine.afterTurn!({
        sessionId,
        sessionFile: '/tmp/session.jsonl',
        messages: [...baseMessages, makeAssistantMsg('PersonA is great.')],
        prePromptMessageCount: 1,
      });

      const secondAssemble = await engine.assemble({
        sessionId,
        messages: [...baseMessages, makeAssistantMsg('PersonA is great.'), makeUserMsg('And now?')],
        tokenBudget: 10000,
      });
      assert.ok((secondAssemble.systemPromptAddition ?? '').includes('Learning Nudge'));

      const thirdAssemble = await engine.assemble({
        sessionId,
        messages: [...baseMessages, makeAssistantMsg('PersonA is great.'), makeUserMsg('And now?')],
        tokenBudget: 10000,
      });
      assert.ok(
        !(thirdAssemble.systemPromptAddition ?? '').includes('Learning Nudge'),
        'pending nudge should be one-shot once surfaced',
      );
    });

    it('handles messages with string content', async () => {
      const engine = createEngine();
      const result = await engine.assemble({
        sessionId: 'test-string-content',
        messages: [makeUserMsg('Hello PersonA')],
      });
      assert.ok(result.systemPromptAddition?.includes('PersonA'));
    });

    it('handles messages with array content blocks', async () => {
      const engine = createEngine();
      const result = await engine.assemble({
        sessionId: 'test-array-content',
        messages: [
          {
            role: 'assistant' as const,
            content: [
              { type: 'text' as const, text: 'Let me check on OpenClaw' },
            ],
          },
        ],
      });
      assert.ok(result.systemPromptAddition?.includes('OpenClaw'));
    });

    it('handles messages with mixed content blocks (skips non-text)', async () => {
      const engine = createEngine();
      const result = await engine.assemble({
        sessionId: 'test-mixed-content',
        messages: [
          {
            role: 'assistant' as const,
            content: [
              { type: 'text' as const, text: 'PersonA is great' },
              { type: 'tool_use' as const, id: 'x', name: 'test', input: {} },
            ],
          },
        ] as any,
      });
      assert.ok(result.systemPromptAddition?.includes('PersonA'));
    });

    it('scans only last N messages (not all)', async () => {
      const engine = createEngine();
      const messages = [
        makeUserMsg('PersonA said hello'),
        makeAssistantMsg('Got it'),
        makeUserMsg('Random stuff'),
        makeAssistantMsg('Sure'),
        makeUserMsg('More random'),
        makeAssistantMsg('OK'),
        makeUserMsg('Even more stuff'),
        makeAssistantMsg('Yep'),
      ];
      const result = await engine.assemble({
        sessionId: 'test-scan-window',
        messages,
      });
      assert.ok(!(result.systemPromptAddition ?? '').includes('PersonA'));
    });
  });

  describe('feature flag gating', () => {
    it('when corePort is false, no entity matching', async () => {
      const engine = createEngine({
        phases: { ...DEFAULT_CONFIG.phases, corePort: false },
      });
      const result = await engine.assemble({
        sessionId: 'test-disabled',
        messages: [makeUserMsg('Tell me about PersonA')],
      });
      if (result.systemPromptAddition) {
        assert.ok(!result.systemPromptAddition.includes('Passive Recall'));
      }
    });
  });

  describe('dispose()', () => {
    it('cleans up without error', async () => {
      const engine = createEngine();
      await engine.assemble({
        sessionId: 'test-dispose',
        messages: [makeUserMsg('Hello PersonA')],
      });
      await engine.dispose!();
    });

    it('clears session state', async () => {
      const engine = createEngine({ nudgeTurnThreshold: 1 });
      await engine.assemble({
        sessionId: 'test-dispose-clear',
        messages: [makeUserMsg('Hello PersonA')],
      });
      await engine.afterTurn!({
        sessionId: 'test-dispose-clear',
        sessionFile: '/tmp/test.jsonl',
        messages: [makeUserMsg('Hello PersonA'), makeAssistantMsg('Hi')],
        prePromptMessageCount: 1,
      });
      await engine.dispose!();
      assert.equal((engine as any).sessionEntities.size, 0);
      assert.equal((engine as any).turnCounters.size, 0);
      assert.equal((engine as any).pendingMemoryNudges.size, 0);
    });
  });

  describe('optional methods', () => {
    it('afterTurn is a no-op when no post-turn data matters', async () => {
      const engine = createEngine();
      await engine.afterTurn!({
        sessionId: 'test',
        sessionFile: '/tmp/test.json',
        messages: [],
        prePromptMessageCount: 0,
      });
    });

    it('prepareSubagentSpawn returns undefined because runtime does not call it', async () => {
      const engine = createEngine();
      const result = await engine.prepareSubagentSpawn!({
        parentSessionKey: 'parent',
        childSessionKey: 'child',
      });
      assert.equal(result, undefined);
    });

    it('onSubagentEnded is a no-op when there is no staged write', async () => {
      const engine = createEngine();
      await engine.onSubagentEnded!({
        childSessionKey: 'child',
        reason: 'completed',
      });
    });
  });

  describe('metrics logging', () => {
    it('logs assemble metrics', async () => {
      const metricsPath = path.join(tmpDir, 'test-metrics.jsonl');
      const engine = createEngine({ metricsPath });
      await engine.assemble({
        sessionId: 'test-metrics',
        messages: [makeUserMsg('Hello PersonA')],
      });
      await engine.dispose!();
      assert.ok(fs.existsSync(metricsPath), 'metrics file should exist');
      const content = fs.readFileSync(metricsPath, 'utf8');
      const lines = content.trim().split('\n');
      assert.ok(lines.length >= 1, 'should have at least one metric line');
      const metric = JSON.parse(lines[0]);
      assert.equal(metric.type, 'assemble');
      assert.equal(metric.sessionId, 'test-metrics');
      assert.ok(typeof metric.latencyMs === 'number');
    });
  });

  describe('sessionKey support', () => {
    it('assemble accepts sessionKey parameter', async () => {
      const engine = createEngine();
      const result = await engine.assemble({
        sessionId: 'test-session',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        messages: [makeUserMsg('Hello PersonA')],
      });
      assert.ok(result);
      assert.ok(result.systemPromptAddition?.includes('PersonA'));
    });

    it('ingest accepts sessionKey parameter', async () => {
      const engine = createEngine();
      const result = await engine.ingest({
        sessionId: 'test-session',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        message: makeUserMsg('Hello'),
      });
      assert.deepEqual(result, { ingested: false });
    });

    it('compact accepts sessionKey parameter', async () => {
      const engine = createEngine();
      const result = await engine.compact({
        sessionId: 'test-session',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        sessionFile: '/tmp/test.json',
      });
      assert.equal(result.ok, true);
      assert.equal(result.compacted, false);
    });

    it('afterTurn accepts sessionKey and runtimeContext', async () => {
      const engine = createEngine();
      await engine.afterTurn!({
        sessionId: 'test-session',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        sessionFile: '/tmp/test.json',
        messages: [makeUserMsg('Hi'), makeAssistantMsg('Hello')],
        prePromptMessageCount: 1,
        runtimeContext: { workspaceDir: '/tmp/test-workspace' },
      });
      // Should not throw
    });

    it('ingestBatch accepts sessionKey parameter', async () => {
      const engine = createEngine();
      const result = await (engine as any).ingestBatch({
        sessionId: 'test-session',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        messages: [makeUserMsg('Hello'), makeUserMsg('World')],
      });
      assert.deepEqual(result, { ingestedCount: 0 });
    });

    it('sessionKey used in metrics logging', async () => {
      const metricsPath = path.join(tmpDir, 'test-sk-metrics.jsonl');
      const engine = createEngine({ metricsPath });
      await engine.assemble({
        sessionId: 'test-sk-metrics',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        messages: [makeUserMsg('Hello PersonA')],
      });
      await engine.dispose!();
      const content = fs.readFileSync(metricsPath, 'utf8');
      const lines = content.trim().split('\n');
      const metric = JSON.parse(lines[0]);
      assert.equal(metric.sessionKey, 'agent:main:discord:channel:<YOUR_ID>');
    });

    it('entity state tracked separately when channelPartitioning enabled', async () => {
      const engine = createEngine({
        phases: { ...DEFAULT_CONFIG.phases, channelPartitioning: true },
      });

      // Session 1 in channel A mentions PersonA
      await engine.assemble({
        sessionId: 'shared-session',
        sessionKey: 'agent:main:discord:channel:AAA',
        messages: [makeUserMsg('Hello PersonA')],
      });
      await engine.afterTurn!({
        sessionId: 'shared-session',
        sessionKey: 'agent:main:discord:channel:AAA',
        sessionFile: '/tmp/test.json',
        messages: [makeUserMsg('Hello PersonA'), makeAssistantMsg('Hi')],
        prePromptMessageCount: 1,
      });

      // Session 2 in channel B should NOT have PersonA as active
      // (if channelPartitioning is working, entity state is per-sessionKey)
      const result = await engine.assemble({
        sessionId: 'shared-session',
        sessionKey: 'agent:main:discord:channel:BBB',
        messages: [makeUserMsg('What is the weather?')],
      });
      // The entity state for channel BBB should be empty since
      // PersonA was only mentioned in channel AAA
      // Weather query shouldn't trigger PersonA recall
      const addition = result.systemPromptAddition ?? '';
      // With channel partitioning, BBB session has no active entities from AAA
      assert.ok(!addition.includes('PersonA') || addition === '');
    });
  });

  describe('shadow compaction', () => {
    it('does not compact when fullCompaction is disabled (default)', async () => {
      const engine = createEngine();
      const result = await engine.compact({
        sessionId: 'test-shadow-off',
        sessionFile: '/tmp/test.json',
        tokenBudget: 100000,
        currentTokenCount: 80000,
      });
      assert.equal(result.ok, true);
      assert.equal(result.compacted, false);
    });

    it('logs shadow compaction analysis when fullCompaction enabled', async () => {
      const metricsPath = path.join(tmpDir, 'test-shadow-metrics.jsonl');
      // Create a fake session file
      const sessionFile = path.join(tmpDir, 'shadow-test-session.jsonl');
      fs.writeFileSync(sessionFile, '{"role":"user","content":"hello"}\n{"role":"assistant","content":"hi"}\n');

      const engine = createEngine({
        metricsPath,
        phases: { ...DEFAULT_CONFIG.phases, fullCompaction: true },
      });

      const result = await engine.compact({
        sessionId: 'test-shadow',
        sessionFile,
        tokenBudget: 100000,
        currentTokenCount: 80000,
      });

      // Must NOT actually compact
      assert.equal(result.ok, true);
      assert.equal(result.compacted, false);

      await engine.dispose!();

      // Check metrics were logged
      const content = fs.readFileSync(metricsPath, 'utf8');
      const lines = content.trim().split('\n');
      const shadowMetric = lines.find(l => {
        const parsed = JSON.parse(l);
        return parsed.event === 'shadow_compaction';
      });
      assert.ok(shadowMetric, 'should have logged a shadow_compaction metric');

      const parsed = JSON.parse(shadowMetric!);
      assert.equal(parsed.details.mode, 'shadow');
      assert.equal(parsed.details.messageCount, 2);
      assert.ok(parsed.details.transcriptSizeBytes > 0);
    });

    it('shadow compaction never returns compacted: true', async () => {
      const sessionFile = path.join(tmpDir, 'shadow-safety-session.jsonl');
      fs.writeFileSync(sessionFile, '{"role":"user","content":"test"}\n'.repeat(100));

      const engine = createEngine({
        phases: { ...DEFAULT_CONFIG.phases, fullCompaction: true },
      });

      const result = await engine.compact({
        sessionId: 'test-shadow-safety',
        sessionFile,
        tokenBudget: 1000,
        currentTokenCount: 900,
        force: true,
      });

      assert.equal(result.compacted, false, 'shadow mode must NEVER actually compact');
    });

    it('shadow compaction handles missing session file gracefully', async () => {
      const engine = createEngine({
        phases: { ...DEFAULT_CONFIG.phases, fullCompaction: true },
      });

      const result = await engine.compact({
        sessionId: 'test-shadow-missing',
        sessionFile: '/tmp/nonexistent-session-file.jsonl',
        tokenBudget: 100000,
      });

      assert.equal(result.ok, true);
      assert.equal(result.compacted, false);
      // Should not throw even when session file is missing
    });
  });
});
