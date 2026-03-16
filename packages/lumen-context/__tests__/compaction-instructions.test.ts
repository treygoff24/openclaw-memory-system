import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactionInstructions,
  getMergeSummariesInstructions,
  hasRequiredSummarySections,
  extractOpaqueIdentifiers,
  extractLatestUserAsk,
  auditSummaryQuality,
  buildStructuredFallbackSummary,
  REQUIRED_SUMMARY_SECTIONS,
} from '../src/compaction/compaction-instructions.ts';

const validSummary = `## Decisions
- Added new feature X

## Open TODOs
- Fix bug Y

## Constraints/Rules
- Must use TypeScript

## Pending user asks
- Deploy to production

## Exact identifiers
abc123def456
https://example.com/api/v1/users`;

describe('buildCompactionInstructions', () => {
  it('includes all required section headings', () => {
    const result = buildCompactionInstructions({ identifierPolicy: 'off' });
    for (const section of REQUIRED_SUMMARY_SECTIONS) {
      assert.ok(result.includes(section), `Should include ${section}`);
    }
  });

  it('includes identifier instructions when policy is strict', () => {
    const result = buildCompactionInstructions({ identifierPolicy: 'strict' });
    assert.ok(result.includes('Preserve all opaque identifiers'));
  });

  it('omits identifier instructions when policy is off', () => {
    const result = buildCompactionInstructions({ identifierPolicy: 'off' });
    assert.ok(!result.includes('Preserve all opaque identifiers'));
  });

  it('truncates custom instructions at MAX_INSTRUCTION_LENGTH', () => {
    const longCustom = 'x'.repeat(1000);
    const result = buildCompactionInstructions({
      identifierPolicy: 'off',
      customInstructions: longCustom,
    });
    assert.ok(result.length < longCustom.length + 500, 'Should be truncated');
  });
});

describe('hasRequiredSummarySections', () => {
  it('returns true for valid summary', () => {
    assert.strictEqual(hasRequiredSummarySections(validSummary), true);
  });

  it('returns false when a section is missing', () => {
    const missing = validSummary.replace('## Open TODOs', '## TODOs');
    assert.strictEqual(hasRequiredSummarySections(missing), false);
  });

  it('finds sections even when preceded by other content', () => {
    // Add intro text before the first required section
    const withIntro = '# Summary\n\n' + validSummary;
    assert.strictEqual(hasRequiredSummarySections(withIntro), true);
  });
});

describe('extractOpaqueIdentifiers', () => {
  it('finds UUIDs (pure hex strings 8+)', () => {
    const ids = extractOpaqueIdentifiers('session abc123def456789');
    assert.ok(ids.includes('abc123def456789'));
  });

  it('finds URLs', () => {
    const ids = extractOpaqueIdentifiers('check https://api.example.com/v1/users');
    assert.ok(ids.includes('https://api.example.com/v1/users'));
  });

  it('finds file paths', () => {
    const ids = extractOpaqueIdentifiers('edit ~/.openclaw/workspace/project/src/index.ts');
    assert.ok(ids.some(id => id.includes('~/.openclaw/workspace')));
  });

  it('caps at MAX_EXTRACTED_IDENTIFIERS', () => {
    const long = Array.from({ length: 20 }, (_, i) => `id${i}12345678`).join(' ');
    const ids = extractOpaqueIdentifiers(long);
    assert.ok(ids.length <= 12, `Expected <= 12, got ${ids.length}`);
  });

  it('deduplicates', () => {
    // Use hex strings that are 8+ chars to match the regex
    const ids = extractOpaqueIdentifiers('aaaa1111 bbbb2222 aaaa1111');
    assert.strictEqual(ids.length, 2); // unique: aaaa1111, bbbb2222
  });
});

describe('extractLatestUserAsk', () => {
  it('returns last user message text', () => {
    const messages = [
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'First ask' },
      { role: 'assistant', content: 'Response' },
      { role: 'user', content: 'Latest ask' },
    ];
    const result = extractLatestUserAsk(messages);
    assert.strictEqual(result, 'Latest ask');
  });

  it('returns null when no user messages', () => {
    const messages = [
      { role: 'assistant', content: 'Hello' },
    ];
    const result = extractLatestUserAsk(messages);
    assert.strictEqual(result, null);
  });

  it('handles array content blocks', () => {
    const messages = [
      { role: 'user', content: [
        { type: 'text', text: 'First part' },
        { type: 'text', text: 'Second part' },
      ]},
    ];
    const result = extractLatestUserAsk(messages);
    assert.ok((result ?? '').includes('First part'));
    assert.ok((result ?? '').includes('Second part'));
  });
});

describe('auditSummaryQuality', () => {
  it('passes for valid summary with all sections + identifiers', () => {
    const result = auditSummaryQuality({
      summary: validSummary,
      identifiers: ['abc123def456', 'https://example.com/api/v1/users'],
      latestAsk: 'Deploy to production please',
    });
    assert.strictEqual(result.ok, true, `Failed reasons: ${result.reasons.join(', ')}`);
  });

  it('fails for missing sections', () => {
    const result = auditSummaryQuality({
      summary: validSummary.replace('## Decisions', '## CHOICES'),
      identifiers: [],
      latestAsk: null,
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.reasons.some(r => r.startsWith('missing_section:')));
  });

  it('fails for missing identifiers (strict policy)', () => {
    const result = auditSummaryQuality({
      summary: validSummary,
      identifiers: ['missing-uuid-12345'],
      latestAsk: null,
      identifierPolicy: 'strict',
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.reasons.some(r => r.startsWith('missing_identifiers:')));
  });

  it('passes for missing identifiers when policy is off', () => {
    const result = auditSummaryQuality({
      summary: validSummary,
      identifiers: ['missing-uuid-12345'],
      latestAsk: null,
      identifierPolicy: 'off',
    });
    assert.strictEqual(result.ok, true);
  });

  it('checks ask overlap', () => {
    const result = auditSummaryQuality({
      summary: validSummary,
      identifiers: [],
      latestAsk: 'Please fix the memory leak in the event handler',
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.reasons.includes('latest_user_ask_not_reflected'));
  });
});

describe('buildStructuredFallbackSummary', () => {
  it('produces valid structure', () => {
    const result = buildStructuredFallbackSummary();
    assert.strictEqual(hasRequiredSummarySections(result), true);
  });

  it('returns previous summary if it has all sections', () => {
    const result = buildStructuredFallbackSummary(validSummary);
    assert.strictEqual(result, validSummary);
  });
});

describe('getMergeSummariesInstructions', () => {
  it('includes base merge text', () => {
    const result = getMergeSummariesInstructions();
    assert.ok(result.includes('Merge these partial summaries'));
    assert.ok(result.includes('MUST PRESERVE:'));
  });

  it('appends custom instructions', () => {
    const result = getMergeSummariesInstructions('Focus on recent work.');
    assert.ok(result.includes('Focus on recent work.'));
  });
});