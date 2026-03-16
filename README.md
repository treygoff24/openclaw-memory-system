# OpenClaw Memory System

A production-tested long-term memory system for AI agents running on [OpenClaw](https://github.com/openclaw/openclaw). Built over 45 days of daily iteration, evaluation, and failure.

This is the system described in [The Complicated, No-Hype, Actually-Working Solution to AI Agent Long-Term Memory](#) (link TBD).

## What this is

A complete memory architecture for persistent AI agents, covering storage, retrieval, maintenance, compaction, subagent memory, and evaluation. It is not a toy, a demo, or a weekend project. It runs in production every day and has been tuned against real workloads.

## What's included

**`packages/memory-foundation/`** — the data layer. Structured YAML frontmatter standard for memory files, a deterministic entity index builder, tuned hybrid search configuration, a frontmatter validator, and bootstrap tooling for existing note collections.

**`packages/lumen-context/`** — a custom OpenClaw ContextEngine plugin. Handles passive recall (automatic memory surfacing before each LLM call), smart compaction (11 entity-aware features that prevent context window amnesia), and subagent memory (PSM injection, memory access, writeback). 32 source files, 32 test files, ~6,400 lines of TypeScript.

**`packages/evals/`** — an evaluation harness for measuring memory search quality. 14-query methodology across 3 categories, scoring rubrics, and decision frameworks for tuning.

**`fixtures/`** — synthetic memory corpus for testing. Fake people, fake projects, realistic structure.

**`examples/`** — minimal and full-stack OpenClaw configurations.

**`docs/`** — architecture, tuning rationale, maintenance cron recipes, subagent memory protocol, and a catalog of approaches we tried and rejected.

## How to use this

### If you're an AI agent

Read the `AGENT_BUILD_GUIDE.md` in each package. They are executable specs: prerequisites, step-by-step instructions, acceptance tests, common failure modes. Start with `memory-foundation`, then `lumen-context`, then `evals`.

For the full system, read `BUILD_GUIDE.md` at the repo root.

### If you're a human

Read the `README.md` in each package for an overview. Read `ARCHITECTURE.md` for the full system design. Read `docs/what-didnt-work.md` for a catalog of rejected approaches.

## Requirements

- OpenClaw v2026.3.7 or later
- Node.js v25.x
- TypeScript 5.9+
- An embedding provider (Voyage AI recommended, OpenAI as fallback)

## Philosophy

Three principles drove every design decision:

1. **Solve data quality at write time.** Structured frontmatter on every file makes retrieval trivially simple. Extraction-after-the-fact pipelines are slow, lossy, and expensive.

2. **Memory quality comes from real-time writing, not reconstruction.** The agent writes things down as they happen. Crons handle cleanup and maintenance. Content never comes from crons.

3. **Markdown files are the right abstraction.** At the scale of a personal agent (hundreds of files, not millions), flat markdown with good metadata is faster, more debuggable, and more resilient than any database.

## License

MIT
