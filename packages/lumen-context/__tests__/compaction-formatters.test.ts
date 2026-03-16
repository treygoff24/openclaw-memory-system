import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  collectToolFailures,
  formatToolFailuresSection,
  formatFileOperations,
  formatPreservedTurnsSection,
  readWorkspaceContextForSummary,
  __testing
} from '../src/compaction/compaction-formatters.js';

const { extractText, extractSections } = __testing;

describe('collectToolFailures', () => {
  it('extracts failed tool results (isError: true)', () => {
    const messages = [
      { role: 'toolResult', toolName: 'read', isError: true, content: 'File not found' },
      { role: 'assistant', content: 'Hello' }
    ];
    const failures = collectToolFailures(messages);
    assert.strictEqual(failures.length, 1);
    assert.strictEqual(failures[0].toolName, 'read');
    assert.strictEqual(failures[0].summary, 'File not found');
  });

  it('ignores successful tool results', () => {
    const messages = [
      { role: 'toolResult', toolName: 'read', isError: false, content: 'Success' },
      { role: 'toolResult', toolName: 'write', isError: undefined, content: 'Done' }
    ];
    const failures = collectToolFailures(messages);
    assert.strictEqual(failures.length, 0);
  });

  it('caps at MAX_TOOL_FAILURES (8)', () => {
    const messages = Array.from({ length: 10 }, (_, i) => ({
      role: 'toolResult' as const,
      toolName: `tool${i}`,
      isError: true,
      content: `error${i}`
    }));
    const failures = collectToolFailures(messages);
    assert.strictEqual(failures.length, 8);
  });

  it('truncates long failure text', () => {
    const longText = 'x'.repeat(300);
    const messages = [
      { role: 'toolResult', toolName: 'read', isError: true, content: longText }
    ];
    const failures = collectToolFailures(messages);
    assert.strictEqual(failures[0].summary.length, 240);
  });
});

describe('formatToolFailuresSection', () => {
  it('returns empty string for no failures', () => {
    const result = formatToolFailuresSection([]);
    assert.strictEqual(result, '');
  });

  it('formats as markdown list', () => {
    const failures = [
      { toolName: 'read', summary: 'File not found' },
      { toolName: 'write', summary: 'Permission denied' }
    ];
    const result = formatToolFailuresSection(failures);
    assert.ok(result.includes('## Tool Failures'));
    assert.ok(result.includes('- read: File not found'));
    assert.ok(result.includes('- write: Permission denied'));
  });
});

describe('formatFileOperations', () => {
  it('returns XML sections for read and modified files', () => {
    const result = formatFileOperations(['a.txt', 'b.txt'], ['c.ts', 'd.ts']);
    assert.ok(result.includes('<read-files>'));
    assert.ok(result.includes('a.txt'));
    assert.ok(result.includes('b.txt'));
    assert.ok(result.includes('<modified-files>'));
    assert.ok(result.includes('c.ts'));
    assert.ok(result.includes('d.ts'));
  });

  it('returns empty string when no files', () => {
    const result = formatFileOperations([], []);
    assert.strictEqual(result, '');
  });

  it('handles only readFiles', () => {
    const result = formatFileOperations(['a.txt'], []);
    assert.ok(result.includes('<read-files>'));
    assert.ok(!result.includes('<modified-files>'));
  });

  it('handles only modifiedFiles', () => {
    const result = formatFileOperations([], ['b.ts']);
    assert.ok(!result.includes('<read-files>'));
    assert.ok(result.includes('<modified-files>'));
  });
});

describe('formatPreservedTurnsSection', () => {
  it('formats user, assistant, and toolResult messages', () => {
    const messages = [
      { role: 'user', content: 'Hello there' },
      { role: 'assistant', content: 'Hi!' },
      { role: 'toolResult', toolName: 'read', content: 'File content' }
    ];
    const result = formatPreservedTurnsSection(messages);
    assert.ok(result.includes('User: Hello there'));
    assert.ok(result.includes('Assistant: Hi!'));
    assert.ok(result.includes('Tool result (read): File content'));
  });

  it('truncates long text at MAX_RECENT_TURN_TEXT_CHARS', () => {
    const longText = 'x'.repeat(700);
    const messages = [
      { role: 'assistant', content: longText }
    ];
    const result = formatPreservedTurnsSection(messages);
    assert.ok(result.includes('...'));
    assert.ok(result.length < longText.length + 100);
  });

  it('returns empty string for empty array', () => {
    const result = formatPreservedTurnsSection([]);
    assert.strictEqual(result, '');
  });

  it('skips messages without valid text content', () => {
    const messages = [
      { role: 'assistant', content: '' },
      { role: 'user', content: null as any },
      { role: 'assistant', content: 'valid' }
    ];
    const result = formatPreservedTurnsSection(messages);
    assert.ok(result.includes('valid'));
    assert.ok(!result.includes('empty'));
  });
});

describe('readWorkspaceContextForSummary', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reads AGENTS.md and extracts sections', async () => {
    const agentsContent = `# Session Startup
Always start with context.

# Red Lines
Never delete files.

# Other Section
Ignored content.
`;
    fs.writeFileSync(path.join(tempDir, 'AGENTS.md'), agentsContent);
    
    const result = await readWorkspaceContextForSummary(tempDir);
    assert.ok(result.includes('<workspace-critical-rules>'));
    assert.ok(result.includes('Session Startup'));
    assert.ok(result.includes('Red Lines'));
    assert.ok(!result.includes('Other Section'));
  });

  it('falls back to legacy "Every Session" and "Safety" sections', async () => {
    const agentsContent = `# Every Session
Check the logs.

# Safety
Be careful.

# Ignored
Not included.
`;
    fs.writeFileSync(path.join(tempDir, 'AGENTS.md'), agentsContent);
    
    const result = await readWorkspaceContextForSummary(tempDir);
    assert.ok(result.includes('Every Session'));
    assert.ok(result.includes('Safety'));
    assert.ok(!result.includes('Ignored'));
  });

  it('returns empty string when file missing', async () => {
    const result = await readWorkspaceContextForSummary(tempDir);
    assert.strictEqual(result, '');
  });

  it('truncates at MAX_WORKSPACE_CONTEXT_CHARS', async () => {
    const longContent = '# Session Startup\n' + 'x'.repeat(2500) + '\n# Red Lines\nmore content';
    fs.writeFileSync(path.join(tempDir, 'AGENTS.md'), longContent);
    
    const result = await readWorkspaceContextForSummary(tempDir);
    assert.ok(result.includes('[truncated]'));
    assert.ok(result.length < 2500 + 100); // roughly the limit with tags
  });
});

describe('extractText (via __testing)', () => {
  it('handles string content', () => {
    const result = extractText('  hello world  ');
    assert.strictEqual(result, 'hello world');
  });

  it('handles array content with text blocks', () => {
    const content = [
      { type: 'text', text: 'Hello ' },
      { type: 'text', text: 'World' },
      { type: 'image', url: 'foo.png' }
    ];
    const result = extractText(content);
    assert.strictEqual(result, 'Hello\nWorld');
  });

  it('returns empty for non-string/array', () => {
    assert.strictEqual(extractText(null), '');
    assert.strictEqual(extractText(123), '');
    assert.strictEqual(extractText({}), '');
  });
});

describe('extractSections (via __testing)', () => {
  it('extracts named sections from markdown', () => {
    const content = `# Section One
Content one.

## Subsection
Sub content.

# Section Two
Content two.
`;
    const result = extractSections(content, ['Section One', 'Section Two']);
    assert.strictEqual(result.length, 2);
    assert.ok(result[0].includes('Section One'));
    assert.ok(result[1].includes('Section Two'));
  });

  it('handles missing sections gracefully', () => {
    const content = `# Only This
Content here.
`;
    const result = extractSections(content, ['Missing One', 'Missing Two']);
    assert.strictEqual(result.length, 0);
  });

  it('handles case-insensitive heading matching', () => {
    const content = `# session startup
Important rules.
`;
    const result = extractSections(content, ['Session Startup']);
    assert.strictEqual(result.length, 1);
  });

  it('respects heading hierarchy', () => {
    const content = `# H1 Title
## H2 Section
H2 content.
### H3 Subsection
H3 content.
## Another H2
H2 content.
`;
    const result = extractSections(content, ['H2 Section']);
    assert.ok(result[0].includes('H2 content'));
    assert.ok(result[0].includes('H3 content'));
    assert.ok(!result[0].includes('Another H2'));
  });
});