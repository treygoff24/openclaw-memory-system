# Maintenance cron recipes

These are the cron jobs that keep the memory system healthy. Install in this order. All times are examples; adjust to your timezone and schedule.

## Philosophy

Memory quality comes from the agent writing things down in real time during sessions. Crons handle cleanup and structural maintenance. Crons never create content. If you remember one thing from this document, it's that.

## Job 1: Nightly episodic cleanup

**Schedule:** Daily, late evening (e.g., 9:30pm)
**Model:** Sonnet (cheap, good enough for formatting)
**Timeout:** 2 minutes
**Isolated:** Yes

**What it does:**
- Ensures today's episodic file has a complete TL;DR section at the top
- Deduplicates entries that were written by multiple sessions
- Fixes date format inconsistencies
- Adds priority emojis where missing (high/normal/low)
- Moves any files mistakenly placed in the memory root to the correct subdirectory

**What it does NOT do:**
- Touch the main MEMORY.md file
- Touch project trackers or people profiles
- Send messages to anyone
- Create new content

**Prompt template:**
```
You are a memory maintenance agent. Your only job is to clean up today's episodic file.

1. Find today's file at memory/episodic/YYYY-MM-DD.md
2. Ensure the TL;DR section at the top is complete and accurate
3. Remove any duplicate entries
4. Fix date formats to YYYY-MM-DD
5. Add priority emojis if missing (use 🔴 for critical, 🟡 for notable, 🟢 for info)
6. If any .md files exist in the memory/ root that belong in a subdirectory, move them

Do NOT modify MEMORY.md, active.md, or any people profiles.
Do NOT create new content. Only clean existing content.
```

## Job 2: Entity index rebuild

**Schedule:** Daily, after episodic cleanup (e.g., 10:00pm)
**Model:** Any (or none — this can be a pure script job)
**Timeout:** 5 minutes
**Isolated:** Yes

**What it does:**
- Runs `build-entity-index.ts` to rebuild the entity index JSON from frontmatter
- Pure deterministic script, zero LLM cost
- Takes the workspace directory as input, outputs `entity-index.json`

**Prompt template:**
```
Run the entity index builder:
tsx /path/to/build-entity-index.ts /path/to/workspace

Verify the output file exists and contains a reasonable number of entities.
```

Alternatively, configure this as a script job rather than an agent job. No LLM needed.

## Job 3: Project dashboard refresh

**Schedule:** Daily, after index rebuild (e.g., 10:00pm)
**Model:** Sonnet
**Timeout:** 5 minutes
**Isolated:** Yes

**What it does:**
- Reviews today's episodic file for project-related updates
- Updates `memory/projects/active.md` with status changes
- Marks completed items
- Flags items that haven't been updated in 7+ days as potentially stale
- Checks tomorrow's calendar for meetings that need prep

**Prompt template:**
```
You are a project tracker agent.

1. Read today's episodic file at memory/episodic/YYYY-MM-DD.md
2. Read the current project dashboard at memory/projects/active.md
3. Update active.md to reflect any status changes from today
4. Mark any completed items with a ✅ and move to "Recently Completed"
5. Flag items not updated in 7+ days

Do NOT create new projects. Only update existing entries based on today's work.
```

## Job 4: Weekly deep maintenance

**Schedule:** Weekly, early morning (e.g., Sunday 3:00am)
**Model:** Sonnet or Opus (needs better judgment for structural decisions)
**Timeout:** 30 minutes
**Isolated:** Yes

**What it does:**
1. Structural hygiene: finds misplaced files, moves them to correct subdirectories
2. MEMORY.md pruning: removes stale entries, compresses verbose ones, removes duplicates
3. Archive completed projects: moves done items from active.md to archive
4. People profile gaps: scans last 7 days of episodic files, creates stub profiles for new contacts mentioned 3+ times
5. Index update: verifies `memory/index.md` (if you maintain one) is accurate
6. Git commit: commits all memory changes with a descriptive message

**Prompt template:**
```
You are a memory maintenance agent running the weekly deep audit.

1. Check memory/ directory structure. Move any misplaced files.
2. Review MEMORY.md. Remove entries that are:
   - Completed and archived elsewhere
   - Duplicated in more specific files
   - Stale (not referenced in 30+ days and not marked high priority)
3. Check memory/projects/active.md. Archive anything marked completed for 7+ days.
4. Scan the last 7 days of memory/episodic/ files. If any person is mentioned 3+ times
   and doesn't have a profile in memory/knowledge/people/, create a stub profile.
5. Git add and commit all changes with message "Weekly memory maintenance — [date]"

Log what you did to memory/archive/maintenance-log.md.
```

## Why the old system failed

We originally had four concurrent writers: end-of-day capture, sleep-time worker, weekly reflector, and heartbeat micro-compaction. They all wrote to the same files on different schedules with no coordination. The result was duplicates, conflicts, and an endlessly growing MEMORY.md that nobody pruned effectively.

The fix: each layer does less and does it well. Real-time writing (the agent itself) handles content. Nightly cleanup handles formatting. Weekly audit handles structure. One writer per concern.
