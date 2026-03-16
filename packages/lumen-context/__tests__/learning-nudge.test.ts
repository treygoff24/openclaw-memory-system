import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { LearningNudgeManager, type NudgeState } from '../src/learning/learning-nudge.ts';

// ── tests ──────────────────────────────────────────────────────────────────

describe('LearningNudgeManager', () => {
  let mgr: LearningNudgeManager;

  beforeEach(() => {
    mgr = new LearningNudgeManager();
  });

  // 1. recordTurn increments counter
  it('recordTurn increments turnsSinceMemoryWrite', () => {
    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    const state = mgr.getState('sess-1');
    assert.ok(state !== undefined, 'state should exist after recordTurn');
    assert.equal(state!.turnsSinceMemoryWrite, 1);

    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    const state2 = mgr.getState('sess-1');
    assert.equal(state2!.turnsSinceMemoryWrite, 2);
  });

  // 2. Nudge fires at threshold
  it('recordTurn returns nudge text when threshold is reached', () => {
    let nudge: string | null = null;
    for (let i = 0; i < 10; i++) {
      nudge = mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    }
    assert.ok(nudge !== null, 'nudge should fire at threshold');
    assert.ok(nudge!.length > 0, 'nudge text should not be empty');
  });

  // 3. Counter resets after nudge
  it('counter resets after nudge fires', () => {
    for (let i = 0; i < 10; i++) {
      mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    }
    // After firing, counter should be reset to 0
    const state = mgr.getState('sess-1');
    assert.equal(state!.turnsSinceMemoryWrite, 0);
  });

  // 4. resetMemoryWriteCounter resets to 0
  it('resetMemoryWriteCounter sets turnsSinceMemoryWrite to 0', () => {
    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });

    mgr.resetMemoryWriteCounter('sess-1');
    const state = mgr.getState('sess-1');
    assert.equal(state!.turnsSinceMemoryWrite, 0);
  });

  // 5. recordToolCall increments and fires at threshold
  it('recordToolCall increments toolCallsSinceSkillUse', () => {
    mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });
    const state = mgr.getState('sess-1');
    assert.ok(state !== undefined);
    assert.equal(state!.toolCallsSinceSkillUse, 1);
  });

  it('recordToolCall fires nudge at threshold', () => {
    let nudge: string | null = null;
    for (let i = 0; i < 15; i++) {
      nudge = mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });
    }
    assert.ok(nudge !== null, 'nudge should fire at threshold');
    assert.ok(nudge!.length > 0, 'nudge text should not be empty');

    // Counter should reset
    const state = mgr.getState('sess-1');
    assert.equal(state!.toolCallsSinceSkillUse, 0);
  });

  // 6. resetSkillUseCounter resets to 0
  it('resetSkillUseCounter sets toolCallsSinceSkillUse to 0', () => {
    mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });
    mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });
    mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });

    mgr.resetSkillUseCounter('sess-1');
    const state = mgr.getState('sess-1');
    assert.equal(state!.toolCallsSinceSkillUse, 0);
  });

  // 7. Independent per-session state
  it('maintains independent state per session', () => {
    mgr.recordTurn({ sessionId: 'sess-a', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-a', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-b', turnThreshold: 10 });

    const stateA = mgr.getState('sess-a');
    const stateB = mgr.getState('sess-b');

    assert.equal(stateA!.turnsSinceMemoryWrite, 2);
    assert.equal(stateB!.turnsSinceMemoryWrite, 1);
  });

  it('resetMemoryWriteCounter for one session does not affect another', () => {
    mgr.recordTurn({ sessionId: 'sess-a', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-b', turnThreshold: 10 });
    mgr.recordTurn({ sessionId: 'sess-b', turnThreshold: 10 });

    mgr.resetMemoryWriteCounter('sess-a');

    assert.equal(mgr.getState('sess-a')!.turnsSinceMemoryWrite, 0);
    assert.equal(mgr.getState('sess-b')!.turnsSinceMemoryWrite, 2);
  });

  // 8. Nudge text is descriptive (not empty)
  it('memory write nudge text is descriptive and non-empty', () => {
    let nudge: string | null = null;
    for (let i = 0; i < 5; i++) {
      nudge = mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 5 });
    }
    assert.ok(nudge !== null, 'nudge should fire');
    assert.ok(nudge!.trim().length > 20, 'nudge text should be descriptive');
    assert.ok(nudge!.toLowerCase().includes('memory'), 'memory nudge should mention memory');
  });

  it('skill use nudge text is descriptive and non-empty', () => {
    let nudge: string | null = null;
    for (let i = 0; i < 5; i++) {
      nudge = mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 5 });
    }
    assert.ok(nudge !== null, 'nudge should fire');
    assert.ok(nudge!.trim().length > 20, 'nudge text should be descriptive');
    assert.ok(nudge!.toLowerCase().includes('skill'), 'skill nudge should mention skill');
  });

  // getState returns undefined for unknown sessions
  it('getState returns undefined for unknown session', () => {
    assert.equal(mgr.getState('unknown-session'), undefined);
  });

  // clear() resets all state
  it('clear() removes all session state', () => {
    mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    mgr.recordToolCall({ sessionId: 'sess-2', toolThreshold: 15 });
    mgr.clear();
    assert.equal(mgr.getState('sess-1'), undefined);
    assert.equal(mgr.getState('sess-2'), undefined);
  });

  // No nudge before threshold
  it('recordTurn returns null before threshold', () => {
    const result = mgr.recordTurn({ sessionId: 'sess-1', turnThreshold: 10 });
    assert.equal(result, null);
  });

  it('recordToolCall returns null before threshold', () => {
    const result = mgr.recordToolCall({ sessionId: 'sess-1', toolThreshold: 15 });
    assert.equal(result, null);
  });

  // State initialized on first access
  it('state is created on first call to recordTurn', () => {
    assert.equal(mgr.getState('new-sess'), undefined);
    mgr.recordTurn({ sessionId: 'new-sess', turnThreshold: 10 });
    assert.ok(mgr.getState('new-sess') !== undefined);
  });

  // resetMemoryWriteCounter creates state if not exists
  it('resetMemoryWriteCounter is safe on unknown session', () => {
    assert.doesNotThrow(() => {
      mgr.resetMemoryWriteCounter('never-seen');
    });
  });

  it('resetSkillUseCounter is safe on unknown session', () => {
    assert.doesNotThrow(() => {
      mgr.resetSkillUseCounter('never-seen');
    });
  });
});
