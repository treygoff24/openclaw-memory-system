export type MessageType =
  | 'user_request'
  | 'user_feedback'
  | 'assistant_reasoning'
  | 'assistant_output'
  | 'tool_call'
  | 'tool_result_success'
  | 'tool_result_error'
  | 'system_event'
  | 'unknown';

type MessageLike = Record<string, unknown>;

/**
 * Classify a single message by its type/role.
 */
export function classifyMessage(message: MessageLike): MessageType {
  const role = message.role as string | undefined;
  const content = message.content;
  
  if (role === 'user') {
    // User messages after the first are feedback, first is request
    // Simple heuristic: short messages (<50 chars) are likely feedback
    const text = typeof content === 'string' ? content : '';
    return text.length < 50 ? 'user_feedback' : 'user_request';
  }
  
  if (role === 'assistant') {
    // Check if it contains tool_use blocks
    if (Array.isArray(content)) {
      const hasToolUse = (content as any[]).some(b => b.type === 'toolUse' || b.type === 'tool_use');
      if (hasToolUse) {
        // Check if there's meaningful text content too
        const textBlocks = (content as any[]).filter(b => b.type === 'text' && b.text?.trim());
        if (textBlocks.length === 0) return 'tool_call';  // Pure tool call
        return 'assistant_reasoning';  // Mixed: has both text and tool use
      }
    }
    return 'assistant_reasoning';
  }
  
  if (role === 'toolResult') {
    return message.isError === true ? 'tool_result_error' : 'tool_result_success';
  }
  
  if (role === 'system' || role === 'custom') {
    return 'system_event';
  }
  
  return 'unknown';
}

interface CompressedChain {
  originalCount: number;
  compressed: MessageLike;
}

/**
 * Compress sequences of tool call → tool result into one-line summaries.
 * Compressed messages use role: "assistant" with text content (safe for LLM summarization).
 * These are NEVER written to the session file — pre-summarization only.
 */
export function compressToolChains(messages: MessageLike[]): MessageLike[] {
  const result: MessageLike[] = [];
  let i = 0;
  
  while (i < messages.length) {
    const msg = messages[i];
    const type = classifyMessage(msg);
    
    // If this is a tool_call, look ahead for the chain
    if (type === 'tool_call') {
      const chain = collectToolChain(messages, i);
      if (chain.length > 1) {
        // Compress the chain into a single summary message
        const summary = summarizeToolChain(chain);
        result.push({
          role: 'assistant',
          content: summary,
          _compressed: true,  // marker for debugging, not used by LLM
        });
        i += chain.length;
        continue;
      }
    }
    
    result.push(msg);
    i++;
  }
  
  return result;
}

/**
 * Collect a contiguous tool chain starting from index i.
 * A chain is: [tool_call, tool_result, tool_call, tool_result, ...]
 * Stops when we hit a non-tool message.
 */
function collectToolChain(messages: MessageLike[], startIndex: number): MessageLike[] {
  const chain: MessageLike[] = [];
  let i = startIndex;
  
  while (i < messages.length) {
    const type = classifyMessage(messages[i]);
    if (type === 'tool_call' || type === 'tool_result_success' || type === 'tool_result_error') {
      chain.push(messages[i]);
      i++;
    } else {
      break;
    }
  }
  
  return chain;
}

/**
 * Summarize a tool chain into a compact one-line format:
 * "[Tool chain: exec(npm test) → 249 passed | read(src/file.ts) → 800 lines | exec(tsc) → clean]"
 */
function summarizeToolChain(chain: MessageLike[]): string {
  const steps: string[] = [];
  
  for (let i = 0; i < chain.length; i++) {
    const msg = chain[i];
    const type = classifyMessage(msg);
    
    if (type === 'tool_call') {
      // Extract tool name from content blocks
      const toolName = extractToolName(msg);
      const toolInput = extractToolInput(msg);
      
      // Look ahead for the result
      const nextMsg = i + 1 < chain.length ? chain[i + 1] : null;
      const nextType = nextMsg ? classifyMessage(nextMsg) : null;
      
      if (nextType === 'tool_result_success' || nextType === 'tool_result_error') {
        const resultText = extractResultSummary(nextMsg!);
        const status = nextType === 'tool_result_error' ? '❌ ' : '';
        steps.push(`${toolName}(${toolInput}) → ${status}${resultText}`);
        i++; // skip the result
      } else {
        steps.push(`${toolName}(${toolInput})`);
      }
    }
  }
  
  if (steps.length === 0) return '[Tool chain: empty]';
  return `[Tool chain: ${steps.join(' | ')}]`;
}

function extractToolName(msg: MessageLike): string {
  if (Array.isArray(msg.content)) {
    const toolBlock = (msg.content as any[]).find(b => b.type === 'toolUse' || b.type === 'tool_use');
    return toolBlock?.name || toolBlock?.toolName || 'tool';
  }
  return typeof msg.toolName === 'string' ? msg.toolName : 'tool';
}

function extractToolInput(msg: MessageLike): string {
  if (Array.isArray(msg.content)) {
    const toolBlock = (msg.content as any[]).find(b => b.type === 'toolUse' || b.type === 'tool_use');
    const input = toolBlock?.input;
    if (input && typeof input === 'object') {
      // Try to extract a meaningful short description
      const cmd = (input as any).command || (input as any).path || (input as any).query || '';
      return typeof cmd === 'string' ? cmd.slice(0, 40) : '...';
    }
  }
  return '...';
}

function extractResultSummary(msg: MessageLike): string {
  const content = msg.content;
  const text = typeof content === 'string' ? content :
    Array.isArray(content) ? (content as any[]).filter(b => b.type === 'text').map(b => b.text || '').join(' ') : '';
  // Truncate to 60 chars
  const trimmed = text.trim();
  return trimmed.length > 60 ? trimmed.slice(0, 57) + '...' : (trimmed || 'done');
}

// Export for testing
export const __testing = { collectToolChain, summarizeToolChain, extractToolName, extractToolInput, extractResultSummary };