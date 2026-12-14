import crypto from 'node:crypto';
import type {
  AIChatHistoryTurn,
  AIProviderId,
  AgentId,
  MemoryContextSlice,
  PersonalitySettings,
  PrivacyMode,
  RoutingMode,
  TaskComplexityTier,
  TokenEngineTelemetrySnapshot,
  TokenTelemetryBucket,
  TokenTelemetryRequestEntry,
  TokenUsage,
  TokenWorkloadKind,
} from '../src/types/bloom.js';

/**
 * M06A — Bloom's Brutal Intelligent Token Engine
 *
 * Core Invariants:
 * 1. Always active by default with NO OFF toggle (TOKEN_ENGINE_ALWAYS_ACTIVE = true).
 * 2. 100% deterministic optimization (zero extra LLM calls).
 * 3. Conservative preservation: retains essential historical context, explicit instructions,
 *    code blocks, LaTeX math, and dependencies. When uncertain, retains context rather than trimming.
 * 4. Strict privacy-isolated caching:
 *    - NEVER caches private chats, private plans, attachments, sensitive prompts, or time-sensitive queries.
 *    - Binds cache identity to owner, scope, project, privacy mode, routing mode, effective model/config,
 *      personality, project instructions, exact memory context, history, and specialist upstream digests.
 *    - Supports automatic invalidation on memory edits/deletion, context/config changes, lock/logout, and TTL.
 * 5. Honest telemetry separation:
 *    - Actual provider usage (unknown stays unknown)
 *    - Estimated pre-dispatch context reduction (clearly labeled estimated, never reported as actual savings)
 *    - Historical baseline tokens avoided via reuse (counted ONLY when original run had actual provider usage)
 * 6. Bounded session-only in-memory cache and telemetry stores.
 * 7. Reusable interfaces ready for chat, memory, specialists, research, plugins, voice, and background tasks.
 */

export const TOKEN_ENGINE_ALWAYS_ACTIVE = true as const;

export const MAX_CACHE_ENTRIES = 80;
export const MAX_CACHE_BYTES = 400_000;
export const CHAT_CACHE_TTL_MS = 10 * 60_000;
export const SPECIALIST_CACHE_TTL_MS = 30 * 60_000;
export const MAX_RECENT_TELEMETRY_ENTRIES = 50;
export const MAX_TRACKED_CONVERSATIONS = 60;
export const QUOTA_PRESSURE_WINDOW_MS = 60_000;

export interface TokenBudgetDecision {
  complexityTier: TaskComplexityTier;
  maxOutputTokens: number;
  minVerbatimRecentTurns: number;
  maxHistoryTurns: number;
  maxHistoryChars: number;
  maxMemoryItems: number;
  maxMemoryChars: number;
  preferFastModel: boolean;
  preferReasoningModel: boolean;
  responseBudgetHint: string;
}

export interface ContextOptimizationInput {
  workload: TokenWorkloadKind;
  message: string;
  history: AIChatHistoryTurn[];
  memoryContext?: MemoryContextSlice[];
  personality?: PersonalitySettings;
  isPrivate?: boolean;
  stepComplexity?: 'low' | 'medium' | 'high';
}

export interface ContextOptimizationResult {
  budget: TokenBudgetDecision;
  optimizedHistory: AIChatHistoryTurn[];
  optimizedMemory: MemoryContextSlice[];
  originalHistoryChars: number;
  optimizedHistoryChars: number;
  originalMemoryChars: number;
  optimizedMemoryChars: number;
  /** Deterministic pre-dispatch context reduction (explicitly estimated, never actual provider usage). */
  estimatedContextCharsTrimmed: number;
  estimatedContextTokensTrimmed: number;
  droppedHistoryTurns: number;
  droppedMemoryItems: number;
}

export interface CacheIdentityInput {
  ownerId: string;
  workload: TokenWorkloadKind;
  projectId?: string | null;
  privacyMode: PrivacyMode;
  routingMode: RoutingMode;
  /** Exact manual provider:model OR deterministic serialized Auto enabled-provider/model fingerprint. */
  effectiveModelConfigFingerprint: string;
  personality?: PersonalitySettings;
  projectContext?: { projectId: string; name: string; instructions: string };
  memoryContext?: MemoryContextSlice[];
  history?: AIChatHistoryTurn[];
  prompt: string;
  specialistMeta?: {
    agentId: AgentId;
    stepTitle: string;
    stepDescription: string;
    expectedOutput: string;
    upstreamDigest: string;
  };
}

export interface CacheEligibilityInput {
  isPrivate?: boolean;
  hasAttachments?: boolean;
  blockCommunityOrSensitive?: boolean;
  prompt: string;
  bypassCache?: boolean;
}

export interface CacheEligibilityResult {
  eligible: boolean;
  reason?:
    | 'private_or_sensitive'
    | 'has_attachments'
    | 'time_sensitive'
    | 'bypass_requested';
}

export interface CachedResponseEntry {
  key: string;
  ownerId: string;
  workload: TokenWorkloadKind;
  projectId: string | null;
  output: string;
  provider: AIProviderId;
  model: string;
  routingMode: RoutingMode;
  complexityTier: TaskComplexityTier;
  originalActualUsage?: TokenUsage;
  createdAtMs: number;
  expiresAtMs: number;
  hitCount: number;
  approxBytes: number;
}

export interface RecordTelemetryInput {
  ownerId: string;
  workload: TokenWorkloadKind;
  complexityTier: TaskComplexityTier;
  provider: AIProviderId;
  model: string;
  routingMode: RoutingMode;
  agentId?: AgentId;
  conversationId?: string;
  reused: boolean;
  usage?: TokenUsage;
  historicalBaselineTokensAvoided?: number;
  historicalBaselineKnown?: boolean;
  estimatedContextCharsTrimmed: number;
  latencyMs: number;
}

export interface TokenOptimizationPipeline {
  readonly alwaysActive: true;
  optimizeContext(input: ContextOptimizationInput): ContextOptimizationResult;
  checkCacheEligibility(input: CacheEligibilityInput): CacheEligibilityResult;
  buildCacheKey(input: CacheIdentityInput): string;
  lookupCache(ownerId: string, key: string): CachedResponseEntry | null;
  storeCache(entry: {
    key: string;
    ownerId: string;
    workload: TokenWorkloadKind;
    projectId?: string | null;
    output: string;
    provider: AIProviderId;
    model: string;
    routingMode: RoutingMode;
    complexityTier: TaskComplexityTier;
    originalActualUsage?: TokenUsage;
    outputTruncated?: boolean;
  }): boolean;
  invalidateOwnerCache(
    ownerId: string,
    options?: {
      projectId?: string | null;
      workload?: TokenWorkloadKind;
      cacheKey?: string;
      reason?: string;
    },
  ): number;
  recordTelemetry(input: RecordTelemetryInput): void;
  getTelemetrySnapshot(ownerId: string): TokenEngineTelemetrySnapshot;
}

const TIME_SENSITIVE_PATTERNS: RegExp[] = [
  /\b(today|tonight|yesterday|tomorrow|right now|at the moment|currently|this week|this month|this year)\b/i,
  /\b(latest|breaking|recent news|headlines|trending|live score|standings|live status|uptime)\b/i,
  /\b(current time|what time is it|what(?:'s| is) the date|weather|forecast)\b/i,
  /\b(stock price|share price|crypto price|bitcoin price|exchange rate|usd to inr|market price)\b/i,
  /\b(as of now|right this second|real-?time)\b/i,
];

const ESSENTIAL_INSTRUCTION_PATTERNS: RegExp[] = [
  /```/,
  /\$\$|\$[^$\n]{1,120}\$|\\(frac|sum|int|sqrt|alpha|beta|matrix|begin)\b/,
  /\b(must|never|always|do not|don't|requirement|constraint|rule|strictly|remember|keep in mind|format as|output as|respond in|use only|depends on|dependency|schema|interface|endpoint|contract)\b/i,
];

const PURE_ACK_PATTERN =
  /^(ok|okay|k|thanks|thank you|thx|got it|cool|great|nice|sure|sounds good|yep|yes|alright|noted)[.!?\s]*$/i;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'have',
  'what',
  'how',
  'why',
  'when',
  'where',
  'who',
  'can',
  'you',
  'your',
  'about',
  'into',
  'are',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'please',
  'just',
  'like',
  'also',
  'make',
  'more',
  'some',
  'very',
  'need',
  'want',
]);

function extractKeywords(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? [];
  const keywords = new Set<string>();
  for (const w of matches) {
    if (!STOP_WORDS.has(w)) {
      keywords.add(w);
    }
  }
  return keywords;
}

function lexicalOverlapScore(queryKeywords: Set<string>, candidateText: string): number {
  if (queryKeywords.size === 0) return 0;
  const candidateWords = extractKeywords(candidateText);
  if (candidateWords.size === 0) return 0;
  let hits = 0;
  for (const w of queryKeywords) {
    if (candidateWords.has(w)) hits += 1;
  }
  return hits / Math.min(queryKeywords.size, 10);
}

/**
 * Gentle whitespace cleanup outside fenced code blocks (never alters code indentation or math).
 */
function normalizeWhitespaceOutsideCode(text: string): string {
  if (!text.includes('\n\n\n')) return text;
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts
    .map((segment) => {
      if (segment.startsWith('```')) return segment;
      return segment.replace(/\n{3,}/g, '\n\n');
    })
    .join('');
}

export function isTimeSensitivePrompt(prompt: string): boolean {
  const cleaned = prompt.trim();
  if (!cleaned) return false;
  return TIME_SENSITIVE_PATTERNS.some((pattern) => pattern.test(cleaned));
}

export function hasEssentialRetentionSignals(text: string): boolean {
  return ESSENTIAL_INSTRUCTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Deterministic task complexity classifier & adaptive output/context budget selector.
 * Zero extra AI calls. Preserves generous budgets whenever complexity is uncertain.
 */
export function classifyComplexityAndBudget(params: {
  workload: TokenWorkloadKind;
  message: string;
  history?: AIChatHistoryTurn[];
  personality?: PersonalitySettings;
  stepComplexity?: 'low' | 'medium' | 'high';
}): TokenBudgetDecision {
  const msg = params.message.trim();
  const len = msg.length;
  const safeHistory = Array.isArray(params.history) ? params.history : [];
  const historyChars = safeHistory.reduce((sum, t) => sum + t.content.length, 0);

  const hasCode =
    /```|\b(typescript|javascript|python|rust|fastapi|sql|react|function|refactor|debug|algorithm|regex|dockerfile|bash|endpoint|api|component|schema|test)\b/i.test(
      msg,
    );
  const hasMath =
    /\$\$|\$[^$\n]+\$|\\(frac|sum|int|sqrt|matrix)\b|\b(equation|integral|derivative|theorem|proof|probability|calculus|algebra|solve for|matrix)\b/i.test(
      msg,
    );
  const hasDeepReasoning =
    /\b(architect|architecture|trade-?offs?|compare|comprehensive|in-?depth|step-by-step|security review|audit|analyze|strategy|roadmap|migration|design doc|specification|implement)\b/i.test(
      msg,
    );
  const hasMultiPart =
    (msg.match(/\n\s*[-*\d]+[.)]\s+/g)?.length ?? 0) >= 3 || (msg.match(/\?/g)?.length ?? 0) >= 3;

  let tier: TaskComplexityTier = 'standard';

  if (params.workload === 'plan_generation') {
    tier = len > 450 || hasDeepReasoning ? 'complex' : 'standard';
  } else if (params.workload === 'specialist_step') {
    if (params.stepComplexity === 'high' || hasDeepReasoning || hasCode || hasMath) {
      tier = 'complex';
    } else if (params.stepComplexity === 'low' && len < 300) {
      tier = 'simple';
    } else {
      tier = 'standard';
    }
  } else if (historyChars > 18_000 || len > 1_400 || (hasCode && hasDeepReasoning) || (hasDeepReasoning && hasMultiPart)) {
    tier = 'deep';
  } else if (hasCode || hasMath || hasDeepReasoning || hasMultiPart || len > 380) {
    tier = 'complex';
  } else if (len <= 48 && safeHistory.length <= 2 && !msg.includes('\n')) {
    tier = 'trivial';
  } else if (len <= 170 && !msg.includes('\n')) {
    tier = 'simple';
  } else {
    tier = 'standard';
  }

  // Base budgets per complexity tier (conservative floors so valid answers never clip awkwardly)
  const baseMap: Record<TaskComplexityTier, Omit<TokenBudgetDecision, 'complexityTier'>> = {
    trivial: {
      maxOutputTokens: 320,
      minVerbatimRecentTurns: 4,
      maxHistoryTurns: 10,
      maxHistoryChars: 6_000,
      maxMemoryItems: 4,
      maxMemoryChars: 800,
      preferFastModel: true,
      preferReasoningModel: false,
      responseBudgetHint: 'Reply directly and concisely.',
    },
    simple: {
      maxOutputTokens: 768,
      minVerbatimRecentTurns: 4,
      maxHistoryTurns: 12,
      maxHistoryChars: 9_000,
      maxMemoryItems: 5,
      maxMemoryChars: 1_000,
      preferFastModel: true,
      preferReasoningModel: false,
      responseBudgetHint: 'Keep the answer crisp and focused without filler.',
    },
    standard: {
      maxOutputTokens: 1_536,
      minVerbatimRecentTurns: 6,
      maxHistoryTurns: 16,
      maxHistoryChars: 14_000,
      maxMemoryItems: 6,
      maxMemoryChars: 1_200,
      preferFastModel: false,
      preferReasoningModel: false,
      responseBudgetHint: 'Be clear, structured, and appropriately thorough.',
    },
    complex: {
      maxOutputTokens: 2_800,
      minVerbatimRecentTurns: 8,
      maxHistoryTurns: 20,
      maxHistoryChars: 22_000,
      maxMemoryItems: 6,
      maxMemoryChars: 1_200,
      preferFastModel: false,
      preferReasoningModel: true,
      responseBudgetHint: 'Preserve technical accuracy, code, math, and key dependencies.',
    },
    deep: {
      maxOutputTokens: 4_096,
      minVerbatimRecentTurns: 8,
      maxHistoryTurns: 20,
      maxHistoryChars: 28_000,
      maxMemoryItems: 6,
      maxMemoryChars: 1_200,
      preferFastModel: false,
      preferReasoningModel: true,
      responseBudgetHint: 'Provide complete, well-structured depth without repetition.',
    },
  };

  const base = { ...baseMap[tier] };
  const lengthPref = params.personality?.responseLength;
  if (lengthPref === 'short') {
    base.maxOutputTokens = Math.max(256, Math.round(base.maxOutputTokens * 0.65));
  } else if (lengthPref === 'detailed') {
    base.maxOutputTokens = Math.min(4_096, Math.round(base.maxOutputTokens * 1.35));
  }

  return {
    complexityTier: tier,
    ...base,
  };
}

/**
 * Conservative, deterministic history filter & safe whitespace normalizer.
 * Mandatory rule: preserve essential historical context, explicit instructions, code, math,
 * and dependencies. When uncertain, RETAIN context rather than aggressively trimming.
 */
export function optimizeHistoryConservatively(
  message: string,
  history: AIChatHistoryTurn[] | undefined,
  budget: TokenBudgetDecision,
): {
  optimizedHistory: AIChatHistoryTurn[];
  originalChars: number;
  optimizedChars: number;
  droppedTurns: number;
} {
  const safeHistory = Array.isArray(history) ? history : [];
  const originalChars = safeHistory.reduce((sum, t) => sum + t.content.length, 0);
  if (safeHistory.length === 0) {
    return { optimizedHistory: [], originalChars: 0, optimizedChars: 0, droppedTurns: 0 };
  }

  const normalized = safeHistory.map((turn) => ({
    role: turn.role,
    content: normalizeWhitespaceOutsideCode(turn.content),
  }));

  // Fast path: if already within both turn and character budgets, keep everything intact (only collapse pure duplicate consecutive acks if > budget)
  const normalizedChars = normalized.reduce((sum, t) => sum + t.content.length, 0);
  if (normalized.length <= budget.maxHistoryTurns && normalizedChars <= budget.maxHistoryChars) {
    return {
      optimizedHistory: normalized,
      originalChars,
      optimizedChars: normalizedChars,
      droppedTurns: 0,
    };
  }

  const queryKeywords = extractKeywords(message);
  const recentStartIdx = Math.max(0, normalized.length - budget.minVerbatimRecentTurns);

  // Score older turns; mark essential turns (code, math, explicit instructions, short context) as protected
  const annotated = normalized.map((turn, idx) => {
    const isRecent = idx >= recentStartIdx;
    const isEssential = isRecent || hasEssentialRetentionSignals(turn.content);
    const isPureAck = !isRecent && PURE_ACK_PATTERN.test(turn.content.trim());
    const overlap = isRecent ? 1 : lexicalOverlapScore(queryKeywords, turn.content);
    const isUncertainShort = !isPureAck && turn.content.length <= 280;
    return {
      idx,
      turn,
      isRecent,
      isEssential,
      isPureAck,
      overlap,
      isUncertainShort,
      keep: true,
    };
  });

  // Step 1: Drop only pure older acknowledgments ("ok", "thanks") first
  let currentChars = normalizedChars;
  let keptCount = annotated.length;
  for (const item of annotated) {
    if (keptCount <= budget.maxHistoryTurns && currentChars <= budget.maxHistoryChars) break;
    if (item.isPureAck) {
      item.keep = false;
      currentChars -= item.turn.content.length;
      keptCount -= 1;
    }
  }

  // Step 2: If still over budget, drop only OLDEST, LOW-OVERLAP, NON-ESSENTIAL, LONG turns (>280 chars)
  // Notice: uncertain short turns & essential turns (code/math/instructions) are retained unless still over hard budget
  const droppableLong = annotated
    .filter((a) => a.keep && !a.isRecent && !a.isEssential && !a.isUncertainShort)
    .sort((a, b) => {
      if (a.overlap !== b.overlap) return a.overlap - b.overlap;
      return a.idx - b.idx; // oldest first
    });

  for (const item of droppableLong) {
    if (keptCount <= budget.maxHistoryTurns && currentChars <= budget.maxHistoryChars) break;
    // Never drop if overlap is reasonably high (>= 0.25) unless severely over char ceiling
    if (item.overlap >= 0.25 && currentChars <= budget.maxHistoryChars * 1.15) continue;
    item.keep = false;
    currentChars -= item.turn.content.length;
    keptCount -= 1;
  }

  // Step 3: If still exceeding hard turn/char ceiling, gently drop oldest non-recent, non-essential turns
  if (keptCount > budget.maxHistoryTurns || currentChars > budget.maxHistoryChars) {
    const droppableRemaining = annotated
      .filter((a) => a.keep && !a.isRecent && !a.isEssential)
      .sort((a, b) => a.overlap - b.overlap || a.idx - b.idx);
    for (const item of droppableRemaining) {
      if (keptCount <= budget.maxHistoryTurns && currentChars <= budget.maxHistoryChars) break;
      item.keep = false;
      currentChars -= item.turn.content.length;
      keptCount -= 1;
    }
  }

  const optimizedHistory = annotated.filter((a) => a.keep).map((a) => a.turn);
  const optimizedChars = optimizedHistory.reduce((sum, t) => sum + t.content.length, 0);
  return {
    optimizedHistory,
    originalChars,
    optimizedChars,
    droppedTurns: safeHistory.length - optimizedHistory.length,
  };
}

/**
 * Conservative, deterministic memory context filter.
 * Always skips memory on private chats. Unconditionally retains instructions, decisions, and
 * project-scoped items; deduplicates exact duplicates; trims only low-relevance overflow.
 */
export function optimizeMemoryConservatively(
  message: string,
  memoryContext: MemoryContextSlice[] | undefined,
  budget: TokenBudgetDecision,
  isPrivate?: boolean,
): {
  optimizedMemory: MemoryContextSlice[];
  originalChars: number;
  optimizedChars: number;
  droppedItems: number;
} {
  if (isPrivate || !Array.isArray(memoryContext) || memoryContext.length === 0) {
    return { optimizedMemory: [], originalChars: 0, optimizedChars: 0, droppedItems: 0 };
  }

  const originalChars = memoryContext.reduce((sum, m) => sum + m.content.length, 0);

  // Deduplicate exact normalized content while preserving highest-priority scope/category
  const seen = new Set<string>();
  const deduped: MemoryContextSlice[] = [];
  for (const item of memoryContext) {
    const norm = item.content.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push({ ...item, content: item.content.trim() });
  }

  const dedupedChars = deduped.reduce((sum, m) => sum + m.content.length, 0);
  if (deduped.length <= budget.maxMemoryItems && dedupedChars <= budget.maxMemoryChars) {
    return {
      optimizedMemory: deduped,
      originalChars,
      optimizedChars: dedupedChars,
      droppedItems: memoryContext.length - deduped.length,
    };
  }

  const queryKeywords = extractKeywords(message);
  const ranked = deduped.map((item, idx) => {
    const essential =
      item.category === 'instruction' ||
      item.category === 'decision' ||
      item.scope === 'project' ||
      hasEssentialRetentionSignals(item.content);
    const score = (essential ? 10 : 0) + lexicalOverlapScore(queryKeywords, item.content) * 5;
    return { item, idx, score };
  });

  ranked.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const selected: MemoryContextSlice[] = [];
  let charSum = 0;
  for (const entry of ranked) {
    if (selected.length >= budget.maxMemoryItems) break;
    if (charSum + entry.item.content.length > budget.maxMemoryChars && selected.length > 0) {
      continue;
    }
    selected.push(entry.item);
    charSum += entry.item.content.length;
  }

  return {
    optimizedMemory: selected,
    originalChars,
    optimizedChars: charSum,
    droppedItems: memoryContext.length - selected.length,
  };
}

function createEmptyBucket(): TokenTelemetryBucket {
  return {
    requests: 0,
    requestsWithActualUsage: 0,
    requestsWithUnknownUsage: 0,
    actualPromptTokens: 0,
    actualCompletionTokens: 0,
    actualTotalTokens: 0,
    reusedRequests: 0,
    historicalBaselineTokensAvoided: 0,
    reusedWithUnknownBaseline: 0,
    estimatedContextCharsTrimmed: 0,
    estimatedContextTokensTrimmed: 0,
  };
}

function applyRecordToBucket(bucket: TokenTelemetryBucket, input: RecordTelemetryInput): void {
  bucket.requests += 1;
  bucket.estimatedContextCharsTrimmed += Math.max(0, input.estimatedContextCharsTrimmed);
  bucket.estimatedContextTokensTrimmed += Math.round(Math.max(0, input.estimatedContextCharsTrimmed) / 4);

  if (input.reused) {
    bucket.reusedRequests += 1;
    if (
      input.historicalBaselineKnown &&
      typeof input.historicalBaselineTokensAvoided === 'number' &&
      input.historicalBaselineTokensAvoided > 0
    ) {
      bucket.historicalBaselineTokensAvoided += input.historicalBaselineTokensAvoided;
    } else {
      bucket.reusedWithUnknownBaseline += 1;
    }
    // Reused hits consume 0 live provider tokens (do not inflate actual provider usage or unknown count)
    return;
  }

  const isActual =
    input.usage &&
    input.usage.source === 'actual' &&
    (typeof input.usage.totalTokens === 'number' ||
      typeof input.usage.promptTokens === 'number' ||
      typeof input.usage.completionTokens === 'number');

  if (isActual && input.usage) {
    const prompt = Math.max(0, input.usage.promptTokens ?? 0);
    const completion = Math.max(0, input.usage.completionTokens ?? 0);
    const total = Math.max(0, input.usage.totalTokens ?? prompt + completion);
    bucket.requestsWithActualUsage += 1;
    bucket.actualPromptTokens += prompt;
    bucket.actualCompletionTokens += completion;
    bucket.actualTotalTokens += total;
  } else {
    bucket.requestsWithUnknownUsage += 1;
  }
}

interface OwnerTelemetryState {
  sessionStartedAt: string;
  totals: TokenTelemetryBucket & {
    chatCacheHits: number;
    specialistStepReuses: number;
    cacheBypassedPrivateOrSensitive: number;
    cacheBypassedTimeSensitive: number;
  };
  byProvider: Map<AIProviderId, TokenTelemetryBucket>;
  bySpecialist: Map<AgentId, TokenTelemetryBucket>;
  byConversation: Map<string, { lastSeenAt: string; bucket: TokenTelemetryBucket }>;
  recentRequests: TokenTelemetryRequestEntry[];
  lastInvalidatedAt: string | null;
  lastInvalidationReason: string | null;
}

export class BloomTokenEngine implements TokenOptimizationPipeline {
  readonly alwaysActive = TOKEN_ENGINE_ALWAYS_ACTIVE;

  private readonly cache = new Map<string, CachedResponseEntry>();
  private cacheApproxBytes = 0;
  private readonly telemetryByOwner = new Map<string, OwnerTelemetryState>();
  private readonly providerRecentRequests = new Map<AIProviderId, number[]>();
  private readonly providerRecentQuotaHits = new Map<AIProviderId, number>();

  private getOrCreateOwnerTelemetry(ownerId: string): OwnerTelemetryState {
    let state = this.telemetryByOwner.get(ownerId);
    if (!state) {
      state = {
        sessionStartedAt: new Date().toISOString(),
        totals: {
          ...createEmptyBucket(),
          chatCacheHits: 0,
          specialistStepReuses: 0,
          cacheBypassedPrivateOrSensitive: 0,
          cacheBypassedTimeSensitive: 0,
        },
        byProvider: new Map(),
        bySpecialist: new Map(),
        byConversation: new Map(),
        recentRequests: [],
        lastInvalidatedAt: null,
        lastInvalidationReason: null,
      };
      this.telemetryByOwner.set(ownerId, state);
    }
    return state;
  }

  optimizeContext(input: ContextOptimizationInput): ContextOptimizationResult {
    const budget = classifyComplexityAndBudget({
      workload: input.workload,
      message: input.message,
      history: input.history,
      personality: input.personality,
      stepComplexity: input.stepComplexity,
    });

    const hist = optimizeHistoryConservatively(input.message, input.history, budget);
    const mem = optimizeMemoryConservatively(
      input.message,
      input.memoryContext,
      budget,
      input.isPrivate,
    );

    const estimatedContextCharsTrimmed =
      Math.max(0, hist.originalChars - hist.optimizedChars) +
      Math.max(0, mem.originalChars - mem.optimizedChars);

    return {
      budget,
      optimizedHistory: hist.optimizedHistory,
      optimizedMemory: mem.optimizedMemory,
      originalHistoryChars: hist.originalChars,
      optimizedHistoryChars: hist.optimizedChars,
      originalMemoryChars: mem.originalChars,
      optimizedMemoryChars: mem.optimizedChars,
      estimatedContextCharsTrimmed,
      estimatedContextTokensTrimmed: Math.round(estimatedContextCharsTrimmed / 4),
      droppedHistoryTurns: hist.droppedTurns,
      droppedMemoryItems: mem.droppedItems,
    };
  }

  checkCacheEligibility(input: CacheEligibilityInput): CacheEligibilityResult {
    if (input.bypassCache) {
      return { eligible: false, reason: 'bypass_requested' };
    }
    if (input.isPrivate || input.blockCommunityOrSensitive) {
      return { eligible: false, reason: 'private_or_sensitive' };
    }
    if (input.hasAttachments) {
      return { eligible: false, reason: 'has_attachments' };
    }
    if (isTimeSensitivePrompt(input.prompt)) {
      return { eligible: false, reason: 'time_sensitive' };
    }
    return { eligible: true };
  }

  noteCacheBypass(ownerId: string, reason: CacheEligibilityResult['reason']): void {
    const state = this.getOrCreateOwnerTelemetry(ownerId);
    if (reason === 'private_or_sensitive' || reason === 'has_attachments') {
      state.totals.cacheBypassedPrivateOrSensitive += 1;
    } else if (reason === 'time_sensitive') {
      state.totals.cacheBypassedTimeSensitive += 1;
    }
  }

  /**
   * Cryptographically bind cache identity to owner, workload, project, privacy mode,
   * routing mode, effective model/config, personality, project instructions, memory context,
   * history turns, specialist upstream outputs, and normalized prompt.
   */
  buildCacheKey(input: CacheIdentityInput): string {
    const normalizedPrompt = input.prompt.trim().replace(/[ \t]+/g, ' ');
    const personalitySig = input.personality
      ? [
          input.personality.assistantName || 'Bloom',
          input.personality.stylePreset || 'friendly',
          input.personality.responseLength || 'balanced',
          input.personality.language || 'auto',
          (input.personality.customInstructions || '').trim(),
        ].join('\u001f')
      : 'default_personality';

    const projectSig = input.projectContext
      ? [
          input.projectContext.projectId,
          input.projectContext.name || '',
          (input.projectContext.instructions || '').trim(),
        ].join('\u001f')
      : 'no_project';

    const memorySig = Array.isArray(input.memoryContext) && input.memoryContext.length > 0
      ? input.memoryContext
          .map((m) => `${m.scope}:${m.category}:${m.content.trim()}`)
          .sort()
          .join('\u001e')
      : 'no_memory';

    const historySig = Array.isArray(input.history) && input.history.length > 0
      ? input.history.map((h) => `${h.role}:${h.content.trim()}`).join('\u001e')
      : 'no_history';

    const specialistSig = input.specialistMeta
      ? [
          input.specialistMeta.agentId,
          input.specialistMeta.stepTitle.trim(),
          input.specialistMeta.stepDescription.trim(),
          input.specialistMeta.expectedOutput.trim(),
          input.specialistMeta.upstreamDigest,
        ].join('\u001f')
      : 'no_specialist';

    const payload = [
      'v1',
      input.ownerId,
      input.workload,
      input.projectId || '__global__',
      input.privacyMode,
      input.routingMode,
      input.effectiveModelConfigFingerprint,
      personalitySig,
      projectSig,
      memorySig,
      historySig,
      specialistSig,
      normalizedPrompt,
    ].join('\n\u0000\n');

    return crypto.createHash('sha256').update(payload).digest('hex');
  }

  private pruneExpiredCache(now = Date.now()): void {
    for (const [key, entry] of this.cache.entries()) {
      if (now >= entry.expiresAtMs) {
        this.cache.delete(key);
        this.cacheApproxBytes = Math.max(0, this.cacheApproxBytes - entry.approxBytes);
      }
    }
  }

  private enforceCacheBounds(): void {
    while (this.cache.size > MAX_CACHE_ENTRIES || this.cacheApproxBytes > MAX_CACHE_BYTES) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.cacheApproxBytes = Math.max(0, this.cacheApproxBytes - oldest.approxBytes);
      }
    }
  }

  lookupCache(ownerId: string, key: string): CachedResponseEntry | null {
    const now = Date.now();
    this.pruneExpiredCache(now);
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.ownerId !== ownerId) return null;
    if (now >= entry.expiresAtMs) {
      this.cache.delete(key);
      this.cacheApproxBytes = Math.max(0, this.cacheApproxBytes - entry.approxBytes);
      return null;
    }
    // Refresh LRU recency
    this.cache.delete(key);
    entry.hitCount += 1;
    this.cache.set(key, entry);
    return { ...entry };
  }

  storeCache(entry: {
    key: string;
    ownerId: string;
    workload: TokenWorkloadKind;
    projectId?: string | null;
    output: string;
    provider: AIProviderId;
    model: string;
    routingMode: RoutingMode;
    complexityTier: TaskComplexityTier;
    originalActualUsage?: TokenUsage;
    outputTruncated?: boolean;
  }): boolean {
    const trimmed = entry.output.trim();
    // Never cache empty, truncated, or oversized outputs
    if (!trimmed || entry.outputTruncated) return false;
    const approxBytes = Buffer.byteLength(trimmed, 'utf8') + 256;
    if (approxBytes > 64_000) return false;

    const now = Date.now();
    this.pruneExpiredCache(now);

    const existing = this.cache.get(entry.key);
    if (existing) {
      this.cacheApproxBytes = Math.max(0, this.cacheApproxBytes - existing.approxBytes);
      this.cache.delete(entry.key);
    }

    const ttlMs = entry.workload === 'specialist_step' ? SPECIALIST_CACHE_TTL_MS : CHAT_CACHE_TTL_MS;
    const actualUsage =
      entry.originalActualUsage && entry.originalActualUsage.source === 'actual'
        ? { ...entry.originalActualUsage }
        : undefined;

    const record: CachedResponseEntry = {
      key: entry.key,
      ownerId: entry.ownerId,
      workload: entry.workload,
      projectId: entry.projectId ?? null,
      output: trimmed,
      provider: entry.provider,
      model: entry.model,
      routingMode: entry.routingMode,
      complexityTier: entry.complexityTier,
      originalActualUsage: actualUsage,
      createdAtMs: now,
      expiresAtMs: now + ttlMs,
      hitCount: 0,
      approxBytes,
    };

    this.cache.set(entry.key, record);
    this.cacheApproxBytes += approxBytes;
    this.enforceCacheBounds();
    return true;
  }

  invalidateOwnerCache(
    ownerId: string,
    options?: {
      projectId?: string | null;
      workload?: TokenWorkloadKind;
      cacheKey?: string;
      reason?: string;
    },
  ): number {
    let removed = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (entry.ownerId !== ownerId) continue;
      if (options?.cacheKey && entry.key !== options.cacheKey) continue;
      if (options?.workload && entry.workload !== options.workload) continue;
      if (options?.projectId !== undefined && entry.projectId !== options.projectId) continue;

      this.cache.delete(key);
      this.cacheApproxBytes = Math.max(0, this.cacheApproxBytes - entry.approxBytes);
      removed += 1;
    }

    const state = this.getOrCreateOwnerTelemetry(ownerId);
    state.lastInvalidatedAt = new Date().toISOString();
    state.lastInvalidationReason = (options?.reason || 'manual_clear').slice(0, 80);
    return removed;
  }

  /**
   * Track live provider request velocity & recent quota pressure for quota-aware Auto routing.
   */
  noteProviderDispatch(provider: AIProviderId): void {
    const now = Date.now();
    const list = (this.providerRecentRequests.get(provider) ?? []).filter(
      (ts) => now - ts < QUOTA_PRESSURE_WINDOW_MS,
    );
    list.push(now);
    this.providerRecentRequests.set(provider, list);
  }

  noteProviderQuotaExhausted(provider: AIProviderId): void {
    this.providerRecentQuotaHits.set(provider, Date.now());
  }

  /**
   * Returns a deterministic quota-pressure penalty (0..25) for Auto mode ranking.
   * Never overrides Manual mode and never introduces paid fallback.
   */
  getProviderQuotaPressurePenalty(provider: AIProviderId, now = Date.now()): number {
    const recentCount = (this.providerRecentRequests.get(provider) ?? []).filter(
      (ts) => now - ts < QUOTA_PRESSURE_WINDOW_MS,
    ).length;
    let penalty = 0;
    if (recentCount >= 12) penalty += 15;
    else if (recentCount >= 6) penalty += 8;
    else if (recentCount >= 3) penalty += 3;

    const lastQuota = this.providerRecentQuotaHits.get(provider);
    if (lastQuota && now - lastQuota < 5 * 60_000) {
      penalty += 10;
    }
    return penalty;
  }

  recordTelemetry(input: RecordTelemetryInput): void {
    const state = this.getOrCreateOwnerTelemetry(input.ownerId);
    applyRecordToBucket(state.totals, input);

    if (input.reused) {
      if (input.workload === 'specialist_step') {
        state.totals.specialistStepReuses += 1;
      } else {
        state.totals.chatCacheHits += 1;
      }
    }

    let provBucket = state.byProvider.get(input.provider);
    if (!provBucket) {
      provBucket = createEmptyBucket();
      state.byProvider.set(input.provider, provBucket);
    }
    applyRecordToBucket(provBucket, input);

    if (input.agentId) {
      let agentBucket = state.bySpecialist.get(input.agentId);
      if (!agentBucket) {
        agentBucket = createEmptyBucket();
        state.bySpecialist.set(input.agentId, agentBucket);
      }
      applyRecordToBucket(agentBucket, input);
    }

    if (input.conversationId) {
      const safeConvId = input.conversationId.trim().slice(0, 80);
      if (safeConvId) {
        let convEntry = state.byConversation.get(safeConvId);
        if (!convEntry) {
          convEntry = { lastSeenAt: new Date().toISOString(), bucket: createEmptyBucket() };
        } else {
          // Refresh insertion order for bounded LRU
          state.byConversation.delete(safeConvId);
        }
        convEntry.lastSeenAt = new Date().toISOString();
        applyRecordToBucket(convEntry.bucket, input);
        state.byConversation.set(safeConvId, convEntry);

        while (state.byConversation.size > MAX_TRACKED_CONVERSATIONS) {
          const oldestConv = state.byConversation.keys().next().value;
          if (!oldestConv) break;
          state.byConversation.delete(oldestConv);
        }
      }
    }

    const isActual =
      !input.reused &&
      input.usage &&
      input.usage.source === 'actual' &&
      (typeof input.usage.totalTokens === 'number' ||
        typeof input.usage.promptTokens === 'number' ||
        typeof input.usage.completionTokens === 'number');

    const actualTotal = isActual && input.usage
      ? Math.max(
          0,
          input.usage.totalTokens ??
            (input.usage.promptTokens ?? 0) + (input.usage.completionTokens ?? 0),
        )
      : undefined;

    const entry: TokenTelemetryRequestEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      workload: input.workload,
      complexityTier: input.complexityTier,
      provider: input.provider,
      model: input.model,
      routingMode: input.routingMode,
      agentId: input.agentId,
      conversationId: input.conversationId ? input.conversationId.trim().slice(0, 80) : undefined,
      reused: input.reused,
      actualTotalTokens: actualTotal,
      usageSource: isActual ? 'actual' : 'unknown',
      historicalBaselineTokensAvoided:
        input.reused && input.historicalBaselineKnown ? input.historicalBaselineTokensAvoided : undefined,
      estimatedContextCharsTrimmed: Math.max(0, input.estimatedContextCharsTrimmed),
      estimatedContextTokensTrimmed: Math.round(Math.max(0, input.estimatedContextCharsTrimmed) / 4),
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
    };

    state.recentRequests.unshift(entry);
    if (state.recentRequests.length > MAX_RECENT_TELEMETRY_ENTRIES) {
      state.recentRequests.length = MAX_RECENT_TELEMETRY_ENTRIES;
    }
  }

  getTelemetrySnapshot(ownerId: string): TokenEngineTelemetrySnapshot {
    this.pruneExpiredCache();
    const state = this.getOrCreateOwnerTelemetry(ownerId);

    let ownerEntries = 0;
    let ownerBytes = 0;
    for (const entry of this.cache.values()) {
      if (entry.ownerId === ownerId) {
        ownerEntries += 1;
        ownerBytes += entry.approxBytes;
      }
    }

    return {
      alwaysActive: true,
      statsScope: 'session_in_memory',
      statsNotice:
        'Session-only in-memory statistics. Actual provider usage, estimated pre-dispatch context reduction, and historical baseline tokens avoided via reuse are tracked separately; unknown provider usage remains Unknown.',
      sessionStartedAt: state.sessionStartedAt,
      totals: { ...state.totals },
      cache: {
        entries: ownerEntries,
        maxEntries: MAX_CACHE_ENTRIES,
        approxBytes: ownerBytes,
        maxBytes: MAX_CACHE_BYTES,
        chatTtlMs: CHAT_CACHE_TTL_MS,
        specialistTtlMs: SPECIALIST_CACHE_TTL_MS,
        lastInvalidatedAt: state.lastInvalidatedAt,
        lastInvalidationReason: state.lastInvalidationReason,
      },
      byProvider: Array.from(state.byProvider.entries())
        .map(([provider, bucket]) => ({ provider, bucket: { ...bucket } }))
        .sort((a, b) => b.bucket.requests - a.bucket.requests),
      bySpecialist: Array.from(state.bySpecialist.entries())
        .map(([agentId, bucket]) => ({ agentId, bucket: { ...bucket } }))
        .sort((a, b) => b.bucket.requests - a.bucket.requests),
      byConversation: Array.from(state.byConversation.entries())
        .map(([conversationId, val]) => ({
          conversationId,
          lastSeenAt: val.lastSeenAt,
          bucket: { ...val.bucket },
        }))
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)),
      recentRequests: state.recentRequests.map((r) => ({ ...r })),
    };
  }
}

export const tokenEngine = new BloomTokenEngine();
