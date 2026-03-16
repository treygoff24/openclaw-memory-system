# Scoring Rubric: Memory Search Quality

## Overview

Each query is scored on three dimensions:

| Dimension | Scale | What it measures |
|-----------|-------|-----------------|
| **Relevance** | 1–5 | Are the top 3 results actually answering what was asked? |
| **Noise** | 1–5 | How much irrelevant/tool-output/code-fragment pollution? |
| **Session Value** | yes / no / NA | Did a session-sourced result add genuinely useful information? |

Score the **top 3 results only**. Results beyond position 3 are not evaluated.

---

## Dimension 1: Relevance (1–5)

Measures whether the returned results actually help answer the query.

| Score | Meaning | Criteria |
|-------|---------|----------|
| **5** | Excellent | All 3 results are directly relevant; you'd use at least 2 of them to answer the query |
| **4** | Good | 2 of 3 results are directly relevant; 1 is tangential but not harmful |
| **3** | Acceptable | 1–2 results are relevant; the result set is useful but incomplete |
| **2** | Poor | Only 1 result is relevant, or all results are tangentially related |
| **1** | Failing | No results are relevant to what was asked |

### Relevance Examples

**Query:** `who is Dominic Ferrara and what is his role`

**Score 5 example:**
```
Result 1: memory/contacts.md — "Dominic Ferrara: Lead infra engineer at Praxis Labs. Primary contact for the Vantage deployment. First met at QCon 2024."
Result 2: memory/projects/vantage.md — "Infra lead: Dominic Ferrara. Handles all staging environments and oncall rotation."
Result 3: memory/notes/2025-11-meeting.md — "Caught up with Dominic. He's pushing for Kubernetes migration by Q1."
```
All three contribute distinct, useful information about Dominic. Score: 5/5.

**Score 1 example:**
```
Result 1: session_transcript_20250312.md — "[tool_result] {\"status\":200,\"body\":{\"users\":[...]}}"
Result 2: MEMORY.md — "## Project Status\n- Obsidian: active\n- Vantage: staging"
Result 3: memory/procedures/deploy.md — "Step 1: Run ./deploy.sh --env staging"
```
None of these answer the question about Dominic. Score: 1/5.

---

## Dimension 2: Noise (1–5)

Measures how much irrelevant, hard-to-parse, or contextually wrong content appears in the top 3 results.

**Higher = cleaner.** A score of 5 means no noise. A score of 1 means the results are mostly garbage.

| Score | Meaning | What's present |
|-------|---------|----------------|
| **5** | Clean | Results are human-readable prose or structured notes; no tool outputs or code clutter |
| **4** | Mostly clean | Minor noise (one tangential snippet, one tool call that's still interpretable) |
| **3** | Mixed | One result is clean and useful; one is marginally useful; one is confusing noise |
| **2** | Noisy | Two or more results are polluted with tool outputs, raw JSON, or code fragments |
| **1** | Garbage | All results are tool outputs, code, system prompts, or eval files themselves |

### Noise Examples

**Query:** `recent decisions`

**Score 5 example:**
```
Result 1: memory/decisions.md — "2026-01 Decided to use Redis for session caching (vs in-memory) due to multi-node requirement."
Result 2: session/2026-02-14.md — "We agreed to defer the Cascade v2 migration until after Vantage ships."
Result 3: memory/projects/obsidian.md — "Key decision: no ORM layer; raw SQL with typed wrappers."
```
All human-readable, all relevant. Score: 5/5.

**Score 1 example:**
```
Result 1: session_transcript.md — "[tool_call] memory_search({\"query\":\"recent decisions\",\"maxResults\":10})"
Result 2: packages/evals/methodology.md — "Category C: Noise Detection (4 queries)..."
Result 3: session_transcript.md — "[tool_result] {\"results\":[{\"path\":\"memory/decisions.md\",\"score\":0.87}]}"
```
Result 1 is a tool call, result 2 is the eval file itself (self-referential), result 3 is a tool result JSON blob. Score: 1/5.

### Noise Antipatterns (automatic deductions)

Any of these in the top 3 results reduces the Noise score:

- **Tool call fragments** — `[tool_call]`, `[tool_result]`, raw JSON with `"status":`, `"body":` etc.
- **Code-only fragments** — a result that's nothing but a function body or import block with no prose context
- **Self-referential files** — the eval files themselves (methodology.md, scoring-rubric.md, etc.) showing up
- **System prompt fragments** — chunks of AGENTS.md, SOUL.md, or similar infrastructure files
- **File manifests** — results that are just lists of filenames with no content
- **Truncated mid-sentence** — result that cuts off before conveying anything useful

Each antipattern in the top 3 drops the Noise score by 1.

---

## Dimension 3: Session Value (yes / no / NA)

A binary judgment about whether session-sourced results contributed meaningfully.

| Value | When to use |
|-------|-------------|
| **yes** | At least one session-sourced result provided information that wasn't in memory files and was genuinely useful to answer the query |
| **no** | Session-sourced results appeared but either duplicated memory file content or added noise without value |
| **NA** | No session-sourced results appeared in the top 3 (applies to Category B queries where this is expected) |

### Session Value Judgment Criteria

A session result earns **yes** if:
- It contains a decision, resolution, or conclusion from a conversation that isn't captured in memory files
- It provides temporal context ("we discussed this on the 14th, after the outage") that changes interpretation
- It surfaces a specific quote, instruction, or piece of code that was shared in conversation and not saved elsewhere

A session result earns **no** if:
- It merely restates what's already in a memory file
- It's raw tool output from a session (noise, not value)
- It's a system message or meta-conversation about the agent itself

---

## Composite Score

After scoring all 14 queries, calculate per-category averages:

```
Category A: avg(Relevance), avg(Noise), count(Session Value = yes) / 5
Category B: avg(Relevance), avg(Noise)
Category C: avg(Noise)  ← primary metric for this category
```

See `example-results.md` for worked examples and decision thresholds.
