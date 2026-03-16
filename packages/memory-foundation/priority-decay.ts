#!/usr/bin/env tsx
/**
 * Nightly priority decay for markdown memory files.
 *
 * Demotion rules:
 * - high -> normal after 14 days
 * - normal -> low after 60 days
 * - episodic -> low after 30 days
 *
 * Protected files:
 * - files tagged person
 * - files referenced in memory/projects/active.md
 *
 * Usage:
 *   npx tsx priority-decay.ts /path/to/workspace [--dry-run]
 */

import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

interface DecayResult {
  demoted: Array<{ file: string; from: string; to: string; reason: string }>;
  skipped: Array<{ file: string; reason: string }>;
}

const dryRun = process.argv.includes("--dry-run");

export async function runPriorityDecay(
  workspaceDir: string,
  dryRunMode: boolean = false,
): Promise<DecayResult> {
  const memoryDir = path.join(workspaceDir, "memory");
  const activePath = path.join(memoryDir, "projects", "active.md");
  const now = Date.now();
  const DAY_MS = 86_400_000;
  const result: DecayResult = { demoted: [], skipped: [] };

  const activeFiles = new Set<string>();
  if (fs.existsSync(activePath)) {
    const activeContent = fs.readFileSync(activePath, "utf-8");
    for (const match of activeContent.matchAll(/[\w\-\/]+\.md/g)) {
      activeFiles.add(match[0]);
    }
  }

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) processFile(full);
    }
  }

  function processFile(filePath: string) {
    const content = fs.readFileSync(filePath, "utf-8");
    if (!content.startsWith("---")) return;

    const endIdx = content.indexOf("\n---", 3);
    if (endIdx === -1) return;

    let frontmatter: Record<string, unknown>;
    try {
      frontmatter = parseYaml(content.slice(4, endIdx)) as Record<string, unknown>;
    } catch {
      return;
    }

    const relPath = path.relative(workspaceDir, filePath);
    const relToMemory = path.relative(memoryDir, filePath);
    const priority = typeof frontmatter.priority === "string" ? frontmatter.priority : "normal";
    const updatedStr = typeof frontmatter.updated === "string" ? frontmatter.updated : null;
    const tags = Array.isArray(frontmatter.tags) ? (frontmatter.tags as string[]) : [];

    if (!updatedStr) return;

    const updatedDate = new Date(updatedStr);
    if (Number.isNaN(updatedDate.getTime())) return;

    const ageDays = (now - updatedDate.getTime()) / DAY_MS;

    if (tags.includes("person")) {
      result.skipped.push({ file: relPath, reason: "person-tagged files are protected" });
      return;
    }

    if (activeFiles.has(relToMemory) || activeFiles.has(relPath)) {
      result.skipped.push({ file: relPath, reason: "listed in memory/projects/active.md" });
      return;
    }

    let newPriority = priority;
    let demotionReason = "";

    if (tags.includes("episodic") && ageDays > 30 && priority !== "low") {
      newPriority = "low";
      demotionReason = "episodic memory older than 30 days";
    } else if (priority === "high" && ageDays > 14) {
      newPriority = "normal";
      demotionReason = "high priority older than 14 days";
    } else if (priority === "normal" && ageDays > 60) {
      newPriority = "low";
      demotionReason = "normal priority older than 60 days";
    }

    if (newPriority !== priority) {
      if (dryRunMode) {
        result.demoted.push({ file: relPath, from: priority, to: newPriority, reason: demotionReason });
        return;
      }

      const frontmatterSection = content.slice(0, endIdx + 4);
      const bodySection = content.slice(endIdx + 4);

      let updatedFrontmatter = frontmatterSection.replace(
        /^(\s*)priority:\s*.+$/m,
        `$1priority: ${newPriority}`,
      );

      if (updatedFrontmatter === frontmatterSection) {
        updatedFrontmatter = frontmatterSection.replace(/\n---$/, `\npriority: ${newPriority}\n---`);
      }

      fs.writeFileSync(filePath, updatedFrontmatter + bodySection);
      result.demoted.push({ file: relPath, from: priority, to: newPriority, reason: demotionReason });
    }
  }

  walk(memoryDir);
  return result;
}

const scriptName = path.basename(process.argv[1] ?? "");
const isPriorityDecay = scriptName.startsWith("priority-decay") || process.argv[1]?.includes("priority-decay");

if (isPriorityDecay) {
  let workspaceDir: string | undefined;
  for (let i = 2; i < process.argv.length; i++) {
    if (!process.argv[i].startsWith("--")) {
      workspaceDir = process.argv[i];
      break;
    }
  }

  workspaceDir = workspaceDir || path.join(process.env.HOME ?? "", ".openclaw", "workspace");

  if (dryRun) {
    console.log("Dry run: no files will be modified.\n");
  }

  runPriorityDecay(workspaceDir, dryRun).then((result) => {
    console.log("Priority decay results:");
    console.log(`  Demoted: ${result.demoted.length}`);
    console.log(`  Skipped: ${result.skipped.length}`);
    console.log("");

    if (result.demoted.length > 0) {
      console.log("Demotions:");
      for (const item of result.demoted) {
        console.log(`  ${item.file}: ${item.from} -> ${item.to} (${item.reason})`);
      }
      console.log("");
    }

    if (result.skipped.length > 0) {
      console.log("Skipped:");
      for (const item of result.skipped) {
        console.log(`  ${item.file}: ${item.reason}`);
      }
      console.log("");
    }

    if (result.demoted.length === 0 && result.skipped.length === 0) {
      console.log("  No memory files found to process.");
    }

    if (dryRun) {
      console.log("Dry run complete.");
    }
  });
}
