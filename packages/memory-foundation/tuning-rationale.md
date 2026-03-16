# Search Tuning Rationale

This document explains the default retrieval preset in `search-config.json`. It is intentionally distilled: enough history to justify the settings, without turning into a raw experiment log.

## 1. Vector/text weighting: 0.6 / 0.4

**Current setting**
- `vectorWeight: 0.6`
- `textWeight: 0.4`

**Older values tried**
- `0.7 / 0.3`
- `0.5 / 0.5`

**What broke before**
- At `0.7 / 0.3`, semantic similarity dominated too hard. Queries often pulled in notes that were conceptually nearby but lexically wrong: similar themes, wrong entity, wrong initiative, wrong meeting.
- At `0.5 / 0.5`, literal term overlap was too strong. Retrieval became brittle for paraphrases, renamed concepts, and notes that used different surface wording for the same idea.

**What the new value fixed**
- `0.6 / 0.4` keeps semantic recall as the lead signal while preserving enough lexical discipline to avoid drifting into merely adjacent notes.
- In practice, it is the balance point between “smart but fuzzy” and “precise but rigid.”

## 2. MMR enabled with lambda 0.65

**Current setting**
- `mmr.enabled: true`
- `mmr.lambda: 0.65`

**Older values tried**
- MMR disabled
- `lambda: 0.8`
- `lambda: 0.5`

**What broke before**
- With MMR disabled, top results often came back as near-duplicates: several daily notes about the same topic, multiple drafts repeating the same entity, or clustered meeting notes from one time window.
- At `0.8`, diversification was too weak. The ranking still over-favored local clusters.
- At `0.5`, diversification was too aggressive. Results spread out nicely, but sometimes pushed out the most obviously relevant second or third note.

**What the new value fixed**
- `0.65` preserves relevance first while still forcing enough variety to widen coverage.
- That makes the result set better for agents: fewer duplicates, more usable context, less wasted token budget.

## 3. Temporal decay half-life: 60 days

**Current setting**
- `temporalDecay.enabled: true`
- `temporalDecay.halfLifeDays: 60`

**Older values tried**
- `30` days
- `90` days

**What broke before**
- At `30` days, useful medium-term context faded too quickly. Monthly workstreams, ongoing negotiations, and quarter-scale planning artifacts dropped out before they were truly stale.
- At `90` days, stale context lingered too long. Old episodic notes kept outranking fresher material on recurring topics.

**What the new value fixed**
- `60` days reflects the actual shelf life of most operational memory: fresh context still matters, but old notes should gradually step aside unless they are strongly relevant.
- It also reduces the need for manual cleanup by letting aging happen automatically but not aggressively.

## 4. Minimum score: 0.25

**Current setting**
- `minScore: 0.25`

**Tuning path**
- started at `0.35`
- then raised to `0.38`
- later dropped to `0.25`

**What broke before**
- At `0.35`, some borderline matches still came through, especially when the candidate pool was small.
- Raising to `0.38` reduced that noise, but it overcorrected. Useful tail results disappeared, especially for sparse queries, novel entities, or notes whose relevance depended on summary text plus semantic match together.

**What the new value fixed**
- Dropping to `0.25` restored recall without making the final result set noisy, because the system already has other guardrails: hybrid scoring, MMR, max-results limits, and candidate reranking.
- In other words, the threshold became permissive, while the rest of the stack stayed selective.

## 5. Max results 8 with candidate multiplier 6

**Current setting**
- `maxResults: 8`
- `candidateMultiplier: 6`

**Older values tried**
- `maxResults: 5`
- `candidateMultiplier: 3`
- larger broad sets around `10` results with higher fan-out

**What broke before**
- At `5` results with `3x` candidates, the reranker did not have enough room to recover diversity after filtering. One topic cluster could crowd out the rest of the result set.
- Larger result sets produced a different problem: too much context, lower average quality, and higher token cost for agent workflows.

**What the new value fixed**
- `8` results is enough to cover the main thread plus adjacent supporting context, while still being small enough for downstream model consumption.
- `6x` candidate expansion gives reranking and MMR enough raw material to work with. It improves quality without exploding latency or context size.

## Summary

The preset is opinionated but practical:
- **60/40** keeps semantic recall strong without losing lexical precision.
- **MMR at 0.65** removes duplicate-heavy rankings.
- **60-day decay** matches the lifecycle of real working memory.
- **0.25 minScore** protects recall after stricter thresholds proved too brittle.
- **8 results from a 6x pool** gives good coverage without overwhelming the agent.

These defaults are meant to be strong starting points, not sacred constants. If a deployment has dramatically different note density or query patterns, retune from here rather than starting from zero.
