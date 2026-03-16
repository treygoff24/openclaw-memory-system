import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LumenContextEngine } from '../src/engine.js';
import { DEFAULT_CONFIG, type LumenContextConfig } from '../src/config.js';
import type { EntityIndex } from '../src/recall/entity-lookup.js';

const TEST_INDEX: EntityIndex = {
  entities: {
    alex: ['memory/knowledge/people/alex.md'],
    openclaw: ['memory/projects/openclaw.md'],
    arcadia: ['memory/knowledge/entities/arcadia.md'],
  },
  entityDisplayNames: {
    alex: 'PersonA',
    openclaw: 'OpenClaw',
    arcadia: 'Arcadia',
  },
  tags: {},
  summaries: {
    'memory/knowledge/people/alex.md': 'PersonA Smith runs engineering and architecture work.',
    'memory/projects/openclaw.md': 'OpenClaw is the local agent platform and runtime.',
    'memory/knowledge/entities/arcadia.md': 'Arcadia is the charter city project in Eastland.',
  },
  priorities: {
    'memory/knowledge/people/alex.md': 'high',
    'memory/projects/openclaw.md': 'high',
    'memory/knowledge/entities/arcadia.md': 'high',
  },
  related: {},
  buildTime: '2026-03-08',
  fileCount: 3,
};

function makeUserMsg(text: string): { role: 'user'; content: string } {
  return { role: 'user', content: text };
}

function makeAssistantMsg(
  text: string,
): { role: 'assistant'; content: { type: 'text'; text: string }[] } {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
  };
}

function makeWorkspace(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, 'memory', 'knowledge', 'people'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'memory', 'knowledge', 'entities'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'memory', 'projects'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'memory', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'memory', 'entity-index.json'),
    JSON.stringify(TEST_INDEX),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'memory', 'agents', 'codex.md'),
    [
      '---',
      'tags: [agent]',
      'entities: [codex]',
      'related: []',
      'updated: 2026-03-08',
      '---',
      '# Codex',
      'You are careful and concise.',
      '',
    ].join('\n'),
    'utf8',
  );
  return dir;
}

function makeConfig(
  workspaceDir: string,
  overrides: Partial<LumenContextConfig> = {},
): LumenContextConfig {
  return {
    ...DEFAULT_CONFIG,
    phases: { ...DEFAULT_CONFIG.phases, ...(overrides.phases ?? {}) },
    entityIndexPath: 'memory/entity-index.json',
    psmDir: 'memory/agents',
    metricsPath: 'memory/learning/context-engine-metrics.jsonl',
    relevanceLogPath: 'memory/learning/relevance-log.jsonl',
    ...overrides,
    phases: { ...DEFAULT_CONFIG.phases, ...(overrides.phases ?? {}) },
  };
}

function longPressureText(base: string, repeats = 2600): string {
  return `${base} ${'context '.repeat(repeats)}`;
}

describe('LumenContextEngine integration', () => {
  const tempDirs: string[] = [];

  before(() => {
    // no-op, explicit temp tracking per test
  });

  after(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wires runtime-faithful lifecycle across turns, salvage reset, and safe writeback', async () => {
    const workspaceDir = makeWorkspace('lumen-context-integration-');
    tempDirs.push(workspaceDir);

    const engine = new LumenContextEngine(
      makeConfig(workspaceDir, {
        salvageThreshold: 0.5,
        nudgeTurnThreshold: 2,
      }),
      workspaceDir,
    );

    const sessionA = 'session-a';
    const sessionB = 'session-b';

    const turn1Messages = [makeUserMsg('Tell me about PersonA and OpenClaw.')];
    const turn1 = await engine.assemble({
      sessionId: sessionA,
      messages: turn1Messages,
      tokenBudget: 400,
    });
    assert.match(turn1.systemPromptAddition ?? '', /PersonA/);
    assert.match(turn1.systemPromptAddition ?? '', /OpenClaw/);

    await engine.afterTurn?.({
      sessionId: sessionA,
      sessionFile: path.join(workspaceDir, 'session-a.jsonl'),
      messages: [
        ...turn1Messages,
        makeAssistantMsg('PersonA uses OpenClaw, and Foundation for Innovation keeps coming up.'),
      ],
      prePromptMessageCount: turn1Messages.length,
    });

    const turn2Messages = [
      ...turn1Messages,
      makeAssistantMsg('PersonA uses OpenClaw, and Foundation for Innovation keeps coming up.'),
      makeUserMsg(longPressureText('Now connect PersonA, OpenClaw, and arcadia.')),
    ];
    const turn2 = await engine.assemble({
      sessionId: sessionA,
      messages: turn2Messages,
      tokenBudget: 10000,
    });
    const turn2Prompt = turn2.systemPromptAddition ?? '';
    assert.match(turn2Prompt, /PersonA/);
    assert.match(turn2Prompt, /OpenClaw/);
    assert.match(turn2Prompt, /Arcadia/);
    assert.match(turn2Prompt, /Before context compression/);

    const turn3 = await engine.assemble({
      sessionId: sessionA,
      messages: turn2Messages,
      tokenBudget: 10000,
    });
    assert.ok(
      !(turn3.systemPromptAddition ?? '').includes('Before context compression'),
      'salvage should only fire once per compaction cycle until compact() is called',
    );

    await engine.afterTurn?.({
      sessionId: sessionA,
      sessionFile: path.join(workspaceDir, 'session-a.jsonl'),
      messages: [
        ...turn2Messages,
        makeAssistantMsg('PersonA built OpenClaw for work around Arcadia. Foundation for Innovation is related too.'),
      ],
      prePromptMessageCount: turn2Messages.length,
    });

    await engine.afterTurn?.({
      sessionId: sessionB,
      sessionFile: path.join(workspaceDir, 'session-b.jsonl'),
      messages: [
        makeUserMsg('Anything else?'),
        makeAssistantMsg('Foundation for Innovation is now showing up in a second session.'),
      ],
      prePromptMessageCount: 1,
    });

    const relevanceLogPath = path.join(workspaceDir, 'memory', 'learning', 'relevance-log.jsonl');
    assert.ok(fs.existsSync(relevanceLogPath), 'relevance log should be written after afterTurn');
    const relevanceLog = fs.readFileSync(relevanceLogPath, 'utf8');
    assert.match(relevanceLog, /"action":"surfaced"/);
    assert.match(relevanceLog, /"action":"referenced"/);

    const discoveryStagingPath = path.join(
      workspaceDir,
      'memory',
      'learning',
      'entity-discovery-staging.jsonl',
    );
    assert.ok(fs.existsSync(discoveryStagingPath), 'entity discovery staging should be written');
    const discoveryLog = fs.readFileSync(discoveryStagingPath, 'utf8');
    assert.match(discoveryLog, /Foundation for Innovation/);

    const discoveryLinesBefore = discoveryLog.trim().split('\n').filter(Boolean).length;
    await engine.afterTurn?.({
      sessionId: sessionB,
      sessionFile: path.join(workspaceDir, 'session-b.jsonl'),
      messages: [
        makeUserMsg('Anything else?'),
        makeAssistantMsg('Foundation for Innovation is now showing up in a second session again.'),
      ],
      prePromptMessageCount: 1,
    });
    const discoveryLinesAfter = fs
      .readFileSync(discoveryStagingPath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean).length;
    assert.equal(
      discoveryLinesAfter,
      discoveryLinesBefore,
      'qualified entities should not be appended to staging on every later flush',
    );

    const compactResult = await engine.compact({
      sessionId: sessionA,
      sessionFile: path.join(workspaceDir, 'session-a.jsonl'),
      currentTokenCount: 8500,
    });
    assert.equal(compactResult.ok, true);
    assert.equal(compactResult.compacted, false);
    assert.match(compactResult.reason ?? '', /not supported/i);
    assert.equal(compactResult.result, undefined);

    // compact() should NOT reset salvage state (it didn't actually compact).
    // Salvage resets via afterTurn() when autoCompactionSummary is provided.
    // So the next assemble should NOT re-fire the salvage prompt.
    const turn4 = await engine.assemble({
      sessionId: sessionA,
      messages: turn2Messages,
      tokenBudget: 10000,
    });
    assert.ok(
      !(turn4.systemPromptAddition ?? '').includes('Before context compression'),
      'compact() without real compaction should not reset salvage, so salvage should NOT re-fire',
    );

    // Simulate the runtime's afterTurn call with autoCompactionSummary (real compaction happened)
    await engine.afterTurn!({
      sessionId: sessionA,
      sessionFile: path.join(workspaceDir, 'session-a.jsonl'),
      messages: turn2Messages,
      prePromptMessageCount: turn2Messages.length - 1,
      autoCompactionSummary: 'Compacted 50 messages down to 10',
    });

    // NOW salvage should be able to fire again on the next assemble at high usage
    const turn4b = await engine.assemble({
      sessionId: sessionA,
      messages: turn2Messages,
      tokenBudget: 10000,
    });
    assert.match(
      turn4b.systemPromptAddition ?? '',
      /Before context compression/,
      'afterTurn with autoCompactionSummary should reset salvage, allowing it to fire again',
    );

    const childCompleted = 'agent:codex:subagent:child-completed';
    const stagingDir = path.join(workspaceDir, 'memory', 'agents', 'staging');
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(
      path.join(stagingDir, `codex-${childCompleted}.md`),
      [
        '---',
        'tags: [agent, updated]',
        'entities: [codex]',
        'related: []',
        'updated: 2026-03-08',
        '---',
        '# Codex',
        'You are careful, concise, and now track ContextEngine integration work.',
        '',
      ].join('\n'),
      'utf8',
    );

    await engine.onSubagentEnded?.({
      childSessionKey: childCompleted,
      reason: 'completed',
    });

    const committedPsmPath = path.join(workspaceDir, 'memory', 'agents', 'codex.md');
    const committedPsm = fs.readFileSync(committedPsmPath, 'utf8');
    assert.match(committedPsm, /ContextEngine integration work/);

    for (const unsafeReason of ['deleted', 'swept', 'released'] as const) {
      const childUnsafe = `agent:codex:subagent:child-${unsafeReason}`;
      fs.writeFileSync(
        path.join(stagingDir, `codex-${childUnsafe}.md`),
        [
          '---',
          'tags: [agent, unsafe]',
          'entities: [codex]',
          'related: []',
          'updated: 2026-03-08',
          '---',
          '# Codex',
          `This ${unsafeReason} write should never be committed.`,
          '',
        ].join('\n'),
        'utf8',
      );

      await engine.onSubagentEnded?.({
        childSessionKey: childUnsafe,
        reason: unsafeReason,
      });
    }

    const afterUnsafePsm = fs.readFileSync(committedPsmPath, 'utf8');
    assert.equal(afterUnsafePsm, committedPsm, 'unsafe end reasons must not commit staged writes');

    const rejectedLog = fs.readFileSync(path.join(stagingDir, 'rejected.jsonl'), 'utf8');
    assert.match(rejectedLog, /unsafe writeback reason: deleted/);
    assert.match(rejectedLog, /unsafe writeback reason: swept/);
    assert.match(rejectedLog, /unsafe writeback reason: released/);

    await engine.dispose?.();
    assert.equal((engine as any).sessionEntities.size, 0);
    assert.equal((engine as any).turnCounters.size, 0);
    assert.equal((engine as any).sessionLastSeen.size, 0);
    assert.equal((engine as any).surfacedEntityIds.size, 0);
    assert.equal((engine as any).pendingMemoryNudges.size, 0);
  });

  it('gates each optional phase behind feature flags', async () => {
    const workspaceDir = makeWorkspace('lumen-context-gating-');
    tempDirs.push(workspaceDir);

    const allOffEngine = new LumenContextEngine(
      makeConfig(workspaceDir, {
        salvageThreshold: 0.5,
        nudgeTurnThreshold: 1,
        phases: {
          ...DEFAULT_CONFIG.phases,
          smartCompaction: false,
          subagentIntelligence: false,
          turnLearning: false,
        },
      }),
      workspaceDir,
    );

    const pressuredMessages = [
      makeUserMsg(longPressureText('PersonA OpenClaw arcadia all matter here.')),
    ];
    const offResult = await allOffEngine.assemble({
      sessionId: 'flags-off',
      messages: pressuredMessages,
      tokenBudget: 10000,
    });
    assert.ok(
      !(offResult.systemPromptAddition ?? '').includes('Before context compression'),
      'smartCompaction=false should suppress salvage prompt',
    );
    assert.ok(
      !(offResult.systemPromptAddition ?? '').includes('Learning Nudge'),
      'turnLearning=false should suppress learning nudge',
    );

    await allOffEngine.afterTurn?.({
      sessionId: 'flags-off',
      sessionFile: path.join(workspaceDir, 'flags-off.jsonl'),
      messages: [
        ...pressuredMessages,
        makeAssistantMsg('Foundation for Innovation appears, but learning is disabled.'),
      ],
      prePromptMessageCount: pressuredMessages.length,
    });

    assert.equal(
      fs.existsSync(path.join(workspaceDir, 'memory', 'learning', 'relevance-log.jsonl')),
      false,
      'turnLearning=false should skip relevance logging',
    );
    assert.equal(
      fs.existsSync(path.join(workspaceDir, 'memory', 'learning', 'entity-discovery-staging.jsonl')),
      false,
      'turnLearning=false should skip entity discovery staging',
    );

    const compactOff = await allOffEngine.compact({
      sessionId: 'flags-off',
      sessionFile: path.join(workspaceDir, 'flags-off.jsonl'),
      currentTokenCount: 8500,
    });
    assert.equal(compactOff.compacted, false, 'smartCompaction=false should disable recovery compaction');

    const spawnOff = await allOffEngine.prepareSubagentSpawn?.({
      parentSessionKey: 'flags-off',
      childSessionKey: 'agent:codex:subagent:child-off',
    });
    assert.equal(spawnOff, undefined, 'subagentIntelligence=false should disable subagent prep');

    await allOffEngine.dispose?.();

    const dynamicOn = new LumenContextEngine(
      makeConfig(workspaceDir, {
        phases: {
          ...DEFAULT_CONFIG.phases,
          smartCompaction: false,
          turnLearning: false,
        },
      }),
      workspaceDir,
    );
    const dynamicOff = new LumenContextEngine(
      makeConfig(workspaceDir, {
        phases: {
          ...DEFAULT_CONFIG.phases,
          dynamicAssembly: false,
          smartCompaction: false,
          turnLearning: false,
        },
      }),
      workspaceDir,
    );

    const budgetTightMessages = [
      makeUserMsg(`${'PersonA OpenClaw '.repeat(12)}${'x'.repeat(650)}`),
    ];
    const onResult = await dynamicOn.assemble({
      sessionId: 'dynamic-on',
      messages: budgetTightMessages,
      tokenBudget: 200,
    });
    const offDynamicResult = await dynamicOff.assemble({
      sessionId: 'dynamic-off',
      messages: budgetTightMessages,
      tokenBudget: 200,
    });

    const onPrompt = onResult.systemPromptAddition ?? '';
    const offPrompt = offDynamicResult.systemPromptAddition ?? '';
    assert.match(offPrompt, /PersonA/);
    assert.match(offPrompt, /OpenClaw/);
    assert.ok(
      !(/PersonA/.test(onPrompt) && /OpenClaw/.test(onPrompt)),
      'dynamicAssembly=true should trim entity recall under token pressure',
    );

    await dynamicOn.dispose?.();
    await dynamicOff.dispose?.();
  });
});
