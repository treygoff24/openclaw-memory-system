# Architecture

## System overview

The memory system has six layers, each building on the one below it.

```
┌─────────────────────────────────────────────────────┐
│  Layer 6: Custom Context Engine (lumen-context)      │
│  Smart compaction, entity scoring, subagent memory   │
├─────────────────────────────────────────────────────┤
│  Layer 5: Passive Recall                             │
│  Entity index lookup → semantic fallback → recency   │
├─────────────────────────────────────────────────────┤
│  Layer 4: Entity Index                               │
│  Deterministic JSON from YAML frontmatter            │
├─────────────────────────────────────────────────────┤
│  Layer 3: Hybrid Search                              │
│  Vector (60%) + BM25 (40%) + MMR + temporal decay    │
├─────────────────────────────────────────────────────┤
│  Layer 2: Embeddings                                 │
│  Voyage 4 Large → SQLite + sqlite-vec                │
├─────────────────────────────────────────────────────┤
│  Layer 1: Markdown Files                             │
│  Structured YAML frontmatter, organized directories  │
└─────────────────────────────────────────────────────┘
```

## Data flow

### Write path (how memory gets created)

1. Agent writes a markdown file during a session (episodic log, people profile, project note)
2. Agent includes YAML frontmatter with tags, entities, related files, date, summary, priority
3. OpenClaw's file watcher detects the change
4. File gets chunked and embedded via Voyage 4 Large
5. Chunks and vectors stored in SQLite (`~/.openclaw/state/memory/<agentId>.sqlite`)
6. Nightly cron rebuilds the entity index JSON from all frontmatter

### Read path (how memory gets retrieved)

**Active search (agent decides to look):**
1. Agent calls `memory_search` with a query
2. Hybrid search runs: 60% vector similarity + 40% BM25 keyword
3. MMR diversity reranking (lambda 0.65) removes redundant results
4. Temporal decay (60-day half-life) boosts recent matches
5. Top 8 results returned (minimum score 0.25)

**Passive recall (automatic, every turn):**
1. Inbound message arrives
2. Fast string match against entity index (532 entities, sub-millisecond)
3. Matching entities → pull file summaries from index
4. One-hop traversal via `related` fields in frontmatter
5. Inject as `[Passive Recall]` block in system prompt (400 token budget)
6. Falls back to semantic search if no entity matches

### Compaction path (how context window pressure is managed)

1. Conversation history approaches token limit
2. Custom compaction engine takes over (11 config flags)
3. Memory-aware: drops facts that exist in persistent files
4. Entity-aware: preserves mentions of active entities, compresses cold ones
5. Task-aware: preserves open work items and pending decisions
6. Tool-chain compression: collapses verbose tool outputs to outcomes
7. Identifier binding: pins file paths, entity names, session keys
8. Relational pinning: preserves relationship context (who, preferences, stakes)
9. Compaction feedback: checks what was lost, adjusts future aggressiveness

### Maintenance path (how memory stays healthy)

1. **Real-time** (80% of quality): agent writes as things happen
2. **Nightly 9:30pm**: episodic file cleanup (dedup, format, TL;DR)
3. **Nightly 10:00pm**: entity index rebuild (deterministic, no LLM)
4. **Nightly 10:00pm**: project dashboard refresh
5. **Weekly 3:00am**: structural audit, archive completed projects, prune MEMORY.md

### Subagent path (how spawned agents use memory)

1. Orchestrator spawns subagent with task
2. Context engine auto-injects PSM persona from `memory/agents/<agentId>.md`
3. Parent context (~300 tokens of active project state) included
4. Subagent has access to `memory_search` and `memory_get`
5. Research subagents write results back to `memory/` with frontmatter
6. Next entity index rebuild picks up new files
7. Passive recall surfaces subagent findings in future conversations

## What gets stored

- Markdown files in `memory/` (episodic logs, people profiles, project docs, procedures, agent profiles, essays, meeting notes)
- YAML frontmatter on every file (tags, entities, related files, dates, summaries, priorities)
- Embedding vectors in SQLite (Voyage 4 Large, chunked)
- Entity index JSON (rebuilt nightly from frontmatter)
- Session transcripts (optionally indexed for search)
- Relevance feedback log (which surfaced memories get referenced vs ignored)

## What never gets stored

- API keys or tokens
- Raw LLM weights or model parameters
- External service credentials
- Unstructured dumps without frontmatter (enforced by pre-commit hook)

## How to turn things off

Every feature has an independent config flag. Disable any combination:

| Flag | What it controls | Default |
|------|-----------------|---------|
| `corePort` | Basic passive recall assembly | true |
| `dynamicAssembly` | Entity-weighted context selection | true |
| `fullCompaction` | Custom compaction engine | true |
| `compactionTakeover` | Replace OpenClaw's default compaction | true |
| `entityScoring` | Entity weight calculations | true |
| `entitySummary` | Compressed entity descriptions | true |
| `toolChainCompression` | Collapse verbose tool outputs | true |
| `memoryAwareCompaction` | Skip facts in persistent memory | true |
| `workspaceRecovery` | Restore workspace context after compaction | true |
| `taskGraphCompaction` | Preserve active work items | true |
| `relationalPinning` | Preserve relationship context | true |
| `identifierBinding` | Pin critical identifiers | true |
| `compactionFeedback` | Post-compaction quality check | true |

Set any flag to `false` in `openclaw.json` under `plugins.entries.lumenContext.config.phases`. Set `plugins.slots.contextEngine: null` to disable the entire plugin.
