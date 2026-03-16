import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

// Types matching OpenClaw's session file format
export interface SessionHeader {
  type: 'session';
  version: number;
  id: string;
  timestamp: string;
  cwd: string;
  parentSession?: string;
}

export interface SessionEntryBase {
  type: string;
  id: string;
  parentId: string | null;
  timestamp: string;
}

export interface CompactionEntry extends SessionEntryBase {
  type: 'compaction';
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  details?: unknown;
  fromHook?: boolean;
}

export type FileEntry = SessionHeader | SessionEntryBase;

/** Generate a unique 8-char hex ID */
function generateId(existing: Set<string>): string {
  for (let i = 0; i < 100; i++) {
    const id = randomUUID().slice(0, 8);
    if (!existing.has(id)) return id;
  }
  return randomUUID();
}

/** Read a JSONL session file into parsed entries (Fix 4: throw on malformed lines) */
export async function readTranscript(sessionFile: string): Promise<FileEntry[]> {
  const content = await fsp.readFile(sessionFile, 'utf8');
  const entries: FileEntry[] = [];
  const lines = content.trim().split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch (err) {
      throw new Error(`Malformed JSONL at line ${i + 1} in ${sessionFile}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return entries;
}

/** Atomic write: write to temp file then rename (Fix 9: prevent collision with randomUUID) */
export async function atomicWrite(targetPath: string, content: string): Promise<void> {
  const tmpPath = `${targetPath}.tmp.${Date.now()}.${randomUUID().slice(0, 8)}`;
  await fsp.writeFile(tmpPath, content, 'utf8');
  await fsp.rename(tmpPath, targetPath);
}

/** Write a compacted session file atomically */
export async function writeCompactedTranscript(params: {
  sessionFile: string;
  header: SessionHeader;
  compactionEntry: CompactionEntry;
  keptEntries: FileEntry[];
}): Promise<void> {
  const lines = [
    JSON.stringify(params.header),
    JSON.stringify(params.compactionEntry),
    ...params.keptEntries.map(e => JSON.stringify(e)),
  ];
  const content = lines.join('\n') + '\n';
  await atomicWrite(params.sessionFile, content);
}

/** Build a CompactionEntry with proper schema compliance */
export function buildCompactionEntry(params: {
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  parentId: string | null;
  existingIds: Set<string>;
  details?: unknown;
}): CompactionEntry {
  return {
    type: 'compaction',
    id: generateId(params.existingIds),
    parentId: params.parentId,
    timestamp: new Date().toISOString(),
    summary: params.summary,
    firstKeptEntryId: params.firstKeptEntryId,
    tokensBefore: params.tokensBefore,
    details: params.details,
    fromHook: true,
  };
}

/** Find cut point: split entries into summarize vs. keep regions */
export function findCutPoint(params: {
  entries: FileEntry[];
  keepRecentTokens: number;
  estimateTokensFn: (entry: FileEntry) => number;
}): { toSummarize: FileEntry[]; toKeep: FileEntry[]; firstKeptEntryId: string } {
  // Walk from the end, accumulating tokens until we hit keepRecentTokens
  // Everything before that is "to summarize", everything after is "to keep"
  // Only count 'message' entries for token estimation
  const { entries, keepRecentTokens, estimateTokensFn } = params;
  
  // Filter to just session entries (not the header)
  const sessionEntries = entries.filter(e => e.type !== 'session');
  
  // Edge case: 0 budget means summarize everything
  if (keepRecentTokens <= 0) {
    return { toSummarize: sessionEntries, toKeep: [], firstKeptEntryId: '' };
  }
  
  let keptTokens = 0;
  let cutIndex = sessionEntries.length;
  
  for (let i = sessionEntries.length - 1; i >= 0; i--) {
    const tokens = estimateTokensFn(sessionEntries[i]);
    if (keptTokens + tokens > keepRecentTokens && cutIndex < sessionEntries.length) {
      break;
    }
    keptTokens += tokens;
    cutIndex = i;
  }
  
  const toSummarize = sessionEntries.slice(0, cutIndex);
  const toKeep = sessionEntries.slice(cutIndex);
  const firstKeptEntryId = toKeep.length > 0 ? (toKeep[0] as SessionEntryBase).id : '';
  
  return { toSummarize, toKeep, firstKeptEntryId };
}

/** Split preserved recent turns from summarizable messages */
export function splitPreservedRecentTurns(params: {
  entries: FileEntry[];
  recentTurnsPreserve: number;
}): { summarizable: FileEntry[]; preserved: FileEntry[] } {
  const { entries, recentTurnsPreserve } = params;
  if (recentTurnsPreserve <= 0) {
    return { summarizable: entries, preserved: [] };
  }
  
  // Find the last N user messages and their associated assistant/toolResult responses
  const userIndexes: number[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as any;
    if (entry.type === 'message' && entry.message?.role === 'user') {
      userIndexes.push(i);
    }
  }
  
  if (userIndexes.length === 0) {
    return { summarizable: entries, preserved: [] };
  }
  
  const preserveFromIndex = userIndexes.length >= recentTurnsPreserve
    ? userIndexes[userIndexes.length - recentTurnsPreserve]
    : userIndexes[0];
  
  return {
    summarizable: entries.slice(0, preserveFromIndex),
    preserved: entries.slice(preserveFromIndex),
  };
}