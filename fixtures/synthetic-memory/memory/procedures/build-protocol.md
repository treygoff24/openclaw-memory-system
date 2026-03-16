---
tags: [procedure, software]
entities: [TDD, Codex, MiniMax]
related: [subagent-playbook.md]
updated: 2026-02-28
summary: "Autonomous build protocol covering TDD, cheap-first model escalation, and zero-code-from-root rules."
priority: high
---

# Build Protocol

## Core Rules

1. **TDD first.** Write tests before implementation. No exceptions.
2. **Cheap models first.** Start with MiniMax or Kimi. Escalate to Opus/Codex only if cheaper models fail.
3. **Zero code from root.** The orchestrator agent delegates; it never writes code itself.
4. **One task per session.** Never run unrelated tasks in a single agent session.
5. **Verify before merge.** Always run the full test suite before merging any branch.

## Escalation Ladder

1. MiniMax / Kimi (free, fast)
2. Sonnet / Haiku (free, better reasoning)
3. Vulcan Medium (free, strong coding)
4. Opus (free, best judgment)
5. Codex xhigh (free, hardest problems)

## Failure Protocol

If 2-3 approaches fail at the same tier, escalate UP one tier. Document what was tried and what failed. Never retry the same approach twice.
