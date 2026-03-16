export const REQUIRED_SUMMARY_SECTIONS = [
  '## Decisions',
  '## Open TODOs',
  '## Constraints/Rules',
  '## Pending user asks',
  '## Exact identifiers',
] as const;

export const DEFAULT_COMPACTION_INSTRUCTIONS =
  'Write the summary body in the primary language used in the conversation.\n' +
  'Focus on factual content: what was discussed, decisions made, and current state.\n' +
  'Keep the required summary structure and section headers unchanged.\n' +
  'Do not translate or alter code, file paths, identifiers, or error messages.';

const IDENTIFIER_PRESERVATION_INSTRUCTIONS =
  'Preserve all opaque identifiers exactly as written (no shortening or reconstruction), ' +
  'including UUIDs, hashes, IDs, tokens, API keys, hostnames, IPs, ports, URLs, and file names.';

const MERGE_SUMMARIES_INSTRUCTIONS =
  'Merge these partial summaries into a single cohesive summary.\n\n' +
  'MUST PRESERVE:\n' +
  '- Active tasks and their current status (in-progress, blocked, pending)\n' +
  '- Batch operation progress (e.g., "5/17 items completed")\n' +
  '- The last thing the user requested and what was being done about it\n' +
  '- Decisions made and their rationale\n' +
  '- TODOs, open questions, and constraints\n' +
  '- Any commitments or follow-ups promised\n\n' +
  'PRIORITIZE recent context over older history.';

const MAX_INSTRUCTION_LENGTH = 800;
const MAX_EXTRACTED_IDENTIFIERS = 12;

/** Build the full compaction instruction string */
export function buildCompactionInstructions(params: {
  identifierPolicy: 'strict' | 'off';
  customInstructions?: string;
}): string {
  const sections = [
    `Produce a compact, factual summary with these exact section headings:`,
    ...REQUIRED_SUMMARY_SECTIONS,
  ];
  
  if (params.identifierPolicy === 'strict') {
    sections.push(IDENTIFIER_PRESERVATION_INSTRUCTIONS);
  }
  
  sections.push('Do not omit unresolved asks from the user.');
  
  const base = sections.join('\n');
  const custom = params.customInstructions?.trim();
  if (custom) {
    const truncated = custom.length > MAX_INSTRUCTION_LENGTH 
      ? custom.slice(0, MAX_INSTRUCTION_LENGTH) 
      : custom;
    return `${base}\n\nAdditional focus:\n${truncated}`;
  }
  return base;
}

/** Get the merge summaries instruction text */
export function getMergeSummariesInstructions(customInstructions?: string): string {
  const custom = customInstructions?.trim();
  if (custom) {
    return `${MERGE_SUMMARIES_INSTRUCTIONS}\n\n${custom}`;
  }
  return MERGE_SUMMARIES_INSTRUCTIONS;
}

/** Check if a summary contains all required section headings */
export function hasRequiredSummarySections(summary: string): boolean {
  const lines = summary.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  let cursor = 0;
  for (const heading of REQUIRED_SUMMARY_SECTIONS) {
    const index = lines.findIndex((line, i) => i >= cursor && line === heading);
    if (index < 0) return false;
    cursor = index + 1;
  }
  return true;
}

/** Extract opaque identifiers from text (UUIDs, URLs, file paths, ports) */
export function extractOpaqueIdentifiers(text: string): string[] {
  const matches = text.match(
    /([A-Fa-f0-9]{8,}|https?:\/\/\S+|\/[\w.-]{2,}(?:\/[\w.-]+)+|[A-Za-z0-9._-]+\.[A-Za-z0-9._/-]+:\d{1,5}|\b\d{6,}\b)/g
  ) ?? [];
  return Array.from(new Set(
    matches
      .map(v => v.trim().replace(/^[("'`[{<]+/, '').replace(/[)\]"'`,;:.!?<>]+$/, ''))
      .filter(v => v.length >= 4)
  )).slice(0, MAX_EXTRACTED_IDENTIFIERS);
}

/** Extract the latest user ask from messages */
export function extractLatestUserAsk(messages: Array<{ role?: string; content?: unknown }>): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'user') continue;
    const text = typeof msg.content === 'string' 
      ? msg.content.trim() 
      : Array.isArray(msg.content) 
        ? (msg.content as Array<{type?: string; text?: string}>)
            .filter(b => b.type === 'text' && b.text)
            .map(b => b.text!.trim())
            .join('\n')
        : '';
    if (text) return text;
  }
  return null;
}

/** Audit summary quality — check required sections, identifiers, and ask coverage */
export function auditSummaryQuality(params: {
  summary: string;
  identifiers: string[];
  latestAsk: string | null;
  identifierPolicy?: 'strict' | 'off';
}): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  
  // Check required sections
  if (!hasRequiredSummarySections(params.summary)) {
    const lines = new Set(params.summary.split(/\r?\n/).map(l => l.trim()));
    for (const section of REQUIRED_SUMMARY_SECTIONS) {
      if (!lines.has(section)) {
        reasons.push(`missing_section:${section}`);
      }
    }
  }
  
  // Check identifier preservation (only if strict)
  if ((params.identifierPolicy ?? 'strict') === 'strict') {
    const missing = params.identifiers.filter(id => !params.summary.includes(id));
    if (missing.length > 0) {
      reasons.push(`missing_identifiers:${missing.slice(0, 3).join(',')}`);
    }
  }
  
  // Check ask overlap
  if (params.latestAsk) {
    const askTokens = params.latestAsk.toLowerCase().split(/\s+/).filter(t => t.length > 2);
    const summaryLower = params.summary.toLowerCase();
    const overlap = askTokens.filter(t => summaryLower.includes(t));
    if (askTokens.length > 0 && overlap.length < Math.min(2, askTokens.length)) {
      reasons.push('latest_user_ask_not_reflected');
    }
  }
  
  return { ok: reasons.length === 0, reasons };
}

/** Build a structured fallback summary when summarization fails */
export function buildStructuredFallbackSummary(previousSummary?: string): string {
  const prev = previousSummary?.trim();
  if (prev && hasRequiredSummarySections(prev)) return prev;
  return [
    '## Decisions',
    prev || 'No prior history.',
    '',
    '## Open TODOs',
    'None.',
    '',
    '## Constraints/Rules',
    'None.',
    '',
    '## Pending user asks',
    'None.',
    '',
    '## Exact identifiers',
    'None captured.',
  ].join('\n');
}