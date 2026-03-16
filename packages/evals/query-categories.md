# Query Design Guide: Writing Good Eval Queries

## Overview

A bad eval query tests keyword matching. A good eval query tests *understanding*. This guide covers four query design techniques and one critical pitfall.

---

## 1. Writing Queries That Test Conceptual Retrieval

**The problem:** A system that only does keyword matching will pass naive queries ("find mentions of Dominic") but fail on paraphrased queries ("who handles infra at Praxis"). Most real user queries are paraphrased.

**The technique:** Write the query as a user would ask it — in natural language, without using the exact terms that appear in the target document.

### Examples

| Target document contains | Weak query (keyword) | Strong query (conceptual) |
|--------------------------|----------------------|---------------------------|
| "Dominic Ferrara: Lead infra engineer" | `Dominic Ferrara infra engineer` | `who handles infrastructure at Praxis Labs` |
| "decided to defer Cascade v2 migration" | `Cascade migration deferred` | `what are we waiting on before the Cascade upgrade` |
| "use Redis for session caching" | `Redis session caching` | `why did we choose Redis over in-memory for sessions` |
| "no ORM layer; raw SQL with typed wrappers" | `ORM raw SQL` | `what is the database access pattern in the Obsidian project` |

**Rule of thumb:** If you could answer the query by grepping for a keyword, the query is too easy. Rephrase until you couldn't grep for it.

---

## 2. Writing Queries That Test Temporal Awareness

**The problem:** Memory systems accumulate stale data. A system without temporal awareness will happily return a 2-year-old decision that was later reversed, without signaling that it might be outdated.

**The technique:** Write queries that have a time dimension — asking about recent events, changes, or the current state of something that evolves over time.

### Temporal Query Patterns

**Pattern 1: Recency queries**
```
"what did we discuss last week about the Holloway deployment"
"most recent status of the Tandem API integration"
"what changed in the Obsidian project this month"
```
These should surface recent session content over older memory entries.

**Pattern 2: Change queries**
```
"has the approach to Lynx authentication changed recently"
"did we revisit the decision about the Cascade pipeline"
```
These test whether the system can surface both the old decision AND a more recent update, and whether it orders them correctly.

**Pattern 3: Current-state queries**
```
"what is the current deployment procedure for Vantage staging"
"who is currently the primary contact for Praxis Labs"
```
These should return the most recent version of a fact, not an outdated one.

### What to look for when scoring temporal queries

- Does the result include a timestamp, date, or temporal marker?
- If there are multiple results about the same topic, is the more recent one ranked higher?
- Does the result's content match the implied timeframe of the query?

---

## 3. Writing Queries That Test Entity Disambiguation

**The problem:** Many entities share names or contexts. "Cascade" might refer to a project, a framework, a person's nickname, or a pipeline. A good memory system should disambiguate using context; a bad one will return all of them.

**The technique:** Write queries about entities that could be confused with other things in the memory system, then check whether the results are appropriately focused.

### Disambiguation Query Patterns

**Ambiguous entity, resolved by query context:**
```
"Cascade pipeline deadlock" → should return pipeline/infra content, not project notes
"Cascade project roadmap" → should return project notes, not pipeline content
"Mira from the Holloway team" → should return Mira's contact record, not other Miras
```

**Role vs. name disambiguation:**
```
"who is the oncall lead for Vantage" → should return the person, not the runbook
"the Vantage oncall runbook" → should return the runbook, not contact records
```

**Synthetic data design note:** When designing test entities, deliberately include one name/term that appears in multiple contexts. For example:
- A project called "Apex" AND a person nicknamed "Apex" (short for something)
- A tool called "Meridian" AND a data model called "Meridian schema"

This forces the eval to surface disambiguation failures that real queries will hit.

---

## 4. Avoiding Self-Referential Pollution

**The problem:** The eval files themselves (methodology.md, this file, scoring-rubric.md, example-results.md) contain many of the same keywords as the test queries. If these files are indexed, they will show up in search results and contaminate the eval.

This is especially insidious because the eval file's appearance in results looks "relevant" — it contains the query term — but is actually noise. You'd be measuring whether the eval system can find its own documentation, not whether it can surface real memory content.

### Prevention Strategies

**Strategy 1: Exclude the evals package from indexing**

The simplest fix. Configure the memory indexer to skip `packages/evals/` entirely. Most systems support a `.memoryignore` or equivalent.

```
# .memoryignore
packages/evals/
```

**Strategy 2: Use synthetic terms that don't appear in real docs**

Design your eval queries around entities that don't appear anywhere else in the corpus. If your memory system contains no references to "Holloway", "Tandem", or "Vantage", those terms won't self-pollute.

**Strategy 3: Check for self-referential results explicitly**

In the scoring step, flag any result whose `path` contains `evals/` as an automatic Noise score penalty. Log it separately as a "self-referential hit" in the results table.

**Strategy 4: Run the eval in a sandboxed corpus**

For rigorous evals, build a test corpus that doesn't include the eval files at all. This is the cleanest approach but requires more setup.

### Self-Referential Red Flags

During scoring, watch for results where:
- The path is `packages/evals/...`
- The content includes phrases like "Category A", "Category B", "test queries", "scoring rubric"
- The snippet contains the exact query text (the result is just echoing the question back)

Any of these is an automatic Noise deduction and should be noted in the results table.

---

## Summary: Query Design Checklist

Before finalizing any eval query, verify:

- [ ] Could you grep for the answer? If yes, rephrase conceptually.
- [ ] Does the query have a temporal dimension? If the answer could go stale, add a recency qualifier.
- [ ] Does the query use a term that appears in multiple contexts? If so, add a disambiguating phrase.
- [ ] Does the query contain terms that appear in the eval files themselves? If so, use different synthetic terms.
- [ ] Is every name, project, and tool in the query synthetic (not real)? Verify before running.
