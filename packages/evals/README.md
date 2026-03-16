# evals — Memory Search Quality Evaluation

This package provides the methodology, scoring rubric, and agent-executable guide for evaluating an AI agent memory system's search quality.

## What This Measures

A memory system has two ways to fail silently:

1. **Missed recall** — it doesn't surface relevant information when asked
2. **Noise pollution** — it surfaces irrelevant information (tool outputs, code fragments, system files) that crowds out good results

A naive eval might catch the first failure but completely miss the second. This package catches both.

## Package Contents

| File | Purpose |
|------|---------|
| `methodology.md` | The 14-query eval design and rationale for three categories |
| `scoring-rubric.md` | How to score Relevance (1–5), Noise (1–5), and Session Value (yes/no/NA) |
| `query-categories.md` | How to design queries that test conceptual retrieval, temporal awareness, and entity disambiguation — without self-referential pollution |
| `example-results.md` | A complete worked example with synthetic data, summary stats, and decision framework |
| `AGENT_BUILD_GUIDE.md` | Step-by-step executable spec for an agent to run the full eval |

## Quick Start

If you're an AI agent, read `AGENT_BUILD_GUIDE.md`. It tells you exactly what to do.

If you're a human reviewing the approach, read `methodology.md` first, then `scoring-rubric.md`.

If you want to see what a completed eval looks like, read `example-results.md`.

## Three-Category Design

The eval uses three query categories because they measure different things:

| Category | # Queries | What it measures |
|----------|-----------|-----------------|
| **A — Session Recall** | 5 | Does session transcript indexing add recall value beyond memory files? |
| **B — Memory Recall** | 5 | Does the baseline memory file system return accurate, relevant results? |
| **C — Noise Detection** | 4 | Does the system stay focused on broad queries, or does it pollute results with tool outputs and system files? |

You need all three. Category B alone would miss session indexing failures. Category A alone would miss the noise floor problem. Category C is what tells you whether the system is usable at scale.

## Acceptance Test

The eval passes when:

```
All 14 queries scored
Category B avg relevance > 4.0/5
Category C avg noise > 3.5/5
```

Failing the acceptance test does not mean the system is broken — it means there's a specific, diagnosable problem to fix. The decision framework in `example-results.md` maps each failure pattern to a recommended fix.

## Synthetic Data Policy

All example queries, names, projects, and results in this package use synthetic data. No real names, organizations, or personal information appear anywhere. When running the eval on a real memory system, design queries around your own synthetic test corpus — not around real entities in production memory files.

---

*Part of the `openclaw-memory-system` open-source project.*
