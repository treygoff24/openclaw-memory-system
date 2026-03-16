/**
 * workspace-recovery.test.ts
 * Tests for B.5: Workspace recovery context for post-compaction injection
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildWorkspaceRecoveryContext, __testing } from '../src/compaction/workspace-recovery.js';

const { readActiveProjectStatus, readTodayEpisodicSummary } = __testing;

// Helper to create temp workspace
function createTempWorkspace(): string {
  const tmpDir = fs.mkdtempSync('/tmp/workspace-recovery-test-');
  fs.mkdirSync(path.join(tmpDir, 'memory', 'projects'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'memory', 'episodic'), { recursive: true });
  return tmpDir;
}

function getTodayDateStr(): string {
  // Must match the local-time logic in workspace-recovery.ts
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

describe('buildWorkspaceRecoveryContext', () => {
  let workspace: string;

  before(() => {
    workspace = createTempWorkspace();
  });

  after(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('returns empty string when no files exist', async () => {
    const result = await buildWorkspaceRecoveryContext({ workspaceDir: workspace });
    assert.equal(result, '');
  });

  it('returns active-threads section when active.md exists', async () => {
    const activeContent = `---
title: Active Projects
---

## Active — Software

- [x] Build the new API gateway

## Parked

- Old project here
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), activeContent);
    
    const result = await buildWorkspaceRecoveryContext({ workspaceDir: workspace });
    assert.ok(result.includes('<active-threads>'));
    assert.ok(result.includes('Build the new API gateway'));
  });

  it('returns today section when episodic file exists', async () => {
    const dateStr = getTodayDateStr();
    const episodicContent = `---
date: ${dateStr}
---

## TL;DR

Worked on the context engine and fixed a bug.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), episodicContent);
    
    const result = await buildWorkspaceRecoveryContext({ workspaceDir: workspace });
    assert.ok(result.includes('<today>'));
    assert.ok(result.includes('Worked on the context engine'));
  });

  it('returns both sections when both files exist', async () => {
    const activeContent = `## Active — Policy

- [ ] Review new regulations
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), activeContent);
    
    const dateStr = getTodayDateStr();
    const episodicContent = `## TL;DR

A productive day.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), episodicContent);
    
    const result = await buildWorkspaceRecoveryContext({ workspaceDir: workspace });
    assert.ok(result.includes('<active-threads>'));
    assert.ok(result.includes('<today>'));
    assert.ok(result.includes('Review new regulations'));
    assert.ok(result.includes('productive day'));
  });
});

describe('readActiveProjectStatus', () => {
  let workspace: string;

  before(() => {
    workspace = createTempWorkspace();
  });

  after(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('returns empty when active.md does not exist', () => {
    const result = readActiveProjectStatus(workspace);
    assert.equal(result, '');
  });

  it('extracts checkbox items from Active sections', () => {
    const content = `## Active — Software

- [x] Project one
- [ ] Project two

## Active — Policy

- [x] Policy task

## Parked

- [ ] Parked item
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), content);
    
    const result = readActiveProjectStatus(workspace);
    assert.ok(result.includes('Project one'));
    assert.ok(result.includes('Project two'));
    assert.ok(result.includes('Policy task'));
    assert.ok(!result.includes('Parked item'));
  });

  it('ignores Parked and Archived sections', () => {
    const content = `## Active — Software

- [x] Active item

## Parked

- [ ] Parked item

## Archived

- [ ] Archived item

## Known Issues

- Bug here
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), content);
    
    const result = readActiveProjectStatus(workspace);
    assert.ok(result.includes('Active item'));
    assert.ok(!result.includes('Parked item'));
    assert.ok(!result.includes('Archived item'));
    assert.ok(!result.includes('Known Issues'));
  });

  it('truncates long content at MAX_PROJECT_STATUS_CHARS', () => {
    const longLine = '- [x] ' + 'A'.repeat(200);
    // Each line truncates to ~150 chars, need 7+ lines to exceed 1000 (7 * 150 = 1050)
    const content = `## Active — Software

${longLine}
${longLine}
${longLine}
${longLine}
${longLine}
${longLine}
${longLine}
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), content);
    
    const result = readActiveProjectStatus(workspace);
    assert.ok(result.length <= 1000 + 20); // MAX_PROJECT_STATUS_CHARS + truncation indicator
    assert.ok(result.includes('...[truncated]'));
  });

  it('truncates individual lines at 150 chars', () => {
    const longLine = '- [x] ' + 'A'.repeat(200);
    const content = `## Active — Software

${longLine}
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), content);
    
    const result = readActiveProjectStatus(workspace);
    assert.ok(result.includes('...'));
    // Line should be truncated to ~147 + '...'
    const lines = result.split('\n');
    assert.ok(lines[0].length <= 150);
  });
});

describe('readTodayEpisodicSummary', () => {
  let workspace: string;

  before(() => {
    workspace = createTempWorkspace();
  });

  after(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('returns empty when episodic file does not exist', () => {
    const result = readTodayEpisodicSummary(workspace);
    assert.equal(result, '');
  });

  it('extracts TL;DR section', () => {
    const dateStr = getTodayDateStr();
    const content = `---
date: ${dateStr}
---

# Daily Summary

## TL;DR

Today was productive.

## Details

More details here.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.equal(result.trim(), 'Today was productive.');
  });

  it('skips YAML frontmatter', () => {
    const dateStr = getTodayDateStr();
    const content = `---
title: My Day
date: ${dateStr}
tags: [work, important]
---

## TL;DR

Content after frontmatter.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.equal(result.trim(), 'Content after frontmatter.');
  });

  it('stops at next ## heading after TL;DR', () => {
    const dateStr = getTodayDateStr();
    const content = `## TL;DR

Summary text.

## Next Section

Should not be included.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.equal(result.trim(), 'Summary text.');
    assert.ok(!result.includes('Next Section'));
  });

  it('truncates at MAX_EPISODIC_CHARS', () => {
    const dateStr = getTodayDateStr();
    const longText = 'A'.repeat(600);
    const content = `## TL;DR

${longText}
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.ok(result.length <= 500 + 3); // MAX_EPISODIC_CHARS + '...'
    assert.ok(result.includes('...'));
  });

  it('handles multiple TL;DR entries (takes first)', () => {
    const dateStr = getTodayDateStr();
    const content = `## TL;DR

First summary.

## TL;DR

Second summary.
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.equal(result.trim(), 'First summary.');
  });
});

describe('integration: buildWorkspaceRecoveryContext with real-world structure', () => {
  let workspace: string;

  before(() => {
    workspace = createTempWorkspace();
  });

  after(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('handles realistic active.md structure', () => {
    const content = `---
title: Active Projects
lastUpdated: 2026-03-15
---

## Active — Software

- [x] Implement user authentication module
- [ ] Refactor database queries for performance
- [x] Fix memory leak in worker process

## Active — Policy

- [ ] Review GDPR compliance document
- [x] Draft privacy policy updates

## Parked

- Legacy migration (paused until Q3)

## Archived

- Old OAuth implementation (completed 2025)
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'projects', 'active.md'), content);
    
    const result = readActiveProjectStatus(workspace);
    assert.ok(result.includes('user authentication'));
    assert.ok(result.includes('database queries'));
    assert.ok(result.includes('memory leak'));
    assert.ok(result.includes('GDPR compliance'));
    assert.ok(result.includes('privacy policy'));
    assert.ok(!result.includes('Legacy migration'));
    assert.ok(!result.includes('OAuth implementation'));
  });

  it('handles realistic episodic.md structure', () => {
    const dateStr = getTodayDateStr();
    const content = `---
date: ${dateStr}
title: March 15, 2026
---

# Daily Summary

## TL;DR

Morning: Full plugin alignment build session, investigated OpenClaw ContextEngine API changes. Afternoon: Code review and testing. Evening: Documentation updates.

## What happened

- Debugged ContextEngine sessionKey issue
- Reviewed PR from team member
- Updated API documentation

## What’s next

- Continue testing the new plugin integration
- Prepare for tomorrow's sprint
`;
    fs.writeFileSync(path.join(workspace, 'memory', 'episodic', `${dateStr}.md`), content);
    
    const result = readTodayEpisodicSummary(workspace);
    assert.ok(result.includes('Full plugin alignment build session'));
    assert.ok(result.includes('investigated OpenClaw'));
    assert.ok(!result.includes('What happened'));
    assert.ok(!result.includes("What's next"));
  });
});