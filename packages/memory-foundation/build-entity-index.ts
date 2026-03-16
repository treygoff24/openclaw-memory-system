#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

function parseFrontmatter(content: string): Record<string, unknown> | null {
  if (!content.startsWith("---")) return null;
  const endIdx = content.indexOf("\n---", 3);
  if (endIdx === -1) return null;

  try {
    return parseYaml(content.slice(4, endIdx)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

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

export async function buildEntityIndex(workspaceDir: string): Promise<EntityIndex> {
  const memoryDir = path.join(workspaceDir, "memory");
  const memoryMdPath = path.join(workspaceDir, "MEMORY.md");
  const index: EntityIndex = {
    entities: {},
    entityDisplayNames: {},
    tags: {},
    summaries: {},
    priorities: {},
    related: {},
    buildTime: new Date().toISOString(),
    fileCount: 0,
  };

  const files: string[] = [];

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) files.push(full);
    }
  }

  walk(memoryDir);
  if (fs.existsSync(memoryMdPath)) files.push(memoryMdPath);

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf-8");
    const frontmatter = parseFrontmatter(content);
    if (!frontmatter) continue;

    const relPath = path.relative(workspaceDir, filePath);
    index.fileCount++;

    const entities = Array.isArray(frontmatter.entities) ? (frontmatter.entities as string[]) : [];
    for (const entity of entities) {
      const key = entity.toLowerCase();
      if (!index.entities[key]) index.entities[key] = [];
      if (!index.entities[key].includes(relPath)) index.entities[key].push(relPath);
      if (!index.entityDisplayNames[key]) index.entityDisplayNames[key] = entity;
    }

    const tags = Array.isArray(frontmatter.tags) ? (frontmatter.tags as string[]) : [];
    for (const tag of tags) {
      if (!index.tags[tag]) index.tags[tag] = [];
      if (!index.tags[tag].includes(relPath)) index.tags[tag].push(relPath);
    }

    if (typeof frontmatter.summary === "string") index.summaries[relPath] = frontmatter.summary;
    if (typeof frontmatter.priority === "string") index.priorities[relPath] = frontmatter.priority;

    const related = Array.isArray(frontmatter.related) ? (frontmatter.related as string[]) : [];
    if (related.length > 0) index.related[relPath] = related;
  }

  return index;
}

const scriptName = path.basename(process.argv[1] ?? "");
if (scriptName.startsWith("build-entity-index")) {
  const workspaceDir = process.argv[2] || path.join(process.env.HOME ?? "", ".openclaw", "workspace");

  buildEntityIndex(workspaceDir).then((index) => {
    const outPath = path.join(workspaceDir, "memory", "entity-index.json");
    const tmpPath = `${outPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(index, null, 2));
    fs.renameSync(tmpPath, outPath);
    console.log(
      `Built entity index: ${index.fileCount} files, ${Object.keys(index.entities).length} entities, ${Object.keys(index.tags).length} tags`,
    );
  });
}
