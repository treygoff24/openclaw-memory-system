/**
 * salvage.ts
 *
 * C2: Pre-compression salvage manager.
 * Manages the salvage turn that fires at 75% context capacity.
 * One-shot per compaction cycle, per session.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface SalvageState {
  firedThisCycle: boolean;
  lastCompactionTimestamp: number;
}

// ── SalvageManager ─────────────────────────────────────────────────────────

export class SalvageManager {
  private state: Map<string, SalvageState> = new Map();

  /**
   * Check if salvage should fire for this session.
   * Returns true if:
   *   1. currentTokenCount >= salvageThreshold * tokenBudget
   *   2. Not already fired this cycle
   *   3. At least 4000 tokens of headroom remain (tokenBudget - currentTokenCount >= 4000)
   */
  shouldFireSalvage(params: {
    sessionId: string;
    currentTokenCount: number;
    tokenBudget: number;
    salvageThreshold: number;
  }): boolean {
    const { sessionId, currentTokenCount, tokenBudget, salvageThreshold } = params;

    // Check threshold
    const thresholdTokens = salvageThreshold * tokenBudget;
    if (currentTokenCount < thresholdTokens) {
      return false;
    }

    // Check headroom (must have at least 4000 tokens remaining)
    const headroom = tokenBudget - currentTokenCount;
    if (headroom < 4000) {
      return false;
    }

    // Check if already fired this cycle
    const sessionState = this.state.get(sessionId);
    if (sessionState?.firedThisCycle) {
      return false;
    }

    return true;
  }

  /**
   * Mark salvage as fired for this session's current compaction cycle.
   */
  markFired(sessionId: string): void {
    const existing = this.state.get(sessionId);
    this.state.set(sessionId, {
      firedThisCycle: true,
      lastCompactionTimestamp: existing?.lastCompactionTimestamp ?? 0,
    });
  }

  /**
   * Reset salvage state after compaction completes (allows firing again next cycle).
   */
  resetAfterCompaction(sessionId: string): void {
    const existing = this.state.get(sessionId);
    if (!existing) return;
    this.state.set(sessionId, {
      firedThisCycle: false,
      lastCompactionTimestamp: Date.now(),
    });
  }

  /**
   * Build the salvage system prompt — a hidden instruction to save important facts
   * before context compression runs.
   */
  buildSalvagePrompt(): string {
    return (
      'SYSTEM: Before context compression, save any important undocumented facts ' +
      'to memory using memory_search and write tools. ' +
      'Focus on: decisions made, action items, key facts mentioned but not yet saved.'
    );
  }

  /**
   * Evict state for a single session.
   */
  evict(sessionId: string): void {
    this.state.delete(sessionId);
  }

  /**
   * Clear all session state.
   */
  clear(): void {
    this.state.clear();
  }
}
