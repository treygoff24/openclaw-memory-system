import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMessage, compressToolChains, __testing } from '../src/compaction/message-classifier';

const { collectToolChain, summarizeToolChain, extractToolName, extractToolInput, extractResultSummary } = __testing;

// === classifyMessage Tests ===

describe('classifyMessage', () => {
  it('identifies user_request for long user message', () => {
    const result = classifyMessage({ role: 'user', content: 'Please write a function that calculates fibonacci numbers' });
    assert.strictEqual(result, 'user_request');
  });

  it('identifies user_feedback for short user message', () => {
    const result = classifyMessage({ role: 'user', content: 'Looks good!' });
    assert.strictEqual(result, 'user_feedback');
  });

  it('identifies user_feedback for empty content', () => {
    const result = classifyMessage({ role: 'user', content: '' });
    assert.strictEqual(result, 'user_feedback');
  });

  it('identifies tool_call for assistant with toolUse block', () => {
    const result = classifyMessage({
      role: 'assistant',
      content: [
        { type: 'toolUse', name: 'exec', input: { command: 'npm test' } }
      ]
    });
    assert.strictEqual(result, 'tool_call');
  });

  it('identifies tool_call for assistant with tool_use block', () => {
    const result = classifyMessage({
      role: 'assistant',
      content: [
        { type: 'tool_use', name: 'read', input: { path: 'src/file.ts' } }
      ]
    });
    assert.strictEqual(result, 'tool_call');
  });

  it('identifies assistant_reasoning for assistant without tool blocks', () => {
    const result = classifyMessage({
      role: 'assistant',
      content: 'Let me analyze this problem and implement a solution.'
    });
    assert.strictEqual(result, 'assistant_reasoning');
  });

  it('identifies assistant_reasoning for assistant with array content but no tools', () => {
    const result = classifyMessage({
      role: 'assistant',
      content: [
        { type: 'text', text: 'I will use recursion here.' }
      ]
    });
    assert.strictEqual(result, 'assistant_reasoning');
  });

  it('identifies tool_result_success for toolResult without isError', () => {
    const result = classifyMessage({ role: 'toolResult', content: '249 passed, 2 failed' });
    assert.strictEqual(result, 'tool_result_success');
  });

  it('identifies tool_result_success for toolResult with isError=false', () => {
    const result = classifyMessage({ role: 'toolResult', content: 'Success', isError: false });
    assert.strictEqual(result, 'tool_result_success');
  });

  it('identifies tool_result_error for toolResult with isError=true', () => {
    const result = classifyMessage({ role: 'toolResult', content: 'Error: something failed', isError: true });
    assert.strictEqual(result, 'tool_result_error');
  });

  it('identifies system_event for system role', () => {
    const result = classifyMessage({ role: 'system', content: 'Session started' });
    assert.strictEqual(result, 'system_event');
  });

  it('identifies system_event for custom role', () => {
    const result = classifyMessage({ role: 'custom', content: 'Custom event' });
    assert.strictEqual(result, 'system_event');
  });

  it('identifies unknown for unrecognized role', () => {
    const result = classifyMessage({ role: 'unknown_role', content: 'Some content' });
    assert.strictEqual(result, 'unknown');
  });
});

// === compressToolChains Tests ===

describe('compressToolChains', () => {
  it('compresses tool_call + tool_result pair into single message', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm test' } }] },
      { role: 'toolResult', content: '249 passed' }
    ];
    const result = compressToolChains(messages);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].role, 'assistant');
    assert.ok((result[0].content as string).includes('[Tool chain:'));
  });

  it('handles multiple consecutive tool chains', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm test' } }] },
      { role: 'toolResult', content: '249 passed' },
      { role: 'assistant', content: 'Analyzing...' },
      { role: 'assistant', content: [{ type: 'toolUse', name: 'read', input: { path: 'src/file.ts' } }] },
      { role: 'toolResult', content: '800 lines of code' }
    ];
    const result = compressToolChains(messages);
    // Should compress tool chains but preserve assistant reasoning
    assert.strictEqual(result.length, 3);
    assert.ok((result[0].content as string).includes('[Tool chain:'));
    assert.strictEqual(result[1].role, 'assistant');
    assert.strictEqual(result[1].content, 'Analyzing...');
    assert.ok((result[2].content as string).includes('[Tool chain:'));
  });

  it('preserves non-tool messages unchanged', () => {
    const messages = [
      { role: 'user', content: 'Run the tests' },
      { role: 'assistant', content: 'Sure, let me run npm test.' }
    ];
    const result = compressToolChains(messages);
    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].content, 'Run the tests');
    assert.strictEqual(result[1].content, 'Sure, let me run npm test.');
  });

  it('handles chain of 3+ tool calls', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm test' } }] },
      { role: 'toolResult', content: '249 passed' },
      { role: 'assistant', content: [{ type: 'toolUse', name: 'read', input: { path: 'src/file.ts' } }] },
      { role: 'toolResult', content: '800 lines' },
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'tsc' } }] },
      { role: 'toolResult', content: 'No errors' }
    ];
    const result = compressToolChains(messages);
    assert.strictEqual(result.length, 1);
    const content = result[0].content as string;
    assert.ok(content.includes('npm test'));
    assert.ok(content.includes('src/file.ts'));
    assert.ok(content.includes('tsc'));
  });

  it('compressed message has role assistant and string content', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'ls' } }] },
      { role: 'toolResult', content: 'files here' }
    ];
    const result = compressToolChains(messages);
    assert.strictEqual(result[0].role, 'assistant');
    assert.strictEqual(typeof result[0].content, 'string');
  });

  it('compressed content starts with [Tool chain:', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'ls' } }] },
      { role: 'toolResult', content: 'done' }
    ];
    const result = compressToolChains(messages);
    assert.ok((result[0].content as string).startsWith('[Tool chain:'));
  });

  it('returns original array when no tool messages', () => {
    const messages = [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there!' }
    ];
    const result = compressToolChains(messages);
    assert.strictEqual(result.length, 2);
    // Result has same content (though may be new objects), not compressed
    assert.strictEqual(result[0].content, 'Hello');
    assert.strictEqual(result[1].content, 'Hi there!');
  });

  it('returns empty array for empty input', () => {
    const result = compressToolChains([]);
    assert.strictEqual(result.length, 0);
  });

  it('handles tool_result_error with error marker', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm run build' } }] },
      { role: 'toolResult', content: 'Build failed: missing dependency', isError: true }
    ];
    const result = compressToolChains(messages);
    const content = result[0].content as string;
    assert.ok(content.includes('❌'));
  });
});

// === Helper function tests ===

describe('summarizeToolChain', () => {
  it('includes tool name and truncated result', () => {
    const chain = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm test' } }] },
      { role: 'toolResult', content: '249 tests passed in 5 seconds' }
    ];
    const result = summarizeToolChain(chain);
    assert.ok(result.includes('exec'));
    assert.ok(result.includes('npm test'));
    assert.ok(result.includes('249 tests passed'));
  });

  it('marks errors with ❌', () => {
    const chain = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: { command: 'npm test' } }] },
      { role: 'toolResult', content: 'Error: test failed', isError: true }
    ];
    const result = summarizeToolChain(chain);
    assert.ok(result.includes('❌'));
  });
});

describe('extractToolName', () => {
  it('handles toolUse content blocks', () => {
    const msg = {
      role: 'assistant',
      content: [{ type: 'toolUse', name: 'read', input: { path: 'file.ts' } }]
    };
    const result = extractToolName(msg);
    assert.strictEqual(result, 'read');
  });

  it('falls back to tool property', () => {
    const msg = { toolName: 'exec' };
    const result = extractToolName(msg);
    assert.strictEqual(result, 'exec');
  });

  it('returns default tool for unknown', () => {
    const msg = { role: 'assistant' };
    const result = extractToolName(msg);
    assert.strictEqual(result, 'tool');
  });
});

describe('extractResultSummary', () => {
  it('truncates long results at 60 chars', () => {
    const msg = {
      role: 'toolResult',
      content: 'This is a very long result that should definitely be truncated because it exceeds the maximum allowed length for display purposes in the summary'
    };
    const result = extractResultSummary(msg);
    assert.strictEqual(result.length, 60);
    assert.ok(result.endsWith('...'));
  });

  it('returns done for empty result', () => {
    const msg = { role: 'toolResult', content: '' };
    const result = extractResultSummary(msg);
    assert.strictEqual(result, 'done');
  });
});

describe('collectToolChain', () => {
  it('stops at non-tool message', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: {} }] },
      { role: 'toolResult', content: 'done' },
      { role: 'assistant', content: 'Thinking...' }
    ];
    const result = collectToolChain(messages, 0);
    assert.strictEqual(result.length, 2);
  });

  it('collects multiple alternating tool calls and results', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'toolUse', name: 'exec', input: {} }] },
      { role: 'toolResult', content: 'result1' },
      { role: 'assistant', content: [{ type: 'toolUse', name: 'read', input: {} }] },
      { role: 'toolResult', content: 'result2' }
    ];
    const result = collectToolChain(messages, 0);
    assert.strictEqual(result.length, 4);
  });
});