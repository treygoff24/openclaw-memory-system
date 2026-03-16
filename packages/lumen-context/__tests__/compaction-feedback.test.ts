import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { CompactionFeedbackManager } from '../src/compaction/compaction-feedback.ts';

describe('CompactionFeedbackManager', () => {
  let tmpDir: string;
  let logPath: string;
  let manager: CompactionFeedbackManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compaction-feedback-'));
    logPath = path.join(tmpDir, 'feedback.jsonl');
    manager = new CompactionFeedbackManager(logPath);
  });

  // 1. snapshotPreCompactionState stores entity list
  it('snapshotPreCompactionState stores entity list', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b', 'entity-c']);
    
    // Use isFirstTurnAfterCompaction as a proxy to verify storage
    assert.equal(manager.isFirstTurnAfterCompaction('session-1'), true);
  });

  // 2. isFirstTurnAfterCompaction returns true after snapshot
  it('isFirstTurnAfterCompaction returns true after snapshot', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a']);
    
    assert.equal(manager.isFirstTurnAfterCompaction('session-1'), true);
  });

  // 3. isFirstTurnAfterCompaction returns false when no snapshot
  it('isFirstTurnAfterCompaction returns false when no snapshot', () => {
    assert.equal(manager.isFirstTurnAfterCompaction('session-nonexistent'), false);
  });

  // 4. evaluateCompactionQuality finds entities in summary
  it('evaluateCompactionQuality finds entities in summary', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
    ]);
    
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'The user mentioned entity-a and entity-b in the conversation.',
      modelResponseText: 'I see entity-a is relevant here.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.ok(result!.postCompactionSummaryEntities.includes('entity-a'));
    assert.ok(result!.postCompactionSummaryEntities.includes('entity-b'));
  });

  // 5. evaluateCompactionQuality finds entities referenced by model
  it('evaluateCompactionQuality finds entities referenced by model', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
    ]);
    
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a was discussed.',
      modelResponseText: 'Based on entity-b and entity-a, I think we should proceed.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.ok(result!.referencedPostCompaction.includes('entity-a'));
    assert.ok(result!.referencedPostCompaction.includes('entity-b'));
  });

  // 6. evaluateCompactionQuality identifies missing entities (referenced but not in summary)
  it('evaluateCompactionQuality identifies missing entities', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
    ]);
    
    // Summary only has entity-a, model referenced both
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a was discussed.',
      modelResponseText: 'entity-b is clearly the issue here, not entity-a.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.ok(result!.missingEntities.includes('entity-b'), 'entity-b should be missing');
    assert.equal(result!.postCompactionSummaryEntities.includes('entity-b'), false);
  });

  // 7. evaluateCompactionQuality calculates survivalRate correctly
  it('evaluateCompactionQuality calculates survivalRate correctly', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b', 'entity-c']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
      ['entity-c', /entity[_-]c/i],
    ]);
    
    // Model referenced A and B, but summary only has A (50% survival)
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a was discussed.',
      modelResponseText: 'entity-a and entity-b are both important.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.equal(result!.survivalRate, 0.5);
  });

  // 8. evaluateCompactionQuality clears snapshot after evaluation (one-shot)
  it('evaluateCompactionQuality clears snapshot after evaluation (one-shot)', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a']);
    
    const entityMatchers = new Map<string, RegExp>([['entity-a', /entity[_-]a/i]]);
    manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a here',
      modelResponseText: 'entity-a',
      entityMatchers,
    });
    
    // Should be cleared now
    assert.equal(manager.isFirstTurnAfterCompaction('session-1'), false);
  });

  // 9. evaluateCompactionQuality returns null when no snapshot exists
  it('evaluateCompactionQuality returns null when no snapshot exists', () => {
    const entityMatchers = new Map<string, RegExp>([['entity-a', /entity[_-]a/i]]);
    
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-no-snapshot',
      summaryText: 'entity-a here',
      modelResponseText: 'entity-a',
      entityMatchers,
    });
    
    assert.equal(result, null);
  });

  // 10. evaluateCompactionQuality handles 100% survival (all referenced entities in summary)
  it('evaluateCompactionQuality handles 100% survival', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
    ]);
    
    // All referenced entities are in the summary
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a and entity-b were discussed.',
      modelResponseText: 'entity-a and entity-b are both relevant.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.equal(result!.survivalRate, 1.0);
    assert.equal(result!.missingEntities.length, 0);
  });

  // 11. evaluateCompactionQuality handles 0% survival (no referenced entities in summary)
  it('evaluateCompactionQuality handles 0% survival', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a', 'entity-b']);
    
    const entityMatchers = new Map<string, RegExp>([
      ['entity-a', /entity[_-]a/i],
      ['entity-b', /entity[_-]b/i],
    ]);
    
    // Model referenced both, but neither in summary
    const result = manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'Some unrelated topic was discussed.',
      modelResponseText: 'entity-a and entity-b are both critical here.',
      entityMatchers,
    });
    
    assert.ok(result);
    assert.equal(result!.survivalRate, 0);
    assert.equal(result!.missingEntities.length, 2);
  });

  // 12. appendLog writes JSONL to file
  it('appendLog writes JSONL to file', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a']);
    
    const entityMatchers = new Map<string, RegExp>([['entity-a', /entity[_-]a/i]]);
    manager.evaluateCompactionQuality({
      sessionId: 'session-1',
      summaryText: 'entity-a present',
      modelResponseText: 'entity-a referenced',
      entityMatchers,
    });
    
    // Verify file was created and contains valid JSONL
    const content = fs.readFileSync(logPath, 'utf8');
    const lines = content.trim().split('\n');
    assert.ok(lines.length >= 1);
    
    const entry = JSON.parse(lines[0]);
    assert.ok(entry.timestamp);
    assert.equal(entry.sessionId, 'session-1');
    assert.ok(Array.isArray(entry.preCompactionEntities));
  });

  // 13. appendLog rotates at MAX_LOG_ENTRIES (1000)
  it('appendLog rotates at MAX_LOG_ENTRIES (1000)', async () => {
    // Create a manager with a pre-populated log at threshold
    const threshold = 999;
    const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compaction-rotate-'));
    const testLogPath = path.join(testDir, 'rotate-test.jsonl');
    
    // Pre-populate with 999 entries
    const existingContent = Array(threshold).fill(null).map((_, i) => 
      JSON.stringify({ timestamp: '2024-01-01', sessionId: `session-${i}`, preCompactionEntities: [], postCompactionSummaryEntities: [], missingEntities: [], referencedPostCompaction: [], survivalRate: 1.0 })
    ).join('\n') + '\n';
    fs.writeFileSync(testLogPath, existingContent, 'utf8');
    
    const rotateManager = new CompactionFeedbackManager(testLogPath);
    rotateManager.snapshotPreCompactionState('new-session', ['entity-new']);
    
    const entityMatchers = new Map<string, RegExp>([['entity-new', /entity[_-]new/i]]);
    rotateManager.evaluateCompactionQuality({
      sessionId: 'new-session',
      summaryText: 'entity-new discussed',
      modelResponseText: 'entity-new used',
      entityMatchers,
    });
    
    // After adding 1000th entry, should keep last 500 (half of MAX)
    const resultContent = fs.readFileSync(testLogPath, 'utf8');
    const resultLines = resultContent.trim().split('\n').filter(l => l.trim());
    
    // Should have ~500 entries (half), not 1000
    assert.ok(resultLines.length <= 510, `Expected ~500 entries, got ${resultLines.length}`);
    
    // Last entry should be our new one
    const lastEntry = JSON.parse(resultLines[resultLines.length - 1]);
    assert.equal(lastEntry.sessionId, 'new-session');
  });

  // 14. getStats computes average survival rate
  it('getStats computes average survival rate', () => {
    // Add multiple entries
    const sessions = ['s1', 's2', 's3'];
    const rates = [1.0, 0.5, 0.0];
    
    sessions.forEach((sessionId, i) => {
      manager.snapshotPreCompactionState(sessionId, ['entity-a']);
      const entityMatchers = new Map<string, RegExp>([['entity-a', /entity[_-]a/i]]);
      
      // Use different summary for each to get desired survival rates
      // Session 0: entity-a in summary & response → 100%
      // Session 1: entity-a NOT in summary but in response → 0%
      // Session 2: entity-a NOT in summary but in response → 0%
      const summaryText = i === 0 ? 'entity-a present' : 'other topics discussed';
      const modelResponseText = 'entity-a referenced';
      
      manager.evaluateCompactionQuality({
        sessionId,
        summaryText,
        modelResponseText,
        entityMatchers,
      });
    });
    
    const stats = manager.getStats();
    // Average = (1.0 + 0.0 + 0.0) / 3 = 0.33
    assert.equal(stats.averageSurvivalRate, 0.33);
    assert.equal(stats.totalCompactions, 3);
  });

  // 15. getStats identifies most lost entities
  it('getStats identifies most lost entities', () => {
    // Create a fresh manager to avoid interference from test 14
    const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test15-'));
    const testLogPath = path.join(testDir, 'test15.jsonl');
    const testManager = new CompactionFeedbackManager(testLogPath);
    
    // Session 1: loses entity-x (summary doesn't contain entity-x anywhere)
    testManager.snapshotPreCompactionState('s1', ['entity-x']);
    let matchers = new Map<string, RegExp>([['entity-x', /entity[_-]x/i]]);
    testManager.evaluateCompactionQuality({
      sessionId: 's1',
      summaryText: 'general conversation about various topics',
      modelResponseText: 'entity-x is needed',
      entityMatchers: matchers,
    });
    
    // Session 2: loses entity-x
    testManager.snapshotPreCompactionState('s2', ['entity-x']);
    matchers = new Map<string, RegExp>([['entity-x', /entity[_-]x/i]]);
    testManager.evaluateCompactionQuality({
      sessionId: 's2',
      summaryText: 'discussion of random subjects',
      modelResponseText: 'entity-x is needed',
      entityMatchers: matchers,
    });
    
    // Session 3: loses entity-y
    testManager.snapshotPreCompactionState('s3', ['entity-y']);
    matchers = new Map<string, RegExp>([['entity-y', /entity[_-]y/i]]);
    testManager.evaluateCompactionQuality({
      sessionId: 's3',
      summaryText: 'random talking about stuff',
      modelResponseText: 'entity-y is needed',
      entityMatchers: matchers,
    });
    
    const stats = testManager.getStats();
    // entity-x lost 2 times, entity-y lost 1 time
    assert.equal(stats.mostLostEntities[0][0], 'entity-x');
    assert.equal(stats.mostLostEntities[0][1], 2);
    assert.equal(stats.mostLostEntities[1][0], 'entity-y');
    assert.equal(stats.mostLostEntities[1][1], 1);
  });

  // 16. getStats returns defaults for empty log
  it('getStats returns defaults for empty log', () => {
    const stats = manager.getStats();
    
    assert.equal(stats.averageSurvivalRate, 1.0);
    assert.deepEqual(stats.mostLostEntities, []);
    assert.equal(stats.totalCompactions, 0);
  });

  // 17. clear removes in-memory state
  it('clear removes in-memory state', () => {
    manager.snapshotPreCompactionState('session-1', ['entity-a']);
    manager.snapshotPreCompactionState('session-2', ['entity-b']);
    
    assert.equal(manager.isFirstTurnAfterCompaction('session-1'), true);
    assert.equal(manager.isFirstTurnAfterCompaction('session-2'), true);
    
    manager.clear();
    
    assert.equal(manager.isFirstTurnAfterCompaction('session-1'), false);
    assert.equal(manager.isFirstTurnAfterCompaction('session-2'), false);
  });
});