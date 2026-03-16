#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";

function collectMarkdownFiles(rootDir: string): string[] {
  const files: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        files.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return files.sort();
}

function hasFrontmatter(content: string): boolean {
  if (!content.startsWith("---\n") && !content.startsWith("---\r\n")) return false;
  return content.indexOf("\n---", 4) !== -1 || content.indexOf("\r\n---", 4) !== -1;
}

function todayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildStubFrontmatter(): string {
  return [
    "---",
    "tags: []",
    "entities: []",
    "related: []",
    `updated: ${todayIsoDate()}`,
    "---",
    "",
  ].join("\n");
}

function printUsage() {
  console.log("Usage: tsx bootstrap.ts <directory> [--write|--dry-run]");
}

async function main() {
  const writeMode = process.argv.includes("--write");
  const dryRun = !writeMode || process.argv.includes("--dry-run");
  const targetDir = process.argv.slice(2).find((arg) => !arg.startsWith("--"));

  if (!targetDir) {
    printUsage();
    process.exit(1);
  }

  const rootDir = path.resolve(targetDir);
  if (!fs.existsSync(rootDir)) {
    console.error(`Directory not found: ${rootDir}`);
    process.exit(1);
  }

  const files = collectMarkdownFiles(rootDir);
  const withFrontmatter: string[] = [];
  const withoutFrontmatter: string[] = [];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf-8");
    const relPath = path.relative(rootDir, filePath);
    if (hasFrontmatter(content)) {
      withFrontmatter.push(relPath);
    } else {
      withoutFrontmatter.push(relPath);
      if (writeMode) {
        fs.writeFileSync(filePath, buildStubFrontmatter() + content);
      }
    }
  }

  console.log(`Scanned ${files.length} markdown file(s) in ${rootDir}`);
  console.log(`  With frontmatter: ${withFrontmatter.length}`);
  console.log(`  Without frontmatter: ${withoutFrontmatter.length}`);
  console.log(`  Mode: ${writeMode ? "write" : "dry-run"}`);

  if (withFrontmatter.length > 0) {
    console.log("\nFiles that already have frontmatter:");
    for (const file of withFrontmatter) {
      console.log(`  ✓ ${file}`);
    }
  }

  if (withoutFrontmatter.length > 0) {
    console.log(`\nFiles that ${writeMode ? "were updated with" : "need"} stub frontmatter:`);
    for (const file of withoutFrontmatter) {
      console.log(`  • ${file}`);
      console.log("    ---");
      console.log("    tags: []");
      console.log("    entities: []");
      console.log("    related: []");
      console.log(`    updated: ${todayIsoDate()}`);
      console.log("    ---");
    }
  }

  if (withoutFrontmatter.length === 0) {
    console.log("\nNothing to bootstrap.");
  } else if (dryRun && !writeMode) {
    console.log("\nDry run only. Re-run with --write to prepend stubs.");
  }
}

main();
