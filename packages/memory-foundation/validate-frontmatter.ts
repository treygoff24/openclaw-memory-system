#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

const REQUIRED_FIELDS = ["tags", "entities", "related", "updated"] as const;
const VALID_PRIORITIES = new Set(["high", "normal", "low"]);

type ValidationResult = {
  file: string;
  valid: boolean;
  errors: string[];
};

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

function extractFrontmatter(content: string): string | null {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function validateFile(filePath: string, rootDir: string): ValidationResult {
  const relPath = path.relative(rootDir, filePath);
  const content = fs.readFileSync(filePath, "utf-8");
  const errors: string[] = [];
  const rawFrontmatter = extractFrontmatter(content);

  if (rawFrontmatter === null) {
    return {
      file: relPath,
      valid: false,
      errors: ["Missing YAML frontmatter block"],
    };
  }

  let frontmatter: Record<string, unknown>;
  try {
    frontmatter = (parseYaml(rawFrontmatter) ?? {}) as Record<string, unknown>;
  } catch (error) {
    return {
      file: relPath,
      valid: false,
      errors: [
        `Invalid YAML: ${error instanceof Error ? error.message : "unknown parsing error"}`,
      ],
    };
  }

  for (const field of REQUIRED_FIELDS) {
    if (!(field in frontmatter)) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if ("tags" in frontmatter && !isStringArray(frontmatter.tags)) {
    errors.push("tags must be an array of strings");
  }

  if ("entities" in frontmatter && !isStringArray(frontmatter.entities)) {
    errors.push("entities must be an array of strings");
  }

  if ("related" in frontmatter && !isStringArray(frontmatter.related)) {
    errors.push("related must be an array of strings");
  }

  if ("updated" in frontmatter) {
    if (typeof frontmatter.updated !== "string") {
      errors.push("updated must be a string in YYYY-MM-DD form");
    } else if (Number.isNaN(new Date(frontmatter.updated).getTime())) {
      errors.push("updated must be a valid date string");
    }
  }

  if ("summary" in frontmatter && typeof frontmatter.summary !== "string") {
    errors.push("summary must be a string when present");
  }

  if (
    "priority" in frontmatter &&
    (typeof frontmatter.priority !== "string" || !VALID_PRIORITIES.has(frontmatter.priority))
  ) {
    errors.push("priority must be one of: high, normal, low");
  }

  return {
    file: relPath,
    valid: errors.length === 0,
    errors,
  };
}

function printUsage() {
  console.log("Usage: tsx validate-frontmatter.ts <directory>");
}

async function main() {
  const targetDir = process.argv[2];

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
  const results = files.map((filePath) => validateFile(filePath, rootDir));
  const invalid = results.filter((result) => !result.valid);

  if (results.length === 0) {
    console.log(`No markdown files found in ${rootDir}`);
    process.exit(0);
  }

  if (invalid.length === 0) {
    console.log(`Validated ${results.length} markdown file(s): all frontmatter is valid.`);
    process.exit(0);
  }

  console.error(`Found ${invalid.length} invalid file(s) out of ${results.length}:`);
  for (const result of invalid) {
    console.error(`\n- ${result.file}`);
    for (const error of result.errors) {
      console.error(`  • ${error}`);
    }
  }

  process.exit(1);
}

main();
