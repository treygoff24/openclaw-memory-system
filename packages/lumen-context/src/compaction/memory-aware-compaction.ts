import type { EntityIndex } from '../recall/entity-lookup.js';

export interface EntityBackupInfo {
  entityId: string;
  hasFile: boolean;
  filePath?: string;
}

/**
 * Determine which active entities have memory file backups.
 * Uses in-memory entity index data — no filesystem I/O needed.
 */
export function resolveEntityBackups(params: {
  activeEntityIds: string[];
  entityIndex: EntityIndex | null;
}): EntityBackupInfo[] {
  if (!params.entityIndex) {
    return params.activeEntityIds.map(id => ({ entityId: id, hasFile: false }));
  }

  return params.activeEntityIds.map(entityId => {
    // Entity index entries have an array of file paths: entities[entityId] = string[]
    const files = params.entityIndex!.entities[entityId] ?? [];
    const hasFile = files.length > 0;
    return {
      entityId,
      hasFile,
      filePath: hasFile ? files[0] : undefined,
    };
  });
}

/**
 * Build supplementary summarization instructions based on which entities
 * have memory file backups vs. which are orphaned.
 */
export function buildMemoryAwareInstructions(params: {
  backedUpEntities: string[]; // Can be aggressive — detail in memory files
  orphanEntities: string[]; // Must preserve — no backup exists
}): string {
  const parts: string[] = [];

  if (params.backedUpEntities.length > 0) {
    parts.push(
      'For the following entities, their details exist in persistent memory files and will be ' +
      're-surfaced automatically. Summarize briefly (name + current status only):\n' +
      params.backedUpEntities.map(e => `- ${e}`).join('\n')
    );
  }

  if (params.orphanEntities.length > 0) {
    parts.push(
      'For the following entities, this summary is the ONLY record. Preserve full context ' +
      'including decisions, status, and any important details:\n' +
      params.orphanEntities.map(e => `- ${e}`).join('\n')
    );
  }

  return parts.join('\n\n');
}