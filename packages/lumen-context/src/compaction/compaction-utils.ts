// Constants
export const BASE_CHUNK_RATIO = 0.4;
export const MIN_CHUNK_RATIO = 0.15;
export const SAFETY_MARGIN = 1.2;
export const SUMMARIZATION_OVERHEAD_TOKENS = 4096;

type ContentBlock = { type: string; text?: string };
type MessageLike = { role?: string; content?: string | ContentBlock[] | unknown; details?: unknown };

/** Estimate tokens for a single text string */
export function estimateTokens(text: string): number {
  if (!text || typeof text !== 'string') {
    return 0;
  }
  return Math.ceil(text.length / 3.5);
}

/** Extract text content from a message */
export function extractMessageText(message: MessageLike): string {
  const content = message.content;
  
  // Handle string content
  if (typeof content === 'string') {
    return content;
  }
  
  // Handle array content blocks (extract text blocks)
  if (Array.isArray(content)) {
    const textParts: string[] = [];
    for (const block of content) {
      if (block && typeof block === 'object' && block.type === 'text' && block.text) {
        const trimmed = block.text.trim();
        if (trimmed.length > 0) {
          textParts.push(trimmed);
        }
      }
    }
    return textParts.join(' ');
  }
  
  // Handle null/undefined/other
  return '';
}

/** Strip toolResult.details from messages (security: never include in LLM-facing compaction) */
export function stripToolResultDetails(messages: MessageLike[]): MessageLike[] {
  // Deep clone messages, remove .details from any role:"toolResult" message
  const result: MessageLike[] = [];
  
  for (const msg of messages) {
    const cloned: MessageLike = JSON.parse(JSON.stringify(msg));
    
    if (cloned.role === 'toolResult' && cloned.details !== undefined) {
      delete cloned.details;
    }
    
    result.push(cloned);
  }
  
  return result;
}

/** Estimate total tokens for an array of messages */
export function estimateMessagesTokens(messages: MessageLike[]): number {
  const safe = stripToolResultDetails(messages);
  let total = 0;
  
  for (const msg of safe) {
    const text = extractMessageText(msg);
    total += estimateTokens(text);
  }
  
  return total;
}

/** Split messages into N roughly equal token-share chunks */
export function splitMessagesByTokenShare(messages: MessageLike[], parts: number = 2): MessageLike[][] {
  if (messages.length === 0) {
    return [];
  }
  
  const totalTokens = estimateMessagesTokens(messages);
  const targetPerChunk = totalTokens / parts;
  
  const chunks: MessageLike[][] = [];
  let currentChunk: MessageLike[] = [];
  let currentTokens = 0;
  
  for (const msg of messages) {
    const msgTokens = estimateTokens(extractMessageText(msg));
    
    // If adding this message would exceed target and we already have messages, start new chunk
    if (currentTokens + msgTokens > targetPerChunk && currentChunk.length > 0 && chunks.length < parts - 1) {
      chunks.push(currentChunk);
      currentChunk = [msg];
      currentTokens = msgTokens;
    } else {
      currentChunk.push(msg);
      currentTokens += msgTokens;
    }
  }
  
  // Push the last chunk
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }
  
  return chunks;
}

/** Split messages into chunks each <= maxTokens (with SAFETY_MARGIN) */
export function chunkMessagesByMaxTokens(messages: MessageLike[], maxTokens: number): MessageLike[][] {
  const effectiveMax = Math.max(1, Math.floor(maxTokens / SAFETY_MARGIN));
  
  if (messages.length === 0) {
    return [];
  }
  
  const chunks: MessageLike[][] = [];
  let currentChunk: MessageLike[] = [];
  let currentTokens = 0;
  
  for (const msg of messages) {
    const msgTokens = estimateTokens(extractMessageText(msg));
    
    // Handle oversized single message (push as their own chunk)
    if (msgTokens > effectiveMax) {
      // Push current chunk first if it has content
      if (currentChunk.length > 0) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentTokens = 0;
      }
      // Push oversized message as its own chunk
      chunks.push([msg]);
      continue;
    }
    
    // Check if adding would exceed max
    if (currentTokens + msgTokens > effectiveMax && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [msg];
      currentTokens = msgTokens;
    } else {
      currentChunk.push(msg);
      currentTokens += msgTokens;
    }
  }
  
  // Push remaining chunk
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }
  
  return chunks;
}

/** Compute adaptive chunk ratio based on average message size */
export function computeAdaptiveChunkRatio(messages: MessageLike[], contextWindow: number): number {
  if (messages.length === 0) {
    return BASE_CHUNK_RATIO;
  }
  
  const totalTokens = estimateMessagesTokens(messages);
  const avgTokens = totalTokens / messages.length;
  
  // If avg message > 10% of context, reduce ratio
  const threshold = contextWindow * 0.1;
  
  if (avgTokens <= threshold) {
    return BASE_CHUNK_RATIO;
  }
  
  // Compute reduced ratio proportionally
  const ratio = BASE_CHUNK_RATIO * (threshold / avgTokens);
  
  // Return between MIN_CHUNK_RATIO and BASE_CHUNK_RATIO
  return Math.max(MIN_CHUNK_RATIO, Math.min(BASE_CHUNK_RATIO, ratio));
}

/** Check if a single message is too large to summarize (>50% of context) */
export function isOversizedForSummary(msg: MessageLike, contextWindow: number): boolean {
  const text = extractMessageText(msg);
  const tokens = estimateTokens(text) * SAFETY_MARGIN;
  return tokens > contextWindow * 0.5;
}

/** Prune oldest chunks when history exceeds maxHistoryShare of context (Fix 3: drop oldest first) */
export function pruneHistoryForContextShare(params: {
  messages: MessageLike[];
  maxContextTokens: number;
  maxHistoryShare?: number;
  parts?: number;
}): {
  messages: MessageLike[];
  droppedMessagesList: MessageLike[];
  droppedChunks: number;
  droppedMessages: number;
  droppedTokens: number;
  keptTokens: number;
  budgetTokens: number;
} {
  const maxHistoryShare = params.maxHistoryShare ?? 0.5;
  const budgetTokens = Math.max(1, Math.floor(params.maxContextTokens * maxHistoryShare));
  let keptMessages = [...params.messages];
  const allDropped: MessageLike[] = [];
  let droppedChunks = 0;
  let droppedMessages = 0;
  let droppedTokens = 0;
  const parts = Math.max(1, Math.min(params.parts ?? 2, keptMessages.length));

  while (keptMessages.length > 0 && estimateMessagesTokens(keptMessages) > budgetTokens) {
    const chunks = splitMessagesByTokenShare(keptMessages, parts);
    if (chunks.length <= 1) break;

    // Drop the FIRST (oldest) chunk
    const [dropped, ...rest] = chunks;
    const flatRest = rest.flat();

    droppedChunks += 1;
    droppedMessages += dropped.length;
    droppedTokens += estimateMessagesTokens(dropped);
    allDropped.push(...dropped);
    keptMessages = flatRest;
  }

  return {
    messages: keptMessages,
    droppedMessagesList: allDropped,
    droppedChunks,
    droppedMessages,
    droppedTokens,
    keptTokens: estimateMessagesTokens(keptMessages),
    budgetTokens,
  };
}