# Minimal setup

This configuration gives you the memory foundation and basic passive recall. No compaction, no subagent memory, no learning features.

Good for: getting started, testing the concept, small memory corpora (under 100 files).

## What you get

- Structured frontmatter on all memory files
- Entity index with passive recall (entities mentioned in conversation auto-surface relevant files)
- Tuned hybrid search (Voyage + BM25)
- Nightly entity index rebuild cron
- Pre-commit hook for frontmatter validation

## What you don't get

- Smart compaction (you keep OpenClaw's default compaction)
- Subagent memory (subagents don't read or write memory)
- Learning features (no entity discovery, relevance feedback, or learning nudges)
- Meeting/transcript ingestion
