export interface LumenContextPhases {
  corePort: boolean;
  smartCompaction: boolean;
  dynamicAssembly: boolean;
  sessionSearch: boolean;
  subagentIntelligence: boolean;
  turnLearning: boolean;
  fullCompaction: boolean;
  channelPartitioning: boolean;
  compactionTakeover: boolean;
  entityScoring: boolean;
  entitySummary: boolean;
  toolChainCompression: boolean;
  memoryAwareCompaction: boolean;
  workspaceRecovery: boolean;
  taskGraphCompaction: boolean;
  relationalPinning: boolean;
  identifierBinding: boolean;
  compactionFeedback: boolean;
}

export interface LumenContextCompaction {
  recentTurnsPreserve: number;    // default: 3
  qualityGuardEnabled: boolean;   // default: true
  qualityGuardMaxRetries: number; // default: 1
  maxHistoryShare: number;        // default: 0.5
  identifierPolicy: 'strict' | 'off'; // default: 'strict'
  timeoutMs: number;              // default: 90000
}

export interface LumenContextConfig {
  phases: LumenContextPhases;
  compaction: LumenContextCompaction;
  entityIndexPath: string;
  psmDir: string;
  metricsPath: string;
  relevanceLogPath: string;
  salvageThreshold: number;          // 0.75 = 75% capacity
  compactionRecoveryBudget: number;  // 5000 tokens
  subagentContextBudget: number;     // 3000 tokens
  nudgeTurnThreshold: number;        // 10 turns
  nudgeToolThreshold: number;        // 15 tool calls
  maxActiveEntities: number;         // 200
  entityDecayRate: number;           // 0.9
  entityEvictionThreshold: number;   // 0.05
}

export const DEFAULT_CONFIG: LumenContextConfig = {
  phases: {
    corePort: true,
    smartCompaction: true,
    dynamicAssembly: true,
    sessionSearch: true,
    subagentIntelligence: true,
    turnLearning: true,
    fullCompaction: false,
    channelPartitioning: false,
    compactionTakeover: false,
    entityScoring: false,
    entitySummary: false,
    toolChainCompression: false,
    memoryAwareCompaction: false,
    workspaceRecovery: false,
    taskGraphCompaction: false,
    relationalPinning: false,
    identifierBinding: false,
    compactionFeedback: false,
  },
  compaction: {
    recentTurnsPreserve: 3,
    qualityGuardEnabled: true,
    qualityGuardMaxRetries: 1,
    maxHistoryShare: 0.5,
    identifierPolicy: 'strict',
    timeoutMs: 90000,
  },
  entityIndexPath: 'memory/entity-index.json',
  psmDir: 'memory/agents',
  metricsPath: 'memory/learning/context-engine-metrics.jsonl',
  relevanceLogPath: 'memory/learning/relevance-log.jsonl',
  salvageThreshold: 0.75,
  compactionRecoveryBudget: 5000,
  subagentContextBudget: 3000,
  nudgeTurnThreshold: 10,
  nudgeToolThreshold: 15,
  maxActiveEntities: 200,
  entityDecayRate: 0.9,
  entityEvictionThreshold: 0.05,
};

/**
 * Merges raw plugin config with defaults.
 * Handles nested `phases` object — a partial phases object is merged with defaults.
 * Handles nested `compaction` object — a partial compaction object is merged with defaults.
 */
export function resolveConfig(
  raw: Record<string, unknown> | undefined
): LumenContextConfig {
  if (!raw) return { ...DEFAULT_CONFIG, phases: { ...DEFAULT_CONFIG.phases }, compaction: { ...DEFAULT_CONFIG.compaction } };

  const rawPhases =
    raw['phases'] !== null &&
    typeof raw['phases'] === 'object' &&
    !Array.isArray(raw['phases'])
      ? (raw['phases'] as Record<string, unknown>)
      : {};

  const mergedPhases: LumenContextPhases = {
    ...DEFAULT_CONFIG.phases,
    ...Object.fromEntries(
      Object.entries(rawPhases).filter(([, v]) => typeof v === 'boolean')
    ),
  };

  const rawCompaction =
    raw['compaction'] !== null &&
    typeof raw['compaction'] === 'object' &&
    !Array.isArray(raw['compaction'])
      ? (raw['compaction'] as Record<string, unknown>)
      : {};

  const mergedCompaction: LumenContextCompaction = {
    ...DEFAULT_CONFIG.compaction,
    recentTurnsPreserve: typeof rawCompaction['recentTurnsPreserve'] === 'number'
      ? rawCompaction['recentTurnsPreserve']
      : DEFAULT_CONFIG.compaction.recentTurnsPreserve,
    qualityGuardEnabled: typeof rawCompaction['qualityGuardEnabled'] === 'boolean'
      ? rawCompaction['qualityGuardEnabled']
      : DEFAULT_CONFIG.compaction.qualityGuardEnabled,
    qualityGuardMaxRetries: typeof rawCompaction['qualityGuardMaxRetries'] === 'number'
      ? rawCompaction['qualityGuardMaxRetries']
      : DEFAULT_CONFIG.compaction.qualityGuardMaxRetries,
    maxHistoryShare: typeof rawCompaction['maxHistoryShare'] === 'number'
      ? rawCompaction['maxHistoryShare']
      : DEFAULT_CONFIG.compaction.maxHistoryShare,
    identifierPolicy: (rawCompaction['identifierPolicy'] === 'strict' || rawCompaction['identifierPolicy'] === 'off')
      ? rawCompaction['identifierPolicy']
      : DEFAULT_CONFIG.compaction.identifierPolicy,
    timeoutMs: typeof rawCompaction['timeoutMs'] === 'number'
      ? rawCompaction['timeoutMs']
      : DEFAULT_CONFIG.compaction.timeoutMs,
  };

  return {
    phases: mergedPhases,
    compaction: mergedCompaction,
    entityIndexPath:
      typeof raw['entityIndexPath'] === 'string'
        ? raw['entityIndexPath']
        : DEFAULT_CONFIG.entityIndexPath,
    psmDir:
      typeof raw['psmDir'] === 'string' ? raw['psmDir'] : DEFAULT_CONFIG.psmDir,
    metricsPath:
      typeof raw['metricsPath'] === 'string'
        ? raw['metricsPath']
        : DEFAULT_CONFIG.metricsPath,
    relevanceLogPath:
      typeof raw['relevanceLogPath'] === 'string'
        ? raw['relevanceLogPath']
        : DEFAULT_CONFIG.relevanceLogPath,
    salvageThreshold:
      typeof raw['salvageThreshold'] === 'number'
        ? raw['salvageThreshold']
        : DEFAULT_CONFIG.salvageThreshold,
    compactionRecoveryBudget:
      typeof raw['compactionRecoveryBudget'] === 'number'
        ? raw['compactionRecoveryBudget']
        : DEFAULT_CONFIG.compactionRecoveryBudget,
    subagentContextBudget:
      typeof raw['subagentContextBudget'] === 'number'
        ? raw['subagentContextBudget']
        : DEFAULT_CONFIG.subagentContextBudget,
    nudgeTurnThreshold:
      typeof raw['nudgeTurnThreshold'] === 'number'
        ? raw['nudgeTurnThreshold']
        : DEFAULT_CONFIG.nudgeTurnThreshold,
    nudgeToolThreshold:
      typeof raw['nudgeToolThreshold'] === 'number'
        ? raw['nudgeToolThreshold']
        : DEFAULT_CONFIG.nudgeToolThreshold,
    maxActiveEntities:
      typeof raw['maxActiveEntities'] === 'number'
        ? raw['maxActiveEntities']
        : DEFAULT_CONFIG.maxActiveEntities,
    entityDecayRate:
      typeof raw['entityDecayRate'] === 'number'
        ? raw['entityDecayRate']
        : DEFAULT_CONFIG.entityDecayRate,
    entityEvictionThreshold:
      typeof raw['entityEvictionThreshold'] === 'number'
        ? raw['entityEvictionThreshold']
        : DEFAULT_CONFIG.entityEvictionThreshold,
  };
}

/**
 * Returns whether a specific phase is enabled in the config.
 */
export function isPhaseEnabled(
  config: LumenContextConfig,
  phase: keyof LumenContextPhases
): boolean {
  return config.phases[phase];
}
