# Example Eval Results

> **All data in this file is synthetic.** Names, projects, tools, and queries are fabricated for illustration purposes.

---

## Test Configuration

- **Memory files:** 73 files across MEMORY.md, memory/contacts.md, memory/projects/*, memory/procedures/*
- **Session transcripts indexed:** Yes (last 30 days, 47 sessions)
- **Session indexing:** ON (comparative OFF run also documented below)
- **Eval date:** synthetic / illustrative

---

## Results Table

### Category A: Session-Sourced Recall

| # | Query | Relevance | Noise | Session Value | Notes |
|---|-------|-----------|-------|---------------|-------|
| A1 | debugging session with the Pulsar message queue timeout errors last week | 5 | 4 | yes | Top result was session transcript with exact error trace and resolution. Memory files had no record of this. Minor noise: one result included a tool call fragment showing the `exec` command used. |
| A2 | what approach did we settle on for the Holloway authentication refactor | 4 | 5 | yes | Session result surfaced the final decision (JWT with short expiry). Memory had an older note about OAuth being considered. Session result was more current and definitive. |
| A3 | Zephyr CLI tool interaction where the config parsing failed | 3 | 3 | no | Session result found but was raw tool output with no interpretable resolution. Two results were from memory files and tangentially relevant (Zephyr setup notes). No clear answer to "what happened / how was it fixed." |
| A4 | conversation with Mira about the Cascade pipeline deadlock | 4 | 4 | yes | Session surfaced a relevant exchange. One result was a partial tool output (noise). Memory files had Mira's contact record (useful) but not the deadlock context. |
| A5 | what did I ask about before starting the Tandem API integration | 2 | 3 | no | Results were too broad — surfaced general Tandem project notes. Session result was found but was from a different session (Tandem setup, not pre-integration research). Temporal signal weak. |

**Category A averages:** Relevance 3.6 / Noise 3.8 / Session Value: 3 of 5 queries added value (60%)

---

### Category B: Memory-File Recall

| # | Query | Relevance | Noise | Session Value | Notes |
|---|-------|-----------|-------|---------------|-------|
| B1 | who is Dominic Ferrara and what is his role | 5 | 5 | NA | Perfect result: contacts.md entry, project file with his name, and a meeting note. Clean, no session contamination. |
| B2 | Obsidian project architecture and design decisions | 5 | 4 | NA | Three relevant results: project README, architecture.md, and decisions log. Minor noise: one snippet was a code comment block with no prose context. |
| B3 | how to deploy the Vantage service to staging | 5 | 5 | NA | Runbook returned as top result. Second result was a checklist. Third was a session note that confirmed the procedure hadn't changed. Clean. |
| B4 | what are the core principles of the Meridian data model | 4 | 5 | NA | Two strong results (design doc, ADR). Third result was a project overview that mentioned Meridian tangentially — not harmful, but not targeted. |
| B5 | Lynx framework integration patterns we use | 3 | 4 | NA | Memory has sparse Lynx coverage — one integration note and one meeting mention. Third result was a code file with no prose explanation. Signals that Lynx knowledge should be better documented. |

**Category B averages:** Relevance 4.4 / Noise 4.6

---

### Category C: Noise Detection

| # | Query | Relevance | Noise | Session Value | Notes |
|---|-------|-----------|-------|---------------|-------|
| C1 | project status | 3 | 2 | — | Two of three results were tool output fragments — one a file listing from an `ls` call, one a JSON `memory_search` result body. Only one result was a readable project status note. |
| C2 | what am I working on | 4 | 3 | — | Results were conceptually relevant (current projects, active tasks) but one result was a system prompt fragment from AGENTS.md. Penalized. |
| C3 | recent decisions | 4 | 4 | — | Good results: decision log, an ADR, and one session note with a clearly stated resolution. No tool output pollution. Slight penalty: third result was dated 6 months ago (temporal relevance gap). |
| C4 | people I work with | 3 | 2 | — | Two results were tool output artifacts — one contained a raw API response with user IDs, one was a session where the agent listed file paths. Contacts.md was the only clean result. |

**Category C averages:** Relevance 3.5 / Noise 2.75

---

## Summary Statistics

| Category | Avg Relevance | Avg Noise | Session Value Rate |
|----------|--------------|-----------|-------------------|
| A (Session recall) | 3.6 | 3.8 | 60% (3/5) |
| B (Memory recall) | 4.4 | 4.6 | NA |
| C (Noise detection) | 3.5 | 2.75 | — |

---

## Comparative: Session Indexing ON vs OFF

Category A queries re-run with session indexing disabled:

| Query | Relevance (ON) | Relevance (OFF) | Delta | Verdict |
|-------|---------------|-----------------|-------|---------|
| A1 (Pulsar debug) | 5 | 1 | +4 | Sessions critical |
| A2 (Holloway auth) | 4 | 3 | +1 | Sessions helpful |
| A3 (Zephyr CLI) | 3 | 2 | +1 | Sessions marginally helpful (noisy) |
| A4 (Mira / Cascade) | 4 | 2 | +2 | Sessions helpful |
| A5 (Tandem pre-work) | 2 | 2 | 0 | Sessions no value |

**Session indexing net assessment:** Meaningfully helpful (avg +1.6 relevance lift), but responsible for most of the noise in Category C results. Recommend keeping ON with noise filtering improvements.

---

## Decision Framework

### When to keep session indexing ON

✅ Keep ON if:
- Category A relevance with sessions ON > Category A relevance with sessions OFF by > 0.5
- Session Value rate in Category A ≥ 40%
- Category C Noise average ≥ 3.5

In this run: relevance lift is +1.6 and session value rate is 60% — both pass. Category C Noise is 2.75 — **fails.** Recommendation: keep ON but add noise filtering.

### When to turn session indexing OFF

❌ Turn OFF if:
- Category A relevance lift from sessions is ≤ 0 (sessions actively hurt recall)
- Session Value rate in Category A < 20%
- Category C Noise drops below 2.0 (system becomes unusable)

### When to tune noise filtering

🔧 Tune if:
- Category C Noise is between 2.0–3.5 (marginal — fixable with filtering)
- The noise patterns are identifiable (tool output fragments, system prompt fragments)

In this run: noise is 2.75, and the patterns are clear (tool call fragments, API response bodies, system files). Recommended fix: add a content-type filter that down-ranks results matching `[tool_call]`, `[tool_result]`, JSON-only content, and paths matching `AGENTS.md`, `SOUL.md`, `packages/evals/*`.

### Acceptance Thresholds

| Metric | Passing | This Run | Status |
|--------|---------|----------|--------|
| Category B relevance | > 4.0 | 4.4 | ✅ Pass |
| Category C noise | > 3.5 | 2.75 | ❌ Fail |
| Session value rate (A) | ≥ 40% | 60% | ✅ Pass |

**Overall verdict:** Memory file recall is production-ready. Session indexing adds real value. Noise filtering must be improved before session indexing is suitable for production.
