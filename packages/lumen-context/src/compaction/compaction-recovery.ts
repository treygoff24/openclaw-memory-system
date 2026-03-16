/**
 * compaction-recovery.ts
 *
 * C1: Post-compaction context injection.
 * Generates priority-ordered, budget-enforced recovery context after compaction.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface CompactionRecoveryConfig {
  budgetTokens: number;   // 5000 default
  workspaceDir: string;
}

export interface RecoveryItem {
  text: string;
  estimatedTokens: number;
  priority: number;  // lower = higher priority (0 = identity, always kept)
}

// ── Token estimation ───────────────────────────────────────────────────────

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

// ── Build recovery items ───────────────────────────────────────────────────

/**
 * Build the priority-ordered list of recovery items.
 * Items are deterministic for the same inputs.
 */
export function buildRecoveryItems(params: {
  config: CompactionRecoveryConfig;
  activeEntityNames: string[];
  hasActiveTask: boolean;
  activeProjects?: string[];
  compactionGeneration?: number;
}): RecoveryItem[] {
  const { activeEntityNames, hasActiveTask, activeProjects } = params;

  const items: RecoveryItem[] = [];

  // ── Priority 0: Identity pointers — always kept ──────────────────────────
  const identityText =
    'Core identity: SOUL.md, AGENTS.md, USER.md, MEMORY.md';
  items.push({
    text: identityText,
    estimatedTokens: estimateTokens(identityText),
    priority: 0,
  });

  // ── Priority 1: Active task reference ────────────────────────────────────
  if (hasActiveTask) {
    const taskText =
      'Active autonomous task in progress — check plan file';
    items.push({
      text: taskText,
      estimatedTokens: estimateTokens(taskText),
      priority: 1,
    });
  }

  // ── Priority 2: Active project pointers (top 3) ───────────────────────────
  const projects = activeProjects ?? [];
  const topProjects = projects.slice(0, 3);
  for (const project of topProjects) {
    const projectText = `Active project: ${project}`;
    items.push({
      text: projectText,
      estimatedTokens: estimateTokens(projectText),
      priority: 2,
    });
  }

  // ── Priority 3: Entity context ────────────────────────────────────────────
  if (activeEntityNames.length > 0) {
    const entityText = `Active entities: ${activeEntityNames.join(', ')}`;
    items.push({
      text: entityText,
      estimatedTokens: estimateTokens(entityText),
      priority: 3,
    });
  }

  // ── Priority 4: Re-read hints ─────────────────────────────────────────────
  const hintText =
    'For full context, use memory_search on the topics above';
  items.push({
    text: hintText,
    estimatedTokens: estimateTokens(hintText),
    priority: 4,
  });

  // Items are already in priority order (built in ascending priority)
  return items;
}

// ── Generate recovery context ──────────────────────────────────────────────

/**
 * Generate post-compaction recovery context string.
 * Priority-ordered, deterministic, budget-enforced.
 *
 * Drop order when over budget: priority 4 → 3 → 2 → 1. Never drop 0.
 */
export function generateRecoveryContext(params: {
  config: CompactionRecoveryConfig;
  activeEntityNames: string[];
  hasActiveTask: boolean;
  activeProjects?: string[];
  compactionGeneration?: number;
}): string {
  const { config } = params;
  const items = buildRecoveryItems(params);

  // Always include priority 0, then greedily add higher priorities
  // while respecting budget. Drop from highest priority number first.

  // Work out total token cost of all items
  let totalTokens = items.reduce((sum, i) => sum + i.estimatedTokens, 0);

  // The items we'll actually include — start with all
  // Drop from highest priority number downward until within budget
  const selected = [...items];

  // Iterate from highest priority number to lowest (excluding 0)
  for (let priority = 4; priority >= 1 && totalTokens > config.budgetTokens; priority--) {
    // Find all items at this priority
    const atPriority = selected.filter((i) => i.priority === priority);
    for (const item of atPriority) {
      if (totalTokens <= config.budgetTokens) break;
      const idx = selected.indexOf(item);
      if (idx !== -1) {
        selected.splice(idx, 1);
        totalTokens -= item.estimatedTokens;
      }
    }
  }

  // Sort by priority to ensure deterministic ordering in output
  selected.sort((a, b) => a.priority - b.priority);

  return selected.map((i) => i.text).join('\n');
}
