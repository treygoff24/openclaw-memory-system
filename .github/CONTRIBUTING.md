# Contributing

This repo is primarily a reference implementation. It documents a memory system built over 45 days of daily iteration and is designed to be adapted, not run as-is.

## How to contribute

**Bug fixes:** If you find a bug in the code, open an issue with reproduction steps.

**Documentation improvements:** PRs welcome for clarity, typos, and better examples.

**New components or features:** Open an issue first to discuss. The system is intentionally opinionated; not every feature belongs here.

**AGENT_BUILD_GUIDE improvements:** If you tried to build from a guide and it failed, tell us what went wrong. These guides are meant to be executable specs. If they're not, that's a bug.

## What not to contribute

Private data. If you submit a PR, make sure it contains no personal names, API keys, session identifiers, or deployment-specific paths.

Alternative architectures. This repo documents one approach that works. It is not a framework for comparing all possible approaches. The `docs/what-didnt-work.md` file covers alternatives we evaluated.

## Code style

TypeScript, Node.js test runner, no external test frameworks. `tsx` for execution. Imports use ESM syntax.
