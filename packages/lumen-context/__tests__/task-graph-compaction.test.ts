import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { resolveTaskGraphState, buildTaskAwareInstructions, __testing } from '../src/compaction/task-graph-compaction.ts';

const { parsePlanFile } = __testing;

describe('task-graph-compaction', () => {
  let tempDir: string;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-graph-test-'));
  });

  after(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('resolveTaskGraphState', () => {
    it('returns null when no lock file exists', () => {
      const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-test-'));
      try {
        const result = resolveTaskGraphState({ workspaceDir: emptyDir });
        assert.strictEqual(result, null);
      } finally {
        fs.rmSync(emptyDir, { recursive: true, force: true });
      }
    });

    it('returns TaskGraphState when lock file found', () => {
      const planContent = `- [x] First item
- [ ] Second item
- [ ] Third item`;

      const planPath = path.join(tempDir, 'plan.md');
      fs.writeFileSync(planPath, planContent);

      const lockContent = JSON.stringify({ planFile: 'plan.md' });
      const lockPath = path.join(tempDir, '.task-gate-lock.json');
      fs.writeFileSync(lockPath, lockContent);

      const result = resolveTaskGraphState({ workspaceDir: tempDir });

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.totalItems, 3);
      assert.strictEqual(result?.completedItems, 1);
      assert.strictEqual(result?.currentItem, 'Second item');
      assert.ok(result?.completedSummary.includes('1 of 3'));
    });

    it('handles absolute plan file paths', () => {
      const planContent = `- [ ] Only item`;

      const planPath = path.join(tempDir, 'absolute-plan.md');
      fs.writeFileSync(planPath, planContent);

      const lockContent = JSON.stringify({ planFile: planPath });
      const lockPath = path.join(tempDir, '.task-gate-lock.json');
      fs.writeFileSync(lockPath, lockContent);

      const result = resolveTaskGraphState({ workspaceDir: tempDir });

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.planFile, planPath);
      assert.strictEqual(result?.totalItems, 1);
    });

    it('handles relative plan file paths', () => {
      const planContent = `- [ ] Relative item`;

      const planPath = path.join(tempDir, 'relative-plan.md');
      fs.writeFileSync(planPath, planContent);

      const lockContent = JSON.stringify({ planFile: 'relative-plan.md' });
      const lockPath = path.join(tempDir, '.openclaw', 'task-gate', 'active.json');
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.writeFileSync(lockPath, lockContent);

      const result = resolveTaskGraphState({ workspaceDir: tempDir });

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.totalItems, 1);
    });

    it('returns null when plan file is missing from lock', () => {
      const lockContent = JSON.stringify({ otherField: 'value' });
      const lockPath = path.join(tempDir, '.task-gate-lock.json');
      fs.writeFileSync(lockPath, lockContent);

      const result = resolveTaskGraphState({ workspaceDir: tempDir });
      assert.strictEqual(result, null);
    });

    it('returns null when lock file has no valid planFile string', () => {
      const lockContent = JSON.stringify({ planFile: 123 });
      const lockPath = path.join(tempDir, '.task-gate-lock.json');
      fs.writeFileSync(lockPath, lockContent);

      const result = resolveTaskGraphState({ workspaceDir: tempDir });
      assert.strictEqual(result, null);
    });
  });

  describe('parsePlanFile', () => {
    it('counts total and completed checklist items', () => {
      const tempPlanFile = path.join(tempDir, 'count-test.md');
      fs.writeFileSync(tempPlanFile, `- [x] Done
- [x] Also done
- [ ] Not done`);

      const result = parsePlanFile(tempPlanFile);

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.totalItems, 3);
      assert.strictEqual(result?.completedItems, 2);
    });

    it('identifies first unchecked item as currentItem', () => {
      const tempPlanFile = path.join(tempDir, 'current-test.md');
      fs.writeFileSync(tempPlanFile, `- [x] Completed
- [ ] In Progress
- [ ] Upcoming`);

      const result = parsePlanFile(tempPlanFile);

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.currentItem, 'In Progress');
    });

    it('returns null for empty file', () => {
      const tempPlanFile = path.join(tempDir, 'empty.md');
      fs.writeFileSync(tempPlanFile, '');

      const result = parsePlanFile(tempPlanFile);
      assert.strictEqual(result, null);
    });

    it('returns null for file with no checklist items', () => {
      const tempPlanFile = path.join(tempDir, 'no-checklist.md');
      fs.writeFileSync(tempPlanFile, `Just some regular text
No checklist here
Just paragraphs`);

      const result = parsePlanFile(tempPlanFile);
      assert.strictEqual(result, null);
    });

    it('handles checkboxes with various spacing', () => {
      const tempPlanFile = path.join(tempDir, 'spacing-test.md');
      // Note: our regex requires \s+ after the ] so "No space" won't match
      // This tests the actual behavior - only items with space after ] are matched
      fs.writeFileSync(tempPlanFile, `- [x] With space
- [ ] With more space`);

      const result = parsePlanFile(tempPlanFile);

      assert.notStrictEqual(result, null);
      assert.strictEqual(result?.totalItems, 2);
    });
  });

  describe('buildTaskAwareInstructions', () => {
    it('includes plan file path', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 5,
        completedItems: 3,
        currentItem: 'Current task',
        completedSummary: 'Items 1-3 of 5 complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('/path/to/plan.md'));
    });

    it('includes completed summary', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 5,
        completedItems: 3,
        currentItem: 'Current task',
        completedSummary: '3 of 5 items complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('3 of 5 items complete'));
    });

    it('includes current item when present', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 5,
        completedItems: 3,
        currentItem: 'Implementing feature X',
        completedSummary: 'Items 1-3 of 5 complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('Implementing feature X'));
    });

    it('tells summarizer not to re-describe completed items', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 5,
        completedItems: 3,
        currentItem: 'Current task',
        completedSummary: '3 of 5 items complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('Do NOT re-describe completed items in detail'));
    });

    it('handles case with no current item', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 2,
        completedItems: 2,
        currentItem: undefined,
        completedSummary: '2 of 2 items complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('next item'));
      // When no current item, it falls back to "next item" in the summary
      assert.ok(result.includes('Currently executing: next item'));
    });

    it('provides proper summary format', () => {
      const state = {
        planFile: '/path/to/plan.md',
        totalItems: 10,
        completedItems: 5,
        currentItem: 'Task six',
        completedSummary: '5 of 10 items complete',
      };

      const result = buildTaskAwareInstructions(state);

      assert.ok(result.includes('Summarize as:'));
      assert.ok(result.includes('5 of 10 items complete'));
      assert.ok(result.includes('Currently executing: Task six'));
    });
  });
});