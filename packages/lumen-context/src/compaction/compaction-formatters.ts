import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_TOOL_FAILURES = 8;
const MAX_TOOL_FAILURE_CHARS = 240;
const MAX_RECENT_TURN_TEXT_CHARS = 600;
const MAX_WORKSPACE_CONTEXT_CHARS = 2000;

type MessageLike = { role?: string; content?: unknown; toolName?: string; isError?: unknown; details?: unknown };

interface ToolFailure {
  toolName: string;
  summary: string;
}

/** Collect failed tool results from messages */
export function collectToolFailures(messages: MessageLike[]): ToolFailure[] {
  const failures: ToolFailure[] = [];
  for (const msg of messages) {
    if (msg.role !== 'toolResult' || msg.isError !== true) continue;
    const toolName = typeof msg.toolName === 'string' ? msg.toolName : 'tool';
    const text = extractText(msg.content);
    const summary = text.trim().slice(0, MAX_TOOL_FAILURE_CHARS) || 'failed (no output)';
    failures.push({ toolName, summary });
    if (failures.length >= MAX_TOOL_FAILURES) break;
  }
  return failures;
}

/** Format tool failures as a markdown section */
export function formatToolFailuresSection(failures: ToolFailure[]): string {
  if (failures.length === 0) return '';
  const lines = failures.map(f => `- ${f.toolName}: ${f.summary}`);
  return `\n\n## Tool Failures\n${lines.join('\n')}`;
}

/** Format file operations as XML sections */
export function formatFileOperations(readFiles: string[], modifiedFiles: string[]): string {
  const sections: string[] = [];
  if (readFiles.length > 0) {
    sections.push(`<read-files>\n${readFiles.join('\n')}\n</read-files>`);
  }
  if (modifiedFiles.length > 0) {
    sections.push(`<modified-files>\n${modifiedFiles.join('\n')}\n</modified-files>`);
  }
  return sections.length > 0 ? `\n\n${sections.join('\n\n')}` : '';
}

/** Format preserved recent turns as a markdown section */
export function formatPreservedTurnsSection(messages: MessageLike[]): string {
  if (messages.length === 0) return '';
  const lines: string[] = [];
  for (const msg of messages) {
    let roleLabel: string;
    if (msg.role === 'assistant') roleLabel = 'Assistant';
    else if (msg.role === 'user') roleLabel = 'User';
    else if (msg.role === 'toolResult') {
      const toolName = typeof msg.toolName === 'string' ? msg.toolName : 'tool';
      roleLabel = `Tool result (${toolName})`;
    } else continue;
    
    const text = extractText(msg.content);
    if (!text) continue;
    
    const trimmed = text.length > MAX_RECENT_TURN_TEXT_CHARS 
      ? `${text.slice(0, MAX_RECENT_TURN_TEXT_CHARS)}...` 
      : text;
    lines.push(`- ${roleLabel}: ${trimmed}`);
  }
  if (lines.length === 0) return '';
  return `\n\n## Recent turns preserved verbatim\n${lines.join('\n')}`;
}

/** Read workspace context for post-compaction recovery (AGENTS.md critical sections) */
export async function readWorkspaceContextForSummary(workspaceDir: string): Promise<string> {
  try {
    const agentsPath = path.join(workspaceDir, 'AGENTS.md');
    const content = fs.readFileSync(agentsPath, 'utf8');
    
    // Extract "Session Startup" and "Red Lines" sections, or legacy "Every Session" and "Safety"
    let sections = extractSections(content, ['Session Startup', 'Red Lines']);
    if (sections.length === 0) {
      sections = extractSections(content, ['Every Session', 'Safety']);
    }
    if (sections.length === 0) return '';
    
    const combined = sections.join('\n\n');
    const safe = combined.length > MAX_WORKSPACE_CONTEXT_CHARS
      ? combined.slice(0, MAX_WORKSPACE_CONTEXT_CHARS) + '\n...[truncated]...'
      : combined;
    
    return `\n\n<workspace-critical-rules>\n${safe}\n</workspace-critical-rules>`;
  } catch {
    return '';
  }
}

/** Helper: extract text from message content */
function extractText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return (content as Array<{type?: string; text?: string}>)
    .filter(b => b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text!.trim())
    .join('\n');
}

/** Helper: extract markdown sections by heading */
function extractSections(content: string, headings: string[]): string[] {
  const sections: string[] = [];
  const lines = content.split('\n');
  
  for (const heading of headings) {
    const headingPattern = new RegExp(`^#{1,3}\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
    let start = -1;
    let end = -1;
    
    for (let i = 0; i < lines.length; i++) {
      if (headingPattern.test(lines[i])) {
        start = i;
        // Find next heading of same or higher level
        const level = (lines[i].match(/^(#{1,3})/) ?? [''])[0].length;
        for (let j = i + 1; j < lines.length; j++) {
          const nextMatch = lines[j].match(/^(#{1,3})\s/);
          if (nextMatch && nextMatch[1].length <= level) {
            end = j;
            break;
          }
        }
        if (end === -1) end = lines.length;
        break;
      }
    }
    
    if (start >= 0) {
      sections.push(lines.slice(start, end).join('\n'));
    }
  }
  
  return sections;
}

// Export for testing
export const __testing = { extractText, extractSections };