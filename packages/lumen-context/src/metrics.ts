import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

export interface AssembleMetric {
  type: 'assemble';
  timestamp: string;
  sessionId: string;
  sessionKey?: string;
  latencyMs: number;
  entityCount: number;
  tokenCount: number;
}

export interface CompactionMetric {
  type: 'compaction';
  timestamp: string;
  sessionId: string;
  sessionKey?: string;
  event: 'salvage_fired' | 'salvage_skipped' | 'recovery_injected' | 'shadow_compaction' | 'compaction_takeover_success' | 'compaction_takeover_fallback';
  details?: Record<string, unknown>;
}

export interface SearchMetric {
  type: 'search';
  timestamp: string;
  sessionId: string;
  sessionKey?: string;
  latencyMs: number;
  resultCount: number;
}

export interface NudgeMetric {
  type: 'nudge';
  timestamp: string;
  sessionId: string;
  sessionKey?: string;
  nudgeType: 'memory_write' | 'skill_creation';
  turnsSinceLastAction: number;
}

export type ContextMetric =
  | AssembleMetric
  | CompactionMetric
  | SearchMetric
  | NudgeMetric;

export class MetricsLogger {
  private metricsPath: string;
  private dirEnsured = false;

  constructor(metricsPath: string) {
    this.metricsPath = metricsPath;
  }

  private pendingWrite: Promise<void> = Promise.resolve();

  /**
   * Log a metric entry as a JSONL line (append-only, async fire-and-forget).
   * Never throws; console.warn on write failure.
   */
  log(metric: ContextMetric): void {
    const line = JSON.stringify(metric) + '\n';
    this.pendingWrite = this.pendingWrite
      .then(() => this.appendAsync(line))
      .catch((err) => {
        console.warn('[MetricsLogger] Failed to write metric:', err);
      });
  }

  /**
   * Wait for all pending writes to complete. Useful for testing.
   */
  async flush(): Promise<void> {
    await this.pendingWrite;
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private async appendAsync(line: string): Promise<void> {
    if (!this.dirEnsured) {
      const dir = path.dirname(this.metricsPath);
      await fsp.mkdir(dir, { recursive: true });
      this.dirEnsured = true;
    }
    await fsp.appendFile(this.metricsPath, line, 'utf8');
  }
}
