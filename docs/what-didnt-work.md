# What didn't work

A catalog of approaches we evaluated, tried, or rejected while building this memory system. Organized by what we learned from each failure.

## MemGPT / Letta — the agent-decides-what-to-store problem

MemGPT treats the context window like RAM and external storage like disk. The agent decides what to keep in context versus what to archive. Conceptually elegant. In practice, agents are bad at knowing what will matter later. They archive things that turn out to be critical and keep things that turn out to be noise. The judgment problem is unsolved.

Our approach: store everything, retrieve smartly. Storage is cheap. Judgment is expensive and unreliable. Let the entity index and passive recall handle what surfaces, rather than asking the agent to predict relevance at write time.

## Mem0 — extraction pipelines are lossy

Mem0 extracts structured facts from conversations, deduplicates them, and maintains a knowledge store. The extraction step is the weak link. It runs an LLM on every conversation turn to pull out "facts," which introduces latency, costs tokens, and loses nuance. A fact like "Dana is cautious about political risk but interested in the regulatory arbitrage angle" becomes "Dana: interested in regulatory arbitrage" after extraction. The nuance is the value.

We get better results by having the agent write structured notes in the moment, during the conversation, when it has full context. The agent's own summary is higher quality than a post-hoc extraction pipeline because it knows what matters right now.

Mem0's conflict detection (catching contradictory memories) is genuinely useful. We handle this through dated files and temporal decay in search rather than an explicit conflict resolver.

## Zep — temporal knowledge graphs at the wrong scale

Zep builds a knowledge graph from conversations where every edge has a timestamp. Theoretically superior: the system can reason about when things changed. "The phone number was X, but as of January it's Y." In practice, our dataset is too small (hundreds of files, not millions) to justify graph infrastructure. We get temporal awareness from dated filenames (`YYYY-MM-DD.md`) and frontmatter `updated` fields. A JSON index loads in microseconds. Neo4j loads in seconds. At our scale, the overhead is not worth the benefit.

The graph concept matters. The graph infrastructure does not. We get relationship edges from frontmatter `related` fields and one-hop file traversal. No database needed.

## ClawVault — too much taxonomy friction

ClawVault uses eight typed memory categories (fact, feeling, decision, lesson, commitment, preference, relationship, project) with 15+ vault directories and structured importance scores (0.0-1.0). Beautiful taxonomy. Too much friction.

We tried a similar categorical approach and found the agent skips frontmatter under time pressure when there are too many required fields. Our system uses 12 canonical tag categories (reviewed monthly) with freeform entities. Coarser than ClawVault's taxonomy, but the agent actually uses it consistently.

Numeric importance scores (0.0-1.0) versus our three-emoji priority system (high, normal, low): the precision of numeric scores is wasted because agents don't calibrate them well. An agent will assign 0.7 to everything. Three discrete levels (this is critical, this is notable, this is info) get used accurately.

## Wiki-link knowledge graphs

Using `[[entity]]` links in memory files that auto-build a graph index with centrality scores. The concept is sound but our entity index already provides the same connectivity through YAML frontmatter `related` fields. Wiki-links require learning a new syntax and maintaining a separate graph build pipeline. The frontmatter approach gets the same result with infrastructure that already exists.

## Too many concurrent writers (our biggest failure)

This was not an external tool we rejected. This was our own system breaking.

The first version of the maintenance pipeline had four different cron jobs writing to the same files: an end-of-day capture, a sleep-time worker, a weekly reflector, and a heartbeat micro-compaction job. They ran on different schedules, wrote to the same memory files, and had no coordination.

The result: duplicated entries, overwritten work, and the main memory file growing unchecked because each cron added entries but none had enough context to prune effectively. An isolated Sonnet session running at 3am cannot make good judgment calls about what's relevant to ongoing work.

The fix took three iterations. The final principle: content comes from the agent writing in real-time during sessions (80% of quality). Crons exist only for cleanup, formatting, and structural maintenance. One writer per file. No cron creates new content.

## Session transcript indexing (inconclusive)

We indexed all conversation transcripts (chunked and embedded via Voyage) and ran a formal 14-query evaluation. Results: zero measurable benefit. Category A queries (designed to test session recall) returned no useful session-sourced results. Category B queries (memory files only) scored 4.6/5 relevance.

However, the test conditions were imperfect: subagent session transcripts from the test period had already been archived. The transcripts that Category A queries targeted may not have existed at eval time. We kept the feature on for another evaluation cycle rather than drawing a firm conclusion from flawed data.

The lesson: measure before you commit, and be honest when your measurement has confounds.

## The seven-step nightly monster

Early in the system's life, we built a nightly consolidation cron that tried to do everything: review daily files from the past week, update the main memory file, flag contradictions, archive old files, prune completed items, update the project tracker, and generate weekly summaries. Seven steps. One cron job. One model. Two minutes.

It did all seven steps poorly. The model didn't have enough context to make good pruning decisions. It created duplicates because it couldn't track what it had already written. It moved files to wrong directories because it didn't understand the organizational schema. And because it was isolated (no access to current session context), it couldn't tell what was still relevant.

We replaced it with layered maintenance: real-time writing during sessions, a simple nightly cleanup (formatting and dedup only), and a weekly deep audit (structural checks and archival). Each layer does less and does it well.
