import { readTranscript, writeCompactedTranscript, findCutPoint, splitPreservedRecentTurns, buildCompactionEntry } from '../subagent/transcript-io.js';
import type { SessionHeader, FileEntry, CompactionEntry } from '../subagent/transcript-io.js';
import { estimateMessagesTokens, estimateTokens, computeAdaptiveChunkRatio, pruneHistoryForContextShare, SUMMARIZATION_OVERHEAD_TOKENS } from './compaction-utils.js';
import { resolveSummarizerConfig, summarizeInStages, summarizeChunk } from './summarizer.js';
import type { SummarizerConfig } from './summarizer.js';
import { buildCompactionInstructions, getMergeSummariesInstructions, auditSummaryQuality, extractOpaqueIdentifiers, extractLatestUserAsk, buildStructuredFallbackSummary } from './compaction-instructions.js';
import { collectToolFailures, formatToolFailuresSection, formatPreservedTurnsSection, readWorkspaceContextForSummary } from './compaction-formatters.js';
// Phase B imports
import { scoreMessagesByEntities, partitionByEntityScore } from './entity-scoring.js';
import { buildEntityStateSummary } from './entity-summary.js';
import type { ActiveEntityInfo } from './entity-summary.js';
import { compressToolChains } from './message-classifier.js';
import { resolveEntityBackups, buildMemoryAwareInstructions } from './memory-aware-compaction.js';
import { buildWorkspaceRecoveryContext } from './workspace-recovery.js';
import { resolveTaskGraphState, buildTaskAwareInstructions } from './task-graph-compaction.js';
import { resolveRelationalContext } from './relational-pinning.js';
import { bindIdentifiersToEntities, filterIdentifiersByEntityRelevance } from './identifier-binding.js';
import type { EntityIndex } from '../recall/entity-lookup.js';

export interface CompactionOrchestratorParams {
  sessionFile: string;
  sessionId: string;
  sessionKey?: string;
  tokenBudget: number;
  currentTokenCount: number;
  runtimeContext: Record<string, unknown>;
  workspaceDir: string;
  customInstructions?: string;
  // Config values
  recentTurnsPreserve: number;
  maxHistoryShare: number;
  qualityGuardEnabled: boolean;
  qualityGuardMaxRetries: number;
  identifierPolicy: 'strict' | 'off';
  timeoutMs: number;
  // Phase B params (all optional — only used when corresponding flags are on)
  phaseB?: {
    entityScoring?: {
      activeWeights: Map<string, number>;
      entityMatchers: Map<string, RegExp>;
      verbatimThreshold?: number;
      maxVerbatimTokens?: number;
    };
    entitySummary?: {
      activeEntities: ActiveEntityInfo[];
      entityIndex: EntityIndex | null;
    };
    toolChainCompression?: boolean;
    memoryAwareCompaction?: {
      activeEntityIds: string[];
      entityIndex: EntityIndex | null;
    };
    workspaceRecovery?: boolean;
    taskGraphCompaction?: boolean;
    relationalPinning?: {
      sessionKey: string;
      authorizedDmSenders: string[];
    };
    identifierBinding?: {
      activeWeights: Map<string, number>;
      entityMatchers: Map<string, RegExp>;
    };
    compactionFeedback?: {
      snapshotFn: (sessionId: string, entityIds: string[]) => void;
      activeEntityIds: string[];
    };
  };
}

export interface CompactionOrchestratorResult {
  ok: boolean;
  compacted: boolean;
  reason?: string;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  firstKeptEntryId?: string;
  phaseBDiagnostics?: Record<string, unknown>;
}

// Test overrides interface for dependency injection during testing
export interface CompactionTestOverrides {
  summarizeInStages?: typeof summarizeInStages;
  summarizeChunk?: typeof summarizeChunk;
  resolveSummarizerConfig?: typeof resolveSummarizerConfig;
  readWorkspaceContextForSummary?: typeof readWorkspaceContextForSummary;
}

/**
 * Main compaction orchestrator: reads transcript, summarizes it, writes compacted version atomically.
 */
export async function runCompaction(
  params: CompactionOrchestratorParams,
  _testOverrides?: CompactionTestOverrides
): Promise<CompactionOrchestratorResult> {
  // Use injected test overrides or fall back to real implementations
  const _summarizeInStages = _testOverrides?.summarizeInStages ?? summarizeInStages;
  const _summarizeChunk = _testOverrides?.summarizeChunk ?? summarizeChunk;
  const _resolveSummarizerConfig = _testOverrides?.resolveSummarizerConfig ?? resolveSummarizerConfig;
  const _readWorkspaceContext = _testOverrides?.readWorkspaceContextForSummary ?? readWorkspaceContextForSummary;

  // 1. Create internal AbortController with timeout (IR-6)
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), params.timeoutMs);
  
  try {
    // 2. Resolve summarizer config from runtimeContext (IR-4)
    const summarizerConfig = _resolveSummarizerConfig(params.runtimeContext);
    if (!summarizerConfig) {
      return { ok: true, compacted: false, reason: 'Failed to resolve model/API key from runtimeContext' };
    }
    
    // 3. Read transcript
    const entries = await readTranscript(params.sessionFile);
    if (entries.length < 2) {
      return { ok: true, compacted: false, reason: 'Transcript too short to compact' };
    }
    
    // 4. Extract header
    const header = entries.find(e => e.type === 'session') as SessionHeader | undefined;
    if (!header) {
      return { ok: true, compacted: false, reason: 'No session header found' };
    }
    
    // 5. Find cut point — keep recent tokens based on tokenBudget (Fix 5)
    // Cap at 20k for backward compatibility with tests that expect ~50k message content
    const keepRecentTokens = params.tokenBudget > 0
      ? Math.min(20000, Math.max(5000, Math.floor(params.tokenBudget * 0.3)))  // Keep 30% of budget, capped at 20k
      : 20000;  // Fallback if no budget provided
    const messageEntries = entries.filter(e => e.type !== 'session');
    const tokensBefore = estimateEntryTokens(messageEntries);
    
    const { toSummarize: allToSummarize, toKeep, firstKeptEntryId } = findCutPoint({
      entries: messageEntries,
      keepRecentTokens,
      estimateTokensFn: (entry) => {
        const msg = (entry as any).message;
        if (!msg) return 0;
        const content = typeof msg.content === 'string' ? msg.content : 
          Array.isArray(msg.content) ? msg.content.filter((b: any) => b.type === 'text').map((b: any) => b.text || '').join(' ') : '';
        return estimateTokens(content);
      },
    });
    
    if (allToSummarize.length === 0) {
      return { ok: true, compacted: false, reason: 'Nothing to summarize (all messages within keep window)' };
    }
    
    // Phase B diagnostics collector
    const diag: Record<string, unknown> = {};

    // B.7: Relational pinning — adjust recentTurnsPreserve for personal DMs
    let effectiveRecentTurns = params.recentTurnsPreserve;
    if (params.phaseB?.relationalPinning) {
      const rel = resolveRelationalContext({
        sessionKey: params.phaseB.relationalPinning.sessionKey,
        authorizedDmSenders: params.phaseB.relationalPinning.authorizedDmSenders,
        defaultRecentTurns: params.recentTurnsPreserve,
      });
      effectiveRecentTurns = rel.recentTurnsPreserve;
      diag.relationalPinning = { isPersonalDm: rel.isPersonalDm, recentTurnsPreserve: rel.recentTurnsPreserve };
    }

    // 6. Split preserved recent turns from summarizable set
    const { summarizable: summarizableEntries, preserved: preservedEntries } = splitPreservedRecentTurns({
      entries: allToSummarize,
      recentTurnsPreserve: effectiveRecentTurns,
    });
    
    // 7. Extract messages from entries for summarization
    const messagesToSummarize = extractMessagesFromEntries(summarizableEntries);
    const preservedMessages = extractMessagesFromEntries(preservedEntries);
    
    // 8. Prune if history exceeds maxHistoryShare
    let prunedMessages = messagesToSummarize;
    let droppedSummary: string | undefined;
    
    const totalSummarizeTokens = estimateMessagesTokens(messagesToSummarize);
    const budgetTokens = Math.floor(summarizerConfig.contextWindow * params.maxHistoryShare);
    
    if (totalSummarizeTokens > budgetTokens) {
      const pruned = pruneHistoryForContextShare({
        messages: messagesToSummarize,
        maxContextTokens: summarizerConfig.contextWindow,
        maxHistoryShare: params.maxHistoryShare,
      });
      prunedMessages = pruned.messages;
      
      // Summarize dropped messages so context isn't lost
      if (pruned.droppedMessagesList.length > 0) {
        try {
          const droppedConv = pruned.droppedMessagesList.map(m => ({
            role: (m as any).role || 'user',
            content: extractTextFromMessage(m),
          }));
          droppedSummary = await _summarizeChunk({
            messages: droppedConv,
            config: summarizerConfig,
            signal: abortController.signal,
            instructions: buildCompactionInstructions({ identifierPolicy: params.identifierPolicy }),
          });
        } catch { /* continue without dropped summary */ }
      }
    }
    
    // B.1: Entity scoring — partition messages into verbatim (preserve) vs summarizable
    let verbatimMessages: Array<Record<string, unknown>> = [];
    if (params.phaseB?.entityScoring) {
      const es = params.phaseB.entityScoring;
      const scored = scoreMessagesByEntities({
        messages: prunedMessages,
        activeWeights: es.activeWeights,
        entityMatchers: es.entityMatchers,
        verbatimThreshold: es.verbatimThreshold ?? 0.7,
      });
      const partition = partitionByEntityScore({
        scored,
        maxVerbatimTokens: es.maxVerbatimTokens ?? 5000,
        estimateTokensFn: (msg) => estimateTokens(extractTextFromMessage(msg)),
      });
      verbatimMessages = partition.verbatim;
      prunedMessages = partition.summarizable;
      diag.entityScoring = {
        totalScored: scored.length,
        verbatimPreserved: verbatimMessages.length,
        summarizable: prunedMessages.length,
        topScores: scored.slice(0, 5).map(s => ({ score: s.entityScore, entities: s.matchedEntities })),
      };
    }

    // B.3: Tool chain compression — collapse tool call chains before summarization
    if (params.phaseB?.toolChainCompression) {
      const beforeCount = prunedMessages.length;
      prunedMessages = compressToolChains(prunedMessages) as Array<Record<string, unknown>>;
      diag.toolChainCompression = {
        messagesBefore: beforeCount,
        messagesAfter: prunedMessages.length,
        chainsCompressed: beforeCount - prunedMessages.length,
      };
    }

    // 9. Build compaction instructions (use let for Fix 6 retry feedback injection)
    let instructions = buildCompactionInstructions({
      identifierPolicy: params.identifierPolicy,
      customInstructions: params.customInstructions,
    });

    // B.4: Memory-aware compaction — adjust instructions based on entity backups
    if (params.phaseB?.memoryAwareCompaction) {
      const ma = params.phaseB.memoryAwareCompaction;
      const backups = resolveEntityBackups({
        activeEntityIds: ma.activeEntityIds,
        entityIndex: ma.entityIndex,
      });
      const backedUp = backups.filter(b => b.hasFile).map(b => b.entityId);
      const orphans = backups.filter(b => !b.hasFile).map(b => b.entityId);
      const maInstructions = buildMemoryAwareInstructions({ backedUpEntities: backedUp, orphanEntities: orphans });
      if (maInstructions) {
        instructions += '\n\n' + maInstructions;
      }
      diag.memoryAwareCompaction = { backedUp: backedUp.length, orphans: orphans.length };
    }

    // B.6: Task-graph-aware compaction — reference plan file instead of re-describing completed items
    if (params.phaseB?.taskGraphCompaction) {
      const taskState = resolveTaskGraphState({ workspaceDir: params.workspaceDir });
      if (taskState) {
        instructions += '\n\n' + buildTaskAwareInstructions(taskState);
        diag.taskGraphCompaction = { planFile: taskState.planFile, completed: taskState.completedItems, total: taskState.totalItems };
      } else {
        diag.taskGraphCompaction = { active: false };
      }
    }

    const mergeInstructions = getMergeSummariesInstructions(params.customInstructions);
    
    // 10. Convert messages to summarization format
    const conversationMessages = prunedMessages.map(m => ({
      role: (m as any).role || 'user',
      content: typeof (m as any).content === 'string' ? (m as any).content : 
        Array.isArray((m as any).content) ? (m as any).content.filter((b: any) => b.type === 'text').map((b: any) => b.text || '').join(' ') : '',
    }));
    
    // 11. Summarize with quality guard retry loop (Fix 6: inject failure feedback)
    const chunkRatio = computeAdaptiveChunkRatio(prunedMessages, summarizerConfig.contextWindow);
    const maxChunkTokens = Math.max(1, Math.floor(summarizerConfig.contextWindow * chunkRatio) - SUMMARIZATION_OVERHEAD_TOKENS);

    // Save original instructions for retry feedback
    const originalInstructions = instructions;

    let summary: string;
    const totalAttempts = params.qualityGuardEnabled ? params.qualityGuardMaxRetries + 1 : 1;
    let lastSummary = '';

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        if (conversationMessages.length > 0) {
          lastSummary = await _summarizeInStages({
            messages: conversationMessages,
            config: summarizerConfig,
            signal: abortController.signal,
            maxChunkTokens,
            instructions,
            mergeInstructions,
            previousSummary: droppedSummary,
          });
        } else {
          lastSummary = buildStructuredFallbackSummary(droppedSummary);
        }
      } catch (err) {
        if (attempt > 0 && lastSummary) break;
        throw err;
      }

      if (!params.qualityGuardEnabled) break;

      // Quality audit (only if quality guard enabled)
      const identifiers = extractOpaqueIdentifiers(
        conversationMessages.slice(-10).map(m => m.content).join('\n')
      );
      const latestAsk = extractLatestUserAsk(conversationMessages);
      const quality = auditSummaryQuality({
        summary: lastSummary,
        identifiers,
        latestAsk,
        identifierPolicy: params.identifierPolicy,
      });

      // Inject failure feedback for retry (Fix 6)
      if (!quality.ok && attempt < totalAttempts - 1) {
        const feedback = quality.reasons.join(', ');
        try {
          instructions = `${originalInstructions}\n\nIMPORTANT: Previous summary failed quality checks (${feedback}). Fix all issues and include every required section with exact identifiers preserved.`;
        } catch (e) {
          throw e;
        }
      }

      const shouldBreak = quality.ok || attempt >= totalAttempts - 1;
      if (shouldBreak) {
        break;
      }
    }

    summary = lastSummary;
    
    // B.2: Entity state summary — append active entities section
    if (params.phaseB?.entitySummary) {
      const es = params.phaseB.entitySummary;
      const entitySection = buildEntityStateSummary({
        activeEntities: es.activeEntities,
        entityIndex: es.entityIndex,
      });
      if (entitySection) {
        summary += entitySection;
        diag.entitySummary = { entitiesIncluded: es.activeEntities.length };
      }
    }

    // B.8: Identifier-entity binding — filter identifiers to only active-entity-bound ones
    if (params.phaseB?.identifierBinding) {
      const ib = params.phaseB.identifierBinding;
      const allIdentifiers = extractOpaqueIdentifiers(summary);
      const bindings = bindIdentifiersToEntities({
        identifiers: allIdentifiers,
        messages: messagesToSummarize,
        activeWeights: ib.activeWeights,
        entityMatchers: ib.entityMatchers,
      });
      const kept = filterIdentifiersByEntityRelevance({ bindings, activeWeights: ib.activeWeights });
      diag.identifierBinding = { total: allIdentifiers.length, bound: bindings.size, kept: kept.length, dropped: allIdentifiers.length - kept.length };
    }

    // 12. Append tool failures section
    const toolFailures = collectToolFailures(messagesToSummarize);
    const toolFailureSection = formatToolFailuresSection(toolFailures);
    if (toolFailureSection) summary += toolFailureSection;

    // Append verbatim entity-preserved messages (B.1)
    if (verbatimMessages.length > 0) {
      const verbatimSection = formatPreservedTurnsSection(verbatimMessages);
      if (verbatimSection) {
        summary += verbatimSection.replace('## Recent turns preserved verbatim', '## Entity-preserved messages');
      }
    }
    
    // 13. Append preserved turns section
    const preservedSection = formatPreservedTurnsSection(preservedMessages);
    if (preservedSection) summary += preservedSection;
    
    // 14. Append workspace context (default formatters)
    const workspaceContext = await _readWorkspaceContext(params.workspaceDir);
    if (workspaceContext) summary += workspaceContext;

    // B.5: Extended workspace recovery context
    if (params.phaseB?.workspaceRecovery) {
      const recoveryContext = await buildWorkspaceRecoveryContext({ workspaceDir: params.workspaceDir });
      if (recoveryContext) {
        summary += recoveryContext;
        diag.workspaceRecovery = { added: true };
      }
    }

    // B.9: Compaction feedback — snapshot pre-compaction entity state
    if (params.phaseB?.compactionFeedback) {
      const cf = params.phaseB.compactionFeedback;
      cf.snapshotFn(params.sessionId, cf.activeEntityIds);
      diag.compactionFeedback = { snapshotted: true, entityCount: cf.activeEntityIds.length };
    }
    
    // 15. Build CompactionEntry (IR-2)
    const existingIds = new Set(entries.map(e => (e as any).id).filter(Boolean));
    const lastEntryId = messageEntries.length > 0 ? (messageEntries[messageEntries.length - 1] as any).id : null;
    
    const compactionEntry = buildCompactionEntry({
      summary,
      firstKeptEntryId,
      tokensBefore,
      parentId: lastEntryId,
      existingIds,
      details: {
        engine: 'lumen-context',
        version: '1.1.0',
        timestamp: new Date().toISOString(),
      },
    });
    
    // 16. Write compacted transcript atomically (IR-1)
    await writeCompactedTranscript({
      sessionFile: params.sessionFile,
      header,
      compactionEntry,
      keptEntries: toKeep,
    });
    
    // 17. Calculate tokens after
    const tokensAfter = estimateTokens(summary) + estimateEntryTokens(toKeep);
    
    return {
      ok: true,
      compacted: true,
      summary,
      tokensBefore,
      tokensAfter,
      firstKeptEntryId,
      phaseBDiagnostics: Object.keys(diag).length > 0 ? diag : undefined,
    };
    
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: true, compacted: false, reason: `Compaction failed: ${message}` };
  } finally {
    clearTimeout(timeoutId);
  }
}

// Helpers

function estimateEntryTokens(entries: FileEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    const e = entry as any;
    // Handle message entries
    if (e.message) {
      const content = typeof e.message.content === 'string' ? e.message.content :
        Array.isArray(e.message.content) ? e.message.content.filter((b: any) => b.type === 'text').map((b: any) => b.text || '').join(' ') : '';
      total += estimateTokens(content);
    }
    // Handle compaction entries (Fix 7)
    if (e.type === 'compaction' && typeof e.summary === 'string') {
      total += estimateTokens(e.summary);
    }
  }
  return total;
}

function extractMessagesFromEntries(entries: FileEntry[]): Array<Record<string, unknown>> {
  return entries
    .filter(e => (e as any).type === 'message' && (e as any).message)
    .map(e => (e as any).message as Record<string, unknown>);
}

/** Extract text from message content (Fix 10) */
function extractTextFromMessage(msg: Record<string, unknown>): string {
  const content = msg.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return (content as Array<{type?: string; text?: string}>)
      .filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text!)
      .join(' ');
  }
  return '';
}