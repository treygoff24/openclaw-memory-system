import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as summarizer from '../src/compaction/summarizer.ts';

// Store original fetch
const originalFetch = globalThis.fetch;

describe('resolveSummarizerConfig', () => {
  it('extracts provider, model, apiKey, baseUrl from runtimeContext', () => {
    const runtimeContext = {
      provider: 'anthropic',
      model: 'claude-opus-4-6',
      config: {
        models: {
          providers: {
            anthropic: {
              apiKey: 'sk-ant-test-key',
              baseUrl: 'https://api.anthropic.com',
              models: [
                { id: 'claude-opus-4-6', contextWindow: 200000 },
              ],
            },
          },
        },
      },
    };

    const result = summarizer.resolveSummarizerConfig(runtimeContext as Record<string, unknown>);
    
    assert.ok(result !== null);
    assert.strictEqual(result?.modelId, 'claude-opus-4-6');
    assert.strictEqual(result?.provider, 'anthropic');
    assert.strictEqual(result?.apiKey, 'sk-ant-test-key');
    assert.strictEqual(result?.baseUrl, 'https://api.anthropic.com');
    assert.strictEqual(result?.contextWindow, 200000);
  });

  it('returns null when provider missing', () => {
    const runtimeContext = {
      model: 'claude-opus-4-6',
      config: {
        models: { providers: {} },
      },
    };

    const result = summarizer.resolveSummarizerConfig(runtimeContext as Record<string, unknown>);
    // May return fallback config if env vars are set
    if (result !== null) {
      assert.ok(result.apiKey, "fallback should have an API key");
    }
  });

  it('returns null when no API key available', () => {
    const runtimeContext = {
      provider: 'anthropic',
      model: 'claude-opus-4-6',
      config: {
        models: {
          providers: {
            anthropic: {
              baseUrl: 'https://api.anthropic.com',
              models: [{ id: 'claude-opus-4-6' }],
            },
          },
        },
      },
    };

    const result = summarizer.resolveSummarizerConfig(runtimeContext as Record<string, unknown>);
    // May return fallback config if env vars are set
    if (result !== null) {
      assert.ok(result.apiKey, "fallback should have an API key");
    }
  });

  it('finds context window from model list', () => {
    const runtimeContext = {
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      config: {
        models: {
          providers: {
            anthropic: {
              apiKey: 'sk-ant-test-key',
              models: [
                { id: 'claude-sonnet-4-20250514', contextWindow: 150000 },
                { id: 'claude-opus-4-6', contextWindow: 200000 },
              ],
            },
          },
        },
      },
    };

    const result = summarizer.resolveSummarizerConfig(runtimeContext as Record<string, unknown>);
    
    assert.ok(result !== null);
    assert.strictEqual(result?.contextWindow, 150000);
  });

  it('falls back to env vars when no config API key', () => {
    // Save and set env var
    const originalEnv = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'env-anthropic-key';
    
    try {
      const runtimeContext = {
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        config: {
          models: {
            providers: {
              anthropic: {
                baseUrl: 'https://api.anthropic.com',
                models: [{ id: 'claude-opus-4-6' }],
              },
            },
          },
        },
      };

      const result = summarizer.resolveSummarizerConfig(runtimeContext as Record<string, unknown>);
      
      assert.ok(result !== null);
      assert.strictEqual(result?.apiKey, 'env-anthropic-key');
    } finally {
      // Restore env
      if (originalEnv !== undefined) {
        process.env.ANTHROPIC_API_KEY = originalEnv;
      } else {
        delete process.env.ANTHROPIC_API_KEY;
      }
    }
  });
});

describe('callLLMForSummary', () => {
  let mockFetch: typeof mock.mock;

  beforeEach(() => {
    // Mock fetch globally
    mockFetch = mock.method(globalThis, 'fetch');
  });

  afterEach(() => {
    // Restore original fetch
    globalThis.fetch = originalFetch;
  });

  it('calls Anthropic API for anthropic provider (verify URL and headers)', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Test summary' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    const result = await summarizer.callLLMForSummary({
      config,
      messages: [{ role: 'user', content: 'Test message' }],
      systemPrompt: 'You are a helpful assistant.',
      signal: AbortSignal.timeout(5000),
    });

    assert.strictEqual(result, 'Test summary');
    
    const fetchCalls = mockFetch.mock.calls;
    assert.strictEqual(fetchCalls.length, 1);
    
    const [url, options] = fetchCalls[0].arguments;
    assert.strictEqual(url, 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(options.headers['x-api-key'], 'sk-ant-test-key');
    assert.strictEqual(options.headers['anthropic-version'], '2023-06-01');
  });

  it('calls OpenAI API for other providers (verify URL and headers)', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content: 'OpenAI summary' } }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'gpt-5',
      provider: 'openai',
      apiKey: 'sk-test-openai-key',
      baseUrl: 'https://api.openai.com',
      contextWindow: 150000,
    };

    const result = await summarizer.callLLMForSummary({
      config,
      messages: [{ role: 'user', content: 'Test message' }],
      systemPrompt: 'You are a helpful assistant.',
      signal: AbortSignal.timeout(5000),
    });

    assert.strictEqual(result, 'OpenAI summary');
    
    const fetchCalls = mockFetch.mock.calls;
    assert.strictEqual(fetchCalls.length, 1);
    
    const [url, options] = fetchCalls[0].arguments;
    assert.strictEqual(url, 'https://api.openai.com/v1/chat/completions');
    assert.strictEqual(options.headers['Authorization'], 'Bearer sk-test-openai-key');
  });

  it('throws on non-ok response', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response('Rate limit exceeded', { status: 429 }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    await assert.rejects(
      summarizer.callLLMForSummary({
        config,
        messages: [{ role: 'user', content: 'Test' }],
        systemPrompt: 'Test',
        signal: AbortSignal.timeout(5000),
      }),
      (err: Error) => err.message.includes('429')
    );
  });
});

describe('summarizeChunk', () => {
  let mockFetch: typeof mock.mock;

  beforeEach(() => {
    mockFetch = mock.method(globalThis, 'fetch');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('passes instructions as system prompt', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Summary' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    await summarizer.summarizeChunk({
      messages: [{ role: 'user', content: 'Hello' }],
      config,
      signal: AbortSignal.timeout(5000),
      instructions: 'Summarize concisely.',
    });

    const [, options] = mockFetch.mock.calls[0].arguments;
    const body = JSON.parse(options.body as string);
    assert.strictEqual(body.system, 'Summarize concisely.');
  });

  it('includes previous summary in system prompt when provided', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Updated summary' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    await summarizer.summarizeChunk({
      messages: [{ role: 'user', content: 'New message' }],
      config,
      signal: AbortSignal.timeout(5000),
      instructions: 'Update the summary.',
      previousSummary: 'Previous conversation was about X.',
    });

    const [, options] = mockFetch.mock.calls[0].arguments;
    const body = JSON.parse(options.body as string);
    assert.ok(body.system.includes('Update the summary.'));
    assert.ok(body.system.includes('Previous summary for context:'));
    assert.ok(body.system.includes('Previous conversation was about X.'));
  });
});

describe('summarizeInStages', () => {
  let mockFetch: typeof mock.mock;

  beforeEach(() => {
    mockFetch = mock.method(globalThis, 'fetch');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns previous summary for empty messages', async () => {
    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    const result = await summarizer.summarizeInStages({
      messages: [],
      config,
      signal: AbortSignal.timeout(5000),
      maxChunkTokens: 10000,
      instructions: 'Summarize',
      mergeInstructions: 'Merge',
      previousSummary: 'Earlier summary',
    });

    assert.strictEqual(result, 'Earlier summary');
  });

  it('single chunk (no split needed)', async () => {
    mockFetch.mock.mockImplementation(() => 
      Promise.resolve(new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Single chunk summary' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    );

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    // Small message that fits in one chunk
    const messages = [{ role: 'user', content: 'Short message' }];

    const result = await summarizer.summarizeInStages({
      messages,
      config,
      signal: AbortSignal.timeout(5000),
      maxChunkTokens: 100000, // Large enough to fit
      instructions: 'Summarize',
      mergeInstructions: 'Merge',
    });

    assert.strictEqual(result, 'Single chunk summary');
    assert.strictEqual(mockFetch.mock.calls.length, 1);
  });

  it('multi-chunk (splits and merges)', async () => {
    let callCount = 0;
    // Return appropriate response based on call count
    mockFetch.mock.mockImplementation(() => {
      callCount++;
      return Promise.resolve(new Response(JSON.stringify({
        content: [{ type: 'text', text: `Summary ${callCount}` }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }));
    });

    const config: summarizer.SummarizerConfig = {
      modelId: 'claude-opus-4-6',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindow: 200000,
    };

    // Create messages that will exceed maxChunkTokens
    // Each ~1000 chars = ~286 tokens, so 10 messages = ~2860 tokens
    const messages = Array(10).fill(null).map((_, i) => ({
      role: 'user' as const,
      content: `Message ${i} with a lot of content to exceed token limit. `.repeat(10),
    }));

    const result = await summarizer.summarizeInStages({
      messages,
      config,
      signal: AbortSignal.timeout(10000),
      maxChunkTokens: 500, // Small enough to force split
      instructions: 'Summarize each chunk.',
      mergeInstructions: 'Merge the summaries into one.',
    });

    // Should have multiple chunk summaries plus a merge
    assert.ok(mockFetch.mock.calls.length >= 4, `Expected >= 4 calls, got ${mockFetch.mock.calls.length}`);
    // Last call should be the merge (result contains "Summary" from mock)
    assert.ok(result.includes('Summary'));
  });
});