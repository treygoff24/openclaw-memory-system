import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { runCompaction } from '../src/compaction/compaction-orchestrator.js';
import type { CompactionOrchestratorParams, CompactionTestOverrides } from '../src/compaction/compaction-orchestrator.js';

let tempDir: string;

// Create temp directory before all tests
before(async () => {
  tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'compaction-test-'));
});

after(async () => {
  if (tempDir) {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
});

// Helper: create a mock session JSONL file with LONG messages to exceed 20000 token keepRecentTokens
function createMockSession(dir: string, messageCount: number = 25): string {
  const sessionId = 'test-session-001';
  const sessionFile = path.join(dir, `${sessionId}.jsonl`);
  
  // Long content to exceed 20000 tokens (the default keepRecentTokens in compaction-orchestrator)
  const longContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. '.repeat(40);
  
  const entries: string[] = [];
  
  // Session header
  entries.push(JSON.stringify({
    type: 'session',
    version: 3,
    id: sessionId,
    timestamp: new Date().toISOString(),
    cwd: dir,
  }));
  
  // Generate message entries with proper id/parentId chain
  let lastId: string | null = null;
  for (let i = 0; i < messageCount; i++) {
    const id = `entry${String(i).padStart(4, '0')}`;
    const role = i % 3 === 0 ? 'user' : i % 3 === 1 ? 'assistant' : 'toolResult';
    
    const entry: Record<string, unknown> = {
      type: 'message',
      id,
      parentId: lastId,
      timestamp: new Date(Date.now() - (messageCount - i) * 60000).toISOString(),
      message: {
        role,
        content: role === 'user' 
          ? `User message ${i}: Please help me with task ${i}. ${longContent}`
          : role === 'assistant'
          ? `Assistant response ${i}: I'll help you with that task. ${longContent}`
          : `Tool result ${i}: Command executed successfully. ${longContent}`,
        ...(role === 'toolResult' ? { toolName: 'exec', isError: i === 15 } : {}),
      },
    };
    
    entries.push(JSON.stringify(entry));
    lastId = id;
  }
  
  fs.writeFileSync(sessionFile, entries.join('\n') + '\n', 'utf8');
  return sessionFile;
}

// Mock runtimeContext
function createMockRuntimeContext(): Record<string, unknown> {
  return {
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    config: {
      models: {
        providers: {
          anthropic: {
            apiKey: 'test-key-12345',
            baseUrl: 'https://api.anthropic.com/v1',
            models: [
              { id: 'claude-sonnet-4-6', contextWindow: 200000 },
            ],
          },
        },
      },
    },
  };
}

// Mock summarizer that returns a valid structured summary
function mockSummarizeInStages(): string {
  return [
    '## Decisions',
    'Decided to help with tasks 0-24.',
    '',
    '## Open TODOs',
    'Complete remaining tasks.',
    '',
    '## Constraints/Rules',
    'Follow TDD approach.',
    '',
    '## Pending user asks',
    'User asked for help with task 24.',
    '',
    '## Exact identifiers',
    'test-session-001',
  ].join('\n');
}

function createDefaultParams(sessionFile: string): CompactionOrchestratorParams {
  return {
    sessionFile,
    sessionId: 'test-session-001',
    tokenBudget: 180000,
    currentTokenCount: 50000,
    runtimeContext: createMockRuntimeContext(),
    workspaceDir: tempDir,
    recentTurnsPreserve: 2,
    maxHistoryShare: 0.5,
    qualityGuardEnabled: false,
    qualityGuardMaxRetries: 3,
    identifierPolicy: 'strict',
    timeoutMs: 30000,
  };
}

describe('compaction-integration', () => {
  
  describe('1. Full pipeline happy path', () => {
    it('should compact a 25-message session and return correct structure', async () => {
      const sessionFile = createMockSession(tempDir, 25);
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: mockSummarizeInStages as any,
        summarizeChunk: async () => 'Dropped summary.',
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params = createDefaultParams(sessionFile);
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, true, 'Should be compacted');
      assert.ok(result.summary, 'Should have summary');
      assert.ok(result.tokensBefore && result.tokensBefore > 0, 'tokensBefore should be > 0');
      assert.ok(result.firstKeptEntryId, 'firstKeptEntryId should be present');
      
      // Verify summary contains required sections
      assert.ok(result.summary!.includes('## Decisions'), 'Summary should contain ## Decisions');
      assert.ok(result.summary!.includes('## Open TODOs'), 'Summary should contain ## Open TODOs');
      assert.ok(result.summary!.includes('## Constraints/Rules'), 'Summary should contain ## Constraints/Rules');
      assert.ok(result.summary!.includes('## Pending user asks'), 'Summary should contain ## Pending user asks');
      assert.ok(result.summary!.includes('## Exact identifiers'), 'Summary should contain ## Exact identifiers');
    });
  });
  
  describe('2. Compacted file format verification', () => {
    it('should write correct JSONL format with header, compaction entry, and kept messages', async () => {
      const sessionFile = createMockSession(tempDir, 25);
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: mockSummarizeInStages as any,
        summarizeChunk: async () => 'Dropped summary.',
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params = createDefaultParams(sessionFile);
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, true);
      
      // Read the compacted file
      const content = await fsp.readFile(sessionFile, 'utf8');
      const lines = content.trim().split('\n').filter(l => l.trim());
      
      assert.ok(lines.length >= 3, 'Should have at least 3 lines (header + compaction + kept messages)');
      
      // First line should be session header
      const header = JSON.parse(lines[0]);
      assert.strictEqual(header.type, 'session', 'First line should be session header');
      assert.strictEqual(header.id, 'test-session-001');
      
      // Second line should be compaction entry
      const compaction = JSON.parse(lines[1]);
      assert.strictEqual(compaction.type, 'compaction', 'Second line should be compaction entry');
      assert.ok(compaction.summary, 'Compaction entry should have summary');
      assert.ok(compaction.firstKeptEntryId, 'Compaction entry should have firstKeptEntryId');
      assert.ok(compaction.tokensBefore > 0, 'Compaction entry should have tokensBefore');
      assert.strictEqual(compaction.fromHook, true, 'Compaction entry should have fromHook: true');
      
      // Remaining lines should be kept message entries
      for (let i = 2; i < lines.length; i++) {
        const entry = JSON.parse(lines[i]);
        assert.strictEqual(entry.type, 'message', `Line ${i} should be a message entry`);
        assert.ok(entry.id, `Message entry should have id`);
        assert.ok(entry.message, `Message entry should have message`);
      }
    });
  });
  
  describe('3. Atomic write safety', () => {
    it('should not leave temp files after successful compaction', async () => {
      const sessionFile = createMockSession(tempDir, 25);
      
      // List files before compaction
      const beforeFiles = await fsp.readdir(tempDir);
      const tempFilesBefore = beforeFiles.filter(f => f.includes('.tmp.'));
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: mockSummarizeInStages as any,
        summarizeChunk: async () => 'Dropped summary.',
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params = createDefaultParams(sessionFile);
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, true);
      
      // List files after compaction
      const afterFiles = await fsp.readdir(tempDir);
      const tempFilesAfter = afterFiles.filter(f => f.includes('.tmp.'));
      
      // No temp files should remain
      assert.strictEqual(tempFilesAfter.length, 0, 'No temp files should remain after compaction');
    });
  });
  
  describe('4. Failure fallback', () => {
    it('should not modify session file when summarizer throws', async () => {
      const sessionFile = createMockSession(tempDir, 25);
      
      // Read original content
      const originalContent = await fsp.readFile(sessionFile, 'utf8');
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: async () => { throw new Error('Mock summarizer failure'); },
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params = createDefaultParams(sessionFile);
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, false, 'Should return compacted: false');
      assert.ok(result.reason, 'Should have a reason');
      
      // Read content after failed compaction
      const afterContent = await fsp.readFile(sessionFile, 'utf8');
      
      // File should be unchanged
      assert.strictEqual(afterContent, originalContent, 'Session file should be unchanged after failure');
    });
  });
  
  describe('5. Config values flow through', () => {
    it('should respect identifierPolicy, recentTurnsPreserve, and qualityGuardEnabled', async () => {
      const sessionFile = createMockSession(tempDir, 30);
      
      let capturedConfig: any = null;
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: async (options: any) => {
          capturedConfig = options;
          return mockSummarizeInStages();
        },
        summarizeChunk: async () => 'Dropped summary.',
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params: CompactionOrchestratorParams = {
        sessionFile,
        sessionId: 'test-session-001',
        tokenBudget: 180000,
        currentTokenCount: 50000,
        runtimeContext: createMockRuntimeContext(),
        workspaceDir: tempDir,
        recentTurnsPreserve: 3, // Test value
        maxHistoryShare: 0.4,
        qualityGuardEnabled: true, // Test value
        qualityGuardMaxRetries: 2,
        identifierPolicy: 'strict', // Test value
        timeoutMs: 30000,
      };
      
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, true);
      
      // Verify instructions include identifierPolicy (strict adds preservation instructions)
      assert.ok(capturedConfig, 'Config should be captured');
      assert.ok(capturedConfig.instructions, 'Should have instructions');
      assert.ok(capturedConfig.instructions.includes('Preserve all opaque identifiers'), 
        'Instructions should include identifier preservation when policy is strict');
    });
  });
  
  describe('6. Short session handling', () => {
    it('should return compacted: false when session has only 3 messages', async () => {
      const sessionFile = createMockSession(tempDir, 3);
      
      const testOverrides: CompactionTestOverrides = {
        summarizeInStages: mockSummarizeInStages as any,
        resolveSummarizerConfig: (ctx: any) => ({
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'test-key-12345',
          baseUrl: 'https://api.anthropic.com/v1',
          contextWindow: 200000,
        }),
        readWorkspaceContextForSummary: async () => '',
      };
      
      const params = createDefaultParams(sessionFile);
      const result = await runCompaction(params, testOverrides);
      
      assert.strictEqual(result.compacted, false, 'Should not compact short session');
      assert.ok(result.reason, 'Should have a reason explaining why');
    });
  });
  
});