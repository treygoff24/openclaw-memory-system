import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateTokens,
  extractMessageText,
  stripToolResultDetails,
  estimateMessagesTokens,
  splitMessagesByTokenShare,
  chunkMessagesByMaxTokens,
  computeAdaptiveChunkRatio,
  isOversizedForSummary,
  pruneHistoryForContextShare,
  BASE_CHUNK_RATIO,
  MIN_CHUNK_RATIO,
  SAFETY_MARGIN,
} from '../src/compaction/compaction-utils.ts';

describe('estimateTokens', () => {
  it('returns positive for non-empty string', () => {
    assert.ok(estimateTokens('hello world') > 0);
  });

  it('returns 0 for empty string', () => {
    assert.equal(estimateTokens(''), 0);
  });

  it('approximates correctly (length/3.5)', () => {
    // "hello" = 5 chars, 5/3.5 = 1.43, ceil = 2
    assert.equal(estimateTokens('hello'), 2);
    // 10 chars -> 3 tokens
    assert.equal(estimateTokens('1234567890'), 3);
  });
});

describe('extractMessageText', () => {
  it('handles string content', () => {
    const msg = { role: 'user', content: 'Hello world' };
    assert.equal(extractMessageText(msg), 'Hello world');
  });

  it('handles array content blocks', () => {
    const msg = {
      role: 'assistant',
      content: [
        { type: 'text', text: 'First part ' },
        { type: 'text', text: 'Second part' },
      ],
    };
    assert.equal(extractMessageText(msg), 'First part Second part');
  });

  it('handles mixed content with non-text blocks', () => {
    const msg = {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Hello ' },
        { type: 'image', url: 'http://example.com/img.png' },
        { type: 'text', text: 'World' },
      ],
    };
    assert.equal(extractMessageText(msg), 'Hello World');
  });

  it('handles empty content', () => {
    assert.equal(extractMessageText({ role: 'user', content: '' }), '');
    assert.equal(extractMessageText({ role: 'user', content: [] }), '');
    assert.equal(extractMessageText({ role: 'user' }), '');
  });

  it('handles unknown content type', () => {
    const msg = { role: 'user', content: null };
    assert.equal(extractMessageText(msg), '');
  });
});

describe('stripToolResultDetails', () => {
  it('removes .details from toolResult messages', () => {
    const messages = [
      { role: 'user', content: 'Hello' },
      { role: 'toolResult', content: 'Result text', details: { secret: 'api-key' } },
    ];
    const result = stripToolResultDetails(messages);
    assert.equal(result[1].details, undefined);
    assert.equal(result[1].content, 'Result text');
  });

  it('leaves other roles alone', () => {
    const messages = [
      { role: 'user', content: 'Hello', details: { some: 'data' } },
      { role: 'assistant', content: 'Hi there', details: { more: 'data' } },
      { role: 'system', content: 'System msg', details: { sys: 'info' } },
    ];
    const result = stripToolResultDetails(messages);
    assert.deepEqual(result[0].details, { some: 'data' });
    assert.deepEqual(result[1].details, { more: 'data' });
    assert.deepEqual(result[2].details, { sys: 'info' });
  });

  it('deep clones messages (no mutation)', () => {
    const original = [{ role: 'toolResult', content: 'Test', details: { x: 1 } }];
    const result = stripToolResultDetails(original);
    result[0].details = { modified: true };
    assert.deepEqual(original[0].details, { x: 1 });
  });
});

describe('estimateMessagesTokens', () => {
  it('returns sum of individual estimates', () => {
    const messages = [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
    ];
    const total = estimateMessagesTokens(messages);
    assert.equal(total, estimateTokens('Hello') + estimateTokens('Hi there'));
  });

  it('handles empty array', () => {
    assert.equal(estimateMessagesTokens([]), 0);
  });
});

describe('splitMessagesByTokenShare', () => {
  it('produces 2 chunks with roughly equal token share', () => {
    const messages = [
      { role: 'user', content: 'A'.repeat(100) },
      { role: 'assistant', content: 'B'.repeat(100) },
      { role: 'user', content: 'C'.repeat(100) },
      { role: 'assistant', content: 'D'.repeat(100) },
    ];
    const chunks = splitMessagesByTokenShare(messages);
    assert.equal(chunks.length, 2);
    
    const tokens1 = estimateMessagesTokens(chunks[0]);
    const tokens2 = estimateMessagesTokens(chunks[1]);
    const total = tokens1 + tokens2;
    
    // Each chunk should be roughly 50% (+/- 20%)
    const ratio1 = tokens1 / total;
    assert.ok(ratio1 >= 0.3 && ratio1 <= 0.7, `Ratio ${ratio1} not in expected range`);
  });

  it('handles single message (returns 1 chunk)', () => {
    const messages = [{ role: 'user', content: 'Single message' }];
    const chunks = splitMessagesByTokenShare(messages);
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0], messages);
  });

  it('handles empty array', () => {
    const chunks = splitMessagesByTokenShare([]);
    assert.equal(chunks.length, 0);
  });

  it('respects custom parts parameter', () => {
    const messages = [
      { role: 'user', content: 'A'.repeat(100) },
      { role: 'assistant', content: 'B'.repeat(100) },
      { role: 'user', content: 'C'.repeat(100) },
    ];
    const chunks = splitMessagesByTokenShare(messages, 3);
    assert.equal(chunks.length, 3);
  });
});

describe('chunkMessagesByMaxTokens', () => {
  it('respects max per chunk', () => {
    // Each message ~3 tokens
    const messages = [
      { role: 'user', content: 'A'.repeat(10) },
      { role: 'assistant', content: 'B'.repeat(10) },
      { role: 'user', content: 'C'.repeat(10) },
      { role: 'assistant', content: 'D'.repeat(10) },
    ];
    const chunks = chunkMessagesByMaxTokens(messages, 5); // effectiveMax = 4
    // Each ~3 tokens, so 2 per chunk max = 2 chunks
    assert.ok(chunks.length >= 2);
  });

  it('handles oversized single message (own chunk)', () => {
    const messages = [
      { role: 'user', content: 'A'.repeat(1000) }, // ~286 tokens
    ];
    const chunks = chunkMessagesByMaxTokens(messages, 50);
    // Single message exceeds max, should become its own chunk
    assert.equal(chunks.length, 1);
  });

  it('handles empty array', () => {
    const chunks = chunkMessagesByMaxTokens([], 100);
    assert.equal(chunks.length, 0);
  });
});

describe('computeAdaptiveChunkRatio', () => {
  it('returns BASE for small messages', () => {
    const messages = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ];
    const ratio = computeAdaptiveChunkRatio(messages, 100000);
    assert.equal(ratio, BASE_CHUNK_RATIO);
  });

  it('returns reduced ratio for large messages', () => {
    // Create messages that average > 10% of context (100k = 10k avg)
    // Need > 35k chars per message to exceed threshold
    const bigMessage = 'x'.repeat(40000); // ~11429 tokens
    const messages = [
      { role: 'user', content: bigMessage },
      { role: 'assistant', content: bigMessage },
    ];
    const ratio = computeAdaptiveChunkRatio(messages, 100000);
    assert.ok(ratio < BASE_CHUNK_RATIO);
  });

  it('returns between MIN and BASE', () => {
    const bigMessage = 'x'.repeat(20000);
    const messages = [
      { role: 'user', content: bigMessage },
      { role: 'assistant', content: bigMessage },
    ];
    const ratio = computeAdaptiveChunkRatio(messages, 100000);
    assert.ok(ratio >= MIN_CHUNK_RATIO && ratio <= BASE_CHUNK_RATIO);
  });
});

describe('isOversizedForSummary', () => {
  it('returns true when >50% of context', () => {
    // >50% of 100k = 50k tokens, with 1.2x margin = 60k tokens needed = 210k chars
    const msg = { role: 'user', content: 'x'.repeat(210000) }; 
    assert.ok(isOversizedForSummary(msg, 100000));
  });

  it('returns false for small messages', () => {
    const msg = { role: 'user', content: 'Short message' };
    assert.equal(isOversizedForSummary(msg, 100000), false);
  });

  it('applies SAFETY_MARGIN', () => {
    // 50% of 50k = 25k tokens, with 1.2x margin = 30k tokens needed = 105k chars
    const msg = { role: 'user', content: 'x'.repeat(105000) };
    assert.ok(isOversizedForSummary(msg, 50000));
  });
});

describe('pruneHistoryForContextShare', () => {
  it('drops oldest chunks first', () => {
    const messages = [
      { role: 'user', content: 'A'.repeat(1000) }, // ~286 tokens
      { role: 'assistant', content: 'B'.repeat(1000) },
      { role: 'user', content: 'C'.repeat(1000) },
      { role: 'assistant', content: 'D'.repeat(1000) },
    ];
    const result = pruneHistoryForContextShare({
      messages,
      maxContextTokens: 1000,
      maxHistoryShare: 0.4,
      parts: 2,
    });
    
    // Budget = 1000 * 0.4 = 400 tokens
    // Each chunk ~286 tokens, so should drop at least 1 chunk
    assert.ok(result.droppedChunks >= 1);
    assert.ok(result.droppedTokens > 0);
  });

  it('returns all messages when within budget', () => {
    const messages = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ];
    const result = pruneHistoryForContextShare({
      messages,
      maxContextTokens: 100000,
      maxHistoryShare: 0.5,
    });
    
    assert.equal(result.droppedChunks, 0);
    assert.equal(result.droppedMessages, 0);
    assert.deepEqual(result.messages, messages);
  });

  it('returns correct statistics', () => {
    const messages = [
      { role: 'user', content: 'A'.repeat(1000) },
      { role: 'assistant', content: 'B'.repeat(1000) },
    ];
    const result = pruneHistoryForContextShare({
      messages,
      maxContextTokens: 1000,
      maxHistoryShare: 0.5,
      parts: 2,
    });
    
    assert.ok(typeof result.droppedTokens === 'number');
    assert.ok(typeof result.keptTokens === 'number');
    assert.ok(typeof result.budgetTokens === 'number');
    // Budget = 500, each chunk ~286, should keep first chunk and drop second
    assert.equal(result.droppedChunks, 1);
    assert.equal(result.droppedMessages, 1);
    assert.ok(result.droppedTokens > 0);
    assert.ok(result.keptTokens > 0);
  });
});