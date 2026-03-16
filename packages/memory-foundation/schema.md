# Memory Frontmatter Schema

This package standardizes the YAML frontmatter used by markdown-based agent memory systems. The goal is simple: every note should be easy to validate, searchable by both keywords and entities, and safe to evolve over time.

## Canonical shape

Every memory note should begin with a YAML frontmatter block:

```yaml
---
tags:
  - project
entities:
  - Northwind Harbor Initiative
related:
  - projects/northwind-harbor.md
updated: 2026-03-15
summary: Short optional summary.
priority: normal
---
```

## Required fields

### `tags`
- Type: array of strings
- Purpose: high-level routing and retrieval categories
- Required: yes
- Rule: use canonical tags whenever possible

### `entities`
- Type: array of strings
- Purpose: exact names of people, projects, places, products, organizations, or other proper nouns mentioned in the note
- Required: yes
- Rule: use full proper nouns first; add short forms as additional entries when useful

### `related`
- Type: array of strings
- Purpose: explicit links to meaningfully connected notes
- Required: yes
- Rule: use relative paths only, not absolute filesystem paths or URLs

### `updated`
- Type: string
- Purpose: last substantive update date for the note
- Required: yes
- Rule: use `YYYY-MM-DD`

## Optional fields

### `summary`
- Type: string
- Purpose: one-sentence retrieval aid shown in search results or indices
- Guidance: keep it concrete; describe what is in the note, not vague intent

### `priority`
- Type: string
- Allowed values: `high`, `normal`, `low`
- Purpose: retrieval and retention weighting

## Canonical tag vocabulary

Use these 12 categories as the base vocabulary:

- `person`
- `project`
- `policy`
- `episodic`
- `procedure`
- `knowledge`
- `agent`
- `ops`
- `writing`
- `meeting`
- `financial`
- `software`

### How to think about them

- `person`: notes centered on an individual
- `project`: active or archived initiatives with ongoing work
- `policy`: rules, governance, or standing decisions
- `episodic`: dated events, logs, incidents, observations
- `procedure`: repeatable workflows or runbooks
- `knowledge`: evergreen facts or reference material
- `agent`: agent behavior, prompts, skills, or configuration
- `ops`: operational state, infrastructure, checklists, maintenance
- `writing`: drafts, briefs, arguments, or publication work
- `meeting`: agendas, prep notes, debriefs, decisions from meetings
- `financial`: budgets, expenses, forecasts, pricing, funding
- `software`: codebases, architecture, bugs, releases, tools

## Tag governance

Tag systems drift unless someone tends them. Use these rules:

1. **Add** a new tag only when at least one of the canonical tags cannot express the note's main retrieval use.
2. **Document** the new tag in shared schema docs before broad adoption.
3. **Prefer merge over proliferation.** If two tags are serving the same search intent, merge them.
4. **Retire slowly.** Do not delete a tag until existing notes are migrated.
5. **Keep names stable.** Favor singular lowercase nouns.
6. **Do not encode metadata twice.** If something belongs in `entities` or `priority`, do not invent a tag for it.

### Merge policy

Merge tags when:
- searchers cannot reliably explain the difference
- notes are split arbitrarily between them
- one tag exists only because of historical habit

### Retirement policy

When retiring a tag:
1. pick the replacement tag
2. bulk-update existing notes
3. update validation or lint rules if applicable
4. announce the cutoff date in docs
5. stop creating new notes with the retired tag

## Entity naming rules

1. Always use the **full proper noun** as the primary entity string.
2. Add common short forms as **additional entries**, not replacements.
3. Prefer real-world surface forms over internal shorthand.
4. Keep spelling stable across notes.
5. If an entity changes names, preserve the current preferred name and include the old form when it still matters for retrieval.

### Good entity examples

- `Aurora Transit Cooperative`
- `Aurora Transit`
- `Cinder Reef Operating Charter`
- `Maple Circuit Lab`

### Bad entity examples

- `aurora`
- `the project`
- `meeting notes`
- `todo`

## Related note rules

The `related` field is for meaningful graph edges, not for every possible mention.

Use `related` when the connection materially improves navigation or retrieval:
- a person note connected to a project they lead
- a meeting note connected to the policy it changed
- a procedure connected to the software or ops note it governs

Rules:
- use relative paths such as `projects/aurora-transit.md`
- point only to markdown files in the memory system
- include only meaningful connections
- omit speculative or trivial links
- an empty list is valid when there are no strong relationships

## Priority definitions

### `high`
Use for notes that should surface aggressively because they are live, consequential, or time-sensitive.

Examples:
- current negotiations
- urgent incidents
- active project control docs

### `normal`
Default level for notes that matter but do not need elevated retrieval bias.

Examples:
- standard project notes
- reference docs with moderate ongoing value
- meeting notes that may matter later

### `low`
Use for background context, stale material, or records worth preserving without strongly boosting retrieval.

Examples:
- resolved incidents
- old episodic notes
- superseded planning drafts

## Example 1: person + project note

```yaml
---
tags:
  - person
  - project
entities:
  - Dr. Mira Vale
  - Northwind Harbor Initiative
  - Northwind Harbor
related:
  - projects/northwind-harbor-initiative.md
  - meetings/2026-03-10-harbor-review.md
updated: 2026-03-15
summary: Profile of the fictional project lead for Northwind Harbor and her decision-making role.
priority: high
---
```

## Example 2: procedure note

```yaml
---
tags:
  - procedure
  - ops
  - software
entities:
  - Lantern Queue Service
  - Archive Mirror Worker
related:
  - software/lantern-queue-service.md
  - ops/nightly-maintenance.md
updated: 2026-02-28
summary: Step-by-step runbook for restarting a fake queue worker after a failed deploy.
priority: normal
---
```

## Example 3: episodic meeting note

```yaml
---
tags:
  - episodic
  - meeting
  - policy
entities:
  - Glassforge District Council
  - Coastal Permitting Rulebook
related:
  - policy/coastal-permitting-rulebook.md
  - projects/glassforge-expansion.md
updated: 2026-01-22
summary: Debrief from a fictional council meeting that changed a permitting rule.
priority: low
---
```

## Validation baseline

A note passes baseline validation when:
- it has YAML frontmatter
- all required fields exist
- `tags`, `entities`, and `related` are arrays of strings
- `updated` is a valid date string
- `priority`, if present, is one of `high`, `normal`, or `low`

That baseline is intentionally small. Teams can add stricter policy checks later without breaking the core package.
