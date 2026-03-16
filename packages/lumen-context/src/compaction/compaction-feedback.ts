import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_LOG_ENTRIES = 1000;

export interface CompactionFeedbackEntry {
  timestamp: string;
  sessionId: string;
  preCompactionEntities: string[];
  postCompactionSummaryEntities: string[];
  missingEntities: string[];
  referencedPostCompaction: string[];
  survivalRate: number;  // % of referenced that survived
}

/**
 * Manager for compaction quality feedback.
 * Records pre/post compaction entity state and evaluates what the model
 * actually needed after compaction.
 */
export class CompactionFeedbackManager {
  private logPath: string;
  private preCompactionSnapshots: Map<string, string[]> = new Map();  // sessionId → entity list
  private lastCompactionTimestamp: Map<string, number> = new Map();
  
  constructor(logPath: string) {
    this.logPath = logPath;
  }
  
  /**
   * Record pre-compaction entity state for a session.
   * Called right before compaction runs.
   */
  snapshotPreCompactionState(sessionId: string, activeEntityIds: string[]): void {
    this.preCompactionSnapshots.set(sessionId, [...activeEntityIds]);
    this.lastCompactionTimestamp.set(sessionId, Date.now());
  }
  
  /**
   * Check if this is the first turn after a compaction for the given session.
   */
  isFirstTurnAfterCompaction(sessionId: string): boolean {
    if (!this.preCompactionSnapshots.has(sessionId)) return false;
    
    // Expire stale snapshots (older than 5 minutes)
    const timestamp = this.lastCompactionTimestamp.get(sessionId);
    if (timestamp && Date.now() - timestamp > 5 * 60 * 1000) {
      this.preCompactionSnapshots.delete(sessionId);
      this.lastCompactionTimestamp.delete(sessionId);
      return false;
    }
    
    return true;
  }
  
  /**
   * Evaluate compaction quality after the first post-compaction turn.
   * Compares what entities were active pre-compaction, which survived in the
   * summary, and which the model actually referenced in its response.
   *
   * Call this from afterTurn() when isFirstTurnAfterCompaction returns true.
   */
  evaluateCompactionQuality(params: {
    sessionId: string;
    summaryText: string;
    modelResponseText: string;
    entityMatchers: Map<string, RegExp>;
  }): CompactionFeedbackEntry | null {
    const { sessionId, summaryText, modelResponseText, entityMatchers } = params;
    
    const preEntities = this.preCompactionSnapshots.get(sessionId);
    if (!preEntities) return null;
    
    // Clean up snapshot (one-shot)
    this.preCompactionSnapshots.delete(sessionId);
    
    // Find which pre-compaction entities appear in the summary
    const postSummaryEntities = preEntities.filter(entityId => {
      const matcher = entityMatchers.get(entityId);
      return matcher ? matcher.test(summaryText) : false;
    });
    
    // Find which pre-compaction entities the model referenced in its response
    const referencedEntities = preEntities.filter(entityId => {
      const matcher = entityMatchers.get(entityId);
      return matcher ? matcher.test(modelResponseText) : false;
    });
    
    // Missing: entities the model referenced but that weren't in the summary
    const summarySet = new Set(postSummaryEntities);
    const missingEntities = referencedEntities.filter(e => !summarySet.has(e));
    
    // Survival rate: of the entities the model needed, what % survived compaction?
    const survivalRate = referencedEntities.length > 0
      ? (referencedEntities.length - missingEntities.length) / referencedEntities.length
      : 1.0;
    
    const entry: CompactionFeedbackEntry = {
      timestamp: new Date().toISOString(),
      sessionId,
      preCompactionEntities: preEntities,
      postCompactionSummaryEntities: postSummaryEntities,
      missingEntities,
      referencedPostCompaction: referencedEntities,
      survivalRate: Math.round(survivalRate * 100) / 100,
    };
    
    // Log to JSONL
    this.appendLog(entry);
    
    return entry;
  }
  
  /**
   * Get aggregate statistics from the feedback log.
   * Reads the log file and computes averages.
   */
  getStats(): {
    averageSurvivalRate: number;
    mostLostEntities: [string, number][];
    totalCompactions: number;
  } {
    const entries = this.readLog();
    if (entries.length === 0) {
      return { averageSurvivalRate: 1.0, mostLostEntities: [], totalCompactions: 0 };
    }
    
    const avgRate = entries.reduce((sum, e) => sum + e.survivalRate, 0) / entries.length;
    
    // Count entity losses
    const lossCount = new Map<string, number>();
    for (const entry of entries) {
      for (const entity of entry.missingEntities) {
        lossCount.set(entity, (lossCount.get(entity) ?? 0) + 1);
      }
    }
    
    const mostLost = Array.from(lossCount.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    
    return {
      averageSurvivalRate: Math.round(avgRate * 100) / 100,
      mostLostEntities: mostLost,
      totalCompactions: entries.length,
    };
  }
  
  /**
   * Clear in-memory state.
   */
  clear(): void {
    this.preCompactionSnapshots.clear();
    this.lastCompactionTimestamp.clear();
  }
  
  // Private
  
  private appendLog(entry: CompactionFeedbackEntry): void {
    try {
      const dir = path.dirname(this.logPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      
      // Check size and rotate if needed (check before append)
      const existing = this.readLog();
      if (existing.length + 1 >= MAX_LOG_ENTRIES) {
        // Keep last half
        const kept = existing.slice(existing.length - Math.floor(MAX_LOG_ENTRIES / 2));
        kept.push(entry);
        const content = kept.map(e => JSON.stringify(e)).join('\n') + '\n';
        fs.writeFileSync(this.logPath, content, 'utf8');
        return;
      }
      
      fs.appendFileSync(this.logPath, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // Best-effort logging
    }
  }
  
  private readLog(): CompactionFeedbackEntry[] {
    try {
      const content = fs.readFileSync(this.logPath, 'utf8');
      return content.trim().split('\n')
        .filter(line => line.trim())
        .map(line => {
          try { return JSON.parse(line) as CompactionFeedbackEntry; }
          catch { return null; }
        })
        .filter((e): e is CompactionFeedbackEntry => e !== null);
    } catch {
      return [];
    }
  }
}