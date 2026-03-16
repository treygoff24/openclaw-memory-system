import * as fs from 'node:fs';
import * as path from 'node:path';

export interface TaskGraphState {
  planFile: string;
  totalItems: number;
  completedItems: number;
  currentItem?: string;
  completedSummary: string;
}

/**
 * Check if an autonomous task is active and extract plan state.
 * Discovery: look for task-gate lock files in the workspace.
 * Returns null if no active task.
 */
export function resolveTaskGraphState(params: {
  workspaceDir: string;
}): TaskGraphState | null {
  try {
    // Check for task-gate lock file
    // The task-gate plugin stores its state — check common locations
    const possiblePaths = [
      path.join(params.workspaceDir, '.task-gate-lock.json'),
      path.join(params.workspaceDir, '.openclaw', 'task-gate', 'active.json'),
    ];
    
    let lockData: Record<string, unknown> | null = null;
    for (const p of possiblePaths) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        lockData = JSON.parse(content);
        break;
      } catch { continue; }
    }
    
    if (!lockData) return null;
    
    // Extract plan file path
    const planFile = typeof lockData.planFile === 'string' ? lockData.planFile : null;
    if (!planFile) return null;
    
    // Resolve plan file path
    const resolvedPlanFile = path.isAbsolute(planFile) 
      ? planFile 
      : path.join(params.workspaceDir, planFile);
    
    // Path traversal protection
    const normalizedPlan = path.resolve(resolvedPlanFile);
    const normalizedWorkspace = path.resolve(params.workspaceDir);
    if (!normalizedPlan.startsWith(normalizedWorkspace + path.sep) && normalizedPlan !== normalizedWorkspace) {
      return null; // Reject paths outside workspace
    }
    
    // Read and parse the plan file for checklist items
    return parsePlanFile(resolvedPlanFile);
  } catch {
    return null;
  }
}

/**
 * Parse a markdown plan file for checklist items.
 */
function parsePlanFile(planFile: string): TaskGraphState | null {
  try {
    const content = fs.readFileSync(planFile, 'utf8');
    const lines = content.split('\n');
    
    let totalItems = 0;
    let completedItems = 0;
    let currentItem: string | undefined;
    
    for (const line of lines) {
      const checkMatch = line.match(/^- \[([ x])\]\s+(.+)/);
      if (checkMatch) {
        totalItems++;
        if (checkMatch[1] === 'x') {
          completedItems++;
        } else if (!currentItem) {
          // First unchecked item is the current one
          currentItem = checkMatch[2].trim();
        }
      }
    }
    
    if (totalItems === 0) return null;
    
    const completedSummary = completedItems > 0
      ? `${completedItems} of ${totalItems} items complete`
      : `0 of ${totalItems} items complete`;
    
    return {
      planFile,
      totalItems,
      completedItems,
      currentItem,
      completedSummary,
    };
  } catch {
    return null;
  }
}

/**
 * Build task-aware compaction instructions.
 * Tells the summarizer to reference the plan file instead of re-describing completed work.
 */
export function buildTaskAwareInstructions(state: TaskGraphState): string {
  const parts = [
    `An autonomous task is in progress. The plan file at "${state.planFile}" is the source of truth.`,
    `${state.completedSummary}.`,
    'Do NOT re-describe completed items in detail.',
  ];
  
  if (state.currentItem) {
    parts.push(`Currently executing: ${state.currentItem}`);
  }
  
  parts.push(
    `Summarize as: "${state.completedSummary}. Currently executing: ${state.currentItem ?? 'next item'}."`,
  );
  
  return parts.join('\n');
}

// Export for testing
export const __testing = { parsePlanFile };