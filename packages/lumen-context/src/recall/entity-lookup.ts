/**
 * entity-lookup.ts
 *
 * Ported from hooks/passive-recall/entity-lookup.ts.
 * Key differences:
 * - No module-level cache; index + matchers are passed as parameters.
 * - Exports EntityIndex type, RecallResult type, buildMatchers, escapeRegex.
 */

// ── types ──────────────────────────────────────────────────────────────────

export type RecallResult = { text: string; estimatedTokens: number; entityId?: string };

export type EntityIndex = {
  entities: Record<string, string[]>;
  entityDisplayNames: Record<string, string>;
  tags: Record<string, string[]>;
  summaries: Record<string, string>;
  priorities: Record<string, string>;
  related: Record<string, string[]>;
  buildTime: string;
  fileCount: number;
};

// ── utilities ──────────────────────────────────────────────────────────────

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build a boundary-aware regex for an entity key.
 * Uses \b when the key starts/ends with word characters,
 * otherwise uses lookahead/lookbehind for whitespace or string boundaries.
 */
function buildEntityRegex(key: string): RegExp {
  const escaped = escapeRegex(key);
  // \b only works at word-character boundaries. For keys that start/end with
  // non-word characters (punctuation, accented chars, etc.), use (?<=\s|^) / (?=\s|$).
  const startsWithWord = /^\w/.test(key);
  const endsWithWord = /\w$/.test(key);
  const prefix = startsWithWord ? '\\b' : '(?<=\\s|^)';
  const suffix = endsWithWord ? '\\b' : '(?=\\s|$)';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'i');
}

export function buildMatchers(index: EntityIndex): Map<string, RegExp> {
  const matchers = new Map<string, RegExp>();
  for (const entityKey of Object.keys(index.entities)) {
    if (entityKey.length < 2) continue;
    matchers.set(entityKey, buildEntityRegex(entityKey));
  }
  return matchers;
}

// ── core lookup ────────────────────────────────────────────────────────────

export async function lookupEntities(params: {
  message: string;
  index: EntityIndex;
  matchers: Map<string, RegExp>;
  maxResults: number;
  tokenBudget: number;
}): Promise<RecallResult[]> {
  const { message, index, matchers, maxResults, tokenBudget } = params;

  const matchedFiles = new Map<
    string,
    { entityIds: string[]; displayNames: string[]; priority: string; summary: string }
  >();

  for (const [entityKey, files] of Object.entries(index.entities)) {
    const regex = matchers.get(entityKey);
    if (!regex || !regex.test(message)) continue;
    const displayName = index.entityDisplayNames[entityKey] ?? entityKey;
    for (const file of files) {
      const existing = matchedFiles.get(file);
      if (!existing) {
        matchedFiles.set(file, {
          entityIds: [entityKey],
          displayNames: [displayName],
          priority: index.priorities[file] ?? "normal",
          summary: index.summaries[file] ?? "",
        });
      } else {
        if (!existing.entityIds.includes(entityKey)) {
          existing.entityIds.push(entityKey);
          existing.displayNames.push(displayName);
        }
      }
    }
  }

  if (matchedFiles.size === 0) return [];

  const priorityOrder: Record<string, number> = { high: 0, normal: 1, low: 2 };
  const sorted = Array.from(matchedFiles.entries()).sort(([, a], [, b]) => {
    const pa = priorityOrder[a.priority.toLowerCase()] ?? 1;
    const pb = priorityOrder[b.priority.toLowerCase()] ?? 1;
    if (pa !== pb) return pa - pb;
    return b.entityIds.length - a.entityIds.length;
  });

  const results: RecallResult[] = [];
  let tokensUsed = 0;

  for (const [filePath, info] of sorted.slice(0, maxResults)) {
    const line = info.summary
      ? `- **${filePath}** (${info.displayNames.join(", ")}): ${info.summary}`
      : `- **${filePath}** (matched: ${info.displayNames.join(", ")})`;
    const estimatedTokens = Math.ceil(line.length / 3.5);
    if (tokensUsed + estimatedTokens > tokenBudget) break;
    // Use first entity ID as the primary entity for this result
    results.push({ text: line, estimatedTokens, entityId: info.entityIds[0] });
    tokensUsed += estimatedTokens;

    const related = index.related[filePath] ?? [];
    for (const relFile of related.slice(0, 2)) {
      const relSummary =
        index.summaries[relFile] ?? index.summaries[`memory/${relFile}`];
      if (relSummary) {
        const relLine = `  -> related: **${relFile}**: ${relSummary}`;
        const relTokens = Math.ceil(relLine.length / 3.5);
        if (tokensUsed + relTokens > tokenBudget) break;
        // Related files don't directly represent a matched entity
        results.push({ text: relLine, estimatedTokens: relTokens, entityId: '' });
        tokensUsed += relTokens;
      }
    }
  }

  return results;
}

// ── test utilities (mirrors original __testing pattern) ────────────────────

export const __testing = {
  escapeRegex,
  buildMatchers,
};
