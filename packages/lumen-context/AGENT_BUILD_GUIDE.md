# AGENT_BUILD_GUIDE.md

## Prerequisites
- OpenClaw `v2026.3.7+`
- Node `v25.x`
- `memory-foundation` package already configured

## Installation Procedure

1. **Clone/copy package** to:
   `~/.openclaw/extensions/lumen-context/`
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Register plugin** in `openclaw.json` under `plugins.entries`.
4. **Enable minimal flags first**:
   - `phases.corePort = true`
   - `phases.entityLookup = true` (maps to `phases.sessionSearch` in this codebase)
5. **Run tests**:
   ```bash
   npm test
   npm run typecheck
   ```
6. **Restart gateway**:
   ```bash
   openclaw gateway restart
   ```
7. **Enable additional flags incrementally**:
   - compaction: `smartCompaction`, `fullCompaction`, `compactionTakeover`, `entityScoring`, `entitySummary`
   - learning: `turnLearning`
   - subagent: `subagentIntelligence`

## Acceptance Test

- Gateway starts without errors.
- Passive recall block appears in the system prompt.
- Tests pass.
