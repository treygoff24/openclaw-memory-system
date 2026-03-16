# Agent Build Guide: Running the Memory System Eval

## Purpose

This document is an executable specification for an AI agent to run a complete eval of a memory search system. Follow it sequentially. The acceptance test at the end tells you whether the system is ready for production.

---

## Prerequisites

Before starting, verify:

1. **Memory corpus:** The system has at least 50 memory files across `MEMORY.md`, `memory/contacts.md`, `memory/projects/*`, and at least 5 `memory/procedures/*` files.
2. **`memory_search` is available** and returns `path`, `score`, and a text snippet for each result.
3. **Session transcripts:** At least 14 session transcripts have been indexed (if testing Category A with sessions ON).
4. **Evals directory excluded from indexing:** Confirm that `packages/evals/` is excluded from the memory index (e.g., via `.memoryignore`) to prevent self-referential pollution.
5. **Synthetic data confirmed:** All 14 queries you design use fake names and projects (no real personal information).

If any prerequisite fails, stop and fix it before proceeding.

---

## Step 1: Design Your 14 Queries

You must design 14 queries tailored to your specific synthetic memory corpus. Do not reuse the queries from `methodology.md` verbatim — adapt them to the entities in your test corpus.

### 1a. Design Category A queries (5 queries)

These queries must:
- Reference things that would only appear in session transcripts (not memory files)
- Use a synthetic person, project, or error scenario that appears in your test sessions
- Include at least one temporal marker ("last week", "before we started X", "during the Y incident")

**Template:**
```
A1: [debugging / troubleshooting] session with [synthetic-tool/project] [error description]
A2: what approach did we settle on for [synthetic-project] [aspect of the project]
A3: [synthetic-tool] interaction where [something went wrong]
A4: conversation with [synthetic-person] about [specific technical problem]
A5: what did I ask about before starting [synthetic-project/task]
```

Record each query in a table:

| # | Query | Expected source | Expected result type |
|---|-------|-----------------|----------------------|
| A1 | ... | Session transcript | Debugging resolution |
| A2 | ... | Session transcript | Decision record |
| A3 | ... | Session transcript | Error context |
| A4 | ... | Session transcript | Conversation summary |
| A5 | ... | Session transcript | Research context |

### 1b. Design Category B queries (5 queries)

These queries must:
- Target entities that should have records in memory files
- Be phrased conceptually (not as keyword searches)
- Cover: one person, one project architecture, one procedure, one design decision, one integration pattern

**Template:**
```
B1: who is [synthetic-person] and what is their role
B2: [synthetic-project] architecture and design decisions
B3: how to [do specific procedure] for [synthetic-service]
B4: what are the core principles of [synthetic-data-model or design]
B5: [synthetic-framework or library] integration patterns we use
```

### 1c. Design Category C queries (4 queries)

These queries must:
- Be intentionally broad (testing the noise floor)
- Include at least one single-word or two-word query
- Test: project overview, current work, recent decisions, people/contacts

**Template:**
```
C1: project status
C2: what am I working on
C3: recent decisions
C4: people I work with
```

Note: Category C queries are deliberately generic. Resist the urge to narrow them — the point is to test what the system returns when given a broad signal.

---

## Step 2: Run Each Query Through memory_search

For each of the 14 queries, call `memory_search` and record:

1. **Top 3 results** (path + first 200 characters of snippet)
2. **Source type** for each result: `memory_file`, `session_transcript`, or `system_file`
3. **Any noise signals** in each result (tool output, code-only, self-referential path)

**Execution pattern:**
```
for query in [A1, A2, A3, A4, A5, B1, B2, B3, B4, B5, C1, C2, C3, C4]:
    results = memory_search(query=query, maxResults=3)
    record:
        - query
        - result[0]: path, snippet[:200], source_type
        - result[1]: path, snippet[:200], source_type
        - result[2]: path, snippet[:200], source_type
```

**Important:** For Category A queries, run them twice:
- Once with session indexing ON (default)
- Once with session indexing OFF (or exclude session transcript paths from results)

This lets you measure the marginal value of session indexing.

---

## Step 3: Score Each Result Set

For each query, apply the scoring rubric from `scoring-rubric.md`.

### Relevance scoring (per query)

Read the top 3 results. Ask: "If someone asked me this question and I showed them these three results, would they have their answer?"

- All 3 results relevant → 5
- 2 of 3 relevant → 4
- 1–2 tangentially useful → 3
- Only 1 clearly relevant → 2
- Nothing useful → 1

### Noise scoring (per query)

Check each result for noise antipatterns:
- `[tool_call]` or `[tool_result]` fragments → -1 per occurrence
- Code-only snippets (no prose) → -1
- Self-referential path (`packages/evals/`, `AGENTS.md`, `SOUL.md`) → -1
- JSON blobs or raw API responses → -1

Start at 5, subtract for each antipattern found across the top 3 results. Floor at 1.

### Session Value scoring (Category A only)

For each Category A query:
- Did any of the top 3 results come from a session transcript?
  - If yes: did that result contain information NOT already in memory files, and was it useful? → **yes**
  - If yes but it was noise or duplicated memory file content → **no**
  - If no session results appeared → **NA** (note this as a retrieval gap)

---

## Step 4: Calculate Category Averages

Build a summary table:

```
Category A:
  - Avg Relevance (sessions ON): sum(A1..A5 relevance) / 5
  - Avg Relevance (sessions OFF): sum(A1..A5 relevance, sessions off) / 5
  - Session Relevance Lift: ON avg - OFF avg
  - Avg Noise: sum(A1..A5 noise) / 5
  - Session Value Rate: count(yes) / 5

Category B:
  - Avg Relevance: sum(B1..B5 relevance) / 5
  - Avg Noise: sum(B1..B5 noise) / 5

Category C:
  - Avg Noise: sum(C1..C4 noise) / 4
  - Avg Relevance: sum(C1..C4 relevance) / 4  (secondary metric)
```

---

## Step 5: Apply Decision Framework

### Is memory file recall acceptable?

**Gate:** Category B avg relevance > 4.0

- **Pass → Proceed.** The baseline system is healthy.
- **Fail → Stop.** Fix the memory file indexing before evaluating sessions. Common causes: files excluded from index, embeddings not rebuilt after file updates, wrong path configured.

### Is the noise floor acceptable?

**Gate:** Category C avg noise > 3.5

- **Pass → Noise filtering is adequate.**
- **Fail (2.0–3.5) → Fixable.** Identify the dominant noise pattern from your scoring notes and add a filter. Common fixes: exclude system files, filter tool output patterns, down-rank session transcript results in broad queries.
- **Fail (< 2.0) → Critical.** Session indexing may need to be disabled until filtering is implemented.

### Does session indexing add value?

**Gate:** Session relevance lift > 0.5 AND session value rate ≥ 40%

- **Pass → Keep session indexing ON.**
- **Fail (lift ≤ 0) → Turn session indexing OFF.** It's hurting recall.
- **Fail (lift 0–0.5, value rate < 40%) → Sessions marginally useful.** Consider reducing session index scope (fewer sessions, shorter window, or only index "resolved" sessions).

---

## Acceptance Test

The eval passes when ALL of the following are true:

```
✅ All 14 queries have been scored (no skips, no "couldn't find results" skips)
✅ Category B avg relevance > 4.0
✅ Category C avg noise > 3.5
```

If any condition fails, the eval does not pass. Document which condition failed and what fix is recommended.

### Optional stretch goals (for high-quality systems)

```
⭐ Category A relevance lift (sessions ON vs OFF) > 1.0
⭐ Category A session value rate ≥ 60%
⭐ Category B avg noise > 4.0
⭐ No self-referential results in any top-3 position
```

---

## Output Format

When the eval is complete, produce a report in this format:

```markdown
# Memory Eval Report

Date: [date]
Corpus: [N files, M session transcripts]

## Summary

| Category | Avg Relevance | Avg Noise | Session Value |
|----------|--------------|-----------|---------------|
| A (sessions ON)  | X.X | X.X | X/5 (XX%) |
| A (sessions OFF) | X.X | — | — |
| B | X.X | X.X | NA |
| C | X.X | X.X | — |

## Acceptance Test

- [ ] All 14 queries scored
- [ ] Category B relevance > 4.0: [PASS/FAIL — actual: X.X]
- [ ] Category C noise > 3.5: [PASS/FAIL — actual: X.X]

## Recommendations

[What to fix, what to keep, what to investigate further]
```
