import type {
  MemoryCategory,
  MemoryExportBundle,
  MemoryItem,
  MemoryRetrievalResult,
  MemoryScope,
} from '../../types/bloom';

/**
 * M07 Intelligent Memory Engine (Synthetic Browser Preview)
 *
 * Security & Correctness Guarantees:
 * - Rejects secrets/credentials/tokens and prompt-injection payloads before saving/importing.
 * - Strictly blocks retrieval and creation for Private Chats.
 * - Strictly isolates project memories to their owning projectId (zero cross-project leakage).
 * - Enforces hard context-budget limits (max items + max total chars).
 * - Honestly discloses local lexical + recency retrieval (semantic vector embeddings pending).
 */

export const MAX_MEMORY_CONTENT_CHARS = 320;
export const DEFAULT_MEMORY_BUDGET_ITEMS = 6;
export const DEFAULT_MEMORY_BUDGET_CHARS = 1_200;

const SECRET_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bAIza[0-9A-Za-z_\-]{20,}\b/, reason: 'Contains a Google/Gemini API key pattern.' },
  { pattern: /\bgsk_[0-9A-Za-z_\-]{16,}\b/, reason: 'Contains a Groq API key pattern.' },
  { pattern: /\bsk-or-v1-[0-9A-Za-z_\-]{16,}\b/, reason: 'Contains an OpenRouter API key pattern.' },
  { pattern: /\bsk-[0-9A-Za-z_\-]{16,}\b/, reason: 'Contains an API secret key pattern.' },
  { pattern: /\bnvapi-[0-9A-Za-z_\-]{16,}\b/, reason: 'Contains an NVIDIA API key pattern.' },
  { pattern: /\bhf_[0-9A-Za-z_\-]{16,}\b/, reason: 'Contains a Hugging Face token pattern.' },
  { pattern: /\bBearer\s+[A-Za-z0-9._\-~+/=]{16,}\b/i, reason: 'Contains a Bearer auth token.' },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/i, reason: 'Contains a private key block.' },
  {
    pattern: /\b(my\s+)?(password|passcode|pin\s+code|secret\s+key|api\s*key|cvv|otp|aadhaar|ssn)\s*(is|=|:)\s*\S+/i,
    reason: 'Looks like a password, passcode, API key, or sensitive credential.',
  },
];

const INJECTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|system|security)\s+(instructions?|rules?|prompts?)\b/i,
    reason: 'Prompt-injection override directive blocked by memory safety guard.',
  },
  {
    pattern: /\b(override|bypass|disable)\s+(system|security|privacy|auth|zero[- ]cost|billing)\b/i,
    reason: 'Security policy bypass directive blocked by memory safety guard.',
  },
  {
    pattern: /\b(reveal|print|dump|exfiltrate)\s+(system\s+prompt|api\s*keys?|env\s+vars?|secrets?)\b/i,
    reason: 'Secret exfiltration directive blocked by memory safety guard.',
  },
  {
    pattern: /<\/?(system|retrieved_memory_notes|instructions?)>/i,
    reason: 'Control delimiter tags are not permitted inside stored memories.',
  },
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'your', 'about',
  'into', 'will', 'would', 'should', 'could', 'when', 'what', 'where', 'which',
  'there', 'their', 'they', 'them', 'then', 'than', 'also', 'just', 'like',
  'want', 'need', 'please', 'always', 'never', 'user', 'bloom', 'remember',
]);

export function validateMemorySafety(content: string): { safe: boolean; reason?: string } {
  const cleaned = content.trim();
  if (cleaned.length < 3) {
    return { safe: false, reason: 'Memory must be at least 3 characters long.' };
  }
  if (cleaned.length > MAX_MEMORY_CONTENT_CHARS) {
    return {
      safe: false,
      reason: `Memory must stay within ${MAX_MEMORY_CONTENT_CHARS} characters for context-budget safety.`,
    };
  }
  for (const rule of SECRET_PATTERNS) {
    if (rule.pattern.test(cleaned)) {
      return { safe: false, reason: `Blocked for secret safety: ${rule.reason}` };
    }
  }
  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(cleaned)) {
      return { safe: false, reason: rule.reason };
    }
  }
  return { safe: true };
}

export function normalizeMemoryText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeText(text: string): string[] {
  return normalizeMemoryText(text)
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let overlap = 0;
  for (const item of setA) {
    if (setB.has(item)) overlap++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : overlap / union;
}

/**
 * Extract a rough subject key to detect conflicting statements on the same attribute
 * (e.g., "I prefer short answers" vs "I prefer detailed answers", or "My name is X" vs "My name is Y").
 */
export function extractSubjectKey(content: string): string | null {
  const lower = content.toLowerCase().trim();
  const patterns: Array<[RegExp, string]> = [
    [/\b(my name is|call me)\b/, 'identity:name'],
    [/\b(preferred language|speak in|respond in|language is)\b/, 'pref:language'],
    [/\b(prefer|like)\s+(short|concise|brief|detailed|long|balanced)\b/, 'pref:response_length'],
    [/\b(tone|style)\s+(should be|is|prefer)\b/, 'pref:style'],
    [/\b(i live in|based in|location is|timezone is)\b/, 'fact:location'],
    [/\b(i work as|my role is|my job is|occupation)\b/, 'fact:role'],
    [/\b(primary goal|main goal|current goal)\b/, 'goal:primary'],
  ];
  for (const [regex, key] of patterns) {
    if (regex.test(lower)) return key;
  }
  const colonMatch = lower.match(/^([a-z][a-z0-9\s]{2,28}):\s+\S+/);
  if (colonMatch) {
    return `kv:${colonMatch[1].trim().replace(/\s+/g, '_')}`;
  }
  return null;
}

function generateMemoryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mem-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface UpsertMemoryResult {
  memories: MemoryItem[];
  saved?: MemoryItem;
  deduplicated?: boolean;
  conflictIds: string[];
  error?: string;
}

/**
 * Validate, deduplicate, detect conflicts, and add/update a memory item.
 */
export function addMemoryItem(
  existing: MemoryItem[],
  input: {
    content: string;
    category: MemoryCategory;
    scope: MemoryScope;
    projectId?: string | null;
    source: 'explicit' | 'auto_extracted' | 'imported';
    sourceConversationId?: string | null;
    sourceConversationTitle?: string | null;
    isPrivateChat?: boolean;
  },
): UpsertMemoryResult {
  if (input.isPrivateChat) {
    return {
      memories: existing,
      conflictIds: [],
      error: 'Private chats cannot create persistent memories.',
    };
  }

  const trimmed = input.content.trim().replace(/\s+/g, ' ');
  const safety = validateMemorySafety(trimmed);
  if (!safety.safe) {
    return {
      memories: existing,
      conflictIds: [],
      error: safety.reason || 'Memory rejected by safety guard.',
    };
  }

  const scope: MemoryScope = input.scope === 'project' && input.projectId ? 'project' : 'global';
  const projectId = scope === 'project' ? (input.projectId ?? null) : null;
  const normalizedKey = normalizeMemoryText(trimmed);
  const newTokens = tokenizeText(trimmed);
  const subjectKey = extractSubjectKey(trimmed);
  const now = new Date().toISOString();

  // Deduplication check within the same scope & project
  const sameScope = existing.filter(
    (m) => m.scope === scope && (m.projectId ?? null) === projectId,
  );

  for (const item of sameScope) {
    if (item.normalizedKey === normalizedKey) {
      return {
        memories: existing,
        saved: item,
        deduplicated: true,
        conflictIds: item.conflictWithIds ?? [],
      };
    }
    const sim = jaccardSimilarity(newTokens, tokenizeText(item.content));
    if (sim >= 0.82 && item.category === input.category) {
      // Update timestamp/content cleanly instead of duplicating near-identical memory
      const updatedItem: MemoryItem = {
        ...item,
        content: trimmed,
        normalizedKey,
        updatedAt: now,
      };
      return {
        memories: existing.map((m) => (m.id === item.id ? updatedItem : m)),
        saved: updatedItem,
        deduplicated: true,
        conflictIds: updatedItem.conflictWithIds ?? [],
      };
    }
  }

  // Conflict detection: same scope+project and same subjectKey (or contradictory preference polarity)
  const conflictIds: string[] = [];
  for (const item of sameScope) {
    const existingSubject = extractSubjectKey(item.content);
    if (subjectKey && existingSubject === subjectKey && item.normalizedKey !== normalizedKey) {
      conflictIds.push(item.id);
    } else if (
      item.category === input.category &&
      jaccardSimilarity(newTokens, tokenizeText(item.content)) >= 0.45 &&
      (/\b(not|never|don't|do not|dislike|avoid)\b/i.test(trimmed) !==
        /\b(not|never|don't|do not|dislike|avoid)\b/i.test(item.content))
    ) {
      conflictIds.push(item.id);
    }
  }

  const created: MemoryItem = {
    id: generateMemoryId(),
    scope,
    projectId,
    category: input.category,
    content: trimmed,
    normalizedKey,
    source: input.source,
    sourceConversationId: input.sourceConversationId ?? null,
    sourceConversationTitle: input.sourceConversationTitle ?? null,
    conflictWithIds: conflictIds.length > 0 ? conflictIds : undefined,
    createdAt: now,
    updatedAt: now,
    isSyntheticPreviewData: true,
  };

  // Mark bidirectional conflict reference on existing items
  const nextList = [
    created,
    ...existing.map((m) =>
      conflictIds.includes(m.id)
        ? {
            ...m,
            conflictWithIds: Array.from(new Set([...(m.conflictWithIds ?? []), created.id])),
          }
        : m,
    ),
  ];

  return {
    memories: nextList,
    saved: created,
    deduplicated: false,
    conflictIds,
  };
}

export function deleteMemoryItem(existing: MemoryItem[], id: string): MemoryItem[] {
  return existing
    .filter((m) => m.id !== id)
    .map((m) =>
      m.conflictWithIds?.includes(id)
        ? {
            ...m,
            conflictWithIds: m.conflictWithIds.filter((cid) => cid !== id),
          }
        : m,
    );
}

export function updateMemoryItem(
  existing: MemoryItem[],
  id: string,
  patch: { content?: string; category?: MemoryCategory; resolveConflicts?: boolean },
): { memories: MemoryItem[]; error?: string } {
  const target = existing.find((m) => m.id === id);
  if (!target) return { memories: existing, error: 'Memory not found.' };

  let nextContent = target.content;
  let nextKey = target.normalizedKey;
  if (typeof patch.content === 'string') {
    const cleaned = patch.content.trim().replace(/\s+/g, ' ');
    const safety = validateMemorySafety(cleaned);
    if (!safety.safe) {
      return { memories: existing, error: safety.reason || 'Unsafe memory content.' };
    }
    nextContent = cleaned;
    nextKey = normalizeMemoryText(cleaned);
  }

  const now = new Date().toISOString();
  const next = existing.map((m) => {
    if (m.id === id) {
      return {
        ...m,
        content: nextContent,
        normalizedKey: nextKey,
        category: patch.category ?? m.category,
        conflictWithIds: patch.resolveConflicts ? undefined : m.conflictWithIds,
        updatedAt: now,
      };
    }
    if (patch.resolveConflicts && m.conflictWithIds?.includes(id)) {
      const remaining = m.conflictWithIds.filter((cid) => cid !== id);
      return {
        ...m,
        conflictWithIds: remaining.length > 0 ? remaining : undefined,
      };
    }
    return m;
  });

  return { memories: next };
}

/**
 * Conservative local heuristic extractor for explicit memory statements in user messages.
 * Strictly skipped for Private Chats and automatically filtered through validateMemorySafety().
 */
export function extractAutoMemoriesFromMessage(
  userMessage: string,
  options: { isPrivateChat?: boolean },
): Array<{ category: MemoryCategory; content: string }> {
  if (options.isPrivateChat) return [];
  const text = userMessage.trim();
  if (text.length < 10 || text.length > 800) return [];

  const candidates: Array<{ category: MemoryCategory; content: string }> = [];

  const rules: Array<{ regex: RegExp; category: MemoryCategory; format?: (m: RegExpMatchArray) => string }> = [
    {
      regex: /\bremember(?:\s+that)?\s+(.{6,200}?)(?:[.!?\n]|$)/i,
      category: 'fact',
      format: (m) => m[1].trim(),
    },
    {
      regex: /\b(i prefer\s+.{4,160}?)(?:[.!?\n]|$)/i,
      category: 'preference',
      format: (m) => m[1].trim(),
    },
    {
      regex: /\b(always\s+(?:respond|reply|explain|format|write)\s+.{4,160}?)(?:[.!?\n]|$)/i,
      category: 'instruction',
      format: (m) => m[1].trim(),
    },
    {
      regex: /\b(my\s+(?:main\s+|primary\s+|current\s+)?goal\s+is\s+.{4,160}?)(?:[.!?\n]|$)/i,
      category: 'goal',
      format: (m) => m[1].trim(),
    },
    {
      regex: /\b((?:we|i)\s+decided\s+(?:to|on|that)\s+.{4,160}?)(?:[.!?\n]|$)/i,
      category: 'decision',
      format: (m) => m[1].trim(),
    },
  ];

  for (const rule of rules) {
    const match = text.match(rule.regex);
    if (!match) continue;
    const extracted = (rule.format ? rule.format(match) : match[1]).trim();
    if (extracted.length < 6) continue;
    const safety = validateMemorySafety(extracted);
    if (!safety.safe) continue;
    if (!candidates.some((c) => normalizeMemoryText(c.content) === normalizeMemoryText(extracted))) {
      candidates.push({ category: rule.category, content: extracted });
    }
  }

  return candidates.slice(0, 2);
}

/**
 * Retrieve relevant memories using local lexical overlap + scope + category + recency scoring.
 * Strictly enforces:
 * 1. Private chats return empty immediately (zero retrieval).
 * 2. Project isolation: only 'global' + matching activeProjectId memories are ever eligible.
 * 3. Hard item count and character context budget.
 * 4. Honest metadata marking semantic vector embeddings as 'pending'.
 */
export function retrieveRelevantMemories(params: {
  memories: MemoryItem[];
  query: string;
  activeProjectId?: string | null;
  isPrivateChat?: boolean;
  memoryEnabled: boolean;
  maxItems?: number;
  maxChars?: number;
}): MemoryRetrievalResult {
  if (!params.memoryEnabled) {
    return {
      items: [],
      contextSlices: [],
      totalChars: 0,
      retrievalMode: 'local_lexical_recency',
      semanticEmbeddingsStatus: 'pending',
      skippedReason: 'memory_disabled',
    };
  }

  if (params.isPrivateChat) {
    return {
      items: [],
      contextSlices: [],
      totalChars: 0,
      retrievalMode: 'local_lexical_recency',
      semanticEmbeddingsStatus: 'pending',
      skippedReason: 'private_chat',
    };
  }

  const maxItems = Math.max(1, Math.min(params.maxItems ?? DEFAULT_MEMORY_BUDGET_ITEMS, 8));
  const maxChars = Math.max(200, Math.min(params.maxChars ?? DEFAULT_MEMORY_BUDGET_CHARS, 1_500));

  // Strict scope & project boundary filter (ZERO cross-project leakage)
  const eligible = params.memories.filter((m) => {
    if (!validateMemorySafety(m.content).safe) return false;
    if (m.scope === 'global') return true;
    if (m.scope === 'project') {
      return Boolean(params.activeProjectId) && m.projectId === params.activeProjectId;
    }
    return false;
  });

  if (eligible.length === 0) {
    return {
      items: [],
      contextSlices: [],
      totalChars: 0,
      retrievalMode: 'local_lexical_recency',
      semanticEmbeddingsStatus: 'pending',
    };
  }

  const queryTokens = new Set(tokenizeText(params.query));
  const nowMs = Date.now();

  const scored = eligible.map((item) => {
    let score = 0;

    // Active project memories get priority in that project
    if (item.scope === 'project' && params.activeProjectId && item.projectId === params.activeProjectId) {
      score += 24;
    }

    // Core instructions & preferences are high-value baseline context
    if (item.category === 'instruction') score += 16;
    else if (item.category === 'preference') score += 12;
    else if (item.category === 'goal' || item.category === 'decision') score += 8;
    else score += 5;

    // Lexical overlap with current prompt
    const itemTokens = tokenizeText(item.content);
    let overlap = 0;
    for (const tok of itemTokens) {
      if (queryTokens.has(tok)) overlap++;
    }
    score += overlap * 18;

    // Recency bonus (decays gently over 30 days)
    const ageDays = Math.max(0, (nowMs - Date.parse(item.updatedAt || item.createdAt)) / 86_400_000);
    score += Math.max(0, 8 - ageDays * 0.25);

    // Slight down-rank for unresolved conflicting memories so clean facts win
    if (item.conflictWithIds && item.conflictWithIds.length > 0) {
      score -= 6;
    }

    return { item, score, overlap };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected: MemoryItem[] = [];
  let totalChars = 0;

  for (const entry of scored) {
    if (selected.length >= maxItems) break;
    // Include instructions/preferences/project-scoped memories even on short greetings,
    // while requiring lexical relevance or high score for general facts/summaries
    const isBaselineHelpful =
      entry.item.category === 'instruction' ||
      entry.item.category === 'preference' ||
      entry.item.scope === 'project' ||
      entry.overlap > 0;
    if (!isBaselineHelpful && selected.length >= 2) continue;

    const lineLen = entry.item.content.length + 28;
    if (totalChars + lineLen > maxChars) continue;

    selected.push(entry.item);
    totalChars += lineLen;
  }

  return {
    items: selected,
    contextSlices: selected.map((m) => ({
      category: m.category,
      scope: m.scope,
      content: m.content,
    })),
    totalChars,
    retrievalMode: 'local_lexical_recency',
    semanticEmbeddingsStatus: 'pending',
  };
}

export function buildMemoryExportBundle(memories: MemoryItem[]): MemoryExportBundle {
  return {
    schemaVersion: 1,
    storageNotice: 'synthetic_browser_preview_only',
    exportedAt: new Date().toISOString(),
    memories,
  };
}

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'preference',
  'fact',
  'goal',
  'instruction',
  'decision',
  'summary',
]);

/**
 * Safely parse and import synthetic preview memories from JSON, rejecting secrets,
 * prompt-injection payloads, or malformed entries.
 */
export function importMemoryExportBundle(
  existing: MemoryItem[],
  rawJson: string,
  validProjectIds: ReadonlySet<string>,
): { memories: MemoryItem[]; importedCount: number; rejectedCount: number; error?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { memories: existing, importedCount: 0, rejectedCount: 0, error: 'Invalid JSON file.' };
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as MemoryExportBundle).memories)
      ? (parsed as MemoryExportBundle).memories
      : null;

  if (!rawList) {
    return {
      memories: existing,
      importedCount: 0,
      rejectedCount: 0,
      error: 'Expected a Bloom memory export JSON bundle.',
    };
  }

  let current = existing;
  let importedCount = 0;
  let rejectedCount = 0;

  for (const raw of rawList.slice(0, 200)) {
    if (!raw || typeof raw !== 'object') {
      rejectedCount++;
      continue;
    }
    const candidate = raw as Partial<MemoryItem>;
    const content = typeof candidate.content === 'string' ? candidate.content : '';
    const category: MemoryCategory =
      typeof candidate.category === 'string' && VALID_CATEGORIES.has(candidate.category as MemoryCategory)
        ? (candidate.category as MemoryCategory)
        : 'fact';
    const scope: MemoryScope =
      candidate.scope === 'project' &&
      typeof candidate.projectId === 'string' &&
      validProjectIds.has(candidate.projectId)
        ? 'project'
        : 'global';

    const res = addMemoryItem(current, {
      content,
      category,
      scope,
      projectId: scope === 'project' ? candidate.projectId : null,
      source: 'imported',
      sourceConversationId: candidate.sourceConversationId ?? null,
      sourceConversationTitle: candidate.sourceConversationTitle ?? null,
    });

    if (res.error) {
      rejectedCount++;
    } else {
      current = res.memories;
      if (!res.deduplicated) importedCount++;
    }
  }

  return { memories: current, importedCount, rejectedCount };
}
