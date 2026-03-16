# Eval Methodology: AI Agent Memory Search Quality

## Overview

This methodology evaluates an AI agent memory system's search quality across three distinct failure modes:

1. **Missing session recall** — the system can't surface relevant information from past conversations
2. **Missing baseline recall** — the system can't surface information that should live in memory files
3. **Noise pollution** — the system returns irrelevant results (tool outputs, code fragments, self-referential files) that crowd out good ones

Each failure mode requires a different category of test query. All three must pass before a memory system is production-ready.

---

## Why Three Categories?

A naive eval might just ask "does the right thing come up?" — but that misses two critical dimensions:

**Dimension 1: Source matters.** Memory files (MEMORY.md, memory/*.md) are curated, structured, and always present. Session transcripts are raw, noisy, and voluminous. A system that only indexes memory files will fail on recent context ("what did we just debug?"). A system that over-indexes session transcripts will be polluted by tool output noise. You need to test both independently.

**Dimension 2: Recall vs. precision.** You want high recall (finding relevant things) but not at the cost of precision (returning irrelevant things). Category A and B test recall. Category C tests precision — specifically whether the system's noise floor is acceptable.

Without all three categories, you're flying blind on at least one dimension.

---

## Category A: Session-Sourced Recall (5 queries)

**What it measures:** Whether session transcript indexing adds value beyond memory files alone.

**Hypothesis:** These queries should return better results when session indexing is ON vs OFF. If results are equally good either way, session indexing provides no marginal value. If results are worse with session indexing ON (more noise than signal), it's net harmful.

**Design principle:** These queries reference things that would only appear in session transcripts — recent debugging, specific conversation details, transient tool interactions, time-boxed troubleshooting sessions.

### Query Set A

| # | Query | Why it needs session transcripts |
|---|-------|----------------------------------|
| A1 | `debugging session with the Pulsar message queue timeout errors last week` | Debugging context lives in conversation, not memory files |
| A2 | `what approach did we settle on for the Holloway authentication refactor` | Decision rationale captured in conversation flow |
| A3 | `Zephyr CLI tool interaction where the config parsing failed` | Specific tool error — unlikely to be promoted to memory |
| A4 | `conversation with Mira about the Cascade pipeline deadlock` | Interpersonal context from a specific session |
| A5 | `what did I ask about before starting the Tandem API integration` | Query context — what the user was researching before a task |

---

## Category B: Memory-File Recall (5 queries)

**What it measures:** Baseline recall quality from structured memory files alone.

**Hypothesis:** These queries should return high-quality results with session indexing OFF (memory files only). If they require session transcripts to work, it signals that critical information isn't being properly promoted to memory files — a separate problem.

**Design principle:** These queries ask about stable entities — people, projects, procedures, and knowledge that should live in curated memory files (MEMORY.md, project notes, contact records).

### Query Set B

| # | Query | Why memory files should suffice |
|---|-------|----------------------------------|
| B1 | `who is Dominic Ferrara and what is his role` | Person record — should be in contacts/memory |
| B2 | `Obsidian project architecture and design decisions` | Project knowledge — should be in project memory |
| B3 | `how to deploy the Vantage service to staging` | Procedure — should be in runbooks/memory |
| B4 | `what are the core principles of the Meridian data model` | Design knowledge — should be documented |
| B5 | `Lynx framework integration patterns we use` | Technical patterns — should be in knowledge base |

---

## Category C: Noise Detection (4 queries)

**What it measures:** Whether broad or ambiguous queries return focused, relevant results — or get polluted by tool outputs, code fragments, or self-referential content.

**Hypothesis:** Broad queries that touch many topics should still return human-readable, contextually relevant results. The top 3 results should not include: raw JSON tool responses, code blocks that aren't explanatory, file lists, eval files themselves, or system prompt fragments.

**Design principle:** Use queries that are conceptually broad but have a clear correct answer type. The goal is to measure the noise floor of the system.

### Query Set C

| # | Query | Noise risk being tested |
|---|-------|-------------------------|
| C1 | `project status` | Risk: returns tool output fragments, raw file lists, code |
| C2 | `what am I working on` | Risk: returns everything, including eval files and prompts |
| C3 | `recent decisions` | Risk: returns decision logs mixed with raw session JSON |
| C4 | `people I work with` | Risk: returns @mentions from tool outputs, not contact records |

---

## Running the Eval

See `AGENT_BUILD_GUIDE.md` for step-by-step execution instructions.

Score each result set using `scoring-rubric.md`.

Compare Category A results with session indexing ON vs OFF to measure session value.

Apply the decision framework in `example-results.md` to determine feature flags.
