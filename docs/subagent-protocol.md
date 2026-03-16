# Subagent memory protocol

How to give spawned subagents access to the memory system and ensure their work feeds back into long-term memory.

## The problem

By default, subagents in OpenClaw are amnesiac. They spawn with a task prompt and tools, do the work, and then the session ends. Everything they learn vanishes. Worse, the memory search tools (`memory_search`, `memory_get`) may be in the default deny list, which means any instruction to "search memory first" silently fails.

This creates two problems:
1. Subagents can't read prior context, so they start cold on every task
2. Subagent findings don't persist, so institutional knowledge is lost

## Step 1: Enable memory tools for subagents

Add to your `openclaw.json`:

```json
{
  "tools": {
    "subagents": {
      "tools": {
        "alsoAllow": ["memory_search", "memory_get"]
      }
    }
  }
}
```

The `alsoAllow` list overrides the default deny list. All subagents will now have access to memory search and memory read.

## Step 2: Create agent memory files

For each subagent you use regularly, create a file at `memory/agents/<agentId>.md`:

```yaml
---
tags: [agent]
entities: [AgentName, ModelProvider]
related: [../procedures/build-protocol.md]
updated: 2026-03-01
summary: "Agent profile for [agent] — [role description]."
priority: normal
---

# AgentName (agentId)

## Identity
[One sentence: what this agent is good at]

## Learned Patterns
- [Things you've learned about how this agent behaves]
- [Strengths, weaknesses, tendencies]

## Known Gotchas
- [Common failure modes]
- [Things to watch for]

## Decisions & Rationale
- [Date]: [Decision about how to use this agent, and why]
```

These files get indexed by `memory_search` like any other memory file. They also get auto-loaded by the context engine's PSM injection feature when the agent is spawned.

## Step 3: Configure PSM injection

If you're using the lumen-context plugin, subagent PSM injection is automatic. When you spawn a subagent, the context engine:

1. Looks up `memory/agents/<agentId>.md`
2. Loads the identity, learned patterns, and gotchas
3. Injects them into the subagent's initial context

The subagent starts "warm" instead of cold. It knows what it's good at, what to watch for, and how it's been used before.

## Step 4: Instruct subagents to write back

For research or knowledge-gathering tasks, include this in your spawn prompt:

```
Write your findings to the appropriate memory path:
- People profiles → memory/knowledge/people/<name>.md
- Project findings → memory/projects/<project>.md
- General knowledge → memory/knowledge/<topic>.md

Include YAML frontmatter on every file:
---
tags: [relevant-tags]
entities: [Proper Noun, Another Entity]
related: [related-file.md]
updated: YYYY-MM-DD
summary: "One-sentence description."
priority: normal
---

Use memory_search before writing to check if a file already exists.
If it does, update it rather than creating a duplicate.
```

## Step 5: Extend session archival

Subagent sessions are archived (deleted) after a configurable period. Extend this to give the memory system time to index session transcripts:

```json
{
  "agents": {
    "defaults": {
      "subagents": {
        "archiveAfterMinutes": 10080
      }
    }
  }
}
```

10080 minutes = 7 days. This gives the system a week to index session transcripts before they're cleaned up.

## The compound effect

The real payoff happens over time. A research agent investigates a contact and writes a profile. Three weeks later, someone mentions that contact's name in a different context. Passive recall surfaces the profile automatically. Nobody had to remember to search for it.

This is how institutional knowledge accumulates. Individual tasks produce individual artifacts. The entity index connects them. Passive recall surfaces them. Over weeks and months, the system becomes increasingly capable without any single session being responsible for the improvement.

## Important caveat

Subagents have `memory_search` and `memory_get`, but they do NOT get workspace context files (SOUL.md, AGENTS.md, USER.md) or passive recall injection. They start with their task prompt, their PSM persona (if configured), and access to search. Front-load relevant context into spawn prompts for anything the subagent needs to know.
