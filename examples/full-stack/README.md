# Full-stack setup

Everything enabled. Smart compaction, subagent memory, learning features, all crons.

Good for: production use, large memory corpora (100+ files), multi-agent setups with 5+ subagents.

## What you get

Everything in the minimal setup, plus:
- Smart compaction with 11 entity-aware features
- Subagent memory access, PSM injection, and writeback
- Entity discovery, relevance feedback, and learning nudges
- Full maintenance cron pipeline (nightly + weekly)
- Session transcript indexing (optional, under evaluation)

## Prerequisites

- Complete the minimal setup first and verify it works
- Have at least 50 memory files with valid frontmatter
- Have at least 3 subagent IDs configured in OpenClaw
