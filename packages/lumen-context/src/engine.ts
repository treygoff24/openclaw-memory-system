/**
 * engine.ts
 *
 * Core LumenContextEngine — implements the ContextEngine interface from the plugin SDK.
 * Waves A–H: entity tracking, dynamic assembly, truthful runtime-aligned compaction,
 * and safe subagent writeback.
 */

import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

import type {
  ContextEngine,
  ContextEngineInfo,
  AssembleResult,
  CompactResult,
  IngestResult,
  SubagentSpawnPreparation,
  SubagentEndReason,
} from 'openclaw/plugin-sdk';

import type { LumenContextConfig } from './config.js';
import { isPhaseEnabled } from './config.js';
import { ActiveEntitiesSet } from './recall/active-entities.js';
import { lookupEntities } from './recall/entity-lookup.js';
import type { EntityIndex, RecallResult } from './recall/entity-lookup.js';
import { EntityIndexLoader } from './recall/entity-index.js';
import { RecencyContextCache } from './recall/recency.js';
import { MetricsLogger } from './metrics.js';
import { SalvageManager } from './compaction/salvage.js';
import {
  computeEntityBudget,
  detectTopicShift,
  selectEntities,
} from './recall/dynamic-assembly.js';
import { extractAgentId } from './subagent/subagent-context.js';
import {
  commitStagedWrite,
  hasStagedWrite,
  logRejection,
  type WritebackConfig,
} from './subagent/subagent-writeback.js';
import { EntityDiscoveryManager } from './learning/entity-discovery.js';
import { RelevanceFeedbackTracker } from './learning/relevance-feedback.js';
import { LearningNudgeManager } from './learning/learning-nudge.js';
import { runCompaction } from './compaction/compaction-orchestrator.js';
import type { CompactionOrchestratorResult } from './compaction/compaction-orchestrator.js';

// ── Constants ──────────────────────────────────────────────────────────────

/** Number of trailing messages to scan for entity mentions each turn. */
const SCAN_LAST_N = 5;

/** Max entity results per assemble call. */
const MAX_ENTITY_RESULTS = 15;

/** Max token budget for entity lookup results before dynamic scaling. */
const MAX_ENTITY_TOKEN_BUDGET = 2000;

/** Max token budget for recency context. */
const MAX_RECENCY_TOKEN_BUDGET = 500;

/** Derived staging file name for entity discovery. */
const ENTITY_DISCOVERY_STAGING_FILE = 'entity-discovery-staging.jsonl';

/** Static writeback guardrail until promoted to config. */
const SUBAGENT_WRITEBACK_MAX_DELTA_BYTES = 2048;

const SAFE_SUBAGENT_WRITEBACK_REASONS: ReadonlySet<SubagentEndReason> = new Set([
  'completed',
]);

// ── Message content extraction ─────────────────────────────────────────────

type ContentBlock = { type: string; text?: string };

type MessageLike = {
  role?: string;
  content?: string | ContentBlock[] | unknown;
};

/**
 * Extract text from a single message's content.
 * Handles both `string` content and `ContentBlock[]` content.
 */
function extractTextFromContent(
  content: string | ContentBlock[] | unknown,
): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (
      block !== null &&
      typeof block === 'object' &&
      'type' in block &&
      block.type === 'text' &&
      'text' in block &&
      typeof block.text === 'string'
    ) {
      parts.push(block.text);
    }
  }
  return parts.join(' ');
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

function buildBoundaryRegex(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startsWithWord = /^\w/.test(term);
  const endsWithWord = /\w$/.test(term);
  const prefix = startsWithWord ? '\\b' : '(?<=\\s|^)';
  const suffix = endsWithWord ? '\\b' : '(?=\\s|$)';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'i');
}

// ── Engine ─────────────────────────────────────────────────────────────────

export class LumenContextEngine implements ContextEngine {
  readonly info: ContextEngineInfo;

  private config: LumenContextConfig;
  private indexLoader: EntityIndexLoader;
  private metrics: MetricsLogger;
  private workspaceDir: string;
  private salvageManager: SalvageManager;
  private discoveryManager: EntityDiscoveryManager;
  private relevanceTracker: RelevanceFeedbackTracker;
  private nudgeManager: LearningNudgeManager;
  private writebackConfig: WritebackConfig;
  private recencyCache: RecencyContextCache;

  // Per-session state
  private sessionEntities: Map<string, ActiveEntitiesSet> = new Map();
  /** Completed turns only. assemble() uses completedTurns + 1 as the preview turn. */
  private turnCounters: Map<string, number> = new Map();
  private sessionLastSeen: Map<string, number> = new Map();
  private surfacedEntityIds: Map<string, string[]> = new Map();
  private pendingMemoryNudges: Map<string, string> = new Map();

  /** Max tracked sessions before eviction sweep */
  private static readonly MAX_SESSIONS = 500;
  /** Sessions idle longer than this (ms) are evicted */
  private static readonly SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

  constructor(config: LumenContextConfig, workspaceDir: string) {
    this.config = config;
    this.workspaceDir = workspaceDir;

    // Set info dynamically based on config
    this.info = {
      id: 'lumen-context',
      name: 'ContextEngine Context Engine',
      version: '1.1.0',
      ownsCompaction: isPhaseEnabled(config, 'compactionTakeover'),
    };

    const indexAbsPath = this.resolveWorkspacePath(config.entityIndexPath);
    this.indexLoader = new EntityIndexLoader(indexAbsPath);
    this.indexLoader.startWatcher();

    const metricsAbsPath = this.resolveWorkspacePath(config.metricsPath);
    this.metrics = new MetricsLogger(metricsAbsPath);

    this.salvageManager = new SalvageManager();
    this.recencyCache = new RecencyContextCache(this.workspaceDir);

    const relevanceLogAbsPath = this.resolveWorkspacePath(config.relevanceLogPath);
    const discoveryStagingPath = path.join(
      path.dirname(relevanceLogAbsPath),
      ENTITY_DISCOVERY_STAGING_FILE,
    );
    this.discoveryManager = new EntityDiscoveryManager(discoveryStagingPath);
    this.relevanceTracker = new RelevanceFeedbackTracker(relevanceLogAbsPath);
    this.nudgeManager = new LearningNudgeManager();

    const psmDirAbsPath = this.resolveWorkspacePath(config.psmDir);
    this.writebackConfig = {
      psmDir: psmDirAbsPath,
      stagingDir: path.join(psmDirAbsPath, 'staging'),
      snapshotDir: path.join(psmDirAbsPath, 'snapshots'),
      maxDeltaBytes: SUBAGENT_WRITEBACK_MAX_DELTA_BYTES,
    };

    void this.recencyCache.refresh().catch((err) => {
      console.warn('[LumenContextEngine] Initial recency refresh failed:', err);
    });
  }

  // ── ContextEngine interface ──────────────────────────────────────────────

  async ingest(_params: {
    sessionId: string;
    sessionKey?: string;
    message: unknown;
    isHeartbeat?: boolean;
  }): Promise<IngestResult> {
    return { ingested: false };
  }

  async ingestBatch(_params: {
    sessionId: string;
    sessionKey?: string;
    messages: unknown[];
    isHeartbeat?: boolean;
  }): Promise<{ ingestedCount: number }> {
    // Simple pass-through — we don't currently process individual messages
    return { ingestedCount: 0 };
  }

  async assemble(params: {
    sessionId: string;
    sessionKey?: string;
    messages: unknown[];
    tokenBudget?: number;
  }): Promise<AssembleResult> {
    const start = performance.now();
    const { sessionId, sessionKey, messages } = params;

    // Determine effective session key for state management
    const effectiveSessionKey = this.resolveSessionKey(params);

    if (!isPhaseEnabled(this.config, 'corePort')) {
      return {
        messages: messages as AssembleResult['messages'],
        estimatedTokens: 0,
      };
    }

    // Use effectiveSessionKey only when channelPartitioning is enabled
    const stateKey = isPhaseEnabled(this.config, 'channelPartitioning')
      ? effectiveSessionKey
      : sessionId;

    this.sessionLastSeen.set(stateKey, Date.now());
    const activeEntities = this.getSessionEntities(stateKey);
    const currentTurn = this.getAssembleTurn(stateKey);

    const previousActiveEntityIds = new Set(
      activeEntities
        .getActive(Math.max(0, currentTurn - 1))
        .map((entity) => entity.entityId),
    );

    const mentionedEntities = this.extractEntitiesFromMessages(messages, SCAN_LAST_N);
    for (const entityId of mentionedEntities) {
      activeEntities.mention(entityId, currentTurn);
    }
    activeEntities.prune(currentTurn);

    const activeList = activeEntities.getActive(currentTurn);
    const activeWeights = new Map(activeList.map((entity) => [entity.entityId, entity.weight]));
    const currentMentionedEntityIds = new Set(mentionedEntities);

    const topicShift =
      isPhaseEnabled(this.config, 'dynamicAssembly') && currentMentionedEntityIds.size > 0
        ? detectTopicShift({
            previousEntityIds: previousActiveEntityIds,
            currentEntityIds: currentMentionedEntityIds,
          })
        : false;

    const lookupEntityIds = topicShift && currentMentionedEntityIds.size > 0
      ? Array.from(currentMentionedEntityIds)
      : activeList.map((entity) => entity.entityId);
    const lookupQuery = lookupEntityIds.join(' ');

    const callerBudget = params.tokenBudget;
    const currentTokenCount = this.estimateMessageTokenCount(messages);

    let entityBudget = MAX_ENTITY_TOKEN_BUDGET;
    if (typeof callerBudget === 'number' && Number.isFinite(callerBudget)) {
      entityBudget = Math.min(
        MAX_ENTITY_TOKEN_BUDGET,
        Math.max(0, Math.floor(callerBudget * 0.6)),
      );
      if (isPhaseEnabled(this.config, 'dynamicAssembly')) {
        entityBudget = computeEntityBudget({
          tokenBudget: callerBudget,
          currentTokenCount,
          maxEntityBudget: entityBudget,
        });
      }
    }

    const recencyBudget = typeof callerBudget === 'number' && Number.isFinite(callerBudget)
      ? Math.min(MAX_RECENCY_TOKEN_BUDGET, Math.max(0, Math.floor(callerBudget * 0.2)))
      : MAX_RECENCY_TOKEN_BUDGET;

    const index = this.indexLoader.getIndex();
    const matchers = this.indexLoader.getMatchers();

    let entityResults: RecallResult[] = [];
    if (lookupQuery && entityBudget > 0 && index && matchers.size > 0) {
      entityResults = await lookupEntities({
        message: lookupQuery,
        index,
        matchers,
        maxResults: MAX_ENTITY_RESULTS,
        tokenBudget: entityBudget,
      });
    }

    if (isPhaseEnabled(this.config, 'dynamicAssembly') && entityResults.length > 0) {
      entityResults = selectEntities({
        entityResults,
        activeWeights,
        budget: entityBudget,
      });
    }

    const recencyResult = recencyBudget > 0
      ? this.recencyCache.getContext({ tokenBudget: recencyBudget })
      : null;

    const systemSections: string[] = [];
    if (entityResults.length > 0) {
      const entityLines = entityResults.map((result) => result.text).join('\n');
      systemSections.push(`## Passive Recall\n${entityLines}`);
    }
    if (recencyResult) {
      systemSections.push(`## Recent Context\n${recencyResult.text}`);
    }

    if (
      isPhaseEnabled(this.config, 'smartCompaction') &&
      typeof callerBudget === 'number' &&
      Number.isFinite(callerBudget) &&
      this.salvageManager.shouldFireSalvage({
        sessionId: sessionId,
        currentTokenCount,
        tokenBudget: callerBudget,
        salvageThreshold: this.config.salvageThreshold,
      })
    ) {
      this.salvageManager.markFired(stateKey);
      systemSections.push(this.salvageManager.buildSalvagePrompt());
      this.metrics.log({
        type: 'compaction',
        timestamp: new Date().toISOString(),
        sessionId: sessionId,
        sessionKey: sessionKey,
        event: 'salvage_fired',
        details: { currentTokenCount, tokenBudget: callerBudget },
      });
    }

    const surfacedEntityIds = this.collectSurfacedEntityIds(entityResults, index);
    this.surfacedEntityIds.set(stateKey, surfacedEntityIds);

    if (isPhaseEnabled(this.config, 'turnLearning')) {
      const pendingMemoryNudge = this.pendingMemoryNudges.get(stateKey);
      if (pendingMemoryNudge) {
        systemSections.push(`## Learning Nudge\n${pendingMemoryNudge}`);
        this.pendingMemoryNudges.delete(stateKey);
        this.metrics.log({
          type: 'nudge',
          timestamp: new Date().toISOString(),
          sessionId: sessionId,
          sessionKey: sessionKey,
          nudgeType: 'memory_write',
          turnsSinceLastAction: this.config.nudgeTurnThreshold,
        });
      }

      if (surfacedEntityIds.length > 0) {
        this.relevanceTracker.recordSurfaced(surfacedEntityIds);
      }
    }

    const systemPromptAddition = systemSections.join('\n\n');
    const additionTokens = systemPromptAddition
      ? estimateTokens(systemPromptAddition)
      : 0;

    const latencyMs = performance.now() - start;
    this.metrics.log({
      type: 'assemble',
      timestamp: new Date().toISOString(),
      sessionId: sessionId,
      sessionKey: sessionKey,
      latencyMs: Math.round(latencyMs * 100) / 100,
      entityCount: entityResults.length,
      tokenCount: additionTokens,
    });

    return {
      messages: messages as AssembleResult['messages'],
      estimatedTokens: additionTokens,
      systemPromptAddition: systemPromptAddition || undefined,
    };
  }

  async afterTurn(params: {
    sessionId: string;
    sessionKey?: string;
    sessionFile: string;
    messages: unknown[];
    prePromptMessageCount: number;
    autoCompactionSummary?: string;
    isHeartbeat?: boolean;
    tokenBudget?: number;
    runtimeContext?: Record<string, unknown>;
    legacyCompactionParams?: Record<string, unknown>;
  }): Promise<void> {
    const { sessionId, sessionKey } = params;

    // Determine effective session key for state management
    const effectiveSessionKey = this.resolveSessionKey(params);
    const stateKey = isPhaseEnabled(this.config, 'channelPartitioning')
      ? effectiveSessionKey
      : sessionId;

    // Extract useful fields from runtimeContext if present
    if (params.runtimeContext) {
      const rtWorkspace = params.runtimeContext.workspaceDir;
      if (typeof rtWorkspace === 'string' && rtWorkspace.trim()) {
        // Could be used for dynamic workspace resolution in future
      }
    }

    this.sessionLastSeen.set(stateKey, Date.now());
    this.advanceCompletedTurn(stateKey);

    if (isPhaseEnabled(this.config, 'turnLearning')) {
      const postTurnMessages = params.messages.slice(params.prePromptMessageCount);
      const assistantText = this.extractAssistantText(postTurnMessages);
      const index = this.indexLoader.getIndex();
      const knownEntities = this.buildKnownEntitySet(index);

      if (assistantText) {
        this.discoveryManager.scanForNewEntities({
          text: assistantText,
          sessionId: sessionId,
          knownEntities,
          isToolOutput: false,
        });

        const surfacedEntityIds = this.surfacedEntityIds.get(stateKey) ?? [];
        const referencedEntityIds = surfacedEntityIds.filter((entityId) =>
          this.textReferencesEntity(assistantText, entityId, index)
        );
        if (referencedEntityIds.length > 0) {
          this.relevanceTracker.recordReferenced(referencedEntityIds);
        }
      }

      const nudge = this.nudgeManager.recordTurn({
        sessionId: sessionId,
        turnThreshold: this.config.nudgeTurnThreshold,
      });
      if (nudge) {
        this.pendingMemoryNudges.set(stateKey, nudge);
      }

      this.discoveryManager.flushToStaging();
      this.relevanceTracker.flushLog();
    }

    if (
      isPhaseEnabled(this.config, 'smartCompaction') &&
      typeof params.autoCompactionSummary === 'string' &&
      params.autoCompactionSummary.trim().length > 0
    ) {
      this.salvageManager.resetAfterCompaction(stateKey);
    }

        // Persist entity state to disk so it survives restarts
    this.persistEntityState(stateKey);

    try {
      await this.recencyCache.refresh();
    } catch (err) {
      console.warn('[LumenContextEngine] Recency cache refresh failed:', err);
    }

    if (this.sessionEntities.size > LumenContextEngine.MAX_SESSIONS) {
      this.sweepStaleSessions();
    }
  }

  async compact(params: {
    sessionId: string;
    sessionKey?: string;
    sessionFile: string;
    tokenBudget?: number;
    force?: boolean;
    currentTokenCount?: number;
    compactionTarget?: 'budget' | 'threshold';
    customInstructions?: string;
    runtimeContext?: Record<string, unknown>;
    legacyParams?: Record<string, unknown>;
  }): Promise<CompactResult> {
    const { sessionId, sessionKey, sessionFile, tokenBudget, currentTokenCount } = params;

    if (!isPhaseEnabled(this.config, 'smartCompaction')) {
      return { ok: true, compacted: false };
    }

    // When compactionTakeover is active, fullCompaction (shadow) is implicitly superseded
    if (!isPhaseEnabled(this.config, 'compactionTakeover')) {
      // Existing shadow compaction behavior...
      // (keep all existing code for fullCompaction shadow analysis)

      // Determine effective session key for state management
      const effectiveSessionKey = this.resolveSessionKey(params);
      const stateKey = isPhaseEnabled(this.config, 'channelPartitioning')
        ? effectiveSessionKey
        : sessionId;

      // Shadow-mode compaction: analyze but don't actually compact
      if (isPhaseEnabled(this.config, 'fullCompaction')) {
        const shadowResult = await this.runShadowCompaction({
          stateKey,
          sessionFile,
          tokenBudget,
          currentTokenCount,
        });
        this.metrics.log({
          type: 'compaction',
          timestamp: new Date().toISOString(),
          sessionId: sessionId,
          sessionKey: sessionKey,
          event: 'shadow_compaction',
          details: shadowResult,
        });
      }
    } else {
      // NEW: Full compaction takeover path (Task A.7)
      // Extract config values
      const compactionConfig = this.config.compaction;

      // Run the full compaction pipeline
      // Build a synthetic runtimeContext from what we know (Fix 2)
      const syntheticContext: Record<string, unknown> = {
        ...((params.runtimeContext ?? {}) as Record<string, unknown>),
        // Ensure critical fields exist even if runtimeContext is empty
        sessionFile: params.sessionFile,
        sessionId: params.sessionId,
        sessionKey: params.sessionKey,
        workspaceDir: this.workspaceDir,
        config: (params.runtimeContext as any)?.config ?? undefined,
        provider: (params.runtimeContext as any)?.provider ?? undefined,
        model: (params.runtimeContext as any)?.model ?? undefined,
      };

      // Gather Phase B data from engine state
      const stateKey = isPhaseEnabled(this.config, 'channelPartitioning')
        ? this.resolveSessionKey(params) : sessionId;
      const activeEntitiesSet = this.sessionEntities.get(stateKey);
      const currentTurn = this.turnCounters.get(stateKey) ?? 0;
      const activeList = activeEntitiesSet?.getActive(currentTurn) ?? [];
      const index = this.indexLoader.getIndex();
      const matchers = this.indexLoader.getMatchers();
      const activeWeights = new Map(activeList.map(e => [e.entityId, e.weight]));
      const activeEntityIds = activeList.map(e => e.entityId);

      // Build Phase B params (only for enabled features)
      const phaseB: Record<string, unknown> = {};
      if (isPhaseEnabled(this.config, 'entityScoring') && activeWeights.size > 0) {
        phaseB.entityScoring = { activeWeights, entityMatchers: matchers, verbatimThreshold: 0.7, maxVerbatimTokens: 5000 };
      }
      if (isPhaseEnabled(this.config, 'entitySummary') && activeList.length > 0) {
        phaseB.entitySummary = { activeEntities: activeList.map(e => ({ entityId: e.entityId, weight: e.weight, lastMentionTurn: e.lastMentionTurn })), entityIndex: index };
      }
      if (isPhaseEnabled(this.config, 'toolChainCompression')) {
        phaseB.toolChainCompression = true;
      }
      if (isPhaseEnabled(this.config, 'memoryAwareCompaction') && activeEntityIds.length > 0) {
        phaseB.memoryAwareCompaction = { activeEntityIds, entityIndex: index };
      }
      if (isPhaseEnabled(this.config, 'workspaceRecovery')) {
        phaseB.workspaceRecovery = true;
      }
      if (isPhaseEnabled(this.config, 'taskGraphCompaction')) {
        phaseB.taskGraphCompaction = true;
      }
      if (isPhaseEnabled(this.config, 'relationalPinning') && sessionKey) {
        phaseB.relationalPinning = { sessionKey, authorizedDmSenders: ['<YOUR_ID>', '<YOUR_ID>'] };
      }
      if (isPhaseEnabled(this.config, 'identifierBinding') && activeWeights.size > 0) {
        phaseB.identifierBinding = { activeWeights, entityMatchers: matchers };
      }
      if (isPhaseEnabled(this.config, 'compactionFeedback') && activeEntityIds.length > 0) {
        phaseB.compactionFeedback = {
          snapshotFn: (_sid: string, _eids: string[]) => { /* wired to feedback manager in afterTurn */ },
          activeEntityIds,
        };
      }

      const result = await runCompaction({
        sessionFile,
        sessionId,
        sessionKey,
        tokenBudget: tokenBudget ?? 0,
        currentTokenCount: currentTokenCount ?? 0,
        runtimeContext: syntheticContext,
        workspaceDir: this.workspaceDir,
        customInstructions: params.customInstructions,
        recentTurnsPreserve: compactionConfig.recentTurnsPreserve,
        maxHistoryShare: compactionConfig.maxHistoryShare,
        qualityGuardEnabled: compactionConfig.qualityGuardEnabled,
        qualityGuardMaxRetries: compactionConfig.qualityGuardMaxRetries,
        identifierPolicy: compactionConfig.identifierPolicy,
        timeoutMs: compactionConfig.timeoutMs,
        phaseB: Object.keys(phaseB).length > 0 ? phaseB as any : undefined,
      });

      // Log metrics
      this.metrics.log({
        type: 'compaction',
        timestamp: new Date().toISOString(),
        sessionId,
        sessionKey,
        event: result.compacted ? 'compaction_takeover_success' : 'compaction_takeover_fallback',
        details: {
          compacted: result.compacted,
          reason: result.reason,
          tokensBefore: result.tokensBefore,
          tokensAfter: result.tokensAfter,
          phaseBDiagnostics: result.phaseBDiagnostics,
        },
      });

      // Return the complete CompactResult (IR-3)
      if (result.compacted) {
        return {
          ok: true,
          compacted: true,
          result: {
            summary: result.summary!,
            tokensBefore: result.tokensBefore!,
            tokensAfter: result.tokensAfter!,
            firstKeptEntryId: result.firstKeptEntryId!,
          },
        };
      }

      // Fallback: let OpenClaw handle it
      return { ok: true, compacted: false, reason: result.reason };
    }

    // The current OpenClaw runtime does not provide a transcript rewrite hook for
    // custom context-engine compaction results. We therefore report truthfully:
    // this engine cannot currently reduce runtime-used history on its own.
    // NOTE: Do NOT reset salvage state here — we didn't actually compact.
    // The runtime will do its own compaction and call afterTurn() with
    // autoCompactionSummary, which is where salvage state gets reset.

    return {
      ok: true,
      compacted: false,
      reason: 'custom context-engine compaction is not supported by the current OpenClaw runtime',
    };
  }

  /**
   * Shadow-mode compaction analysis.
   * Reads the session transcript, analyzes what would be preserved vs summarized,
   * and logs the plan — but NEVER modifies the transcript or returns compacted: true.
   */
  private async runShadowCompaction(params: {
    stateKey: string;
    sessionFile: string;
    tokenBudget?: number;
    currentTokenCount?: number;
  }): Promise<Record<string, unknown>> {
    const { stateKey, sessionFile, tokenBudget, currentTokenCount } = params;

    // Try to read the session transcript for analysis
    let messageCount = 0;
    let transcriptSizeBytes = 0;
    let oldestMessageAge: string | null = null;

    try {
      const stat = await fsp.stat(sessionFile);
      transcriptSizeBytes = stat.size;

      // Read and count messages (JSONL format: one JSON object per line)
      const content = await fsp.readFile(sessionFile, 'utf8');
      const lines = content.split('\n').filter(l => l.trim());
      messageCount = lines.length;

      // Try to get oldest message timestamp
      if (lines.length > 0) {
        try {
          const firstMsg = JSON.parse(lines[0]);
          if (firstMsg.timestamp || firstMsg.ts || firstMsg.created_at) {
            oldestMessageAge = firstMsg.timestamp || firstMsg.ts || firstMsg.created_at;
          }
        } catch { /* ignore parse errors */ }
      }
    } catch {
      // Session file not readable — log what we can
    }

    // Get active entities for this session
    const activeEntities = this.getSessionEntities(stateKey);
    const currentTurn = this.getAssembleTurn(stateKey);
    const activeList = activeEntities.getActive(currentTurn);
    const shadowIndex = this.indexLoader.getIndex();
    const activeEntityNames = activeList.map(e =>
      shadowIndex?.entityDisplayNames[e.entityId] ?? e.entityId
    );

    // Compute what we'd preserve
    const preserveRatio = tokenBudget && currentTokenCount
      ? Math.min(1, (tokenBudget * 0.5) / currentTokenCount)
      : 0.5;

    const estimatedMessagesToKeep = Math.ceil(messageCount * preserveRatio);
    const estimatedMessagesToSummarize = messageCount - estimatedMessagesToKeep;

    return {
      mode: 'shadow',
      sessionFile,
      messageCount,
      transcriptSizeBytes,
      oldestMessageAge,
      tokenBudget: tokenBudget ?? null,
      currentTokenCount: currentTokenCount ?? null,
      activeEntityCount: activeList.length,
      activeEntityNames: activeEntityNames.slice(0, 10),
      estimatedPreserveRatio: Math.round(preserveRatio * 100) / 100,
      estimatedMessagesToKeep,
      estimatedMessagesToSummarize,
      analysisTimestamp: new Date().toISOString(),
    };
  }

  async prepareSubagentSpawn(_params: {
    parentSessionKey: string;
    sessionKey?: string;
    childSessionKey: string;
    ttlMs?: number;
  }): Promise<SubagentSpawnPreparation | undefined> {
    // The local OpenClaw runtime defines this hook in the type surface but does
    // not currently call it during subagent spawn. Returning undefined keeps the
    // feature honest instead of pretending production child injection exists.
    return undefined;
  }

  async onSubagentEnded(params: {
    childSessionKey: string;
    reason: SubagentEndReason;
  }): Promise<void> {
    if (!isPhaseEnabled(this.config, 'subagentIntelligence')) {
      return;
    }

    const agentId = extractAgentId(params.childSessionKey);
    if (!agentId) {
      return;
    }

    if (
      !hasStagedWrite(
        this.writebackConfig.stagingDir,
        agentId,
        params.childSessionKey,
      )
    ) {
      return;
    }

    if (!SAFE_SUBAGENT_WRITEBACK_REASONS.has(params.reason)) {
      logRejection({
        stagingDir: this.writebackConfig.stagingDir,
        agentId,
        sessionId: params.childSessionKey,
        reason: `subagent ended with unsafe writeback reason: ${params.reason}`,
      });
      return;
    }

    commitStagedWrite({
      config: this.writebackConfig,
      agentId,
      sessionId: params.childSessionKey,
    });
  }

  async dispose(): Promise<void> {
    this.indexLoader.stopWatcher();
    await this.metrics.flush();
    this.sessionEntities.clear();
    this.turnCounters.clear();
    this.sessionLastSeen.clear();
    this.surfacedEntityIds.clear();
    this.pendingMemoryNudges.clear();
    this.salvageManager.clear();
    this.discoveryManager.clear();
    this.relevanceTracker.clear();
    this.nudgeManager.clear();
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private resolveWorkspacePath(targetPath: string): string {
    return path.isAbsolute(targetPath)
      ? targetPath
      : path.join(this.workspaceDir, targetPath);
  }

  /**
   * Resolve the effective session key for state management.
   * When sessionKey is provided and non-empty, use it; otherwise fall back to sessionId.
   */
  private resolveSessionKey(params: { sessionId: string; sessionKey?: string }): string {
    return params.sessionKey?.trim() || params.sessionId;
  }

  /**
   * Evict sessions that haven't been seen within the TTL window.
   * Called opportunistically when session count exceeds MAX_SESSIONS.
   */
  private sweepStaleSessions(): void {
    const now = Date.now();
    const cutoff = now - LumenContextEngine.SESSION_TTL_MS;
    for (const [sessionId, lastSeen] of this.sessionLastSeen) {
      if (lastSeen < cutoff) {
        this.sessionEntities.delete(sessionId);
        this.turnCounters.delete(sessionId);
        this.sessionLastSeen.delete(sessionId);
        this.surfacedEntityIds.delete(sessionId);
        this.pendingMemoryNudges.delete(sessionId);
        this.salvageManager.evict(sessionId);
        this.nudgeManager.evict(sessionId);
      }
    }
  }

  private getSessionEntities(sessionId: string): ActiveEntitiesSet {
    let set = this.sessionEntities.get(sessionId);
    if (!set) {
      // Try restoring from disk first
      set = this.restoreEntityState(sessionId) ?? undefined;
      if (!set) {
        set = new ActiveEntitiesSet({
          maxEntities: this.config.maxActiveEntities,
          decayRate: this.config.entityDecayRate,
          evictionThreshold: this.config.entityEvictionThreshold,
        });
      }
      this.sessionEntities.set(sessionId, set);
    }
    return set;
  }

  /**
   * Entity state persistence directory — lives inside plugin data, never touched by OpenClaw updates.
   */
  private get entityStateDir(): string {
    return path.join(this.workspaceDir, '.lumen-context', 'entity-state');
  }

  private entityStateFile(sessionId: string): string {
    // Sanitize sessionId for filesystem safety
    const safe = sessionId.replace(/[^a-zA-Z0-9_:-]/g, '_');
    return path.join(this.entityStateDir, `${safe}.json`);
  }

  /**
   * Restore entity state from disk. Returns null if no persisted state exists.
   */
  private restoreEntityState(sessionId: string): ActiveEntitiesSet | null {
    try {
      const filePath = this.entityStateFile(sessionId);
      const raw = fs.readFileSync(filePath, 'utf-8');
      const data = JSON.parse(raw);
      if (data?.entities && Array.isArray(data.entities)) {
        // Also restore the turn counter if persisted
        if (typeof data.turnCounter === 'number') {
          this.turnCounters.set(sessionId, data.turnCounter);
        }
        return ActiveEntitiesSet.deserialize(data);
      }
    } catch {
      // File doesn't exist or is corrupt — that's fine, start fresh
    }
    return null;
  }

  /**
   * Persist entity state to disk. Fire-and-forget (async, non-blocking).
   */
  private persistEntityState(sessionId: string): void {
    const set = this.sessionEntities.get(sessionId);
    if (!set || set.size === 0) return;

    const serialized = set.serialize();
    const data = {
      ...serialized,
      turnCounter: this.turnCounters.get(sessionId) ?? 0,
      persistedAt: new Date().toISOString(),
    };

    const filePath = this.entityStateFile(sessionId);
    const dir = path.dirname(filePath);

    // Async write — don't block the turn
    fsp.mkdir(dir, { recursive: true })
      .then(() => fsp.writeFile(filePath + '.tmp', JSON.stringify(data), 'utf-8'))
      .then(() => fsp.rename(filePath + '.tmp', filePath))
      .catch(() => { /* silent — persistence is best-effort */ });
  }

  private getAssembleTurn(sessionId: string): number {
    return (this.turnCounters.get(sessionId) ?? 0) + 1;
  }

  private advanceCompletedTurn(sessionId: string): number {
    const next = (this.turnCounters.get(sessionId) ?? 0) + 1;
    this.turnCounters.set(sessionId, next);
    return next;
  }

  private estimateMessageTokenCount(messages: unknown[]): number {
    let totalChars = 0;
    for (const message of messages) {
      if (message !== null && typeof message === 'object' && 'content' in message) {
        totalChars += extractTextFromContent((message as MessageLike).content).length;
      }
    }
    return Math.ceil(totalChars / 3.5);
  }

  private extractEntitiesFromMessages(
    messages: unknown[],
    lastN: number,
  ): string[] {
    const index = this.indexLoader.getIndex();
    const matchers = this.indexLoader.getMatchers();
    if (!index || matchers.size === 0) return [];

    const recentMessages = messages.slice(-lastN);
    const textParts: string[] = [];
    for (const msg of recentMessages) {
      if (msg !== null && typeof msg === 'object' && 'content' in msg) {
        const text = extractTextFromContent((msg as { content: unknown }).content);
        if (text) textParts.push(text);
      }
    }

    const combinedText = textParts.join(' ');
    if (!combinedText) return [];

    const matched: string[] = [];
    for (const [entityKey, regex] of matchers) {
      if (regex.test(combinedText)) {
        matched.push(entityKey);
      }
    }

    return matched;
  }

  private extractAssistantText(messages: unknown[]): string {
    const parts: string[] = [];
    for (const message of messages) {
      if (
        message !== null &&
        typeof message === 'object' &&
        'role' in message &&
        (message as MessageLike).role === 'assistant' &&
        'content' in message
      ) {
        const text = extractTextFromContent((message as MessageLike).content);
        if (text) {
          parts.push(text);
        }
      }
    }
    return parts.join(' ');
  }

  private buildKnownEntitySet(index: EntityIndex | null): Set<string> {
    if (!index) return new Set();
    return new Set([
      ...Object.keys(index.entities),
      ...Object.values(index.entityDisplayNames),
    ]);
  }

  private getActiveEntityNames(sessionId: string): string[] {
    const entitySet = this.sessionEntities.get(sessionId);
    if (!entitySet) return [];

    const currentTurn = this.turnCounters.get(sessionId) ?? 0;
    const index = this.indexLoader.getIndex();

    return entitySet
      .getActive(currentTurn)
      .map((entity) => index?.entityDisplayNames[entity.entityId] ?? entity.entityId);
  }

  private collectSurfacedEntityIds(
    entityResults: RecallResult[],
    _index: EntityIndex | null,
  ): string[] {
    if (entityResults.length === 0) {
      return [];
    }

    // Directly collect entity IDs from results instead of scanning the entire index
    const surfaced = new Set<string>();
    for (const result of entityResults) {
      if (result.entityId) {
        surfaced.add(result.entityId);
      }
    }
    return Array.from(surfaced);
  }

  private textReferencesEntity(
    text: string,
    entityId: string,
    index: EntityIndex | null,
  ): boolean {
    const idRegex = buildBoundaryRegex(entityId);
    if (idRegex.test(text)) {
      return true;
    }

    const displayName = index?.entityDisplayNames[entityId];
    if (displayName && displayName !== entityId) {
      return buildBoundaryRegex(displayName).test(text);
    }

    return false;
  }
}
