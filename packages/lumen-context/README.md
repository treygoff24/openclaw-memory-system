# @openclaw-community/lumen-context

A drop-in ContextEngine replacement for OpenClaw focused on higher-fidelity recall and safer context compaction.

## Subsystems

- **recall**: active entity tracking, recency ranking, entity lookup/index, and dynamic context assembly.
- **compaction**: orchestrated multi-stage compaction with salvage, recovery, scoring, summaries, and graph-aware utilities.
- **learning**: turn-level entity discovery, relevance feedback logging, and learning nudges.
- **subagent**: subagent context preparation, transcript I/O, and writeback handling.

## Install

1. Copy this package to `~/.openclaw/extensions/lumen-context/`
2. Install deps:
   ```bash
   npm install
   ```
3. Register plugin in `openclaw.json`:
   ```json
   {
     "plugins": {
       "entries": [
         {
           "id": "lumen-context",
           "path": "~/.openclaw/extensions/lumen-context",
           "enabled": true,
           "config": {
             "phases": {
               "corePort": true,
               "sessionSearch": true
             }
           }
         }
       ]
     }
   }
   ```
   Note: rollout docs may call this `entityLookup`; in this codebase the corresponding flag is `sessionSearch`.
4. Restart gateway.

## Config flags (11 phase flags)

1. `corePort` (boolean, default `true`)
2. `smartCompaction` (boolean, default `true`)
3. `dynamicAssembly` (boolean, default `true`)
4. `entityLookup` (maps to `sessionSearch`, boolean, default `true`)
5. `subagentIntelligence` (boolean, default `true`)
6. `turnLearning` (boolean, default `true`)
7. `fullCompaction` (boolean, default `false`)
8. `channelPartitioning` (boolean, default `false`)
9. `compactionTakeover` (boolean, default `false`)
10. `entityScoring` (boolean, default `false`)
11. `entitySummary` (boolean, default `false`)

See `SPEC.md` for machine-readable definitions.
