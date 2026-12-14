import type {
  AgentId,
  AIProviderId,
  ChatMessage,
  Conversation,
  MemoryCategory,
  MemoryItem,
  MemorySettings,
  OwnerPreferences,
  PersonalitySettings,
  ProjectNote,
  ProjectTask,
  ProjectWorkspace,
  StorageDescriptor,
  StorageRepository,
  TaskPlan,
  TaskPlanStatus,
  TaskPlanStep,
  TaskPlanStepStatus,
} from '../../types/bloom';

const PREFS_KEY = 'bloom:ui_prefs:v1';
const SYNTHETIC_THREADS_KEY = 'bloom:dev_preview_threads:v1';
const ACTIVE_THREAD_KEY = 'bloom:dev_preview_active_id:v1';
const DRAFTS_KEY = 'bloom:temp_drafts:v1';
const SYNTHETIC_MEMORIES_KEY = 'bloom:dev_preview_memories:v1';
const SYNTHETIC_PROJECTS_KEY = 'bloom:dev_preview_projects:v1';
const SYNTHETIC_TASK_PLANS_KEY = 'bloom:dev_preview_task_plans:v1';
const NEW_CHAT_SENTINEL = '__new__';

const VALID_AGENT_IDS = new Set<AgentId>([
  'research',
  'planning',
  'software_dev',
  'qa_testing',
  'documentation',
  'productivity',
  'data_analysis',
  'security_review',
]);

const VALID_STEP_STATUSES = new Set<TaskPlanStepStatus>([
  'planned',
  'edited',
  'cancelled',
  'pending',
  'running',
  'completed',
  'failed',
  'blocked',
]);

const VALID_PLAN_STATUSES = new Set<TaskPlanStatus>([
  'ready_for_review',
  'reviewed',
  'executing',
  'completed',
  'failed',
  'cancelled',
]);

function normalizeTaskPlanStep(raw: unknown, index: number): TaskPlanStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<TaskPlanStep>;
  if (typeof r.title !== 'string' || !r.title.trim()) return null;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `step-${index + 1}`;
  const agentId: AgentId =
    typeof r.agentId === 'string' && VALID_AGENT_IDS.has(r.agentId as AgentId)
      ? (r.agentId as AgentId)
      : 'planning';
  const rawStatus: TaskPlanStepStatus =
    typeof r.status === 'string' && VALID_STEP_STATUSES.has(r.status as TaskPlanStepStatus)
      ? (r.status as TaskPlanStepStatus)
      : 'planned';
  // Never restore an interrupted in-flight spinner after page reload
  const status: TaskPlanStepStatus = rawStatus === 'running' ? 'cancelled' : rawStatus;
  const complexity =
    r.complexity === 'low' || r.complexity === 'medium' || r.complexity === 'high'
      ? r.complexity
      : 'medium';

  const rawExec = r.execution && typeof r.execution === 'object' ? r.execution : undefined;
  const execution = rawExec
    ? {
        output: typeof rawExec.output === 'string' ? rawExec.output.slice(0, 4_000) : '',
        outputTruncated: Boolean(rawExec.outputTruncated),
        provider: typeof rawExec.provider === 'string' ? (rawExec.provider as AIProviderId) : undefined,
        model: typeof rawExec.model === 'string' ? rawExec.model : undefined,
        latencyMs:
          typeof rawExec.latencyMs === 'number' && Number.isFinite(rawExec.latencyMs)
            ? rawExec.latencyMs
            : undefined,
        tokenUsage: rawExec.tokenUsage,
        errorCode: typeof rawExec.errorCode === 'string' ? rawExec.errorCode : undefined,
        errorMessage: typeof rawExec.errorMessage === 'string' ? rawExec.errorMessage : undefined,
        upstreamStepIds: Array.isArray(rawExec.upstreamStepIds)
          ? rawExec.upstreamStepIds.filter((u): u is string => typeof u === 'string')
          : undefined,
        startedAt: typeof rawExec.startedAt === 'string' ? rawExec.startedAt : undefined,
        completedAt: typeof rawExec.completedAt === 'string' ? rawExec.completedAt : undefined,
      }
    : undefined;

  return {
    id,
    order: typeof r.order === 'number' && Number.isFinite(r.order) ? r.order : index + 1,
    title: r.title.trim().slice(0, 140),
    description: typeof r.description === 'string' ? r.description.trim().slice(0, 600) : '',
    agentId,
    dependsOn: Array.isArray(r.dependsOn)
      ? r.dependsOn.filter((d): d is string => typeof d === 'string' && d !== id)
      : [],
    expectedOutput:
      typeof r.expectedOutput === 'string' && r.expectedOutput.trim()
        ? r.expectedOutput.trim().slice(0, 260)
        : 'Structured milestone deliverable',
    complexity,
    status,
    execution,
  };
}

function normalizeTaskPlan(raw: unknown): TaskPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<TaskPlan>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  if (typeof r.objective !== 'string' || !r.objective.trim()) return null;

  const steps = Array.isArray(r.steps)
    ? r.steps
        .map((step, i) => normalizeTaskPlanStep(step, i))
        .filter((s): s is TaskPlanStep => s !== null)
        .slice(0, 8)
    : [];

  if (steps.length === 0) return null;

  const validStepIds = new Set(steps.map((s) => s.id));
  const cleanedSteps = steps.map((s, i) => ({
    ...s,
    order: i + 1,
    dependsOn: s.dependsOn.filter((d) => validStepIds.has(d) && d !== s.id),
  }));

  const selectedAgentIds = Array.isArray(r.selectedAgentIds)
    ? r.selectedAgentIds.filter(
        (id): id is AgentId => typeof id === 'string' && VALID_AGENT_IDS.has(id as AgentId),
      )
    : Array.from(new Set(cleanedSteps.map((s) => s.agentId)));

  const rawStatus: TaskPlanStatus =
    typeof r.status === 'string' && VALID_PLAN_STATUSES.has(r.status as TaskPlanStatus)
      ? (r.status as TaskPlanStatus)
      : 'ready_for_review';
  const status: TaskPlanStatus = rawStatus === 'executing' ? 'cancelled' : rawStatus;

  const now = new Date().toISOString();
  return {
    id: r.id,
    objective: r.objective.trim().slice(0, 3000),
    summary:
      typeof r.summary === 'string' && r.summary.trim()
        ? r.summary.trim().slice(0, 500)
        : r.objective.trim().slice(0, 220),
    projectId: typeof r.projectId === 'string' && r.projectId.trim() ? r.projectId : null,
    isPrivate: Boolean(r.isPrivate),
    selectedAgentIds: selectedAgentIds.length > 0 ? selectedAgentIds : ['planning'],
    steps: cleanedSteps,
    status,
    executionNotice:
      r.executionNotice === 'bounded_delegated_m09_3'
        ? 'bounded_delegated_m09_3'
        : 'bounded_delegated_m09_3',
    provider: typeof r.provider === 'string' ? (r.provider as AIProviderId) : undefined,
    model: typeof r.model === 'string' ? r.model : undefined,
    latencyMs: typeof r.latencyMs === 'number' && Number.isFinite(r.latencyMs) ? r.latencyMs : undefined,
    validationNotes: Array.isArray(r.validationNotes)
      ? r.validationNotes.filter((n): n is string => typeof n === 'string').slice(0, 12)
      : undefined,
    reviewedAt: typeof r.reviewedAt === 'string' ? r.reviewedAt : undefined,
    executionSummary:
      r.executionSummary && typeof r.executionSummary === 'object' ? r.executionSummary : undefined,
    parentPlanId: typeof r.parentPlanId === 'string' ? r.parentPlanId : undefined,
    revisionNumber:
      typeof r.revisionNumber === 'number' && Number.isFinite(r.revisionNumber)
        ? r.revisionNumber
        : undefined,
    bypassReuseStepIds: Array.isArray(r.bypassReuseStepIds)
      ? r.bypassReuseStepIds.filter((id): id is string => typeof id === 'string')
      : undefined,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : now,
    isSyntheticPreviewData: true,
  };
}

export const DEFAULT_PERSONALITY: PersonalitySettings = {
  assistantName: 'Bloom',
  stylePreset: 'friendly',
  responseLength: 'balanced',
  language: 'auto',
  customInstructions: '',
};

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: true,
  autoExtract: false,
  maxRetrievedItems: 6,
};

export const DEFAULT_PREFERENCES: OwnerPreferences = {
  themeMode: 'system',
  accentKey: 'lavender',
  sidebarOpen: true,
  layoutDensity: 'standard',
  routingMode: 'auto',
  privacyMode: 'standard',
  defaultProvider: 'gemini',
  defaultModel: 'gemini-3.5-flash-lite',
  allowCommunityNonSensitive: false,
  memorySettings: DEFAULT_MEMORY_SETTINGS,
  personality: DEFAULT_PERSONALITY,
};

function getBrowserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const store = getBrowserStorage();
    if (!store) return fallback;
    const raw = store.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    const store = getBrowserStorage();
    if (!store) return;
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function normalizeMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<ChatMessage>;
  if (typeof m.id !== 'string' || typeof m.conversationId !== 'string') return null;
  if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system') return null;
  const content = typeof m.content === 'string' ? m.content : '';
  const status =
    m.status === 'streaming'
      ? content.trim().length > 0
        ? 'complete'
        : 'cancelled'
      : m.status === 'complete' || m.status === 'cancelled' || m.status === 'error'
        ? m.status
        : 'complete';

  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    content,
    createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
    status,
    provider: m.provider,
    modelId: m.modelId,
    routingMode: m.routingMode,
    fallback: m.fallback,
    latencyMs: typeof m.latencyMs === 'number' && Number.isFinite(m.latencyMs) ? m.latencyMs : undefined,
    errorCode: m.errorCode,
    errorMessage: m.errorMessage,
    tokenUsage: m.tokenUsage,
    tokenEngine: m.tokenEngine,
  };
}

function normalizeConversation(raw: unknown): Conversation | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<Conversation>;
  if (typeof c.id !== 'string' || !c.id) return null;
  const rawMessages = Array.isArray(c.messages) ? c.messages : [];
  const messages = rawMessages
    .map(normalizeMessage)
    .filter((m): m is ChatMessage => m !== null);
  const fallbackIso = new Date().toISOString();

  return {
    id: c.id,
    title: typeof c.title === 'string' && c.title.trim() ? c.title : 'New conversation',
    createdAt: typeof c.createdAt === 'string' ? c.createdAt : fallbackIso,
    updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : fallbackIso,
    revision: typeof c.revision === 'number' && Number.isFinite(c.revision) ? c.revision : 1,
    isSyntheticDevData: true,
    projectId: typeof c.projectId === 'string' && c.projectId.trim() ? c.projectId : null,
    isPrivate: Boolean(c.isPrivate),
    messages,
  };
}

function readStoredConversationsSync(): Conversation[] {
  const parsed = safeReadJson<unknown>(SYNTHETIC_THREADS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map(normalizeConversation)
    .filter((c): c is Conversation => c !== null)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  'preference',
  'fact',
  'goal',
  'instruction',
  'decision',
  'summary',
]);

function normalizeMemory(raw: unknown): MemoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<MemoryItem>;
  if (typeof m.id !== 'string' || !m.id || typeof m.content !== 'string' || !m.content.trim()) {
    return null;
  }
  const fallbackIso = new Date().toISOString();
  const scope = m.scope === 'project' && typeof m.projectId === 'string' && m.projectId ? 'project' : 'global';
  return {
    id: m.id,
    scope,
    projectId: scope === 'project' ? m.projectId ?? null : null,
    category:
      typeof m.category === 'string' && VALID_MEMORY_CATEGORIES.has(m.category as MemoryCategory)
        ? (m.category as MemoryCategory)
        : 'fact',
    content: m.content.trim().slice(0, 320),
    normalizedKey:
      typeof m.normalizedKey === 'string' && m.normalizedKey
        ? m.normalizedKey
        : m.content.toLowerCase().trim(),
    source:
      m.source === 'explicit' || m.source === 'auto_extracted' || m.source === 'imported'
        ? m.source
        : 'explicit',
    sourceConversationId: typeof m.sourceConversationId === 'string' ? m.sourceConversationId : null,
    sourceConversationTitle:
      typeof m.sourceConversationTitle === 'string' ? m.sourceConversationTitle : null,
    conflictWithIds: Array.isArray(m.conflictWithIds)
      ? m.conflictWithIds.filter((id): id is string => typeof id === 'string')
      : undefined,
    createdAt: typeof m.createdAt === 'string' ? m.createdAt : fallbackIso,
    updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : fallbackIso,
    isSyntheticPreviewData: true,
  };
}

function normalizeProject(raw: unknown): ProjectWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<ProjectWorkspace>;
  if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim()) {
    return null;
  }
  const fallbackIso = new Date().toISOString();
  const notes: ProjectNote[] = Array.isArray(p.notes)
    ? p.notes
        .filter(
          (n): n is ProjectNote =>
            Boolean(n) &&
            typeof n === 'object' &&
            typeof (n as ProjectNote).id === 'string' &&
            typeof (n as ProjectNote).title === 'string',
        )
        .map((n) => ({
          id: n.id,
          title: n.title.trim() || 'Untitled note',
          content: typeof n.content === 'string' ? n.content : '',
          createdAt: typeof n.createdAt === 'string' ? n.createdAt : fallbackIso,
          updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : fallbackIso,
        }))
    : [];

  const tasks: ProjectTask[] = Array.isArray(p.tasks)
    ? p.tasks
        .filter(
          (t): t is ProjectTask =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof (t as ProjectTask).id === 'string' &&
            typeof (t as ProjectTask).title === 'string',
        )
        .map((t) => ({
          id: t.id,
          title: t.title.trim() || 'Untitled task',
          status:
            t.status === 'todo' || t.status === 'in_progress' || t.status === 'done'
              ? t.status
              : 'todo',
          createdAt: typeof t.createdAt === 'string' ? t.createdAt : fallbackIso,
          updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : fallbackIso,
        }))
    : [];

  return {
    id: p.id,
    name: p.name.trim().slice(0, 80),
    description: typeof p.description === 'string' ? p.description.slice(0, 400) : '',
    customInstructions:
      typeof p.customInstructions === 'string' ? p.customInstructions.slice(0, 1200) : '',
    archived: Boolean(p.archived),
    notes,
    tasks,
    createdAt: typeof p.createdAt === 'string' ? p.createdAt : fallbackIso,
    updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : fallbackIso,
    isSyntheticPreviewData: true,
  };
}

/**
 * Temporary Isolated Development Preview Adapter
 * Strictly scoped to synthetic development conversations, memories, projects, non-sensitive UI preferences,
 * and unsent composer drafts. Never treated as Bloom's authoritative or encrypted production database.
 */
export class IsolatedBrowserPreviewStorage implements StorageRepository {
  readonly descriptor: StorageDescriptor = {
    mode: 'isolated_browser_preview',
    authoritativeTarget: 'supabase_postgres',
    syncVerified: false,
    label: 'Isolated Browser Preview Storage',
    notice:
      'Temporary local browser storage for synthetic preview conversations, memories, projects, UI preferences, and drafts only (not encrypted cloud storage). Permanent cross-device sync via Supabase PostgreSQL remains gated on Step F authorization.',
  };

  async loadConversations(): Promise<Conversation[]> {
    return readStoredConversationsSync();
  }

  async saveConversation(conversation: Conversation): Promise<Conversation> {
    const existing = readStoredConversationsSync();
    const idx = existing.findIndex((c) => c.id === conversation.id);
    const updated: Conversation = {
      ...conversation,
      isSyntheticDevData: true,
      revision: (idx >= 0 ? existing[idx].revision : 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    const next =
      idx >= 0
        ? existing.map((c, i) => (i === idx ? updated : c))
        : [updated, ...existing];
    safeWriteJson(SYNTHETIC_THREADS_KEY, next);
    return updated;
  }

  async deleteConversation(conversationId: string): Promise<void> {
    const existing = readStoredConversationsSync();
    safeWriteJson(
      SYNTHETIC_THREADS_KEY,
      existing.filter((c) => c.id !== conversationId),
    );
    try {
      const store = getBrowserStorage();
      if (store && store.getItem(ACTIVE_THREAD_KEY) === conversationId) {
        store.removeItem(ACTIVE_THREAD_KEY);
      }
    } catch {
      // Ignore
    }
  }

  async loadPreferences(): Promise<OwnerPreferences> {
    const stored = safeReadJson<Partial<OwnerPreferences>>(PREFS_KEY, {});
    return {
      ...DEFAULT_PREFERENCES,
      ...stored,
      allowCommunityNonSensitive: Boolean(stored.allowCommunityNonSensitive),
      enabledProviders:
        stored.enabledProviders && typeof stored.enabledProviders === 'object'
          ? stored.enabledProviders
          : undefined,
      authorizedFallbackProviders:
        stored.authorizedFallbackProviders && typeof stored.authorizedFallbackProviders === 'object'
          ? stored.authorizedFallbackProviders
          : undefined,
      memorySettings: {
        ...DEFAULT_MEMORY_SETTINGS,
        ...(stored.memorySettings && typeof stored.memorySettings === 'object'
          ? stored.memorySettings
          : {}),
      },
      personality: {
        ...DEFAULT_PERSONALITY,
        ...(stored.personality && typeof stored.personality === 'object'
          ? stored.personality
          : {}),
      },
    };
  }

  async savePreferences(prefs: OwnerPreferences): Promise<void> {
    // Strictly persist only non-secret UI, routing, memory-toggle, and personality preferences
    const sanitized: OwnerPreferences = {
      themeMode: prefs.themeMode,
      accentKey: prefs.accentKey,
      sidebarOpen: prefs.sidebarOpen,
      layoutDensity: prefs.layoutDensity,
      routingMode: prefs.routingMode,
      privacyMode: prefs.privacyMode,
      defaultProvider: prefs.defaultProvider,
      defaultModel: prefs.defaultModel,
      allowCommunityNonSensitive: Boolean(prefs.allowCommunityNonSensitive),
      enabledProviders: prefs.enabledProviders,
      authorizedFallbackProviders: prefs.authorizedFallbackProviders,
      memorySettings: {
        enabled: prefs.memorySettings?.enabled ?? DEFAULT_MEMORY_SETTINGS.enabled,
        autoExtract: prefs.memorySettings?.autoExtract ?? DEFAULT_MEMORY_SETTINGS.autoExtract,
        maxRetrievedItems:
          prefs.memorySettings?.maxRetrievedItems ?? DEFAULT_MEMORY_SETTINGS.maxRetrievedItems,
      },
      personality: {
        assistantName: (prefs.personality?.assistantName || 'Bloom').trim().slice(0, 40) || 'Bloom',
        stylePreset: prefs.personality?.stylePreset ?? DEFAULT_PERSONALITY.stylePreset,
        responseLength: prefs.personality?.responseLength ?? DEFAULT_PERSONALITY.responseLength,
        language: prefs.personality?.language ?? DEFAULT_PERSONALITY.language,
        customInstructions: (prefs.personality?.customInstructions || '').slice(0, 1200),
      },
    };
    safeWriteJson(PREFS_KEY, sanitized);
  }

  async loadDraft(conversationKey: string): Promise<string> {
    const drafts = safeReadJson<Record<string, string>>(DRAFTS_KEY, {});
    return drafts[conversationKey] ?? '';
  }

  async saveDraft(conversationKey: string, text: string): Promise<void> {
    const drafts = safeReadJson<Record<string, string>>(DRAFTS_KEY, {});
    if (!text) {
      delete drafts[conversationKey];
    } else {
      drafts[conversationKey] = text;
    }
    safeWriteJson(DRAFTS_KEY, drafts);
  }

  async loadActiveConversationId(): Promise<string | null> {
    try {
      const store = getBrowserStorage();
      if (!store) return null;
      const val = store.getItem(ACTIVE_THREAD_KEY);
      return val && val.length > 0 ? val : null;
    } catch {
      return null;
    }
  }

  async saveActiveConversationId(conversationId: string | null): Promise<void> {
    try {
      const store = getBrowserStorage();
      if (!store) return;
      store.setItem(ACTIVE_THREAD_KEY, conversationId ?? NEW_CHAT_SENTINEL);
    } catch {
      // Ignore
    }
  }

  async loadMemories(): Promise<MemoryItem[]> {
    const parsed = safeReadJson<unknown>(SYNTHETIC_MEMORIES_KEY, []);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMemory)
      .filter((m): m is MemoryItem => m !== null)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async saveMemories(memories: MemoryItem[]): Promise<MemoryItem[]> {
    const cleaned = memories
      .map(normalizeMemory)
      .filter((m): m is MemoryItem => m !== null);
    safeWriteJson(SYNTHETIC_MEMORIES_KEY, cleaned);
    return cleaned;
  }

  async loadProjects(): Promise<ProjectWorkspace[]> {
    const parsed = safeReadJson<unknown>(SYNTHETIC_PROJECTS_KEY, []);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeProject)
      .filter((p): p is ProjectWorkspace => p !== null)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async saveProjects(projects: ProjectWorkspace[]): Promise<ProjectWorkspace[]> {
    const cleaned = projects
      .map(normalizeProject)
      .filter((p): p is ProjectWorkspace => p !== null);
    safeWriteJson(SYNTHETIC_PROJECTS_KEY, cleaned);
    return cleaned;
  }

  async loadTaskPlans(): Promise<TaskPlan[]> {
    const parsed = safeReadJson<unknown>(SYNTHETIC_TASK_PLANS_KEY, []);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeTaskPlan)
      .filter((p): p is TaskPlan => p !== null)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async saveTaskPlans(plans: TaskPlan[]): Promise<TaskPlan[]> {
    const cleaned = plans
      .map(normalizeTaskPlan)
      .filter((p): p is TaskPlan => p !== null);
    safeWriteJson(SYNTHETIC_TASK_PLANS_KEY, cleaned);
    return cleaned;
  }

  async clearSyntheticData(): Promise<void> {
    try {
      const store = getBrowserStorage();
      if (!store) return;
      store.removeItem(SYNTHETIC_THREADS_KEY);
      store.removeItem(ACTIVE_THREAD_KEY);
      store.removeItem(DRAFTS_KEY);
      store.removeItem(SYNTHETIC_MEMORIES_KEY);
      store.removeItem(SYNTHETIC_PROJECTS_KEY);
      store.removeItem(SYNTHETIC_TASK_PLANS_KEY);
    } catch {
      // Ignore
    }
  }
}

export const ACTIVE_CONVERSATION_NEW_SENTINEL = NEW_CHAT_SENTINEL;

/**
 * Authoritative Supabase PostgreSQL Adapter Placeholder (Step F — Gated)
 * Kept strictly unconfigured until explicit owner authorization of Supabase resources.
 */
export class SupabaseStorageAdapter implements StorageRepository {
  readonly descriptor: StorageDescriptor = {
    mode: 'supabase_postgres',
    authoritativeTarget: 'supabase_postgres',
    syncVerified: false,
    label: 'Supabase PostgreSQL (Gated)',
    notice:
      'Authoritative cross-device storage target. Activation is held until Step F authorization.',
  };

  private failGated(): never {
    throw new Error(
      'Supabase PostgreSQL persistence is gated on Step F and awaits explicit owner approval.',
    );
  }

  async loadConversations(): Promise<Conversation[]> {
    return this.failGated();
  }
  async saveConversation(): Promise<Conversation> {
    return this.failGated();
  }
  async deleteConversation(): Promise<void> {
    return this.failGated();
  }
  async loadPreferences(): Promise<OwnerPreferences> {
    return this.failGated();
  }
  async savePreferences(): Promise<void> {
    return this.failGated();
  }
  async loadDraft(): Promise<string> {
    return this.failGated();
  }
  async saveDraft(): Promise<void> {
    return this.failGated();
  }
  async loadActiveConversationId(): Promise<string | null> {
    return this.failGated();
  }
  async saveActiveConversationId(): Promise<void> {
    return this.failGated();
  }
  async loadMemories(): Promise<MemoryItem[]> {
    return this.failGated();
  }
  async saveMemories(): Promise<MemoryItem[]> {
    return this.failGated();
  }
  async loadProjects(): Promise<ProjectWorkspace[]> {
    return this.failGated();
  }
  async saveProjects(): Promise<ProjectWorkspace[]> {
    return this.failGated();
  }
  async loadTaskPlans(): Promise<TaskPlan[]> {
    return this.failGated();
  }
  async saveTaskPlans(): Promise<TaskPlan[]> {
    return this.failGated();
  }
  async clearSyntheticData(): Promise<void> {
    return this.failGated();
  }
}

export function createStorageRepository(): StorageRepository {
  return new IsolatedBrowserPreviewStorage();
}
