import type { EntityIndex } from '../recall/entity-lookup.js';

export interface ActiveEntityInfo {
  entityId: string;
  weight: number;
  lastMentionTurn: number;
}

/**
 * Build the ## Active Entities section for the compaction summary.
 * Top 15 by weight, ties broken by recency (lastMentionTurn).
 * Each entry: display name, weight, one-line status from entity index.
 */
export function buildEntityStateSummary(params: {
  activeEntities: ActiveEntityInfo[];
  entityIndex: EntityIndex | null;
  maxEntities?: number;  // default 15
}): string {
  const { activeEntities, entityIndex, maxEntities = 15 } = params;
  if (activeEntities.length === 0) return '';
  
  // Sort by weight desc, then lastMentionTurn desc (most recent first)
  const sorted = [...activeEntities].sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    return b.lastMentionTurn - a.lastMentionTurn;
  });
  
  const top = sorted.slice(0, maxEntities);
  
  const lines = top.map(entity => {
    const displayName = entityIndex?.entityDisplayNames[entity.entityId] ?? entity.entityId;
    // EntityIndex.entities maps entityId -> file paths; summaries maps file path -> summary
    // Get the first file's summary if available
    const filePaths = entityIndex?.entities[entity.entityId];
    const summary = filePaths?.length ? (entityIndex?.summaries[filePaths[0]] ?? '') : '';
    const weightStr = entity.weight.toFixed(2);
    
    if (summary) {
      // Truncate summary to ~100 chars
      const shortSummary = summary.length > 100 ? summary.slice(0, 97) + '...' : summary;
      return `- **${displayName}** (weight: ${weightStr}) — ${shortSummary}`;
    }
    return `- **${displayName}** (weight: ${weightStr})`;
  });
  
  return `\n\n## Active Entities\n${lines.join('\n')}`;
}