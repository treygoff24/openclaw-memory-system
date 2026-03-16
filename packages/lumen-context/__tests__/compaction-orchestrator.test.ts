import { test, describe, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Import the module under test
import { runCompaction, CompactionOrchestratorParams } from '../src/compaction/compaction-orchestrator.js';

// Helper: create a mock session JSONL file
function createMockSessionFile(dir: string, entries: object[]): string {
  const filePath = path.join(dir, 'session.jsonl');
  const content = entries.map(e => JSON.stringify(e)).join('\n') + '\n';
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
}

// Helper: create a session header
function createSessionHeader(sessionId: string): object {
  return {
    type: 'session',
    version: 1,
    id: sessionId,
    timestamp: new Date().toISOString(),
    cwd: '/test/workspace',
  };
}

// Helper: create message entries
function createMessageEntry(id: string, role: string, content: string, extra?: object): object {
  return {
    type: 'message',
    id,
    parentId: null,
    timestamp: new Date().toISOString(),
    message: {
      role,
      content,
      ...extra,
    },
  };
}

// Helper: create mock summarizer config
function createMockRuntimeContext(): Record<string, unknown> {
  return {
    provider: 'openai',
    model: 'gpt-4o-mini',
    config: {
      models: {
        providers: {
          openai: {
            apiKey: 'test-key-123',
            baseUrl: 'https://api.openai.com/v1',
            models: [
              { id: 'gpt-4o-mini', contextWindow: 128000 },
            ],
          },
        },
      },
    },
  };
}

// Test suite
describe('CompactionOrchestrator', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compaction-test-'));
    originalCwd = process.cwd();
    process.chdir(tempDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // Test 1: Happy path
  test('happy path: should compact transcript and return summary', async () => {
    const sessionId = 'test-session-001';
    // Create longer messages to exceed 20000 token keepRecentTokens
    // Use 0 recentTurnsPreserve so messages go to summarizable, not preserved
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    const entries = [
      createSessionHeader(sessionId),
      // Add 25 messages with long content to force summarization
      ...Array.from({ length: 25 }, (_, i) => 
        createMessageEntry(
          `msg-${i}`,
          i % 3 === 0 ? 'user' : 'assistant',
          `${longContent} Message number ${i}.`
        )
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    // Track calls with a simple counter
    let callCount = 0;
    const trackingSummarizer = async (params: any) => {
      callCount++;
      return `## Decisions
- Completed task setup

## Open TODOs
- None

## Constraints/Rules
- Follow best practices

## Pending user asks
- None

## Exact identifiers
- msg-0, msg-1, msg-2`;
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 30000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0, // Don't preserve any recent turns - send all to summarizer
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params, {
      summarizeInStages: trackingSummarizer as any,
      readWorkspaceContextForSummary: async () => '',
    });

    // Debug output if failing
    if (!result.compacted) {
      console.log('Test 1 debug - Result:', JSON.stringify({ ok: result.ok, compacted: result.compacted, reason: result.reason }));
    }

    assert.strictEqual(result.ok, true, 'Should return ok: true');
    assert.strictEqual(result.compacted, true, 'Should compact successfully');
    assert.ok(result.summary, 'Should have summary');
    assert.ok(result.summary!.includes('## Decisions'), 'Summary should have required sections');
    assert.ok(result.tokensBefore! > 0, 'Should have tokensBefore > 0');
    assert.ok(result.firstKeptEntryId, 'Should have firstKeptEntryId');
    assert.strictEqual(callCount, 1, 'Should call summarizer once');
  });

  // Test 2: Atomic write verification
  test('should write compacted transcript atomically with session header and compaction entry', async () => {
    const sessionId = 'test-session-002';
    // Need more content to exceed 20000 tokens - 30 messages at ~815 tokens = ~24450 tokens
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    const entries = [
      createSessionHeader(sessionId),
      ...Array.from({ length: 30 }, (_, i) =>
        createMessageEntry(`msg-${i}`, 'user', `${longContent} User message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    let callCount = 0;
    const trackingSummarizer = async () => {
      callCount++;
      return `## Decisions
- Done

## Open TODOs
- None

## Constraints/Rules
- None

## Pending user asks
- None

## Exact identifiers
- None`;
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 25000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    await runCompaction(params, {
      summarizeInStages: trackingSummarizer as any,
      readWorkspaceContextForSummary: async () => '',
    });

    // Verify file exists and structure
    const content = fs.readFileSync(sessionFile, 'utf8');
    const lines = content.trim().split('\n');
    
    assert.ok(lines.length >= 2, 'File should have at least 2 lines');
    
    const header = JSON.parse(lines[0]);
    assert.strictEqual(header.type, 'session', 'First line should be session header');
    
    const compaction = JSON.parse(lines[1]);
    assert.strictEqual(compaction.type, 'compaction', 'Second line should be compaction entry');
    assert.ok(compaction.summary, 'Compaction should have summary');
    assert.ok(compaction.firstKeptEntryId, 'Compaction should have firstKeptEntryId');
  });

  // Test 3: Safety fallback - summarizer throws
  test('should return compacted: false when summarizer throws and not modify file', async () => {
    const sessionId = 'test-session-003';
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    const entries = [
      createSessionHeader(sessionId),
      // Need 25+ messages to exceed 20000 tokens
      ...Array.from({ length: 25 }, (_, i) =>
        createMessageEntry(`msg-${i}`, 'user', `${longContent} Message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);
    const originalContent = fs.readFileSync(sessionFile, 'utf8');

    // Mock summarizer that throws
    const throwingSummarizer = async () => {
      throw new Error('API Error: rate limited');
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 25000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params, {
      summarizeInStages: throwingSummarizer as any,
    });

    assert.strictEqual(result.ok, true, 'Should return ok: true even on failure');
    assert.strictEqual(result.compacted, false, 'Should return compacted: false');
    assert.ok(result.reason && (result.reason.includes('Compaction failed') || result.reason.includes('rate limited')), 'Should have failure reason, got: ' + result.reason);
    
    // Verify original file unchanged
    const currentContent = fs.readFileSync(sessionFile, 'utf8');
    assert.strictEqual(currentContent, originalContent, 'Original file should be untouched');
  });

  // Test 4: Short transcript - nothing to summarize
  test('should return compacted: false when transcript too short', async () => {
    const sessionId = 'test-session-004';
    // Only 2 entries (header + 1 message) - this will fit in keepRecentTokens
    const entries = [
      createSessionHeader(sessionId),
      createMessageEntry('msg-1', 'user', 'Short message'),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 1000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 2,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params);

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.compacted, false);
    // With only 1 short message, all fit in keepRecentTokens window → "Nothing to summarize"
    assert.ok(result.reason!.includes('Nothing to summarize') || result.reason!.includes('Transcript too short'), 'Should mention nothing to summarize');
  });

  // Test 5: Quality guard retry
  test('should retry summarization when quality guard fails', async () => {
    const sessionId = 'test-session-005';
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    const entries = [
      createSessionHeader(sessionId),
      ...Array.from({ length: 25 }, (_, i) =>
        createMessageEntry(`msg-${i}`, i % 2 === 0 ? 'user' : 'assistant', `${longContent} Message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    let callCount = 0;
    const trackingSummarizer = async () => {
      callCount++;
      // First call returns bad summary (missing sections), second returns good
      if (callCount === 1) {
        return '## Decisions\n- Something';
      }
      return `## Decisions
- Completed

## Open TODOs
- None

## Constraints/Rules
- None

## Pending user asks
- None

## Exact identifiers
- msg-0`;
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 30000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: true, // Enable quality guard
      qualityGuardMaxRetries: 1, // Allow 1 retry
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params, {
      summarizeInStages: trackingSummarizer as any,
      readWorkspaceContextForSummary: async () => '',
    });

    assert.strictEqual(result.compacted, true);
    assert.strictEqual(callCount, 2, 'Should call summarizer twice (initial + 1 retry)');
  });

  // Test 6: Timeout handling
  test('should fail gracefully when timeout exceeded', async () => {
    const sessionId = 'test-session-006';
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    const entries = [
      createSessionHeader(sessionId),
      // Need 25+ messages to exceed 20000 tokens
      ...Array.from({ length: 25 }, (_, i) =>
        createMessageEntry(`msg-${i}`, 'user', `${longContent} Message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    // Mock summarizer that checks abort signal and throws on timeout
    const slowSummarizer = async (params: { signal?: AbortSignal }) => {
      // Check signal periodically
      if (params.signal?.aborted) {
        throw new Error('Aborted');
      }
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(resolve, 200);
        params.signal?.addEventListener('abort', () => {
          clearTimeout(timeout);
          reject(new Error('Aborted'));
        });
      });
      if (params.signal?.aborted) {
        throw new Error('Aborted');
      }
      return `## Decisions
- Done

## Open TODOs
- None

## Constraints/Rules
- None

## Pending user asks
- None

## Exact identifiers
- None`;
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 25000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 50, // Very short timeout
    };

    const result = await runCompaction(params, {
      summarizeInStages: slowSummarizer as any,
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.compacted, false);
    // Check reason - should be about aborted/timeout
    assert.ok(result.reason && (result.reason.includes('aborted') || result.reason.includes('Compaction failed')), 'Should mention aborted or failure, got: ' + result.reason);
  });

  // Test 7: Missing runtimeContext fields
  test('should return compacted: false when provider/model missing', async () => {
    const sessionId = 'test-session-007';
    const entries = [
      createSessionHeader(sessionId),
      ...Array.from({ length: 20 }, (_, i) =>
        createMessageEntry(`msg-${i}`, 'user', `Message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    // Missing provider and model in runtimeContext
    const badRuntimeContext: Record<string, unknown> = {
      config: {
        models: {
          providers: {
            openai: {
              apiKey: 'test-key',
              baseUrl: 'https://api.openai.com/v1',
            },
          },
        },
      },
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 25000,
      runtimeContext: badRuntimeContext,
      workspaceDir: tempDir,
      recentTurnsPreserve: 2,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params, {
      resolveSummarizerConfig: () => null,  // Force resolution failure (env vars would bypass)
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.compacted, false);
    assert.ok(result.reason!.includes('Failed to resolve'), 'Should mention resolution failure');
  });

  // Test 8: No session header
  test('should return compacted: false when no session header', async () => {
    const sessionId = 'test-session-008';
    // Missing session header - just messages
    const entries = Array.from({ length: 5 }, (_, i) =>
      createMessageEntry(`msg-${i}`, 'user', `Message ${i}`)
    );

    const sessionFile = createMockSessionFile(tempDir, entries);

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 1000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 2,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params);

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.compacted, false);
    assert.ok(result.reason!.includes('No session header'), 'Should mention missing header');
  });

  // Test 9: Tool failures included in summary
  test('should include tool failures in summary when present', async () => {
    const sessionId = 'test-session-009';
    const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(50);
    // Need more messages to exceed 20000 tokens - add 25 more to ensure summarization
    const entries = [
      createSessionHeader(sessionId),
      createMessageEntry('msg-1', 'user', `${longContent} Run the command`),
      createMessageEntry('msg-2', 'assistant', `${longContent} Running...`),
      // Tool result with isError: true
      createMessageEntry('msg-3', 'toolResult', 'Error occurred', { toolName: 'exec', isError: true }),
      createMessageEntry('msg-4', 'assistant', `${longContent} Failed`),
      // Add more messages to exceed 20k tokens
      ...Array.from({ length: 25 }, (_, i) =>
        createMessageEntry(`msg-${5+i}`, 'user', `${longContent} Extra message ${i}`)
      ),
    ];

    const sessionFile = createMockSessionFile(tempDir, entries);

    const trackingSummarizer = async () => {
      return `## Decisions
- Tried to run command

## Open TODOs
- None

## Constraints/Rules
- None

## Pending user asks
- None

## Exact identifiers
- None`;
    };

    const params: CompactionOrchestratorParams = {
      sessionFile,
      sessionId,
      tokenBudget: 50000,
      currentTokenCount: 5000,
      runtimeContext: createMockRuntimeContext(),
      workspaceDir: tempDir,
      recentTurnsPreserve: 0,
      maxHistoryShare: 0.5,
      qualityGuardEnabled: false,
      qualityGuardMaxRetries: 0,
      identifierPolicy: 'strict',
      timeoutMs: 30000,
    };

    const result = await runCompaction(params, {
      summarizeInStages: trackingSummarizer as any,
      readWorkspaceContextForSummary: async () => '',
    });

    assert.strictEqual(result.compacted, true);
    assert.ok(result.summary!.includes('## Tool Failures'), 'Summary should include tool failures section');
    assert.ok(result.summary!.includes('exec'), 'Tool failures should include tool name');
  });
});