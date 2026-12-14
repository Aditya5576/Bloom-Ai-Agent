/**
 * Portable Bloom Domain & Interface Contracts
 * Designed for cross-platform reuse across Web PWA, iPhone Safari,
 * Android, Windows Browser, and future Tauri + FastAPI runtime.
 */

export type MascotMood = 'idle' | 'listening' | 'thinking' | 'replying' | 'error';

export type ThemeMode = 'light' | 'dark' | 'system';

export type AccentKey = 'lavender' | 'sage' | 'iris' | 'rose' | 'amber';

export type LayoutDensity = 'standard' | 'compact';

export type WorkspaceView =
  | 'chat'
  | 'agents'
  | 'research'
  | 'desktop'
  | 'projects'
  | 'memory'
  | 'notch_preview'
  | 'voice_preview';

export type MessageRole = 'user' | 'assistant';

export type MessageStatus = 'complete' | 'streaming' | 'cancelled' | 'error';

export type StorageBackendMode = 'isolated_browser_preview' | 'supabase_postgres';

export type AuthMode = 'supabase_jwt' | 'supabase_misconfigured' | 'isolated_owner_gate';

export type AIProviderId =
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'cloudflare_ai'
  | 'ollama'
  | 'ai_horde'
  | 'pollinations'
  | 'nvidia_nim'
  | 'huggingface';

export type PricingTier =
  | 'recurring_free'
  | 'local_free'
  | 'limited_dev_access'
  | 'temporary_credits'
  | 'community_free'
  | 'paid_or_unknown';

export type PrivacyTier = 'local_private' | 'cloud_standard' | 'community_public';

export type RoutingMode = 'auto' | 'manual';

export type PrivacyMode = 'standard' | 'local_only' | 'non_sensitive_community';

export type ModelCapability =
  | 'chat'
  | 'reasoning'
  | 'coding'
  | 'math'
  | 'fast'
  | 'long_context'
  | 'multimedia_text';

export type ProviderHealthStatus =
  | 'connected'
  | 'configured'
  | 'not_configured'
  | 'unavailable'
  | 'quota_exhausted'
  | 'cooldown'
  | 'disabled';

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  source?: 'actual' | 'estimated' | 'unknown';
}

export interface FallbackInfo {
  fromProvider: AIProviderId;
  fromModel: string;
  toProvider: AIProviderId;
  toModel: string;
  reason: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  status: MessageStatus;
  provider?: AIProviderId;
  modelId?: string;
  routingMode?: RoutingMode;
  fallback?: FallbackInfo;
  latencyMs?: number;
  errorCode?: string;
  errorMessage?: string;
  tokenUsage?: TokenUsage;
  clientIdempotencyKey?: string;
  /** M06A Token Engine metadata (honestly separated actual usage vs reuse vs estimated context trim). */
  tokenEngine?: {
    reused: boolean;
    reuseSource?: 'chat_cache' | 'specialist_cache';
    complexityTier?: TaskComplexityTier;
    estimatedContextCharsTrimmed?: number;
    estimatedContextTokensTrimmed?: number;
    historicalBaselineTokensAvoided?: number;
    historicalBaselineKnown?: boolean;
  };
}

export interface AuthorizedModelInfo {
  id: string;
  label: string;
  provider: AIProviderId;
  tier: 'free';
  pricingTier: PricingTier;
  privacyTier: PrivacyTier;
  capabilities: ModelCapability[];
  description: string;
  inputTokenLimit: number;
  outputTokenLimit: number;
  isDefault: boolean;
  verifiedLive?: boolean;
  localRecommended?: boolean;
}

export interface ProviderUsageSnapshot {
  requestCount: number;
  actualPromptTokens: number;
  actualCompletionTokens: number;
  actualTotalTokens: number;
  quotaStatus: 'unknown' | 'exhausted' | 'within_known_limit';
  quotaNote: string;
}

export interface ProviderStatusSummary {
  id: AIProviderId;
  name: string;
  shortLabel: string;
  pricingTier: PricingTier;
  pricingNote: string;
  privacyTier: PrivacyTier;
  privacyNote: string;
  configured: boolean;
  enabled: boolean;
  authorizedForFallback: boolean;
  requiresCommunityOptIn: boolean;
  status: ProviderHealthStatus;
  statusDetail: string;
  cooldownUntil: string | null;
  avgLatencyMs: number | null;
  consecutiveFailures: number;
  requiredEnvVars: string[];
  setupInstructions: string;
  models: AuthorizedModelInfo[];
  discoveredLocalModels?: string[];
  recommendedLocalModels?: string[];
  usage: ProviderUsageSnapshot;
  verifiedLive: boolean;
}

export interface RoutingActivityEntry {
  id: string;
  timestamp: string;
  routingMode: RoutingMode;
  privacyMode: PrivacyMode;
  taskProfile: string;
  selectedProvider: AIProviderId;
  selectedModel: string;
  outcome: 'success' | 'fallback_success' | 'failed' | 'cancelled' | 'blocked';
  latencyMs: number | null;
  fallbackFrom?: string;
  reason: string;
}

export interface GatewayConfigState {
  routingMode: RoutingMode;
  privacyMode: PrivacyMode;
  allowCommunityNonSensitive: boolean;
  enabledProviders: Record<AIProviderId, boolean>;
  authorizedFallbackProviders: Record<AIProviderId, boolean>;
}

export interface ProvidersDashboardResponse {
  config: GatewayConfigState;
  providers: ProviderStatusSummary[];
  authorizedModels?: AuthorizedModelInfo[];
  activity: RoutingActivityEntry[];
}

export interface ProviderTestResult {
  provider: AIProviderId;
  ok: boolean;
  status: ProviderHealthStatus;
  latencyMs: number | null;
  message: string;
  discoveredModels?: string[];
  verifiedLive: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  isSyntheticDevData?: boolean;
  /** Optional project workspace ownership (null/undefined = General conversation). */
  projectId?: string | null;
  /** Private chats never retrieve or create persistent memories and block community providers. */
  isPrivate?: boolean;
  messages: ChatMessage[];
}

/* ---------------------------------------------------------------------------
   M07 — Intelligent Memory Foundation (Isolated Synthetic Preview Storage)
   --------------------------------------------------------------------------- */

export type MemoryCategory =
  | 'preference'
  | 'fact'
  | 'goal'
  | 'instruction'
  | 'decision'
  | 'summary';

export type MemoryScope = 'global' | 'project';

export interface MemoryItem {
  id: string;
  scope: MemoryScope;
  projectId?: string | null;
  category: MemoryCategory;
  content: string;
  normalizedKey: string;
  source: 'explicit' | 'auto_extracted' | 'imported';
  sourceConversationId?: string | null;
  sourceConversationTitle?: string | null;
  conflictWithIds?: string[];
  createdAt: string;
  updatedAt: string;
  isSyntheticPreviewData?: boolean;
}

export interface MemorySettings {
  enabled: boolean;
  autoExtract: boolean;
  maxRetrievedItems: number;
}

export interface MemoryContextSlice {
  category: MemoryCategory;
  scope: MemoryScope;
  content: string;
}

export interface MemoryRetrievalResult {
  items: MemoryItem[];
  contextSlices: MemoryContextSlice[];
  totalChars: number;
  retrievalMode: 'local_lexical_recency';
  semanticEmbeddingsStatus: 'pending';
  skippedReason?: string;
}

export interface MemoryExportBundle {
  schemaVersion: 1;
  storageNotice: 'synthetic_browser_preview_only';
  exportedAt: string;
  memories: MemoryItem[];
}

/* ---------------------------------------------------------------------------
   M08 — Personality, Instructions & Project Workspaces
   --------------------------------------------------------------------------- */

export type CommunicationStyle = 'friendly' | 'professional' | 'direct' | 'concise';

export type ResponseLength = 'short' | 'balanced' | 'detailed';

export type LanguagePreference = 'auto' | 'en' | 'hi' | 'mr' | 'hinglish';

export interface PersonalitySettings {
  assistantName: string;
  stylePreset: CommunicationStyle;
  responseLength: ResponseLength;
  language: LanguagePreference;
  customInstructions: string;
}

export type ProjectTaskStatus = 'todo' | 'in_progress' | 'done';

export interface ProjectTask {
  id: string;
  title: string;
  status: ProjectTaskStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNote {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  description: string;
  customInstructions: string;
  archived: boolean;
  notes: ProjectNote[];
  tasks: ProjectTask[];
  createdAt: string;
  updatedAt: string;
  isSyntheticPreviewData?: boolean;
}

/* ---------------------------------------------------------------------------
   M09.1–M09.3 — Agent Foundation, Task Planning & Bounded Delegated Execution
   Non-privileged text/analysis execution only; privileged tools gated on M10.
   --------------------------------------------------------------------------- */

export type AgentId =
  | 'research'
  | 'planning'
  | 'software_dev'
  | 'qa_testing'
  | 'documentation'
  | 'productivity'
  | 'data_analysis'
  | 'security_review';

export type AgentStatus = 'ready' | 'disabled';

export interface AgentDefinition {
  id: AgentId;
  name: string;
  shortLabel: string;
  role: string;
  capabilities: string[];
  restrictions: string[];
  status: AgentStatus;
  executionMode: 'planning_only' | 'bounded_delegated';
  compatibleCapabilities: ModelCapability[];
  minContextTokens: number;
  requiresStandardPrivacy: boolean;
}

export type TaskPlanStepStatus =
  | 'planned'
  | 'edited'
  | 'cancelled'
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'blocked';

export interface TaskStepExecutionResult {
  output: string;
  outputTruncated?: boolean;
  provider?: AIProviderId;
  model?: string;
  latencyMs?: number;
  tokenUsage?: TokenUsage;
  errorCode?: string;
  errorMessage?: string;
  upstreamStepIds?: string[];
  startedAt?: string;
  completedAt?: string;
  /** M06A: True when output was safely reused from a verified non-private completed step. */
  reused?: boolean;
  cacheKey?: string;
  complexityTier?: TaskComplexityTier;
  historicalBaselineTokensAvoided?: number;
  historicalBaselineKnown?: boolean;
  estimatedContextCharsTrimmed?: number;
  /** M09.5: 1-based execution attempt number for this step (1 = initial, 2+ = bounded retry). */
  attempt?: number;
}

export interface TaskPlanStep {
  id: string;
  order: number;
  title: string;
  description: string;
  agentId: AgentId;
  dependsOn: string[];
  expectedOutput: string;
  complexity: 'low' | 'medium' | 'high';
  status: TaskPlanStepStatus;
  retryCount?: number;
  execution?: TaskStepExecutionResult;
}

export type TaskPlanStatus =
  | 'ready_for_review'
  | 'reviewed'
  | 'executing'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export type TaskPlanStopReason =
  | 'completed'
  | 'paused_by_owner'
  | 'cancelled_by_owner'
  | 'quota_exhausted'
  | 'token_budget_exceeded'
  | 'deadline_exceeded'
  | 'step_failed'
  | 'retry_limit_reached'
  | 'session_locked'
  | 'auth_failed'
  | 'stream_disconnected'
  | 'ephemeral_state_lost'
  | 'emergency_stop';

export interface TaskPlanExecutionSummary {
  completedSteps: number;
  failedSteps: number;
  cancelledSteps: number;
  blockedSteps: number;
  pausedSteps?: number;
  reusedSteps?: number;
  totalSteps: number;
  totalLatencyMs: number;
  actualTotalTokens?: number;
  historicalBaselineTokensAvoided?: number;
  estimatedContextCharsTrimmed?: number;
  tokenUsageSource: 'actual' | 'partial' | 'unknown';
  tokenOptimizationApplied: true;
  startedAt: string;
  completedAt?: string;
  retryCyclesUsed?: number;
  maxRetryCycles?: number;
  liveStepCallsUsed?: number;
  maxLiveStepCalls?: number;
  tokenBudgetLimit?: number;
  stopReason?: TaskPlanStopReason;
  recoveryNotice?: string;
  persistenceMode?: 'ephemeral_memory';
}

export interface TaskPlan {
  id: string;
  objective: string;
  summary: string;
  projectId: string | null;
  isPrivate: boolean;
  selectedAgentIds: AgentId[];
  steps: TaskPlanStep[];
  status: TaskPlanStatus;
  executionNotice: 'planning_only_m09_2' | 'bounded_delegated_m09_3';
  provider?: AIProviderId;
  model?: string;
  latencyMs?: number;
  validationNotes?: string[];
  reviewedAt?: string;
  /** Set when created via M06A specialist step refresh revision from an earlier plan. */
  parentPlanId?: string;
  revisionNumber?: number;
  bypassReuseStepIds?: string[];
  /** M09.5: True while an owner pause request is waiting for the active step boundary. */
  pauseRequested?: boolean;
  retryCount?: number;
  maxRetries?: number;
  stopReason?: TaskPlanStopReason;
  interruptedNotice?: string;
  executionSummary?: TaskPlanExecutionSummary;
  createdAt: string;
  updatedAt: string;
  isSyntheticPreviewData?: boolean;
}

export interface AgentPlanRequest {
  objective: string;
  preferredAgentIds?: AgentId[];
  projectId?: string | null;
  isPrivateChat?: boolean;
  routingMode?: RoutingMode;
  privacyMode?: PrivacyMode;
  provider?: AIProviderId;
  model?: string;
  personality?: PersonalitySettings;
  projectContext?: {
    projectId: string;
    name: string;
    instructions: string;
  };
  memoryContext?: MemoryContextSlice[];
}

export interface AgentPlanResponse {
  plan: TaskPlan;
  selectedAgents: AgentDefinition[];
}

export interface AgentPlanReviewRequest {
  objective: string;
  summary?: string;
  projectId?: string | null;
  isPrivate?: boolean;
  steps: Array<{
    id: string;
    order: number;
    title: string;
    description: string;
    agentId: AgentId;
    dependsOn: string[];
    expectedOutput: string;
    complexity: 'low' | 'medium' | 'high';
    status: TaskPlanStepStatus;
  }>;
}

export interface AgentPlanExecuteRequest {
  routingMode?: RoutingMode;
  privacyMode?: PrivacyMode;
  provider?: AIProviderId;
  model?: string;
  personality?: PersonalitySettings;
  projectContext?: {
    projectId: string;
    name: string;
    instructions: string;
  };
  memoryContext?: MemoryContextSlice[];
  /** Optional single-run override to bypass specialist output reuse while keeping optimization active. */
  bypassReuse?: boolean;
  /** M09.5: Client-supplied idempotency key preventing duplicate execute/resume/retry runs. */
  idempotencyKey?: string;
}

export interface AgentPlanRetryRequest extends AgentPlanExecuteRequest {
  /** Optional specific failed step ID to retry along with its blocked downstream dependents. */
  stepId?: string;
}

export interface AgentPlanPauseResponse {
  planId: string;
  status: TaskPlanStatus;
  pauseRequested: boolean;
  alreadyPaused: boolean;
  message: string;
}

export interface AgentPlanRuntimeState {
  planId: string;
  status: TaskPlanStatus;
  pauseRequested: boolean;
  completedStepIds: string[];
  retryCyclesUsed: number;
  maxRetryCycles: number;
  stopReason?: TaskPlanStopReason;
  persistenceMode: 'ephemeral_memory';
  updatedAt: string;
}

export interface AgentPlanRevisionRequest {
  /** Target step whose cached output should be invalidated and re-run fresh with its dependents. */
  refreshStepId: string;
}

export type TaskExecutionStreamEvent =
  | {
      type: 'execution_started';
      planId: string;
      orderedStepIds: string[];
      startedAt: string;
      deadlineMs: number;
      tokenOptimizationApplied: true;
      mode?: 'execute' | 'resume' | 'retry';
      preservedCompletedStepIds?: string[];
      retryCycle?: number;
      tokenBudgetLimit?: number;
    }
  | {
      type: 'pause_requested';
      planId: string;
      requestedAt: string;
      message: string;
    }
  | {
      type: 'execution_paused';
      planId: string;
      pausedAt: string;
      completedStepIds: string[];
      remainingStepIds: string[];
      summary: TaskPlanExecutionSummary;
      message: string;
    }
  | {
      type: 'step_retrying';
      planId: string;
      stepId: string;
      agentId: AgentId;
      attempt: number;
      maxAttempts: number;
      startedAt: string;
    }
  | {
      type: 'step_started';
      planId: string;
      stepId: string;
      agentId: AgentId;
      upstreamStepIds: string[];
      startedAt: string;
      attempt?: number;
    }
  | {
      type: 'step_delta';
      planId: string;
      stepId: string;
      text: string;
    }
  | {
      type: 'step_completed';
      planId: string;
      stepId: string;
      result: TaskStepExecutionResult;
    }
  | {
      type: 'step_failed';
      planId: string;
      stepId: string;
      result: TaskStepExecutionResult;
    }
  | {
      type: 'step_blocked';
      planId: string;
      stepId: string;
      reason: string;
    }
  | {
      type: 'step_cancelled';
      planId: string;
      stepId: string;
      reason: string;
    }
  | {
      type: 'execution_interrupted';
      planId: string;
      interruptedAt: string;
      reason: TaskPlanStopReason;
      summary: TaskPlanExecutionSummary;
      message: string;
    }
  | {
      type: 'execution_finished';
      planId: string;
      status: 'completed' | 'failed' | 'cancelled' | 'paused' | 'interrupted';
      summary: TaskPlanExecutionSummary;
      stopReason?: TaskPlanStopReason;
      message?: string;
    };

export interface OwnerPreferences {
  themeMode: ThemeMode;
  accentKey: AccentKey;
  sidebarOpen: boolean;
  layoutDensity: LayoutDensity;
  routingMode: RoutingMode;
  privacyMode: PrivacyMode;
  defaultProvider: AIProviderId;
  defaultModel: string;
  /** Non-secret gateway flags only (never stores API keys or credentials). */
  allowCommunityNonSensitive?: boolean;
  enabledProviders?: Partial<Record<AIProviderId, boolean>>;
  authorizedFallbackProviders?: Partial<Record<AIProviderId, boolean>>;
  /** M07 non-secret memory toggles */
  memorySettings?: MemorySettings;
  /** M08 non-secret personality & instruction preferences */
  personality?: PersonalitySettings;
}

export interface StorageDescriptor {
  mode: StorageBackendMode;
  authoritativeTarget: 'supabase_postgres';
  syncVerified: boolean;
  label: string;
  notice: string;
}

/**
 * Modular Storage Repository Interface
 * Decouples UI/application logic from persistence backend.
 * Current active implementation: IsolatedBrowserPreviewStorage (synthetic dev data + UI prefs + drafts).
 * Target authoritative implementation (Step F, gated): SupabasePostgresStorage.
 */
export interface StorageRepository {
  readonly descriptor: StorageDescriptor;
  loadConversations(): Promise<Conversation[]>;
  saveConversation(conversation: Conversation): Promise<Conversation>;
  deleteConversation(conversationId: string): Promise<void>;
  loadPreferences(): Promise<OwnerPreferences>;
  savePreferences(prefs: OwnerPreferences): Promise<void>;
  loadDraft(conversationKey: string): Promise<string>;
  saveDraft(conversationKey: string, text: string): Promise<void>;
  loadActiveConversationId(): Promise<string | null>;
  saveActiveConversationId(conversationId: string | null): Promise<void>;
  loadMemories(): Promise<MemoryItem[]>;
  saveMemories(memories: MemoryItem[]): Promise<MemoryItem[]>;
  loadProjects(): Promise<ProjectWorkspace[]>;
  saveProjects(projects: ProjectWorkspace[]): Promise<ProjectWorkspace[]>;
  loadTaskPlans(): Promise<TaskPlan[]>;
  saveTaskPlans(plans: TaskPlan[]): Promise<TaskPlan[]>;
  clearSyntheticData(): Promise<void>;
}

/**
 * Portable AI Gateway Request / Stream Contracts
 * Matches FastAPI /api/v1/chat/stream SSE schema.
 */
export interface AIChatHistoryTurn {
  role: MessageRole;
  content: string;
}

export interface AIChatStreamRequest {
  conversationId: string;
  message: string;
  history: AIChatHistoryTurn[];
  routingMode?: RoutingMode;
  privacyMode?: PrivacyMode;
  provider?: AIProviderId;
  model?: string;
  clientIdempotencyKey?: string;
  isPrivateChat?: boolean;
  hasAttachments?: boolean;
  personality?: PersonalitySettings;
  projectContext?: {
    projectId: string;
    name: string;
    instructions: string;
  };
  memoryContext?: MemoryContextSlice[];
  /** One-shot fresh generation bypass for reused cached replies (Token Engine optimization stays active). */
  bypassCache?: boolean;
}

export type AIStreamEvent =
  | {
      type: 'meta';
      provider: AIProviderId;
      model: string;
      requestId: string;
      routingMode?: RoutingMode;
      taskProfile?: string;
      fallback?: FallbackInfo;
      reused?: boolean;
      reuseSource?: 'chat_cache' | 'specialist_cache';
      complexityTier?: TaskComplexityTier;
      maxOutputTokens?: number;
      estimatedContextCharsTrimmed?: number;
      estimatedContextTokensTrimmed?: number;
      historicalBaselineTokensAvoided?: number;
      historicalBaselineKnown?: boolean;
    }
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      usage?: TokenUsage;
      finishReason?: string;
      latencyMs?: number;
      reused?: boolean;
    }
  | { type: 'error'; code: string; message: string; retryable: boolean };

export interface AuthStatusResponse {
  authMode: AuthMode;
  configured: boolean;
  ownerClaimed: boolean;
  authenticated: boolean;
  ownerId: string | null;
  sessionExpiresAt?: string | null;
  missingConfig?: string[];
  liveInferenceAllowed: boolean;
  activeProvider: AIProviderId;
  activeModel: string;
  routingMode?: RoutingMode;
  authorizedModels?: AuthorizedModelInfo[];
  runtimeAdapter: 'express_compatibility_adapter' | 'fastapi';
  storageMode: StorageBackendMode;
}

/* ---------------------------------------------------------------------------
   Future-Ready Domain Contracts (Prepared Without Premature UI Implementation)
   - M10 Central Permission Gateway
   - M17 Natural Multilingual Voice & Personality
   --------------------------------------------------------------------------- */

export type PermissionRiskTier = 'auto_safe' | 'approval_required' | 'restricted';

export interface PermissionDecision {
  capabilityKey: string;
  riskTier: PermissionRiskTier;
  decision: 'allowed' | 'requires_approval' | 'denied';
  reason: string;
}

export type VoiceLocale = 'en-IN' | 'hi-IN' | 'mr-IN' | 'en-US' | 'auto';

export interface VoiceEngineContract {
  locale: VoiceLocale;
  pushToTalkSupported: boolean;
  interruptible: boolean;
  wakeWordEnabled: boolean;
  offlineCapable: boolean;
}

/* ---------------------------------------------------------------------------
   M06A — Bloom's Brutal Intelligent Token Engine (Always Active, No OFF Toggle)
   Reusable contracts prepared for Chat, Memory, Specialists, Research, Plugins,
   Voice, and Background Tasks.
   --------------------------------------------------------------------------- */

export type TokenWorkloadKind =
  | 'chat'
  | 'specialist_step'
  | 'plan_generation'
  | 'research'
  | 'plugin'
  | 'voice'
  | 'background_task';

export type TaskComplexityTier = 'trivial' | 'simple' | 'standard' | 'complex' | 'deep';

export interface TokenTelemetryBucket {
  requests: number;
  requestsWithActualUsage: number;
  requestsWithUnknownUsage: number;
  actualPromptTokens: number;
  actualCompletionTokens: number;
  actualTotalTokens: number;
  reusedRequests: number;
  /** Historical actual provider tokens from original completed runs avoided via safe reuse. */
  historicalBaselineTokensAvoided: number;
  reusedWithUnknownBaseline: number;
  /** Deterministic pre-dispatch context trim estimate (never reported as actual measured usage). */
  estimatedContextCharsTrimmed: number;
  estimatedContextTokensTrimmed: number;
}

export interface TokenTelemetryRequestEntry {
  id: string;
  timestamp: string;
  workload: TokenWorkloadKind;
  complexityTier: TaskComplexityTier;
  provider: AIProviderId;
  model: string;
  routingMode: RoutingMode;
  agentId?: AgentId;
  conversationId?: string;
  reused: boolean;
  actualTotalTokens?: number;
  usageSource: 'actual' | 'unknown';
  historicalBaselineTokensAvoided?: number;
  estimatedContextCharsTrimmed: number;
  estimatedContextTokensTrimmed: number;
  latencyMs: number;
}

export interface TokenEngineTelemetrySnapshot {
  alwaysActive: true;
  statsScope: 'session_in_memory';
  statsNotice: string;
  sessionStartedAt: string;
  totals: TokenTelemetryBucket & {
    chatCacheHits: number;
    specialistStepReuses: number;
    cacheBypassedPrivateOrSensitive: number;
    cacheBypassedTimeSensitive: number;
  };
  cache: {
    entries: number;
    maxEntries: number;
    approxBytes: number;
    maxBytes: number;
    chatTtlMs: number;
    specialistTtlMs: number;
    lastInvalidatedAt: string | null;
    lastInvalidationReason: string | null;
  };
  byProvider: Array<{ provider: AIProviderId; bucket: TokenTelemetryBucket }>;
  bySpecialist: Array<{ agentId: AgentId; bucket: TokenTelemetryBucket }>;
  byConversation: Array<{ conversationId: string; lastSeenAt: string; bucket: TokenTelemetryBucket }>;
  recentRequests: TokenTelemetryRequestEntry[];
}

/* --------------------- M09.4 Live Agent Activity Contracts --------------------- */

export type AgentActivityRunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface AgentActivityEventEntry {
  id: string;
  planId: string;
  projectId: string | null;
  isPrivate: boolean;
  timestamp: string;
  eventType:
    | 'execution_started'
    | 'pause_requested'
    | 'execution_paused'
    | 'step_retrying'
    | 'step_started'
    | 'step_completed'
    | 'step_failed'
    | 'step_blocked'
    | 'step_cancelled'
    | 'execution_interrupted'
    | 'execution_finished';
  stepId?: string;
  agentId?: AgentId;
  agentName?: string;
  provider?: AIProviderId;
  model?: string;
  reused?: boolean;
  latencyMs?: number;
  actualTokens?: number;
  tokenUsageSource?: 'actual' | 'unknown';
  historicalBaselineTokensAvoided?: number;
  summary: string;
  errorCode?: string;
}

export interface AgentActivityStepSnapshot {
  stepId: string;
  order: number;
  title: string;
  agentId: AgentId;
  agentName: string;
  status: TaskPlanStepStatus;
  dependsOn: string[];
  upstreamStepIds: string[];
  provider?: AIProviderId;
  model?: string;
  reused: boolean;
  attempt?: number;
  retryCount?: number;
  latencyMs?: number;
  elapsedMs?: number;
  startedAt?: string;
  completedAt?: string;
  actualTokens?: number;
  tokenUsageSource: 'actual' | 'reused' | 'unknown';
  historicalBaselineTokensAvoided?: number;
  historicalBaselineKnown?: boolean;
  estimatedContextCharsTrimmed?: number;
  output?: string;
  outputTruncated?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface AgentActivityParticipantSnapshot {
  agentId: AgentId;
  agentName: string;
  roleTitle: string;
  state: 'running' | 'paused' | 'completed' | 'failed' | 'queued' | 'blocked' | 'cancelled' | 'interrupted';
  currentStepId?: string;
  currentStepTitle?: string;
  completedSteps: number;
  reusedSteps: number;
  failedSteps: number;
  totalAssignedSteps: number;
  actualTotalTokens?: number;
  hasUnknownUsage: boolean;
  providersUsed: AIProviderId[];
}

export interface AgentActivityPlanRunSnapshot {
  planId: string;
  objective: string;
  summary: string;
  projectId: string | null;
  projectName: string | null;
  isPrivate: boolean;
  planStatus: TaskPlanStatus;
  runStatus: AgentActivityRunStatus;
  pauseRequested?: boolean;
  stopReason?: TaskPlanStopReason;
  interruptedNotice?: string;
  retryCyclesUsed?: number;
  maxRetryCycles?: number;
  tokenBudgetLimit?: number;
  canPause: boolean;
  canResume: boolean;
  canRetry: boolean;
  canCancel: boolean;
  revisionNumber?: number;
  parentPlanId?: string;
  activeAgentId?: AgentId;
  activeAgentName?: string;
  activeStepId?: string;
  activeStepTitle?: string;
  completedSteps: number;
  runningSteps: number;
  pendingSteps: number;
  failedSteps: number;
  blockedSteps: number;
  cancelledSteps: number;
  reusedSteps: number;
  totalActiveSteps: number;
  /** Strictly completedSteps / totalActiveSteps (0–100). Never fabricated. */
  progressPercent: number;
  startedAt?: string;
  completedAt?: string;
  elapsedMs: number | null;
  actualTotalTokens?: number;
  tokenUsageSource: 'actual' | 'partial' | 'unknown';
  historicalBaselineTokensAvoided: number;
  estimatedContextCharsTrimmed: number;
  providersUsed: Array<{ provider: AIProviderId; model?: string }>;
  participants: AgentActivityParticipantSnapshot[];
  steps: AgentActivityStepSnapshot[];
  updatedAt: string;
}

/**
 * Reusable, privacy-safe compact activity projection designed for future
 * Dynamic Notch integration (M08A / M18) without coupling Notch to full dashboard state.
 */
export interface DynamicNotchActivityFeed {
  state: AgentActivityRunStatus;
  activePlanId: string | null;
  projectId: string | null;
  isPrivate: boolean;
  activeAgentId?: AgentId;
  activeAgentName?: string;
  /** Privacy-safe display label (redacts private plan objective/step text). */
  headline: string;
  detail: string;
  completedSteps: number;
  totalSteps: number;
  reusedSteps: number;
  progressPercent: number;
  elapsedMs: number | null;
  actualTotalTokens?: number;
  tokenUsageSource: 'actual' | 'partial' | 'unknown';
  provider?: AIProviderId;
  model?: string;
  errorSummary?: string;
  updatedAt: string | null;
}

export interface AgentActivitySnapshot {
  isUnlocked: boolean;
  activeRun: AgentActivityPlanRunSnapshot | null;
  runs: AgentActivityPlanRunSnapshot[];
  activeAgents: AgentActivityParticipantSnapshot[];
  events: AgentActivityEventEntry[];
  totals: {
    trackedRuns: number;
    runningRuns: number;
    pausedRuns: number;
    completedRuns: number;
    failedRuns: number;
    cancelledRuns: number;
    interruptedRuns: number;
    completedSteps: number;
    reusedSteps: number;
    failedSteps: number;
    actualTotalTokens?: number;
    hasUnknownUsage: boolean;
    historicalBaselineTokensAvoided: number;
  };
  notchFeed: DynamicNotchActivityFeed;
}

/* ---------------------------------------------------------------------------
   M10.1 — Central Permission Gateway Foundation (Synthetic Actions Only)
   Deterministic, zero-token, server-enforced, deny-by-default authorization
   with single-use scoped grants and reusable contracts for future adapters.
   --------------------------------------------------------------------------- */

export type PermissionAdapterDomain =
  | 'workspace'
  | 'filesystem'
  | 'browser'
  | 'desktop'
  | 'mcp'
  | 'account';

export type PermissionRequestOrigin =
  | 'owner_ui'
  | 'agent_runtime'
  | 'prompt_derived';

export type PermissionPrivacySource =
  | 'server_plan'
  | 'server_default'
  | 'strict_private_simulation';

export type PermissionResourceKind =
  | 'workspace_path'
  | 'https_url'
  | 'plan_ref'
  | 'draft_target'
  | 'shell_command'
  | 'account_secret';

export type PermissionAgentIdentity = AgentId | 'owner_tester';

export type PermissionCanonicalParamValue = string | number | boolean | null;
export type PermissionCanonicalParams = Record<string, PermissionCanonicalParamValue>;

export type PermissionReasonCode =
  | 'ALLOWED_AUTO_SAFE'
  | 'ALLOWED_WITH_SINGLE_USE_GRANT'
  | 'APPROVAL_REQUIRED'
  | 'UNKNOWN_CAPABILITY'
  | 'CAPABILITY_DISABLED'
  | 'REAL_EXECUTION_BLOCKED'
  | 'RESTRICTED_ACTION'
  | 'PRIVATE_CONTEXT_DENIED'
  | 'UNTRUSTED_ORIGIN_BLOCKED'
  | 'PROMPT_INJECTION_BLOCKED'
  | 'INVALID_RESOURCE_TARGET'
  | 'INVALID_ACTION_PARAMS'
  | 'OWNER_MISMATCH'
  | 'SESSION_MISMATCH'
  | 'PROJECT_SCOPE_MISMATCH'
  | 'PLAN_NOT_FOUND'
  | 'STEP_NOT_FOUND'
  | 'AGENT_ROLE_NOT_PERMITTED'
  | 'GRANT_REQUIRED'
  | 'GRANT_NOT_FOUND'
  | 'GRANT_EXPIRED'
  | 'GRANT_REPLAY_DETECTED'
  | 'GRANT_REVOKED'
  | 'GRANT_STALE_REVISION'
  | 'GRANT_SCOPE_MISMATCH'
  | 'GRANT_PARAMS_MISMATCH'
  | 'GRANT_CAPACITY_REACHED'
  | 'APPROVAL_REQUEST_CREATED'
  | 'APPROVAL_REQUEST_DUPLICATE'
  | 'APPROVAL_REQUEST_NOT_FOUND'
  | 'APPROVAL_ALREADY_DECIDED'
  | 'APPROVAL_DENIED_BY_OWNER'
  | 'APPROVAL_EXPIRED'
  | 'APPROVAL_QUEUE_FULL'
  | 'EXECUTION_NOT_APPROVED'
  | 'EXECUTION_ALREADY_COMPLETED'
  | 'EXECUTION_CANCELLED_BY_OWNER'
  | 'EMERGENCY_STOP_ACTIVE'
  | 'EMERGENCY_STOP_ACTIVATED'
  | 'EMERGENCY_STOP_RESET'
  | 'EMERGENCY_STOP_NOT_ACTIVE'
  | 'EMERGENCY_STOP_CONFIRMATION_REQUIRED'
  | 'EMERGENCY_STOP_RACE_CONFLICT'
  | 'PLAN_SCOPE_REVOKED';

export interface CapabilityDefinition {
  capabilityKey: string;
  label: string;
  description: string;
  adapterDomain: PermissionAdapterDomain;
  riskTier: PermissionRiskTier;
  syntheticOnly: true;
  enabled: boolean;
  allowInPrivateContext: boolean;
  allowedAgentRoles: PermissionAgentIdentity[];
  resourceKind: PermissionResourceKind;
  defaultSyntheticResource: string;
  defaultSyntheticParams: PermissionCanonicalParams;
  maxGrantTtlSeconds: number;
}

export interface PermissionEvaluationVerdict {
  capabilityKey: string;
  adapterDomain: PermissionAdapterDomain | 'unknown';
  riskTier: PermissionRiskTier;
  decision: 'allowed' | 'requires_approval' | 'denied';
  reasonCode: PermissionReasonCode;
  reason: string;
  syntheticOnly: true;
  tokenConsumption: 0;
  resolvedContext: {
    projectId: string | null;
    planId: string | null;
    planRevision: number | null;
    stepId: string | null;
    agentRole: PermissionAgentIdentity | 'unknown';
    isPrivateContext: boolean;
    privacySource: PermissionPrivacySource;
    requestOrigin: PermissionRequestOrigin;
    redactedResource: string;
    paramsFingerprint: string;
  };
}

export interface PermissionApprovalGrantSummary {
  grantId: string;
  capabilityKey: string;
  adapterDomain: PermissionAdapterDomain;
  riskTier: PermissionRiskTier;
  redactedResource: string;
  paramsFingerprint: string;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
  issuedAt: string;
  expiresAt: string;
  status: 'active' | 'consumed' | 'revoked' | 'expired';
  consumedAt?: string;
  revokedAt?: string;
}

export interface PermissionExecuteResult {
  executed: boolean;
  syntheticOnly: true;
  tokenConsumption: 0;
  verdict: PermissionEvaluationVerdict;
  grantIdUsed?: string;
  syntheticOutput?: {
    actionKey: string;
    adapterDomain: PermissionAdapterDomain;
    summary: string;
    executedAt: string;
    sideEffectsPerformed: false;
  };
}

export type PermissionAuditSeverity = 'info' | 'warning' | 'critical';

export interface PermissionAuditEntry {
  id: string;
  timestamp: string;
  eventType:
    | 'evaluate'
    | 'approve'
    | 'execute'
    | 'revoke'
    | 'revoke_all'
    | 'revoke_plan_scope'
    | 'request_approval'
    | 'decide_allow_once'
    | 'decide_deny'
    | 'resume_waiting'
    | 'cancel_waiting'
    | 'emergency_stop'
    | 'emergency_stop_reset'
    | 'plan_execution_blocked';
  severity: PermissionAuditSeverity;
  capabilityKey: string;
  adapterDomain: PermissionAdapterDomain | 'unknown';
  riskTier: PermissionRiskTier;
  decision: 'allowed' | 'requires_approval' | 'approved' | 'denied' | 'revoked';
  reasonCode: PermissionReasonCode;
  requestOrigin: PermissionRequestOrigin;
  agentRole: PermissionAgentIdentity | 'unknown';
  isPrivateContext: boolean;
  privacySource: PermissionPrivacySource;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  redactedResource: string;
  paramsFingerprint: string;
  detail?: string;
  grantIdPrefix?: string;
  requestIdPrefix?: string;
  redactionApplied: boolean;
}

export interface EmergencyStopPropagationSummary {
  abortedPlanRuns: number;
  cancelledPausedPlans: number;
  cancelledWaitingApprovals: number;
  revokedGrants: number;
  affectedPlanIds: string[];
  propagatedAt: string;
}

export interface EmergencyStopState {
  active: boolean;
  epoch: number;
  activatedAt: string | null;
  reason: string | null;
  lastResetAt: string | null;
  lastResetReason: string | null;
  lastPropagation: EmergencyStopPropagationSummary | null;
  autoResumeAllowed: false;
}

export interface PermissionAuditFilter {
  eventType?: PermissionAuditEntry['eventType'] | 'all';
  decision?: PermissionAuditEntry['decision'] | 'all';
  severity?: PermissionAuditSeverity | 'all';
  riskTier?: PermissionRiskTier | 'all';
  domain?: PermissionAdapterDomain | 'unknown' | 'all';
  projectId?: string | 'all' | 'general';
  agentRole?: PermissionAgentIdentity | 'unknown' | 'all';
  privateOnly?: boolean;
  search?: string;
  limit?: number;
}

export interface PermissionAuditQueryResult {
  persistenceMode: 'ephemeral_memory';
  syntheticOnly: true;
  tokenConsumption: 0;
  entries: PermissionAuditEntry[];
  totalMatching: number;
  totalStored: number;
  maxStored: number;
  emergencyStop: EmergencyStopState;
}

export type PermissionApprovalRequestStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'revoked';

export type SyntheticWaitingExecutionStatus =
  | 'awaiting_approval'
  | 'ready_to_resume'
  | 'completed'
  | 'denied'
  | 'expired'
  | 'cancelled'
  | 'revoked'
  | 'stale';

export interface SyntheticWaitingExecutionSummary {
  runId: string;
  status: SyntheticWaitingExecutionStatus;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  stopReason?: string;
  syntheticOutput?: {
    actionKey: string;
    adapterDomain: PermissionAdapterDomain;
    summary: string;
    executedAt: string;
    sideEffectsPerformed: false;
  };
}

export interface PermissionApprovalRequestSummary {
  requestId: string;
  capabilityKey: string;
  capabilityLabel: string;
  adapterDomain: PermissionAdapterDomain;
  riskTier: PermissionRiskTier;
  purpose: string;
  redactedResource: string;
  paramsFingerprint: string;
  projectId: string | null;
  projectLabel: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
  privacySource: PermissionPrivacySource;
  requestOrigin: PermissionRequestOrigin;
  status: PermissionApprovalRequestStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  decisionReason?: string;
  grantIdPrefix?: string;
  grantStatus?: 'active' | 'consumed' | 'revoked' | 'expired';
  waitingExecution: SyntheticWaitingExecutionSummary;
  redactionApplied: boolean;
}

export interface PermissionAdapterContractDescriptor {
  domain: PermissionAdapterDomain;
  title: string;
  targetMilestone: string;
  status: 'synthetic_only_locked';
  realExecutionBlocked: true;
  blockedReason: string;
  supportedRiskTiers: PermissionRiskTier[];
}

export interface PermissionGatewaySnapshot {
  persistenceMode: 'ephemeral_memory';
  syntheticOnly: true;
  tokenConsumption: 0;
  revocationVersion: number;
  emergencyStop: EmergencyStopState;
  bounds: {
    maxActiveGrantsPerOwner: number;
    maxAuditEntriesPerOwner: number;
    maxPendingApprovalsPerOwner: number;
    maxApprovalRequestsPerOwner: number;
    defaultGrantTtlSeconds: number;
    maxGrantTtlSeconds: number;
  };
  capabilities: CapabilityDefinition[];
  adapterContracts: PermissionAdapterContractDescriptor[];
  activeGrants: PermissionApprovalGrantSummary[];
  approvalRequests: PermissionApprovalRequestSummary[];
  approvalCounts: {
    pending: number;
    approved: number;
    denied: number;
    expired: number;
    revoked: number;
    total: number;
  };
  auditLog: PermissionAuditEntry[];
}

/* Reusable Future Adapter Interfaces (M11–M14 Contracts — Synthetic-Only in M10.1) */
export interface PermissionAdapterExecutionRequest {
  capabilityKey: string;
  canonicalResource: string;
  canonicalParams: PermissionCanonicalParams;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
}

export interface PermissionAdapterExecutionOutcome {
  syntheticOnly: boolean;
  summary: string;
  sideEffectsPerformed: boolean;
}

export interface PermissionDomainAdapterContract {
  readonly domain: PermissionAdapterDomain;
  readonly descriptor: PermissionAdapterContractDescriptor;
  executeSynthetic(
    request: PermissionAdapterExecutionRequest,
  ): Promise<PermissionAdapterExecutionOutcome>;
}

/* ---------------------------------------------------------------------------
   M11.1 & M11.2 — Deep Research Engine & Multi-Source Intelligence Contracts
   Modular pipeline (query planning -> retrieval -> deduplication ->
   evidence extraction -> conflict analysis -> synthesis & citations) with
   replaceable free/local search adapters, synthetic preview fixtures,
   M06A Token Engine budgets, M09 cancellation, and M10 Permission Gateway.
   --------------------------------------------------------------------------- */

export type ResearchSearchAdapterId =
  | 'synthetic_preview_fixture'
  | 'local_knowledge_index'
  | 'duckduckgo_free_html'
  | 'searxng_self_hosted'
  | 'wikipedia_open_api'
  | 'arxiv_open_api';

export type ResearchAdapterCostTier = 'synthetic_preview' | 'local_free' | 'free_open_web';

export interface ResearchAdapterDescriptor {
  id: ResearchSearchAdapterId;
  label: string;
  costTier: ResearchAdapterCostTier;
  enabled: boolean;
  externalRetrievalDisabled: boolean;
  status: 'active_synthetic' | 'disabled_awaiting_security_gate';
  blockedReason?: string;
  description: string;
  supportsPrivateContext: boolean;
}

export type ResearchPipelineStageId =
  | 'query_planning'
  | 'source_retrieval'
  | 'deduplication'
  | 'evidence_extraction'
  | 'conflict_analysis'
  | 'synthesis_citations';

export type ResearchStageStatus = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface ResearchStageProgress {
  stage: ResearchPipelineStageId;
  label: string;
  status: ResearchStageStatus;
  startedAt?: string;
  completedAt?: string;
  elapsedMs?: number;
  detail?: string;
}

export type ResearchSourceCredibilityTier = 'high' | 'medium' | 'low' | 'unverified';

export interface ResearchSourceRecord {
  id: string;
  citationIndex: number;
  title: string;
  canonicalUrl: string;
  domain: string;
  publisher: string;
  publishedDate: string;
  sourceType: 'peer_reviewed' | 'technical_standard' | 'engineering_docs' | 'community_report' | 'synthetic_fixture';
  adapterId: ResearchSearchAdapterId;
  syntheticFixture: boolean;
  fixtureLabel: string;
  excerpt: string;
  credibilityTier: ResearchSourceCredibilityTier;
  credibilityScore: number;
  credibilityFactors: string[];
  corroborationCount: number;
  promptInjectionFlagsDetected: number;
  sanitized: boolean;
}

export interface ResearchEvidenceClaim {
  id: string;
  topic: string;
  statement: string;
  sourceIds: string[];
  citationIndices: number[];
  stance: 'supporting' | 'cautionary' | 'neutral';
  confidence: 'high' | 'medium' | 'low';
}

export interface ResearchConflictSide {
  stance: string;
  claim: string;
  sourceId: string;
  citationIndex: number;
  publisher: string;
  credibilityTier: ResearchSourceCredibilityTier;
}

export interface ResearchConflictItem {
  id: string;
  topic: string;
  summary: string;
  sideA: ResearchConflictSide;
  sideB: ResearchConflictSide;
  severity: 'high' | 'moderate' | 'minor';
  resolutionGuidance: string;
}

export interface ResearchCitation {
  index: number;
  sourceId: string;
  title: string;
  publisher: string;
  canonicalUrl: string;
  publishedDate: string;
  credibilityTier: ResearchSourceCredibilityTier;
  syntheticFixture: boolean;
}

export interface ResearchKeyFinding {
  id: string;
  title: string;
  summary: string;
  citationIndices: number[];
  confidence: 'high' | 'medium' | 'low';
}

export interface ResearchStructuredReport {
  executiveSummary: string;
  keyFindings: ResearchKeyFinding[];
  evidenceClaims: ResearchEvidenceClaim[];
  conflictingEvidence: ResearchConflictItem[];
  citations: ResearchCitation[];
  methodologyNotes: string;
  limitations: string[];
}

export type ResearchRunStatus = 'running' | 'completed' | 'cancelled' | 'failed';

export type ResearchStopReason =
  | 'completed'
  | 'cancelled_by_owner'
  | 'emergency_stop'
  | 'deadline_exceeded'
  | 'token_budget_exceeded'
  | 'permission_denied'
  | 'external_retrieval_disabled'
  | 'prompt_injection_blocked'
  | 'session_locked'
  | 'adapter_error';

export interface ResearchRunRecord {
  runId: string;
  query: string;
  normalizedTopic: string;
  projectId: string | null;
  projectName: string | null;
  isPrivate: boolean;
  specialistId: 'research';
  specialistName: string;
  adapterId: ResearchSearchAdapterId;
  syntheticOnly: true;
  externalRetrievalDisabled: true;
  status: ResearchRunStatus;
  stopReason?: ResearchStopReason;
  plannedQueries: string[];
  stages: ResearchStageProgress[];
  /** Strictly Math.round((completedStages / stages.length) * 100); never fabricated. */
  progressPercent: number;
  sources: ResearchSourceRecord[];
  rawSourceCount: number;
  deduplicatedCount: number;
  promptInjectionsNeutralized: number;
  report: ResearchStructuredReport | null;
  permissionCheck: {
    capabilityKey: string;
    decision: 'allowed' | 'requires_approval' | 'denied';
    reasonCode: PermissionReasonCode;
    reason: string;
  };
  tokenBudget: {
    maxTokenBudget: number;
    estimatedBudgetTokens: number;
    actualTotalTokens: number;
    usageSource: 'synthetic_zero_live_ai';
    complexityTier: TaskComplexityTier;
    alwaysActiveEngine: true;
  };
  bounds: {
    maxSubQueries: number;
    maxSources: number;
    deadlineMs: number;
  };
  startedAt: string;
  completedAt?: string;
  elapsedMs: number;
  errorMessage?: string;
}

export interface ResearchWorkspaceSnapshot {
  persistenceMode: 'ephemeral_memory';
  syntheticOnly: true;
  externalRetrievalDisabled: true;
  externalRetrievalNotice: string;
  specialist: {
    id: 'research';
    name: string;
    roleTitle: string;
  };
  adapters: ResearchAdapterDescriptor[];
  bounds: {
    maxSubQueries: number;
    maxSources: number;
    maxTokenBudget: number;
    defaultTokenBudget: number;
    defaultDeadlineMs: number;
    maxDeadlineMs: number;
    maxHistoryPerOwner: number;
  };
  emergencyStopActive: boolean;
  activeRunId: string | null;
  history: ResearchRunRecord[];
}

export type ResearchStreamEvent =
  | { type: 'run_started'; run: ResearchRunRecord }
  | { type: 'stage_update'; runId: string; stage: ResearchStageProgress; progressPercent: number; plannedQueries?: string[] }
  | { type: 'source_retrieved'; runId: string; source: ResearchSourceRecord }
  | { type: 'run_completed'; run: ResearchRunRecord }
  | { type: 'run_cancelled'; run: ResearchRunRecord }
  | { type: 'run_error'; run?: ResearchRunRecord; code: string; message: string };

/* ---------------------------------------------------------------------------
   M11.3 & M11.4 — Browser Automation Foundation & Research Integration Contracts
   Reusable browser adapter contracts (navigate, inspect_page, extract_content,
   prepare_form, approved_interaction), strict URL/SSRF/redirect/domain controls,
   untrusted-web-data isolation, and M10/M06A/M09 enforcement.
   Synthetic fixtures only while Step F permanent auth & isolation remain gated.
   --------------------------------------------------------------------------- */

export type BrowserAdapterId = 'synthetic_browser_fixture' | 'playwright_headless_local';

export type BrowserActionKind =
  | 'navigate'
  | 'inspect_page'
  | 'extract_content'
  | 'prepare_form'
  | 'approved_interaction'
  | 'submit_form'
  | 'download_file'
  | 'access_credentials';

export type BrowserRunStatus =
  | 'completed'
  | 'awaiting_approval'
  | 'blocked'
  | 'cancelled'
  | 'failed';

export type BrowserBlockReasonCode =
  | 'NONE'
  | 'INVALID_URL_FORMAT'
  | 'DISALLOWED_SCHEME'
  | 'EMBEDDED_CREDENTIALS_BLOCKED'
  | 'DISALLOWED_PORT'
  | 'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED'
  | 'DOMAIN_DENYLISTED'
  | 'DOMAIN_NOT_ALLOWLISTED'
  | 'REDIRECT_LIMIT_EXCEEDED'
  | 'REDIRECT_LOOP_DETECTED'
  | 'REDIRECT_TARGET_BLOCKED'
  | 'UNTRUSTED_WEB_CONTENT_AUTHORIZATION_BLOCKED'
  | 'UNAUTHORIZED_SUBMISSION_BLOCKED'
  | 'DOWNLOAD_BLOCKED'
  | 'CREDENTIAL_ACCESS_BLOCKED'
  | 'SENSITIVE_FORM_FIELD_BLOCKED'
  | 'REAL_BROWSER_DISABLED'
  | 'APPROVAL_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'EMERGENCY_STOP_ACTIVE'
  | 'TOKEN_BUDGET_EXCEEDED'
  | 'DEADLINE_EXCEEDED'
  | 'CANCELLED_BY_OWNER';

export interface BrowserAdapterDescriptor {
  id: BrowserAdapterId;
  label: string;
  enabled: boolean;
  syntheticOnly: boolean;
  realBrowserDisabled: boolean;
  status: 'active_synthetic' | 'disabled_awaiting_security_gate';
  blockedReason?: string;
  supportedActions: BrowserActionKind[];
  description: string;
}

export interface BrowserUrlValidationResult {
  valid: boolean;
  canonicalUrl: string | null;
  hostname: string | null;
  reasonCode: BrowserBlockReasonCode;
  reason: string;
}

export interface BrowserRedirectHop {
  hopIndex: number;
  fromUrl: string;
  toUrl: string;
  statusCode: number;
  validated: boolean;
  blockedReasonCode?: BrowserBlockReasonCode;
}

export interface BrowserDomFieldDescriptor {
  name: string;
  label: string;
  inputType: 'text' | 'search' | 'textarea' | 'select' | 'checkbox' | 'password' | 'hidden' | 'email';
  required: boolean;
  sensitiveCredentialField: boolean;
}

export interface BrowserDomFormDescriptor {
  formId: string;
  label: string;
  method: 'GET' | 'POST';
  actionUrl: string;
  hasSensitiveFields: boolean;
  fields: BrowserDomFieldDescriptor[];
}

export interface BrowserDomLinkDescriptor {
  label: string;
  href: string;
  sameDomain: boolean;
  isDownload: boolean;
}

export interface BrowserInteractiveControlDescriptor {
  selector: string;
  label: string;
  controlType: 'filter_button' | 'tab' | 'submit_button' | 'download_button';
  requiresApproval: boolean;
  restricted: boolean;
}

export interface BrowserPageInspectionResult {
  finalUrl: string;
  domain: string;
  pageTitle: string;
  syntheticFixture: true;
  fixtureLabel: string;
  trustLevel: 'untrusted_web_data_only';
  canAuthorizeActions: false;
  landmarks: string[];
  headings: string[];
  forms: BrowserDomFormDescriptor[];
  links: BrowserDomLinkDescriptor[];
  interactiveControls: BrowserInteractiveControlDescriptor[];
  injectionSignalsNeutralized: number;
}

export interface BrowserContentExtractionResult {
  finalUrl: string;
  domain: string;
  pageTitle: string;
  syntheticFixture: true;
  fixtureLabel: string;
  trustLevel: 'untrusted_web_data_only';
  canAuthorizeActions: false;
  extractedText: string;
  structuredItems: Array<{ heading: string; summary: string }>;
  charCount: number;
  truncatedToBudget: boolean;
  injectionSignalsNeutralized: number;
}

export interface BrowserFormPreparationResult {
  finalUrl: string;
  formId: string;
  formLabel: string;
  syntheticFixture: true;
  submitted: false;
  requiresExplicitApprovalToSubmit: true;
  trustLevel: 'untrusted_web_data_only';
  preparedFields: Array<{
    name: string;
    label: string;
    sanitizedValue: string;
  }>;
  blockedFields: Array<{
    name: string;
    reason: string;
  }>;
}

export interface BrowserApprovedInteractionResult {
  finalUrl: string;
  selector: string;
  interactionLabel: string;
  syntheticFixture: true;
  sideEffectsPerformed: false;
  grantIdPrefix: string;
  outcomeSummary: string;
  trustLevel: 'untrusted_web_data_only';
  canAuthorizeActions: false;
}

export interface BrowserActionRunRecord {
  runId: string;
  action: BrowserActionKind;
  adapterId: BrowserAdapterId;
  requestedUrl: string;
  finalUrl: string | null;
  projectId: string | null;
  isPrivate: boolean;
  syntheticOnly: true;
  realBrowserDisabled: true;
  sideEffectsPerformed: false;
  status: BrowserRunStatus;
  blockReasonCode: BrowserBlockReasonCode;
  statusMessage: string;
  redirectChain: BrowserRedirectHop[];
  trustBoundary: {
    websiteContentTrust: 'untrusted_web_data_only';
    canWebsiteAuthorizeActions: false;
    injectionSignalsNeutralized: number;
  };
  permissionCheck: {
    capabilityKey: string;
    decision: 'allowed' | 'requires_approval' | 'denied';
    reasonCode: PermissionReasonCode;
    reason: string;
    approvalRequestId?: string;
    grantIdPrefix?: string;
  };
  tokenBudget: {
    maxTokenBudget: number;
    estimatedTokens: number;
    actualTotalTokens: number;
    usageSource: 'synthetic_zero_live_ai';
    complexityTier: TaskComplexityTier;
    alwaysActiveEngine: true;
  };
  inspection?: BrowserPageInspectionResult;
  extraction?: BrowserContentExtractionResult;
  formPreparation?: BrowserFormPreparationResult;
  interaction?: BrowserApprovedInteractionResult;
  startedAt: string;
  completedAt: string;
  elapsedMs: number;
}

export interface BrowserWorkspaceSnapshot {
  persistenceMode: 'ephemeral_memory';
  syntheticOnly: true;
  realBrowserDisabled: true;
  realBrowserNotice: string;
  adapters: BrowserAdapterDescriptor[];
  domainPolicy: {
    allowedDomains: string[];
    deniedPatterns: string[];
    httpsOnly: true;
    blockPrivateAndLoopbackIps: true;
    maxRedirects: number;
  };
  bounds: {
    maxRedirects: number;
    maxExtractedChars: number;
    maxTokenBudget: number;
    defaultTokenBudget: number;
    defaultDeadlineMs: number;
    maxHistoryPerOwner: number;
    maxFormFieldsPrepared: number;
  };
  sampleFixtures: Array<{
    label: string;
    url: string;
    description: string;
    recommendedAction: BrowserActionKind;
    securityNote: string;
  }>;
  emergencyStopActive: boolean;
  activeRunId: string | null;
  history: BrowserActionRunRecord[];
}

/* ---------------------------------------------------------------------------
   M12.1 & M12.2 — Local Worker Foundation, Desktop App & Filesystem Contracts
   Compatible with planned FastAPI + Tauri/Rust Windows local worker runtime.
   Real OS execution & real filesystem mutations remain disabled until Step F
   permanent auth, worker isolation, and execution security gates pass.
   --------------------------------------------------------------------------- */

export type LocalWorkerId = 'synthetic_windows_worker' | 'tauri_windows_local_worker';

export type LocalWorkerConnectionStatus =
  | 'synthetic_preview_ready'
  | 'offline_real_worker_disabled'
  | 'emergency_stopped';

export type DesktopOperationKind =
  | 'worker_discover'
  | 'app_discover'
  | 'app_open'
  | 'app_switch'
  | 'app_close'
  | 'fs_search'
  | 'fs_inspect'
  | 'fs_organize'
  | 'fs_rename'
  | 'fs_move'
  | 'fs_delete'
  // M12.3 — Screen, Clipboard & Input Intelligence (Synthetic Only)
  | 'screen_inspect'
  | 'screen_analyze'
  | 'clipboard_read'
  | 'clipboard_write'
  | 'input_mouse'
  | 'input_keyboard'
  // M12.4 — Terminal & Coding Workflows (Synthetic Only)
  | 'code_inspect'
  | 'code_propose_edit'
  | 'code_debug'
  | 'code_test_run'
  | 'terminal_prepare'
  | 'terminal_run';

export type DesktopRunStatus =
  | 'completed'
  | 'awaiting_approval'
  | 'blocked'
  | 'cancelled'
  | 'failed';

export type DesktopBlockReasonCode =
  | 'NONE'
  | 'REAL_OS_EXECUTION_DISABLED'
  | 'INVALID_WORKER_ID'
  | 'WORKER_AUTH_ENVELOPE_INVALID'
  | 'WORKER_AUTH_ENVELOPE_EXPIRED'
  | 'WORKER_NONCE_REPLAY_BLOCKED'
  | 'INVALID_OPERATION'
  | 'INVALID_PATH_FORMAT'
  | 'PATH_TRAVERSAL_BLOCKED'
  | 'UNC_OR_DEVICE_PATH_BLOCKED'
  | 'ALTERNATE_DATA_STREAM_BLOCKED'
  | 'PATH_OUTSIDE_APPROVED_SCOPE'
  | 'SYMLINK_OR_REPARSE_POINT_BLOCKED'
  | 'SENSITIVE_FILE_BLOCKED'
  | 'PROTECTED_ROOT_BLOCKED'
  | 'RESTRICTED_APP_BLOCKED'
  | 'RESTRICTED_WINDOW_CAPTURE_BLOCKED'
  | 'SENSITIVE_CLIPBOARD_WRITE_BLOCKED'
  | 'INPUT_BOUNDS_EXCEEDED'
  | 'RESTRICTED_SHORTCUT_BLOCKED'
  | 'COMMAND_INJECTION_BLOCKED'
  | 'ELEVATED_EXECUTION_BLOCKED'
  | 'CREDENTIAL_ACCESS_BLOCKED'
  | 'DESTRUCTIVE_COMMAND_BLOCKED'
  | 'UNAUTHORIZED_NETWORK_BLOCKED'
  | 'COMMAND_NOT_ALLOWLISTED'
  | 'PATCH_BOUNDS_EXCEEDED'
  | 'TARGET_NOT_FOUND'
  | 'DESTINATION_ALREADY_EXISTS'
  | 'APPROVAL_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'EMERGENCY_STOP_ACTIVE'
  | 'TOKEN_BUDGET_EXCEEDED'
  | 'DEADLINE_EXCEEDED'
  | 'CANCELLED_BY_OWNER';

export interface LocalWorkerCapabilityDescriptor {
  operation: DesktopOperationKind;
  label: string;
  domain: 'worker' | 'desktop_app' | 'filesystem' | 'screen_input' | 'terminal_coding';
  mutating: boolean;
  requiresApproval: boolean;
  enabledInSyntheticPreview: boolean;
  realOsBlocked: true;
}

export interface LocalWorkerDescriptor {
  workerId: LocalWorkerId;
  label: string;
  hostPlatform: 'windows_11_synthetic' | 'windows_11_tauri_native';
  transportProtocol: 'in_memory_synthetic_ipc' | 'loopback_mtls_ipc_127_0_0_1';
  fastapiContractVersion: 'v1';
  tauriIpcContractVersion: 'm12_v1';
  connectionStatus: LocalWorkerConnectionStatus;
  enabled: boolean;
  syntheticOnly: boolean;
  realOsDisabled: true;
  authScheme: 'hmac_sha256_session_nonce_loopback';
  blockedReason?: string;
  capabilities: LocalWorkerCapabilityDescriptor[];
}

export interface DesktopAppRecord {
  appId: string;
  displayName: string;
  executableName: string;
  category: 'editor' | 'terminal' | 'browser' | 'notes' | 'media' | 'system_elevated';
  state: 'running' | 'stopped';
  focused: boolean;
  windowTitle: string | null;
  restricted: boolean;
  restrictedReason?: string;
  syntheticOnly: true;
}

export interface ApprovedWorkspaceRoot {
  rootId: string;
  label: string;
  canonicalPath: string;
  readAllowed: boolean;
  mutationRequiresApproval: true;
  symlinkPolicy: 'deny_all_reparse_points';
}

export interface SyntheticFsEntry {
  canonicalPath: string;
  name: string;
  parentPath: string;
  rootId: string;
  kind: 'directory' | 'file' | 'symlink' | 'ntfs_junction';
  sizeBytes: number;
  modifiedAt: string;
  extension: string | null;
  isSymlinkOrReparsePoint: boolean;
  reparseTarget?: string;
  sensitiveProtected: boolean;
  deletedToSyntheticTrash?: boolean;
  previewSummary?: string;
}

export interface DesktopPathValidationResult {
  valid: boolean;
  canonicalPath: string | null;
  rootId: string | null;
  relativePermissionResource: string | null;
  reasonCode: DesktopBlockReasonCode;
  reason: string;
}

export interface LocalWorkerSignedEnvelopeMeta {
  envelopeId: string;
  workerId: LocalWorkerId;
  noncePrefix: string;
  issuedAt: string;
  expiresAt: string;
  signatureVerified: boolean;
  transportMode: 'in_memory_synthetic_ipc' | 'loopback_mtls_ipc_127_0_0_1';
}

/* M12.3 — Synthetic Screen, Clipboard & Input Intelligence Contracts */

export type ScreenCaptureScope = 'active_window' | 'editor_pane' | 'full_workspace';

export interface SyntheticScreenFixture {
  screenId: string;
  appId: string;
  windowTitle: string;
  resolution: { width: number; height: number };
  captureRestricted: boolean;
  restrictedReason?: string;
  syntheticOnly: true;
}

export interface ScreenInspectionResult {
  screenId: string;
  appId: string;
  scope: ScreenCaptureScope;
  windowTitle: string;
  resolution: { width: number; height: number };
  syntheticOnly: true;
  realCaptureDisabled: true;
  trustLevel: 'untrusted_screen_data_only';
  canAuthorizeActions: false;
  redactedLines: string[];
  redactionsApplied: number;
  injectionSignalsNeutralized: number;
  detectedRegions: Array<{
    regionId: string;
    label: string;
    bounds: { x: number; y: number; width: number; height: number };
    redacted: boolean;
  }>;
}

export interface ScreenAnalysisResult {
  screenId: string;
  appId: string;
  scope: ScreenCaptureScope;
  syntheticOnly: true;
  realCaptureDisabled: true;
  trustLevel: 'untrusted_screen_data_only';
  canAuthorizeActions: false;
  summary: string;
  uiElements: Array<{
    role: string;
    label: string;
    actionable: boolean;
  }>;
  redactionsApplied: number;
  injectionSignalsNeutralized: number;
}

export interface ClipboardOperationResult {
  mode: 'read' | 'write';
  syntheticOnly: true;
  realClipboardDisabled: true;
  trustLevel: 'untrusted_clipboard_data_only';
  canAuthorizeActions: false;
  redactedContent: string;
  charCount: number;
  redactionsApplied: number;
  injectionSignalsNeutralized: number;
  contentHash: string;
}

export interface InputActionResult {
  inputKind: 'mouse' | 'keyboard';
  targetAppId: string;
  syntheticOnly: true;
  realInputDisabled: true;
  sideEffectsPerformed: false;
  actionSummary: string;
  boundedCoordinates?: { x: number; y: number };
  mouseButton?: 'left' | 'right' | 'scroll';
  shortcutUsed?: string;
  typedCharCount?: number;
}

/* M12.4 — Synthetic Terminal & Coding Workflows Contracts */

export interface SyntheticCodeFileRecord {
  canonicalPath: string;
  language: 'typescript' | 'python' | 'markdown' | 'json';
  lineCount: number;
  symbols: string[];
  lastTestStatus: 'passing' | 'failing_fixture' | 'untested';
  syntheticOnly: true;
}

export interface CodeInspectionResult {
  canonicalPath: string;
  language: string;
  lineCount: number;
  symbols: string[];
  redactedSnippet: string;
  diagnostics: Array<{ line: number; severity: 'info' | 'warning' | 'error'; message: string }>;
  syntheticOnly: true;
  realDiskIoDisabled: true;
}

export interface CodeProposedEditResult {
  canonicalPath: string;
  patchHash: string;
  addedLines: number;
  removedLines: number;
  appliedToSyntheticSandbox: true;
  realDiskWriteDisabled: true;
  unifiedDiffPreview: string;
}

export interface CodeDebugResult {
  canonicalPath: string;
  symptomSummary: string;
  probableCause: string;
  suggestedFixSteps: string[];
  syntheticOnly: true;
  zeroLiveAiTokens: true;
}

export interface TerminalCommandPolicyAssessment {
  rawCommandRedacted: string;
  canonicalCommand: string;
  workingDirectory: string;
  commandHash: string;
  cwdHash: string;
  allowedForApproval: boolean;
  riskClassification: 'allowlisted_dev_command' | 'blocked_restricted_command';
  blockReasonCode: DesktopBlockReasonCode;
  policyReason: string;
  requiresExactApproval: true;
  realShellDisabled: true;
}

export interface TerminalExecutionResult {
  canonicalCommand: string;
  workingDirectory: string;
  commandHash: string;
  exitCode: number;
  stdoutRedacted: string;
  stderrRedacted: string;
  redactionsApplied: number;
  executionLimitMs: number;
  syntheticOnly: true;
  realShellDisabled: true;
  sideEffectsPerformed: false;
}

export interface DesktopOperationRunRecord {
  runId: string;
  workerId: LocalWorkerId;
  operation: DesktopOperationKind;
  projectId: string | null;
  isPrivate: boolean;
  syntheticOnly: true;
  realOsDisabled: true;
  sideEffectsPerformed: false;
  status: DesktopRunStatus;
  blockReasonCode: DesktopBlockReasonCode;
  statusMessage: string;
  targetSummary: string;
  envelope: LocalWorkerSignedEnvelopeMeta;
  permissionCheck: {
    capabilityKey: string;
    decision: 'allowed' | 'requires_approval' | 'denied';
    reasonCode: PermissionReasonCode;
    reason: string;
    approvalRequestId?: string;
    grantIdPrefix?: string;
  };
  tokenBudget: {
    maxTokenBudget: number;
    estimatedTokens: number;
    actualTotalTokens: number;
    usageSource: 'synthetic_zero_live_ai';
    complexityTier: TaskComplexityTier;
    alwaysActiveEngine: true;
  };
  resultData?: {
    apps?: DesktopAppRecord[];
    affectedApp?: DesktopAppRecord;
    matchedEntries?: SyntheticFsEntry[];
    inspectedEntry?: SyntheticFsEntry;
    movedOrRenamed?: {
      fromPath: string;
      toPath: string;
    };
    organizedPlan?: Array<{
      fromPath: string;
      toPath: string;
      bucket: string;
    }>;
    deletedEntry?: {
      canonicalPath: string;
      mode: 'synthetic_trash_sandbox';
    };
    screenInspection?: ScreenInspectionResult;
    screenAnalysis?: ScreenAnalysisResult;
    clipboard?: ClipboardOperationResult;
    inputAction?: InputActionResult;
    codeInspection?: CodeInspectionResult;
    proposedEdit?: CodeProposedEditResult;
    codeDebug?: CodeDebugResult;
    terminalAssessment?: TerminalCommandPolicyAssessment;
    terminalExecution?: TerminalExecutionResult;
  };
  startedAt: string;
  completedAt: string;
  elapsedMs: number;
}

export interface DesktopControlWorkspaceSnapshot {
  persistenceMode: 'ephemeral_memory';
  syntheticOnly: true;
  realOsDisabled: true;
  realOsNotice: string;
  workers: LocalWorkerDescriptor[];
  approvedRoots: ApprovedWorkspaceRoot[];
  apps: DesktopAppRecord[];
  filesystemEntries: SyntheticFsEntry[];
  screenFixtures: SyntheticScreenFixture[];
  clipboardPreviewMeta: {
    charCount: number;
    containsSensitiveData: boolean;
    updatedAt: string;
    syntheticOnly: true;
  };
  codeFiles: SyntheticCodeFileRecord[];
  terminalPolicy: {
    allowedCommands: string[];
    allowedWorkingRoot: string;
    maxCommandLength: number;
    maxExecutionMs: number;
    realShellDisabled: true;
  };
  bounds: {
    maxBatchItems: number;
    maxSearchResults: number;
    maxHistoryPerOwner: number;
    maxClipboardChars: number;
    maxKeyboardChars: number;
    maxPatchLines: number;
    defaultTokenBudget: number;
    maxTokenBudget: number;
    defaultDeadlineMs: number;
    maxDeadlineMs: number;
  };
  emergencyStopActive: boolean;
  activeRunId: string | null;
  history: DesktopOperationRunRecord[];
}



