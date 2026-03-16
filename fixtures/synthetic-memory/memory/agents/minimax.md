---
tags: [agent]
entities: [MiniMax, Fireworks]
related: [../procedures/build-protocol.md]
updated: 2026-03-01
summary: "Agent profile for MiniMax M2.5 — cheap workhorse for bulk TDD and MVP execution."
priority: normal
---

# MiniMax (minimax)

## Identity
Cheap, fast execution agent. Best at: straightforward implementation tasks, TDD cycles, bulk file operations. Runs via Fireworks.

## Learned Patterns
- Performs best with extremely specific instructions and file paths
- Tends to over-engineer simple tasks if given too much context
- Excellent at following test-first workflows
- Sometimes skips edge cases in tests — always review test coverage

## Known Gotchas
- Does not handle ambiguous specs well — needs clear acceptance criteria
- Occasionally generates placeholder implementations that pass tests but aren't real
- Timeout: keep tasks under 30 minutes

## Decisions & Rationale
- 2026-02-23: Chose as primary MVP executor after HUD build showed 92.9/100 task completion score
- 2026-03-01: Added "verify implementation is real, not placeholder" to standard instructions
