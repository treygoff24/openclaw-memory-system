# Build Guide — Full System Installation

This guide walks through installing the complete memory system from scratch. Designed for AI agents (point your agent at this file) but readable by humans.

## Prerequisites

- OpenClaw v2026.3.7 or later, running and configured
- Node.js v25.x with `tsx` installed globally (`npm i -g tsx`)
- TypeScript 5.9+
- A `memory/` directory in your OpenClaw workspace
- An embedding provider API key (Voyage AI recommended: `VOYAGE_API_KEY`)

## Phase 1: Memory Foundation

### Step 1: Set up the frontmatter standard

Read `packages/memory-foundation/schema.md`. This defines the YAML frontmatter that every memory file must have.

### Step 2: Bootstrap existing files

If you have existing markdown notes in your `memory/` directory:

```bash
cd packages/memory-foundation
tsx bootstrap.ts ~/path/to/your/workspace/memory --dry-run
```

Review the output. When satisfied:

```bash
tsx bootstrap.ts ~/path/to/your/workspace/memory --write
```

This adds stub frontmatter to files that don't have it.

### Step 3: Validate

```bash
tsx validate-frontmatter.ts ~/path/to/your/workspace/memory
```

All files should pass. Fix any failures before proceeding.

### Step 4: Install the pre-commit hook

```bash
cp pre-commit-hook.sh ~/path/to/your/workspace/memory/.git/hooks/pre-commit
chmod +x ~/path/to/your/workspace/memory/.git/hooks/pre-commit
```

If your memory directory isn't git-tracked yet:

```bash
cd ~/path/to/your/workspace/memory
git init
git add -A
git commit -m "Initial memory commit"
```

### Step 5: Build the entity index

```bash
tsx build-entity-index.ts ~/path/to/your/workspace
```

This creates `entity-index.json` in your workspace. Verify it contains your entities.

### Step 6: Configure search

Copy the settings from `search-config.json` into your `openclaw.json` under the `memorySearch` section. Restart the gateway.

### Step 7: Set up nightly cron

Add a cron job to rebuild the entity index nightly. In your OpenClaw cron config:

```json
{
  "name": "Entity Index Rebuild",
  "schedule": "0 4 * * *",
  "isolated": true,
  "model": "sonnet",
  "timeout": 300,
  "prompt": "Run: tsx /path/to/build-entity-index.ts /path/to/workspace"
}
```

### Acceptance test

- `validate-frontmatter.ts` exits with code 0
- `entity-index.json` exists and contains entities matching your files
- `memory_search` returns relevant results for known topics

## Phase 2: Lumen Context Plugin

### Step 1: Install the plugin

```bash
cp -r packages/lumen-context ~/.openclaw/extensions/lumen-context
cd ~/.openclaw/extensions/lumen-context
npm install
```

### Step 2: Register in OpenClaw

Add to your `openclaw.json`:

```json
{
  "plugins": {
    "slots": {
      "contextEngine": "lumen-context"
    },
    "entries": {
      "lumenContext": {
        "config": {
          "phases": {
            "corePort": true,
            "dynamicAssembly": false,
            "fullCompaction": false,
            "compactionTakeover": false
          }
        }
      }
    }
  }
}
```

Start with only `corePort` enabled. This gives you basic passive recall.

### Step 3: Restart and verify

```bash
openclaw gateway restart --soft
```

Check the logs for successful plugin registration. The `[Passive Recall]` block should appear in your system prompt when you mention a known entity.

### Step 4: Enable features incrementally

Once basic recall works, enable flags one at a time:

1. `dynamicAssembly: true` — entity-weighted context selection
2. `fullCompaction: true` — shadow compaction logging (analysis only)
3. `compactionTakeover: true` — replace default compaction with the smart engine
4. Enable remaining flags as needed (see SPEC.md for descriptions)

Restart the gateway after each config change.

### Acceptance test

- Gateway starts without errors
- Passive recall block appears when you mention a known entity
- `npm test` in the plugin directory passes all tests

## Phase 3: Evaluation

### Step 1: Design queries

Read `packages/evals/methodology.md`. Design 14 test queries across 3 categories for your specific setup.

### Step 2: Run the eval

Execute each query through `memory_search`. Score results using the rubric in `scoring-rubric.md`.

### Step 3: Tune

If Category B relevance is below 4.0/5, adjust search config (lower minScore, adjust weights). If Category C noise is below 3.5/5, raise minScore or increase MMR lambda.

## Maintenance

See `docs/maintenance-crons.md` for the recommended cron pipeline:
- Nightly episodic cleanup
- Nightly entity index rebuild
- Nightly project dashboard refresh
- Weekly structural audit

## Troubleshooting

**Passive recall not firing:** Check that `entity-index.json` exists in your workspace and contains the entities you expect. Rebuild it with `build-entity-index.ts`.

**Search returning too few results:** Lower `minScore` (try 0.20). Increase `candidateMultiplier` (try 8).

**Search returning noisy results:** Raise `minScore` (try 0.30). Increase MMR lambda (try 0.75).

**Compaction losing important context:** Enable `identifierBinding` and `relationalPinning`. Check that `memoryAwareCompaction` is on so facts in persistent files can be safely dropped from conversation history.

**Subagents can't access memory:** Add `memory_search` and `memory_get` to `tools.subagents.tools.alsoAllow` in your config.
