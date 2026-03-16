/**
 * entity-scoring.ts
 *
 * Scores messages by entity relevance to support compaction decisions.
 * Messages that reference high-weight entities can be preserved verbatim.
 */

export interface ScoredMessage {
  message: Record<string, unknown>;
  index: number;
  entityScore: number; // 0-1 normalized score
  matchedEntities: string[]; // entity IDs that matched
  preserveVerbatim: boolean;
}

/**
 * Extract text content from a message record.
 * Handles common message structures (content, text, body, message field).
 */
function extractMessageText(message: Record<string, unknown>): string {
  // Try common field names
  const textField = message.content ?? message.text ?? message.body ?? message.message;
  if (typeof textField === 'string') {
    return textField;
  }
  // If it's an object with content/text, recurse
  if (typeof textField === 'object' && textField !== null) {
    return extractMessageText(textField as Record<string, unknown>);
  }
  // Fallback: stringify the whole message
  return JSON.stringify(message);
}

/**
 * Score messages by entity relevance using active entity weights.
 * For each message, test text against entity matchers and sum matched weights.
 * Normalize by max possible weight so score is 0-1.
 */
export function scoreMessagesByEntities(params: {
  messages: Array<Record<string, unknown>>;
  activeWeights: Map<string, number>; // entityId → weight (0-1)
  entityMatchers: Map<string, RegExp>;
  verbatimThreshold: number; // e.g. 0.7
}): ScoredMessage[] {
  const { messages, activeWeights, entityMatchers, verbatimThreshold } = params;

  // Calculate max possible weight (sum of all active weights)
  let maxPossibleWeight = 0;
  for (const weight of activeWeights.values()) {
    maxPossibleWeight += weight;
  }

  const scored: ScoredMessage[] = [];

  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    const text = extractMessageText(message);
    const matchedEntities: string[] = [];
    let totalMatchedWeight = 0;

    // Test against each entity matcher
    for (const [entityId, regex] of entityMatchers.entries()) {
      if (regex.test(text)) {
        const weight = activeWeights.get(entityId) ?? 0;
        matchedEntities.push(entityId);
        totalMatchedWeight += weight;
        // Reset regex lastIndex for next test
        regex.lastIndex = 0;
      }
    }

    // Normalize: entityScore = totalMatchedWeight / maxPossibleWeight
    // Handle edge case where maxPossibleWeight is 0
    const entityScore = maxPossibleWeight > 0
      ? totalMatchedWeight / maxPossibleWeight
      : 0;

    // Determine if should be preserved verbatim
    const preserveVerbatim = entityScore >= verbatimThreshold;

    scored.push({
      message,
      index: i,
      entityScore,
      matchedEntities,
      preserveVerbatim,
    });
  }

  return scored;
}

/**
 * Partition scored messages into verbatim (preserve) vs. summarizable sets.
 * Respects a max token budget for verbatim messages.
 */
export function partitionByEntityScore(params: {
  scored: ScoredMessage[];
  maxVerbatimTokens: number;
  estimateTokensFn: (msg: Record<string, unknown>) => number;
}): { verbatim: Record<string, unknown>[]; summarizable: Record<string, unknown>[] } {
  const { scored, maxVerbatimTokens, estimateTokensFn } = params;

  // Sort by entityScore descending to prioritize high-scoring messages
  const sorted = [...scored].sort((a, b) => b.entityScore - a.entityScore);

  const verbatim: Record<string, unknown>[] = [];
  let tokensUsed = 0;

  for (const scoredMsg of sorted) {
    const msgTokens = estimateTokensFn(scoredMsg.message);

    // If adding this message would exceed budget, skip it (goes to summarizable)
    if (tokensUsed + msgTokens > maxVerbatimTokens) {
      continue;
    }

    // Only include messages that meet verbatim threshold
    if (scoredMsg.preserveVerbatim) {
      verbatim.push(scoredMsg.message);
      tokensUsed += msgTokens;
    }
  }

  // Collect remaining messages as summarizable
  const verbatimIndices = new Set(verbatim.map(m => {
    // Find original index - we need to track which messages went to verbatim
    const found = scored.find(s => s.message === m);
    return found?.index ?? -1;
  }));

  const summarizable: Record<string, unknown>[] = [];
  for (const scoredMsg of scored) {
    if (!verbatimIndices.has(scoredMsg.index)) {
      summarizable.push(scoredMsg.message);
    }
  }

  // Preserve original order within each partition
  const verbatimOrdered = verbatim.map(v => {
    const found = scored.find(s => s.message === v);
    return { msg: v, index: found?.index ?? 0 };
  }).sort((a, b) => a.index - b.index).map(x => x.msg);

  const summarizableOrdered = summarizable.map(s => {
    const found = scored.find(sc => sc.message === s);
    return { msg: s, index: found?.index ?? 0 };
  }).sort((a, b) => a.index - b.index).map(x => x.msg);

  return {
    verbatim: verbatimOrdered,
    summarizable: summarizableOrdered,
  };
}

// ── test utilities ─────────────────────────────────────────────────────────
export const __testing = {
  extractMessageText,
};