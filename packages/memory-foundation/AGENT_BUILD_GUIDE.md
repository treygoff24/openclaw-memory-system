# AGENT_BUILD_GUIDE.md

This file is an executable spec for an AI agent installing `@openclaw-community/memory-foundation` into an existing OpenClaw workspace.

## Target environment

- OpenClaw `v2026.3.7` or newer
- Node `v25.x`
- `tsx` installed and available on PATH
- A Git repository with an existing `memory/` directory in the workspace root

## Goal

Install the package, normalize existing markdown memory notes, enforce frontmatter validation, generate an entity index, and set up nightly maintenance.

## Prerequisites checklist

Before changing anything, confirm all of the following:

- `memory/` exists at the workspace root
- the workspace is a Git repository
- `node -v` reports `v25.x`
- `tsx --version` succeeds
- the agent has permission to edit files in the workspace and `.git/hooks/`

## Step 1: install the package

From the workspace root:

```bash
npm install --save-dev @openclaw-community/memory-foundation
```

If installation must happen from a local source checkout instead of a registry release:

```bash
npm install --save-dev ./packages/memory-foundation
```

## Step 2: copy in the search preset

Copy the tuned preset into a workspace-visible location.

```bash
cp node_modules/@openclaw-community/memory-foundation/search-config.json ./memory/search-config.json
```

If the workspace already has a search config, merge the `memorySearch` block instead of overwriting it.

## Step 3: install the pre-commit hook

```bash
mkdir -p .git/hooks
cp node_modules/@openclaw-community/memory-foundation/pre-commit-hook.sh .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

The hook blocks commits when staged files under `memory/` are missing required frontmatter fields.

## Step 4: bootstrap existing markdown files

Run a dry run first:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/bootstrap.ts ./memory --dry-run
```

If the output looks correct, write stub frontmatter into files that do not yet have it:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/bootstrap.ts ./memory --write
```

The stub contains:
- `tags: []`
- `entities: []`
- `related: []`
- `updated: <today>`

After writing stubs, an agent or human should fill in real metadata for important notes instead of leaving everything empty forever.

## Step 5: validate the memory tree

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/validate-frontmatter.ts ./memory
```

If validation fails, fix the reported files before continuing.

## Step 6: build the entity index

Run the indexer from the workspace root so it can see both `memory/` and optional `MEMORY.md`:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/build-entity-index.ts .
```

Expected output:
- creates or updates `memory/entity-index.json`
- prints file count, entity count, and tag count

## Step 7: set up nightly maintenance

Nightly maintenance should:
1. run priority decay
2. rebuild the entity index

Example cron entry for a workspace at `/srv/openclaw-workspace`:

```cron
0 2 * * * cd /srv/openclaw-workspace && npx tsx node_modules/@openclaw-community/memory-foundation/priority-decay.ts . && npx tsx node_modules/@openclaw-community/memory-foundation/build-entity-index.ts . >> ./memory/nightly-maintenance.log 2>&1
```

If cron is not available, use any equivalent nightly scheduler.

## Acceptance tests

An installation is accepted only if both checks pass.

### Acceptance test 1: validation

Run:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/validate-frontmatter.ts ./memory
```

Pass condition:
- zero failures

### Acceptance test 2: entity index build

Run:

```bash
npx tsx node_modules/@openclaw-community/memory-foundation/build-entity-index.ts .
```

Pass condition:
- `memory/entity-index.json` exists
- the JSON parses cleanly
- entity counts match the frontmatter in the current note set

## Common failure modes and fixes

### 1. `tsx: command not found`
**Cause:** `tsx` is not installed or not on PATH.

**Fix:** install it globally or ensure the environment exposes it before running package scripts.

### 2. `Cannot find module 'yaml'`
**Cause:** package install did not complete, or dependencies are missing.

**Fix:** rerun `npm install` from the workspace root.

### 3. Validation reports missing frontmatter on old notes
**Cause:** legacy notes predate the schema.

**Fix:** run `bootstrap.ts` in dry-run mode, then `--write`, then fill in real metadata where needed.

### 4. Pre-commit hook does not run
**Cause:** hook not copied into `.git/hooks/` or not executable.

**Fix:** recopy the file and run `chmod +x .git/hooks/pre-commit`.

### 5. `entity-index.json` is empty or missing expected notes
**Cause:** notes are outside `memory/`, missing frontmatter, or the build command was run from the wrong directory.

**Fix:** rerun from the workspace root and confirm notes live under `memory/` with valid YAML frontmatter.

### 6. Priority decay demotes notes that should stay prominent
**Cause:** notes are missing protective metadata.

**Fix:** use the `person` tag where appropriate, or reference actively used files from `memory/projects/active.md`.

## Completion checklist

An agent should mark the job complete only when all items below are true:

- package installed
- search preset copied or merged
- pre-commit hook installed and executable
- bootstrap run on the existing `memory/` tree
- validation passes with zero failures
- `memory/entity-index.json` exists and is valid JSON
- nightly maintenance command has been configured in the host scheduler
