import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { buildMatchers as buildEntityMatchers } from './entity-lookup.js';
import type { EntityIndex } from './entity-lookup.js';

export type { EntityIndex } from './entity-lookup.js';

export class EntityIndexLoader {
  private index: EntityIndex | null = null;
  private matchers: Map<string, RegExp> = new Map();
  private lastMtime: number = 0;
  private indexPath: string;
  private reloadTimer: ReturnType<typeof setInterval> | null = null;

  constructor(indexPath: string) {
    this.indexPath = indexPath;
    this.load();
  }

  /**
   * Load the index from disk synchronously.
   * Updates this.index, this.matchers, and this.lastMtime.
   * If the file doesn't exist or is unreadable, index stays null.
   */
  load(): void {
    try {
      const stat = fs.statSync(this.indexPath);
      const raw = fs.readFileSync(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as EntityIndex;
      this.index = parsed;
      this.lastMtime = stat.mtimeMs;
      this.matchers = this.buildMatchers(parsed);
    } catch {
      // File not found or parse error — leave index as null
    }
  }

  /**
   * Start a 60-second interval that checks the file's mtime and reloads if changed.
   * Uses async I/O to avoid blocking the event loop.
   */
  startWatcher(): void {
    if (this.reloadTimer !== null) return; // already running
    this.reloadTimer = setInterval(() => {
      void this.checkAndReloadAsync();
    }, 60_000);
    this.reloadTimer.unref(); // Don't prevent process exit
  }

  /**
   * Stop the mtime-check interval.
   */
  stopWatcher(): void {
    if (this.reloadTimer !== null) {
      clearInterval(this.reloadTimer);
      this.reloadTimer = null;
    }
  }

  /**
   * Return the current in-memory index (null if file never loaded).
   */
  getIndex(): EntityIndex | null {
    return this.index;
  }

  /**
   * Return the pre-built regex matchers map (entity key -> RegExp).
   */
  getMatchers(): Map<string, RegExp> {
    return this.matchers;
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  /**
   * Check the file's current mtime; reload if it has changed.
   */
  private checkAndReload(): void {
    try {
      const stat = fs.statSync(this.indexPath);
      if (stat.mtimeMs !== this.lastMtime) {
        this.load();
      }
    } catch {
      // File disappeared — leave existing index in place
    }
  }

  /**
   * Async version: check the file's current mtime and reload if changed.
   * Uses non-blocking I/O to avoid blocking the event loop.
   */
  private async checkAndReloadAsync(): Promise<void> {
    try {
      const stat = await fsp.stat(this.indexPath);
      if (stat.mtimeMs !== this.lastMtime) {
        await this.reloadAsync();
      }
    } catch {
      // File disappeared — leave existing index in place
    }
  }

  /**
   * Async version: reload the index from disk.
   * Uses non-blocking I/O to avoid blocking the event loop.
   */
  private async reloadAsync(): Promise<void> {
    try {
      const stat = await fsp.stat(this.indexPath);
      const raw = await fsp.readFile(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as EntityIndex;
      this.index = parsed;
      this.lastMtime = stat.mtimeMs;
      this.matchers = this.buildMatchers(parsed);
    } catch {
      // Parse error — leave existing index in place
    }
  }

  /**
   * Build word-boundary regex matchers for all entity keys with length >= 2.
   * Delegates to entity-lookup.ts to avoid duplication.
   */
  private buildMatchers(index: EntityIndex): Map<string, RegExp> {
    return buildEntityMatchers(index);
  }
}
