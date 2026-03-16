# Search tuning rationale

Every config value in this system changed at least once. Here's what we started with, what broke, and what we landed on.

## Vector/text weight: 70/30 → 60/40

**Started at:** 70% vector similarity, 30% BM25 keyword matching.

**What broke:** Exact entity name searches sometimes missed. If you searched for "Specgate" and there was a file literally called `specgate.md` with the word "Specgate" in its title, vector search would sometimes rank it below a semantically similar but less exact match. BM25 catches exact keywords instantly but was underweighted.

**Fix:** Rebalanced to 60/40. BM25 now has enough weight to rescue exact keyword matches without overwhelming the semantic signal. The system catches both literal mentions and conceptual connections.

## Minimum score: 0.35 → 0.38 → 0.25

**Started at:** 0.35 (February 21).

**First change (Feb 21):** Raised to 0.38 to cut low-quality results that were adding noise. This seemed like the right move at the time.

**What broke:** On March 14, we noticed conceptual queries were returning too few results. A search for a broad topic that should match 5-6 files was returning 2-3. The 0.38 threshold was quietly dropping valid semantic matches that scored between 0.25 and 0.38. These weren't noise; they were genuinely relevant results with slightly lower vector similarity because the query phrasing didn't exactly match the document phrasing.

**Fix:** Dropped to 0.25. This seems aggressively low, but it works because MMR diversity reranking and the candidate multiplier handle quality control downstream. The minScore is just a floor, not a quality filter. The reranking is the quality filter.

**Lesson:** Don't use minScore as your primary quality control mechanism. Use it only to exclude genuinely irrelevant results (random noise below 0.2). Let MMR and result count limits handle the rest.

## MMR diversity: off → lambda 0.65

**Started at:** No diversity reranking.

**What broke:** Top 8 results often included 3-4 chunks from the same file. A daily episodic entry with multiple sections would dominate results because each chunk scored independently. You'd get the same information five times instead of five different relevant sources.

**Fix:** Enabled MMR (Maximal Marginal Relevance) with lambda 0.65. This means the system values relevance (0.65) over diversity (0.35), but still penalizes results that are too similar to already-selected results. The result: broader coverage without sacrificing relevance.

**Why 0.65 and not 0.5 or 0.8:** At 0.5, diversity was too aggressive. It would include marginally relevant files just because they were different. At 0.8, it barely did anything (relevance dominated too much to provide diversity). 0.65 was the sweet spot where redundant chunks got filtered but all genuinely relevant files still appeared.

## Temporal decay: off → 45 days → 60 days

**Started at:** No temporal decay.

**First change (Feb 21):** Enabled with 45-day half-life.

**What broke:** At 45 days, memories from 3 weeks ago were already decayed to ~70% of their score. For a system with 45 days of total history, that meant the oldest 30% of memory was significantly penalized. We wanted recency bias, not recency dominance.

**Fix:** Extended to 60 days. A 3-day-old memory gets ~96% of its score. A 30-day-old gets ~71%. A 120-day-old gets ~25%. Old memories are dimmed, not buried. As the memory corpus grows, this will need revisiting, but for a system with weeks-to-months of history, 60 days is right.

## Max results: 6 → 8

**Started at:** 6 results.

**What broke:** With MMR diversity enabled, 6 results sometimes wasn't enough to cover all relevant sources. A query about a topic that spans episodic logs, project docs, and people profiles needs at least one hit from each category. With 6 slots and diversity enforcement, coverage was too thin.

**Fix:** Increased to 8. With the candidate multiplier at 6x, the system now considers 48 candidates before selecting the top 8. This gives MMR enough candidates to select diverse, high-quality results without running out of slots.

## Candidate multiplier: 4 → 6

**Started at:** 4x (fetching 24 candidates for 6 final results).

**What broke:** When we increased max results to 8, the candidate pool (4x8 = 32) wasn't deep enough for MMR to find good diverse alternatives. The 7th and 8th results were often mediocre because the candidate pool was exhausted.

**Fix:** Increased to 6x (fetching 48 candidates for 8 final results). This gives the reranking step plenty of material to work with. The marginal cost is tiny (a few extra vector comparisons).

## Embedding provider: OpenAI default → Voyage 4 Large

**Started at:** OpenAI's default embedding model.

**What changed:** Evaluated Voyage 4 Large on February 12 based on benchmark comparisons. Tested it on our actual queries. The difference was most noticeable on conceptual queries: searching for "governance reform" with Voyage surfaced files about acceleration zones and interstate compacts. OpenAI's embeddings needed more literal keyword overlap to make the same connection.

**Why not Voyage 3 or Mixedbread:** Voyage 4 Large is the current best single-vector dense embedding for our use case (local search over structured markdown). Mixedbread's Wholembed v3 uses late-interaction multi-vector retrieval, which is genuinely better on hard retrieval tasks, but requires a completely different retrieval architecture that doesn't map onto OpenClaw's SQLite index.

## Session memory: on (under evaluation)

**Current status:** Session transcript indexing is enabled but has shown zero measurable benefit in formal evaluation. We're keeping it on for another evaluation cycle because the test conditions were imperfect (archived transcripts may have been deleted before the eval ran).

The honest assessment: session indexing may not be worth the embedding cost. Well-structured memory files capture everything important. Session transcripts are noisy and verbose. But we haven't conclusively proven it's useless, so we're keeping the experiment running.
