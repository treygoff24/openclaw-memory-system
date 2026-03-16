# @openclaw-community/memory-foundation

`memory-foundation` is the lowest layer of a markdown-based memory system for AI agents.

It gives you the boring-but-essential pieces that make the rest of the memory stack reliable:
- a shared frontmatter schema
- a validator for markdown notes
- a bootstrap script for legacy notes
- an entity index builder
- a nightly priority decay script
- a tuned retrieval preset
- a Git pre-commit hook to catch malformed notes early

## Why this package exists

Agent memory systems usually fail for very ordinary reasons:
- notes are missing structure
- fields drift over time
- search tuning is implicit or tribal knowledge
- old notes pile up without any lifecycle management
- every workspace reinvents the same setup scripts

This package turns those ad hoc conventions into reusable, inspectable files.

## What it does

### 1. Standardizes note metadata
The package defines a small frontmatter contract for markdown notes:
- required: `tags`, `entities`, `related`, `updated`
- optional: `summary`, `priority`

That schema is documented in `schema.md` and intentionally small enough to adopt without a giant migration project.

### 2. Validates memory notes
`validate-frontmatter.ts` recursively scans a directory of markdown files and reports which notes are missing or misusing the required fields.

### 3. Bootstraps legacy note collections
`bootstrap.ts` helps when a workspace already has years of markdown notes but no frontmatter discipline. It reports which files already conform and can prepend stub frontmatter to the ones that do not.

### 4. Builds an entity index
`build-entity-index.ts` walks `memory/` and optional `MEMORY.md`, then builds `memory/entity-index.json` so retrieval systems and agents can look up entity-to-note mappings quickly.

### 5. Manages note priority over time
`priority-decay.ts` applies simple aging rules so stale notes naturally become less prominent unless they are protected by tags or active references.

### 6. Ships a starting retrieval preset
`search-config.json` captures a practical hybrid-search baseline for vector + text retrieval, diversification, temporal decay, and candidate expansion.

## How it fits into a larger system

Think of the full memory stack in layers:

1. **Foundation** — schema, validation, bootstrapping, indexing, maintenance
2. **Search** — embeddings, hybrid ranking, reranking, retrieval APIs
3. **Agent behavior** — when to read memory, what to write, how to summarize, how to compact
4. **Applications** — assistants, workflows, autonomous agents, dashboards

This package is layer 1. It does not try to solve everything. It makes the memory substrate dependable so higher-level components have something solid to build on.

## Included files

- `schema.md` — frontmatter standard
- `search-config.json` — tuned retrieval preset
- `tuning-rationale.md` — explanation of the default search values
- `validate-frontmatter.ts` — validation CLI
- `bootstrap.ts` — frontmatter bootstrap CLI
- `build-entity-index.ts` — entity index builder
- `priority-decay.ts` — priority lifecycle script
- `pre-commit-hook.sh` — Git hook for staged memory note checks
- `AGENT_BUILD_GUIDE.md` — step-by-step installation spec for agents

## Quick start

Install:

```bash
npm install --save-dev @openclaw-community/memory-foundation
```

Validate an existing memory tree:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/validate-frontmatter.ts ./memory
```

Bootstrap missing frontmatter stubs:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/bootstrap.ts ./memory --dry-run
npx tsx node_modules/@openclaw-community/memory-foundation/bootstrap.ts ./memory --write
```

Build the entity index:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/build-entity-index.ts .
```

Run nightly priority decay:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/priority-decay.ts . --dry-run
```

## Design principles

- **Small surface area** — only a few required fields
- **Human-readable first** — plain markdown and YAML, not a proprietary database
- **Agent-compatible** — easy for tools to validate, index, and update
- **Safe defaults** — useful out of the box, adjustable later
- **Portable** — no personal paths, names, or environment-specific assumptions

## Non-goals

This package does **not** include:
- a vector database
- embedding generation code
- LLM prompts for summarization or compaction
- product-specific APIs
- any personal memory data

## Example note

```yaml
---
tags:
  - project
  - software
entities:
  - Meridian Atlas
  - Meridian Atlas Console
related:
  - software/meridian-atlas-console.md
updated: 2026-03-15
summary: Fictional project brief for the Meridian Atlas console rebuild.
priority: normal
---
```

All examples in this package are synthetic. No real people, projects, or private data are included.
