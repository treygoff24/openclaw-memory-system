export interface SummarizerConfig {
  modelId: string;
  provider: string;
  apiKey: string;
  baseUrl: string;
  contextWindow: number;
}

/** Resolve summarizer config from runtimeContext */
export function resolveSummarizerConfig(
  runtimeContext: Record<string, unknown>
): SummarizerConfig | null {
  // First: try to resolve from runtimeContext provider config
  try {
    const provider = typeof runtimeContext.provider === 'string' ? runtimeContext.provider : null;
    const modelId = typeof runtimeContext.model === 'string' ? runtimeContext.model : null;
    const config = runtimeContext.config as Record<string, unknown> | undefined;
    
    if (provider && modelId && config) {
      const models = config.models as Record<string, unknown> | undefined;
      const providers = models?.providers as Record<string, Record<string, unknown>> | undefined;
      
      if (providers) {
        const providerConfig = providers[provider];
        if (providerConfig) {
          const apiKey = typeof providerConfig.apiKey === 'string' ? providerConfig.apiKey : '';
          const baseUrl = typeof providerConfig.baseUrl === 'string' ? providerConfig.baseUrl : '';
          const resolvedApiKey = apiKey || resolveApiKeyFromEnv(provider);
          
          if (resolvedApiKey) {
            const modelList = (providerConfig.models as Array<Record<string, unknown>>) ?? [];
            const modelDef = modelList.find(m => m.id === modelId);
            const contextWindow = typeof modelDef?.contextWindow === 'number' ? modelDef.contextWindow : 200000;
            return { modelId, provider, apiKey: resolvedApiKey, baseUrl, contextWindow };
          }
        }
      }
    }
  } catch {
    // Primary resolution failed, fall through to fallback chain
  }

  // Fallback chain: try env vars for providers with simple API key auth
  const fallbacks: Array<{ provider: string; modelId: string; envVar: string; baseUrl: string; contextWindow: number }> = [
    { provider: 'google', modelId: 'gemini-3-flash-preview', envVar: 'GEMINI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', contextWindow: 1048576 },
    { provider: 'anthropic', modelId: 'claude-sonnet-4-6', envVar: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com/v1', contextWindow: 200000 },
    { provider: 'openai', modelId: 'gpt-5.4', envVar: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', contextWindow: 272000 },
  ];
  for (const fb of fallbacks) {
    const key = process.env[fb.envVar];
    if (key) {
      return { modelId: fb.modelId, provider: fb.provider, apiKey: key, baseUrl: fb.baseUrl, contextWindow: fb.contextWindow };
    }
  }
  return null;
}

function resolveApiKeyFromEnv(provider: string): string {
  const envMap: Record<string, string> = {
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    google: 'GEMINI_API_KEY',
  };
  const envVar = envMap[provider];
  return envVar ? (process.env[envVar] ?? '') : '';
}

/** Call the LLM to generate a summary (Fix 8: reject unsupported providers) */
export async function callLLMForSummary(params: {
  config: SummarizerConfig;
  messages: Array<{ role: string; content: string }>;
  systemPrompt: string;
  signal: AbortSignal;
  maxTokens?: number;
}): Promise<string> {
  const { config, maxTokens = 4096 } = params;

  // Route to provider-specific handler
  if (config.provider === 'anthropic' || config.provider.includes('anthropic')) {
    return callAnthropicAPI({ ...params, config, maxTokens });
  }
  if (config.provider === 'openai' || config.provider === 'openai-codex' || config.provider.includes('openai')) {
    return callOpenAICompatibleAPI({ ...params, config, maxTokens });
  }
  if (config.provider === 'fireworks') {
    return callOpenAICompatibleAPI({ ...params, config, maxTokens });
  }
  if (config.provider === 'google' || config.provider.includes('google') || config.provider.includes('gemini')) {
    return callGeminiAPI({ ...params, config, maxTokens });
  }

  // Reject unsupported providers
  throw new Error(`Unsupported provider for compaction summarization: ${config.provider}. Supported: anthropic, openai, openai-codex, fireworks, google.`);
}

async function callAnthropicAPI(params: {
  config: SummarizerConfig;
  messages: Array<{ role: string; content: string }>;
  systemPrompt: string;
  signal: AbortSignal;
  maxTokens: number;
}): Promise<string> {
  const { config, messages, systemPrompt, signal, maxTokens } = params;
  const baseUrl = config.baseUrl || 'https://api.anthropic.com';
  const apiPath = baseUrl.includes('/v1') ? '' : '/v1';
  const url = `${baseUrl}${apiPath}/messages`;
  
  const body = {
    model: config.modelId,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
  };
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  });
  
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Anthropic API error ${response.status}: ${text.slice(0, 200)}`);
  }
  
  const data = await response.json() as { content?: Array<{ type: string; text?: string }> };
  const textBlocks = data.content?.filter(b => b.type === 'text' && b.text) ?? [];
  return textBlocks.map(b => b.text!).join('') || '';
}

async function callGeminiAPI(params: {
  config: SummarizerConfig;
  messages: Array<{ role: string; content: string }>;
  systemPrompt: string;
  signal: AbortSignal;
  maxTokens: number;
}): Promise<string> {
  const { config, messages, systemPrompt, signal, maxTokens } = params;
  const baseUrl = config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
  const url = `${baseUrl}/models/${config.modelId}:generateContent?key=${config.apiKey}`;

  // Gemini format: system_instruction + contents array
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      maxOutputTokens: maxTokens,
    },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Gemini API error ${response.status}: ${text.slice(0, 200)}`);
  }

  const data = await response.json() as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map(p => p.text ?? '').join('') || '';
}

async function callOpenAICompatibleAPI(params: {
  config: SummarizerConfig;
  messages: Array<{ role: string; content: string }>;
  systemPrompt: string;
  signal: AbortSignal;
  maxTokens: number;
}): Promise<string> {
  const { config, messages, systemPrompt, signal, maxTokens } = params;
  const baseUrl = config.baseUrl || 'https://api.openai.com';
  const apiPath = baseUrl.includes('/v1') ? '' : '/v1';
  const url = `${baseUrl}${apiPath}/chat/completions`;
  
  const allMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role, content: m.content })),
  ];
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.modelId,
      max_tokens: maxTokens,
      messages: allMessages,
    }),
    signal,
  });
  
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`OpenAI API error ${response.status}: ${text.slice(0, 200)}`);
  }
  
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? '';
}

/** Summarize a chunk of messages */
export async function summarizeChunk(params: {
  messages: Array<{ role: string; content: string }>;
  config: SummarizerConfig;
  signal: AbortSignal;
  instructions: string;
  previousSummary?: string;
}): Promise<string> {
  const { messages, config, signal, instructions, previousSummary } = params;
  
  const conversationText = messages.map(m => `${m.role}: ${m.content}`).join('\n\n');
  
  const systemPrompt = previousSummary
    ? `${instructions}\n\nPrevious summary for context:\n${previousSummary}`
    : instructions;
  
  return callLLMForSummary({
    config,
    messages: [{ role: 'user', content: `Summarize this conversation:\n\n${conversationText}` }],
    systemPrompt,
    signal,
  });
}

/** Multi-stage summarization: split → summarize chunks → merge */
export async function summarizeInStages(params: {
  messages: Array<{ role: string; content: string }>;
  config: SummarizerConfig;
  signal: AbortSignal;
  maxChunkTokens: number;
  instructions: string;
  mergeInstructions: string;
  previousSummary?: string;
}): Promise<string> {
  const { messages, config, signal, maxChunkTokens, instructions, mergeInstructions, previousSummary } = params;
  
  if (messages.length === 0) {
    return previousSummary ?? 'No prior history.';
  }
  
  // Estimate if we need to split
  const totalTokens = messages.reduce((sum, m) => sum + Math.ceil(m.content.length / 3.5), 0);
  
  if (totalTokens <= maxChunkTokens) {
    // Single chunk — summarize directly
    return summarizeChunk({ messages, config, signal, instructions, previousSummary });
  }
  
  // Multi-chunk: split by token share and summarize each
  const targetPerChunk = maxChunkTokens;
  const chunks: Array<Array<{ role: string; content: string }>> = [];
  let currentChunk: Array<{ role: string; content: string }> = [];
  let currentTokens = 0;
  
  for (const msg of messages) {
    const msgTokens = Math.ceil(msg.content.length / 3.5);
    if (currentChunk.length > 0 && currentTokens + msgTokens > targetPerChunk) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentTokens = 0;
    }
    currentChunk.push(msg);
    currentTokens += msgTokens;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);
  
  if (chunks.length <= 1) {
    return summarizeChunk({ messages, config, signal, instructions, previousSummary });
  }
  
  // Summarize each chunk
  const partialSummaries: string[] = [];
  for (const chunk of chunks) {
    const summary = await summarizeChunk({
      messages: chunk,
      config,
      signal,
      instructions,
    });
    partialSummaries.push(summary);
  }
  
  // Merge partial summaries
  if (partialSummaries.length === 1) return partialSummaries[0];
  
  const mergeMessages = partialSummaries.map(s => ({ role: 'user' as const, content: s }));
  return callLLMForSummary({
    config,
    messages: mergeMessages,
    systemPrompt: mergeInstructions,
    signal,
  });
}