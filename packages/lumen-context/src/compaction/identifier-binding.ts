/**
 * Bind extracted identifiers to their entity context.
 * For each identifier, check if it appears in messages that also mention active entities.
 * Returns a map of identifier → entityId.
 */
export function bindIdentifiersToEntities(params: {
  identifiers: string[];
  messages: Array<Record<string, unknown>>;
  activeWeights: Map<string, number>;
  entityMatchers: Map<string, RegExp>;
}): Map<string, string> {
  const { identifiers, messages, activeWeights, entityMatchers } = params;
  const bindings = new Map<string, string>();
  
  if (identifiers.length === 0 || entityMatchers.size === 0) return bindings;
  
  // For each message, find which identifiers and entities co-occur
  for (const msg of messages) {
    const text = extractText(msg);
    if (!text) continue;
    
    // Find which identifiers appear in this message (word boundary matching)
    const msgIdentifiers = identifiers.filter(id => {
      // Use word boundary matching to avoid substring false positives
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[\\s:/"'\\[({])${escaped}(?:$|[\\s:/"'\\])}.,;])`, 'i');
      return regex.test(text);
    });
    if (msgIdentifiers.length === 0) continue;
    
    // Find which entities appear in this message
    const msgEntities: string[] = [];
    for (const [entityId, regex] of entityMatchers) {
      if (activeWeights.has(entityId) && regex.test(text)) {
        msgEntities.push(entityId);
      }
    }
    if (msgEntities.length === 0) continue;
    
    // Bind: each identifier in this message gets bound to the highest-weight entity
    const topEntity = msgEntities.sort((a, b) => 
      (activeWeights.get(b) ?? 0) - (activeWeights.get(a) ?? 0)
    )[0];
    
    for (const id of msgIdentifiers) {
      if (!bindings.has(id)) {
        bindings.set(id, topEntity);
      }
    }
  }
  
  return bindings;
}

/**
 * Filter identifiers: keep only those bound to active entities above minWeight.
 * Unbound identifiers are dropped.
 */
export function filterIdentifiersByEntityRelevance(params: {
  bindings: Map<string, string>;
  activeWeights: Map<string, number>;
  minWeight?: number;  // default: 0.1
}): string[] {
  const { bindings, activeWeights, minWeight = 0.1 } = params;
  const kept: string[] = [];
  
  for (const [identifier, entityId] of bindings) {
    const weight = activeWeights.get(entityId) ?? 0;
    if (weight >= minWeight) {
      kept.push(identifier);
    }
  }
  
  return kept;
}

function extractText(msg: Record<string, unknown>): string {
  const content = msg.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return (content as Array<{type?: string; text?: string}>)
      .filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text!)
      .join(' ');
  }
  return '';
}