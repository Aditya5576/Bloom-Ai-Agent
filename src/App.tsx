import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentsWorkspace } from './components/AgentsWorkspace';
import { AppearanceSheet } from './components/AppearanceSheet';
import { ChatWorkspace } from './components/ChatWorkspace';
import { DesktopControlWorkspace } from './components/DesktopControlWorkspace';
import { DynamicNotchPreview } from './components/DynamicNotchPreview';
import { MemoryWorkspace } from './components/MemoryWorkspace';
import { OwnerAuthGate } from './components/OwnerAuthGate';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ProjectsWorkspace } from './components/ProjectsWorkspace';
import { ResearchWorkspace } from './components/ResearchWorkspace';
import { Sidebar } from './components/Sidebar';
import { VoiceCallPreview } from './components/VoiceCallPreview';
import {
  BloomApiError,
  cancelAgentTaskPlan,
  clearTokenEngineCache,
  createAgentPlanRefreshRevision,
  fetchAgentsRegistry,
  fetchAuthStatus,
  fetchProvidersDashboard,
  fetchAgentPlanRuntimeStates,
  fetchTokenEngineTelemetry,
  generateAgentTaskPlan,
  invalidateTokenEngineCache,
  loginSupabaseOwner,
  logoutOwnerSession,
  pauseAgentTaskPlan,
  refreshOwnerSession,
  reviewAgentTaskPlan,
  streamBloomChat,
  streamExecuteAgentTaskPlan,
  streamResumeAgentTaskPlan,
  streamRetryAgentTaskPlan,
  testProviderConnection,
  unlockIsolatedOwnerSession,
  updateProvidersConfig,
} from './services/api/bloomClient';
import {
  addMemoryItem,
  buildMemoryExportBundle,
  deleteMemoryItem,
  extractAutoMemoriesFromMessage,
  importMemoryExportBundle,
  retrieveRelevantMemories,
  updateMemoryItem,
} from './services/memory';
import {
  ACTIVE_CONVERSATION_NEW_SENTINEL,
  DEFAULT_MEMORY_SETTINGS,
  DEFAULT_PERSONALITY,
  DEFAULT_PREFERENCES,
  createStorageRepository,
} from './services/storage';
import { appendAgentActivityEvent } from './services/agents/activityModel';
import type {
  AgentActivityEventEntry,
  AgentDefinition,
  AgentId,
  AIProviderId,
  AuthStatusResponse,
  AuthorizedModelInfo,
  ChatMessage,
  Conversation,
  MascotMood,
  MemoryCategory,
  MemoryItem,
  MemoryScope,
  MemorySettings,
  OwnerPreferences,
  PrivacyMode,
  ProjectWorkspace,
  ProviderTestResult,
  ProvidersDashboardResponse,
  RoutingMode,
  TaskPlan,
  TokenEngineTelemetrySnapshot,
  WorkspaceView,
} from './types/bloom';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bloom-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function deriveThreadTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 42) return cleaned || 'New conversation';
  return `${cleaned.slice(0, 42).trim()}…`;
}

export default function App() {
  const storage = useMemo(() => createStorageRepository(), []);

  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const [preferences, setPreferences] = useState<OwnerPreferences>(DEFAULT_PREFERENCES);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [projects, setProjects] = useState<ProjectWorkspace[]>([]);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [taskPlans, setTaskPlans] = useState<TaskPlan[]>([]);
  const [researchCount, setResearchCount] = useState(0);
  const [isPlanning, setIsPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [executingPlanId, setExecutingPlanId] = useState<string | null>(null);
  const [executionStartedAtByPlan, setExecutionStartedAtByPlan] = useState<Record<string, string>>({});
  const [activityEvents, setActivityEvents] = useState<AgentActivityEventEntry[]>([]);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [pendingPrivateChat, setPendingPrivateChat] = useState(false);

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [authGateOpen, setAuthGateOpen] = useState(false);

  // Security: Bearer session token lives strictly in React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [mascotMood, setMascotMood] = useState<MascotMood>('idle');
  const [providersDashboard, setProvidersDashboard] = useState<ProvidersDashboardResponse | null>(null);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [tokenTelemetry, setTokenTelemetry] = useState<TokenEngineTelemetrySnapshot | null>(null);
  const [tokenTelemetryLoading, setTokenTelemetryLoading] = useState(false);
  const [tokenTelemetryError, setTokenTelemetryError] = useState<string | null>(null);
  const [tokenCacheClearing, setTokenCacheClearing] = useState(false);
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const planAbortRef = useRef<AbortController | null>(null);
  const execAbortRef = useRef<AbortController | null>(null);
  const taskPlansRef = useRef<TaskPlan[]>([]);
  const inFlightTurnRef = useRef(false);
  const authStatusSeqRef = useRef(0);
  const syncedUnlockRef = useRef(false);

  useEffect(() => {
    taskPlansRef.current = taskPlans;
  }, [taskPlans]);

  // Hydrate UI preferences only on mount (never load preview conversations/memories/projects while locked)
  useEffect(() => {
    let mounted = true;
    storage.loadPreferences().then((loadedPrefs) => {
      if (mounted) {
        setPreferences(loadedPrefs);
        setPrefsHydrated(true);
      }
    });
    return () => {
      mounted = false;
    };
  }, [storage]);

  // Sync mobile visualViewport height so virtual keyboard never clips the composer
  useEffect(() => {
    const updateViewportHeight = () => {
      const vv = window.visualViewport;
      const height = vv ? Math.round(vv.height) : window.innerHeight;
      document.documentElement.style.setProperty('--bloom-vvh', `${height}px`);
    };

    updateViewportHeight();
    window.visualViewport?.addEventListener('resize', updateViewportHeight);
    window.addEventListener('resize', updateViewportHeight);
    return () => {
      window.visualViewport?.removeEventListener('resize', updateViewportHeight);
      window.removeEventListener('resize', updateViewportHeight);
    };
  }, []);

  // Gate conversation, memory, and project visibility strictly behind verified session state
  const isUnlocked = Boolean(authStatus?.authenticated);

  useEffect(() => {
    let mounted = true;
    if (!isUnlocked) {
      planAbortRef.current?.abort();
      execAbortRef.current?.abort();
      setIsPlanning(false);
      setPlanError(null);
      setExecutingPlanId(null);
      setExecutionStartedAtByPlan({});
      setActivityEvents([]);
      setExecutionError(null);
      setAgents([]);
      setTaskPlans([]);
      setConversations([]);
      setMemories([]);
      setProjects([]);
      setActiveConversationId(null);
      setSelectedProjectId(null);
      setPendingProjectId(null);
      setPendingPrivateChat(false);
      setDraft('');
      setProvidersDashboard(null);
      setTokenTelemetry(null);
      setTokenTelemetryError(null);
      return;
    }

    setAgentsLoading(true);
    Promise.all([
      storage.loadConversations(),
      storage.loadActiveConversationId(),
      storage.loadMemories(),
      storage.loadProjects(),
      storage.loadTaskPlans(),
      fetchAgentsRegistry(authToken).catch(() => null),
    ]).then(async ([loadedThreads, savedActiveId, loadedMemories, loadedProjects, loadedPlans, registry]) => {
      if (!mounted) return;
      setConversations(loadedThreads);
      setMemories(loadedMemories);
      setProjects(loadedProjects);

      // M09.5: One-shot honest reconciliation for plans left in executing/paused state across reload/restart (zero polling)
      const activeOrPaused = loadedPlans.filter(
        (p) => p.status === 'executing' || p.status === 'paused',
      );
      let reconciledPlans = loadedPlans;
      if (activeOrPaused.length > 0) {
        const runtime = await fetchAgentPlanRuntimeStates(
          activeOrPaused.map((p) => p.id),
          authToken,
        ).catch(() => null);
        if (!mounted) return;
        const serverMap = new Map((runtime?.states ?? []).map((s) => [s.planId, s]));
        let changed = false;
        const now = new Date().toISOString();
        reconciledPlans = loadedPlans.map((p) => {
          if (p.status !== 'executing' && p.status !== 'paused') return p;
          const live = serverMap.get(p.id);
          if (live && live.status === 'paused') {
            return {
              ...p,
              status: 'paused' as const,
              pauseRequested: false,
              retryCount: live.retryCyclesUsed,
              maxRetries: live.maxRetryCycles,
              stopReason: live.stopReason ?? 'paused_by_owner',
              interruptedNotice:
                'Paused in active preview server memory. Resume in this session or cancel.',
            };
          }
          // Ephemeral server state lost or client SSE stream disconnected across reload
          changed = true;
          return {
            ...p,
            status: 'interrupted' as const,
            pauseRequested: false,
            stopReason: live?.stopReason ?? 'ephemeral_state_lost',
            interruptedNotice:
              'Execution was interrupted (browser reload or temporary preview server restart). Completed outputs saved locally are preserved, but ephemeral storage cannot resume lost runs.',
            updatedAt: now,
            steps: p.steps.map((s) =>
              s.status === 'running' ? { ...s, status: 'pending' as const } : s,
            ),
          };
        });
        if (changed) {
          void storage.saveTaskPlans(reconciledPlans);
        }
      }

      setTaskPlans(reconciledPlans);
      if (registry?.agents) {
        setAgents(registry.agents);
      }
      setAgentsLoading(false);
      setActiveConversationId((prev) => {
        if (prev && loadedThreads.some((c) => c.id === prev)) return prev;
        if (savedActiveId === ACTIVE_CONVERSATION_NEW_SENTINEL) return null;
        if (savedActiveId && loadedThreads.some((c) => c.id === savedActiveId)) {
          return savedActiveId;
        }
        return loadedThreads[0]?.id ?? null;
      });
    });

    return () => {
      mounted = false;
    };
  }, [authToken, isUnlocked, storage]);

  // Hydrate draft only when unlocked and active conversation changes
  useEffect(() => {
    if (!isUnlocked) return;
    let mounted = true;
    const key = activeConversationId ?? 'new';
    storage.loadDraft(key).then((saved) => {
      if (mounted) setDraft(saved);
    });
    return () => {
      mounted = false;
    };
  }, [activeConversationId, isUnlocked, storage]);

  // Apply light/dark/system theme + customizable accent to document root
  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const resolvedDark =
        preferences.themeMode === 'dark' ||
        (preferences.themeMode === 'system' && mediaQuery.matches);
      root.classList.toggle('dark', resolvedDark);
      root.setAttribute('data-accent', preferences.accentKey);
    };

    applyTheme();
    mediaQuery.addEventListener('change', applyTheme);
    return () => mediaQuery.removeEventListener('change', applyTheme);
  }, [preferences.themeMode, preferences.accentKey]);

  // Refresh fail-closed server auth status (sequence-guarded against out-of-order responses)
  const refreshAuthStatus = useCallback(async (token: string | null) => {
    const seq = ++authStatusSeqRef.current;
    try {
      const status = await fetchAuthStatus(token);
      if (seq === authStatusSeqRef.current) {
        setAuthStatus(status);
      }
      return status;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus(authToken);
  }, [authToken, refreshAuthStatus]);

  // Proactive session refresh for Supabase owner sessions before short-lived ES256 JWT expiry
  useEffect(() => {
    if (
      authStatus?.authMode !== 'supabase_jwt' ||
      !authStatus.authenticated ||
      !authStatus.sessionExpiresAt
    ) {
      return;
    }

    let cancelled = false;
    const expiryMs = new Date(authStatus.sessionExpiresAt).getTime();
    if (Number.isNaN(expiryMs)) return;

    const performRefresh = async () => {
      try {
        await refreshOwnerSession();
        if (!cancelled) {
          await refreshAuthStatus(null);
        }
      } catch {
        if (!cancelled) {
          planAbortRef.current?.abort();
          execAbortRef.current?.abort();
          setExecutingPlanId(null);
          setActivityEvents([]);
          setExecutionStartedAtByPlan({});
          setAgents([]);
          setTaskPlans([]);
          setConversations([]);
          setMemories([]);
          setProjects([]);
          setActiveConversationId(null);
          setDraft('');
          await refreshAuthStatus(null);
          setAuthGateOpen(true);
        }
      }
    };

    const delayMs = Math.max(5_000, expiryMs - Date.now() - 120_000);
    const timerId = window.setTimeout(() => {
      void performRefresh();
    }, delayMs);

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (expiryMs - Date.now() <= 150_000) {
        void performRefresh();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [authStatus?.authMode, authStatus?.authenticated, authStatus?.sessionExpiresAt, refreshAuthStatus]);

  const refreshProviders = useCallback(async () => {
    if (!authStatus?.authenticated) return;
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      const data = await fetchProvidersDashboard(authToken);
      setProvidersDashboard(data);
      if (data.authorizedModels && data.authorizedModels.length > 0) {
        setAuthStatus((prev) =>
          prev
            ? {
                ...prev,
                routingMode: data.config.routingMode,
                authorizedModels: data.authorizedModels,
              }
            : prev,
        );
      }
    } catch (err) {
      setProvidersError(
        err instanceof BloomApiError ? err.message : 'Unable to load AI providers.',
      );
    } finally {
      setProvidersLoading(false);
    }
  }, [authStatus?.authenticated, authToken]);

  const refreshTokenTelemetry = useCallback(async () => {
    if (!authStatus?.authenticated) return;
    setTokenTelemetryLoading(true);
    setTokenTelemetryError(null);
    try {
      const snapshot = await fetchTokenEngineTelemetry(authToken);
      setTokenTelemetry(snapshot);
    } catch (err) {
      setTokenTelemetryError(
        err instanceof BloomApiError ? err.message : 'Unable to load Token Engine telemetry.',
      );
    } finally {
      setTokenTelemetryLoading(false);
    }
  }, [authStatus?.authenticated, authToken]);

  const handleClearTokenCache = useCallback(async () => {
    if (!authStatus?.authenticated) return;
    setTokenCacheClearing(true);
    setTokenTelemetryError(null);
    try {
      await clearTokenEngineCache(authToken);
      const snapshot = await fetchTokenEngineTelemetry(authToken);
      setTokenTelemetry(snapshot);
    } catch (err) {
      setTokenTelemetryError(
        err instanceof BloomApiError ? err.message : 'Unable to clear Token Engine cache.',
      );
    } finally {
      setTokenCacheClearing(false);
    }
  }, [authStatus?.authenticated, authToken]);

  useEffect(() => {
    if (appearanceOpen && authStatus?.authenticated) {
      void refreshTokenTelemetry();
    }
  }, [appearanceOpen, authStatus?.authenticated, refreshTokenTelemetry]);

  const handleUpdateProvidersConfig = useCallback(
    async (
      patch: Partial<{
        routingMode: RoutingMode;
        privacyMode: PrivacyMode;
        allowCommunityNonSensitive: boolean;
        enabledProviders: Partial<Record<AIProviderId, boolean>>;
        authorizedFallbackProviders: Partial<Record<AIProviderId, boolean>>;
      }>,
    ) => {
      if (!authStatus?.authenticated) return;
      setProvidersError(null);
      try {
        const res = await updateProvidersConfig(authToken, patch);
        setProvidersDashboard((prev) => ({
          config: res.config,
          providers: res.providers,
          authorizedModels: res.authorizedModels,
          activity: res.activity ?? prev?.activity ?? [],
        }));
        setAuthStatus((prev) =>
          prev
            ? {
                ...prev,
                routingMode: res.config.routingMode,
                authorizedModels: res.authorizedModels,
              }
            : prev,
        );
        setPreferences((prev) => {
          const next: OwnerPreferences = {
            ...prev,
            routingMode: res.config.routingMode,
            privacyMode: res.config.privacyMode,
            allowCommunityNonSensitive: res.config.allowCommunityNonSensitive,
            enabledProviders: res.config.enabledProviders,
            authorizedFallbackProviders: res.config.authorizedFallbackProviders,
          };
          void storage.savePreferences(next);
          return next;
        });
      } catch (err) {
        setProvidersError(
          err instanceof BloomApiError ? err.message : 'Failed to update provider settings.',
        );
      }
    },
    [authStatus?.authenticated, authToken, storage],
  );

  // Restore saved non-secret provider preferences to server gateway upon unlock
  useEffect(() => {
    if (!isUnlocked) {
      syncedUnlockRef.current = false;
      return;
    }
    if (!prefsHydrated || syncedUnlockRef.current) return;
    syncedUnlockRef.current = true;

    let cancelled = false;
    (async () => {
      try {
        const res = await updateProvidersConfig(authToken, {
          routingMode: preferences.routingMode,
          privacyMode: preferences.privacyMode,
          allowCommunityNonSensitive: Boolean(preferences.allowCommunityNonSensitive),
          enabledProviders: preferences.enabledProviders,
          authorizedFallbackProviders: preferences.authorizedFallbackProviders,
        });
        if (cancelled) return;
        setProvidersDashboard({
          config: res.config,
          providers: res.providers,
          authorizedModels: res.authorizedModels,
          activity: res.activity ?? [],
        });
        setAuthStatus((prev) =>
          prev
            ? {
                ...prev,
                routingMode: res.config.routingMode,
                authorizedModels: res.authorizedModels,
              }
            : prev,
        );
      } catch {
        // Non-fatal
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    authToken,
    isUnlocked,
    prefsHydrated,
    preferences.allowCommunityNonSensitive,
    preferences.authorizedFallbackProviders,
    preferences.enabledProviders,
    preferences.privacyMode,
    preferences.routingMode,
  ]);

  const handleTestProvider = useCallback(
    async (providerId: AIProviderId): Promise<ProviderTestResult | null> => {
      if (!authStatus?.authenticated) return null;
      try {
        const result = await testProviderConnection(authToken, providerId);
        void refreshProviders();
        return result;
      } catch (err) {
        setProvidersError(
          err instanceof BloomApiError ? err.message : 'Failed to test provider connection.',
        );
        return null;
      }
    },
    [authStatus?.authenticated, authToken, refreshProviders],
  );

  const authorizedModels: AuthorizedModelInfo[] = useMemo(
    () =>
      authStatus?.authorizedModels && authStatus.authorizedModels.length > 0
        ? authStatus.authorizedModels
        : [
            {
              id: 'gemini-3.5-flash-lite',
              label: 'Gemini 3.5 Flash Lite',
              provider: 'gemini',
              tier: 'free',
              pricingTier: 'recurring_free',
              privacyTier: 'cloud_standard',
              capabilities: ['chat', 'fast', 'long_context', 'coding', 'math'],
              description: 'Fast, lightweight free tier (verified live)',
              inputTokenLimit: 1_048_576,
              outputTokenLimit: 65_536,
              isDefault: true,
              verifiedLive: true,
            },
          ],
    [authStatus?.authorizedModels],
  );

  useEffect(() => {
    if (!prefsHydrated) return;
    const serverModels = authStatus?.authorizedModels;
    if (!serverModels || serverModels.length === 0) return;
    if (
      !serverModels.some(
        (m) => m.id === preferences.defaultModel && m.provider === preferences.defaultProvider,
      )
    ) {
      const fallbackEntry =
        serverModels.find((m) => m.id === authStatus.activeModel) ?? serverModels[0];
      setPreferences((prev) => {
        const next = {
          ...prev,
          defaultProvider: fallbackEntry.provider,
          defaultModel: fallbackEntry.id,
        };
        void storage.savePreferences(next);
        return next;
      });
    }
  }, [
    authStatus?.activeModel,
    authStatus?.authorizedModels,
    preferences.defaultModel,
    preferences.defaultProvider,
    prefsHydrated,
    storage,
  ]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  const activeChatProject = useMemo(() => {
    const pid = activeConversation ? activeConversation.projectId : pendingProjectId;
    if (!pid) return null;
    return projects.find((p) => p.id === pid) ?? null;
  }, [activeConversation, pendingProjectId, projects]);

  const memorySettings: MemorySettings = preferences.memorySettings ?? DEFAULT_MEMORY_SETTINGS;
  const personality = preferences.personality ?? DEFAULT_PERSONALITY;

  const handleUpdatePreferences = useCallback(
    (partial: Partial<OwnerPreferences>) => {
      setPreferences((prev) => {
        const next = { ...prev, ...partial };
        void storage.savePreferences(next);
        return next;
      });
      if (isUnlocked && partial.personality) {
        void invalidateTokenEngineCache(authToken, 'personality_changed');
      }
    },
    [authToken, isUnlocked, storage],
  );

  const handleUpdateMemorySettings = useCallback(
    (patch: Partial<MemorySettings>) => {
      handleUpdatePreferences({
        memorySettings: { ...memorySettings, ...patch },
      });
    },
    [handleUpdatePreferences, memorySettings],
  );

  /* ----------------------------- M07 Memory CRUD ----------------------------- */

  const persistMemories = useCallback(
    (next: MemoryItem[]) => {
      setMemories(next);
      void storage.saveMemories(next);
    },
    [storage],
  );

  const handleAddMemory = useCallback(
    (input: {
      content: string;
      category: MemoryCategory;
      scope: MemoryScope;
      projectId?: string | null;
      source?: 'explicit' | 'auto_extracted';
      sourceConversationId?: string | null;
      sourceConversationTitle?: string | null;
      isPrivateChat?: boolean;
    }): { ok: boolean; message: string } => {
      if (!isUnlocked) {
        return { ok: false, message: 'Unlock Bloom before saving memories.' };
      }
      const res = addMemoryItem(memories, {
        content: input.content,
        category: input.category,
        scope: input.scope,
        projectId: input.projectId ?? null,
        source: input.source ?? 'explicit',
        sourceConversationId: input.sourceConversationId ?? null,
        sourceConversationTitle: input.sourceConversationTitle ?? null,
        isPrivateChat: input.isPrivateChat,
      });
      if (res.error) {
        return { ok: false, message: res.error };
      }
      persistMemories(res.memories);
      void invalidateTokenEngineCache(authToken, 'memory_changed', input.projectId ?? undefined);
      if (res.deduplicated) {
        return { ok: true, message: 'Updated existing matching memory (deduplicated).' };
      }
      if (res.conflictIds.length > 0) {
        return {
          ok: true,
          message: 'Saved to preview memory (potential conflict flagged for review).',
        };
      }
      return { ok: true, message: 'Saved to preview memory.' };
    },
    [authToken, isUnlocked, memories, persistMemories],
  );

  const handleUpdateMemory = useCallback(
    (
      id: string,
      patch: { content?: string; category?: MemoryCategory; resolveConflicts?: boolean },
    ): { ok: boolean; message: string } => {
      if (!isUnlocked) return { ok: false, message: 'Unlock Bloom first.' };
      const existing = memories.find((m) => m.id === id);
      const res = updateMemoryItem(memories, id, patch);
      if (res.error) return { ok: false, message: res.error };
      persistMemories(res.memories);
      void invalidateTokenEngineCache(authToken, 'memory_changed', existing?.projectId ?? undefined);
      return { ok: true, message: 'Memory updated.' };
    },
    [authToken, isUnlocked, memories, persistMemories],
  );

  const handleDeleteMemory = useCallback(
    (id: string) => {
      if (!isUnlocked) return;
      const existing = memories.find((m) => m.id === id);
      persistMemories(deleteMemoryItem(memories, id));
      void invalidateTokenEngineCache(authToken, 'memory_changed', existing?.projectId ?? undefined);
    },
    [authToken, isUnlocked, memories, persistMemories],
  );

  const handleExportMemories = useCallback(
    () => (isUnlocked ? JSON.stringify(buildMemoryExportBundle(memories), null, 2) : '{}'),
    [isUnlocked, memories],
  );

  const handleImportMemories = useCallback(
    (rawJson: string): { ok: boolean; message: string } => {
      if (!isUnlocked) return { ok: false, message: 'Unlock Bloom first.' };
      const validIds = new Set(projects.map((p) => p.id));
      const res = importMemoryExportBundle(memories, rawJson, validIds);
      if (res.error) return { ok: false, message: res.error };
      persistMemories(res.memories);
      void invalidateTokenEngineCache(authToken, 'memory_changed');
      return {
        ok: true,
        message: `Imported ${res.importedCount} memories${
          res.rejectedCount > 0 ? ` (${res.rejectedCount} blocked/skipped by safety guard)` : ''
        }.`,
      };
    },
    [authToken, isUnlocked, memories, persistMemories, projects],
  );

  /* ----------------------------- M08 Project CRUD ----------------------------- */

  const persistProjects = useCallback(
    (next: ProjectWorkspace[]) => {
      setProjects(next);
      void storage.saveProjects(next);
    },
    [storage],
  );

  const handleCreateProject = useCallback(
    (input: { name: string; description: string; customInstructions: string }) => {
      if (!isUnlocked) return;
      const now = new Date().toISOString();
      const created: ProjectWorkspace = {
        id: generateId(),
        name: input.name.trim().slice(0, 80),
        description: input.description.trim().slice(0, 400),
        customInstructions: input.customInstructions.trim().slice(0, 1200),
        archived: false,
        notes: [],
        tasks: [],
        createdAt: now,
        updatedAt: now,
        isSyntheticPreviewData: true,
      };
      persistProjects([created, ...projects]);
      setSelectedProjectId(created.id);
    },
    [isUnlocked, persistProjects, projects],
  );

  const handleUpdateProject = useCallback(
    (id: string, patch: Partial<ProjectWorkspace>) => {
      if (!isUnlocked) return;
      const now = new Date().toISOString();
      persistProjects(
        projects.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: now } : p)),
      );
      if (patch.customInstructions !== undefined || patch.name !== undefined) {
        void invalidateTokenEngineCache(authToken, 'project_changed', id);
      }
    },
    [authToken, isUnlocked, persistProjects, projects],
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      if (!isUnlocked) return;
      persistProjects(projects.filter((p) => p.id !== id));
      void invalidateTokenEngineCache(authToken, 'project_changed', id);
      // Detach project conversations cleanly to General (never silently delete chat history)
      const affected = conversations.filter((c) => c.projectId === id);
      for (const conv of affected) {
        await storage.saveConversation({ ...conv, projectId: null });
      }
      if (affected.length > 0) {
        setConversations((prev) =>
          prev.map((c) => (c.projectId === id ? { ...c, projectId: null } : c)),
        );
      }
      // Remove isolated memories scoped solely to deleted project
      persistMemories(memories.filter((m) => m.projectId !== id));
      // Detach project task plans cleanly to General
      if (taskPlans.some((tp) => tp.projectId === id)) {
        const detachedPlans = taskPlans.map((tp) =>
          tp.projectId === id ? { ...tp, projectId: null } : tp,
        );
        setTaskPlans(detachedPlans);
        void storage.saveTaskPlans(detachedPlans);
      }
      if (selectedProjectId === id) setSelectedProjectId(null);
      if (pendingProjectId === id) setPendingProjectId(null);
    },
    [
      authToken,
      conversations,
      isUnlocked,
      memories,
      pendingProjectId,
      persistMemories,
      persistProjects,
      projects,
      selectedProjectId,
      storage,
      taskPlans,
    ],
  );

  /* ----------------------- M09.2 Task Planning Controls ---------------------- */

  const persistTaskPlans = useCallback(
    (next: TaskPlan[]) => {
      setTaskPlans(next);
      void storage.saveTaskPlans(next);
    },
    [storage],
  );

  const handleGenerateTaskPlan = useCallback(
    async (input: {
      objective: string;
      preferredAgentIds: AgentId[];
      projectId: string | null;
      isPrivate: boolean;
    }): Promise<TaskPlan | null> => {
      if (!isUnlocked) return null;
      planAbortRef.current?.abort();
      const controller = new AbortController();
      planAbortRef.current = controller;

      setIsPlanning(true);
      setPlanError(null);

      const targetProject = input.projectId
        ? projects.find((p) => p.id === input.projectId) ?? null
        : null;

      // Project-isolated memory retrieval; strictly skipped on private plans
      const retrieval = retrieveRelevantMemories({
        memories,
        query: input.objective,
        activeProjectId: targetProject?.id ?? null,
        isPrivateChat: input.isPrivate,
        memoryEnabled: memorySettings.enabled,
        maxItems: memorySettings.maxRetrievedItems,
      });

      try {
        const res = await generateAgentTaskPlan(
          {
            objective: input.objective,
            preferredAgentIds:
              input.preferredAgentIds.length > 0 ? input.preferredAgentIds : undefined,
            projectId: targetProject?.id ?? null,
            isPrivateChat: input.isPrivate,
            routingMode: preferences.routingMode,
            privacyMode: input.isPrivate ? 'standard' : preferences.privacyMode,
            provider: preferences.routingMode === 'manual' ? preferences.defaultProvider : undefined,
            model: preferences.routingMode === 'manual' ? preferences.defaultModel : undefined,
            personality,
            projectContext: targetProject
              ? {
                  projectId: targetProject.id,
                  name: targetProject.name,
                  instructions: targetProject.customInstructions,
                }
              : undefined,
            memoryContext:
              !input.isPrivate && retrieval.contextSlices.length > 0
                ? retrieval.contextSlices
                : undefined,
          },
          authToken,
          controller.signal,
        );

        const nextPlans = [res.plan, ...taskPlans];
        persistTaskPlans(nextPlans);
        return res.plan;
      } catch (err) {
        if (controller.signal.aborted) {
          setPlanError('Task planning cancelled.');
          return null;
        }
        if (err instanceof BloomApiError && err.status === 401) {
          setAuthToken(null);
          setAgents([]);
          setTaskPlans([]);
          setConversations([]);
          setMemories([]);
          setProjects([]);
          setActiveConversationId(null);
          setDraft('');
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
          return null;
        }
        setPlanError(
          err instanceof BloomApiError ? err.message : 'Unable to generate task plan.',
        );
        return null;
      } finally {
        setIsPlanning(false);
        if (planAbortRef.current === controller) {
          planAbortRef.current = null;
        }
      }
    },
    [
      authToken,
      isUnlocked,
      memories,
      memorySettings.enabled,
      memorySettings.maxRetrievedItems,
      persistTaskPlans,
      personality,
      preferences.defaultModel,
      preferences.defaultProvider,
      preferences.privacyMode,
      preferences.routingMode,
      projects,
      refreshAuthStatus,
      taskPlans,
    ],
  );

  const handleCancelPlanning = useCallback(() => {
    planAbortRef.current?.abort();
    setIsPlanning(false);
  }, []);

  const handleUpdateTaskPlan = useCallback(
    (updated: TaskPlan) => {
      if (!isUnlocked) return;
      const next = taskPlansRef.current.map((p) => (p.id === updated.id ? updated : p));
      persistTaskPlans(next);
    },
    [isUnlocked, persistTaskPlans],
  );

  const handleDeleteTaskPlan = useCallback(
    (id: string) => {
      if (!isUnlocked) return;
      const target = taskPlansRef.current.find((p) => p.id === id);
      if (target && (target.status === 'executing' || target.status === 'paused')) {
        void cancelAgentTaskPlan(id, authToken).catch(() => {});
      }
      if (executingPlanId === id) {
        execAbortRef.current?.abort();
        setExecutingPlanId(null);
      }
      persistTaskPlans(taskPlansRef.current.filter((p) => p.id !== id));
    },
    [authToken, executingPlanId, isUnlocked, persistTaskPlans],
  );

  const handleReviewTaskPlan = useCallback(
    async (plan: TaskPlan): Promise<boolean> => {
      if (!isUnlocked) return false;
      setExecutionError(null);
      try {
        const res = await reviewAgentTaskPlan(
          plan.id,
          {
            objective: plan.objective,
            summary: plan.summary,
            projectId: plan.projectId,
            isPrivate: plan.isPrivate,
            steps: plan.steps.map((s) => ({
              id: s.id,
              order: s.order,
              title: s.title,
              description: s.description,
              agentId: s.agentId,
              dependsOn: s.dependsOn,
              expectedOutput: s.expectedOutput,
              complexity: s.complexity,
              status: s.status === 'cancelled' ? 'cancelled' : s.status === 'edited' ? 'edited' : 'planned',
            })),
          },
          authToken,
        );
        const now = new Date().toISOString();
        const next = taskPlansRef.current.map((p) =>
          p.id === plan.id
            ? {
                ...p,
                status: res.status,
                reviewedAt: res.reviewedAt,
                steps: res.steps,
                projectId: res.projectId,
                isPrivate: res.isPrivate,
                updatedAt: now,
              }
            : p,
        );
        persistTaskPlans(next);
        return true;
      } catch (err) {
        if (err instanceof BloomApiError && err.status === 401) {
          execAbortRef.current?.abort();
          setAuthToken(null);
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
          return false;
        }
        setExecutionError(
          err instanceof BloomApiError ? err.message : 'Unable to approve plan for execution.',
        );
        return false;
      }
    },
    [authToken, isUnlocked, persistTaskPlans, refreshAuthStatus],
  );

  const handleCancelTaskPlan = useCallback(
    async (planId: string): Promise<void> => {
      if (!isUnlocked) return;
      setExecutionError(null);
      try {
        // Authoritatively cancel server-side FIRST so the server never mistakes cancellation for an unexpected stream disconnect
        await cancelAgentTaskPlan(planId, authToken);
      } catch (err) {
        if (err instanceof BloomApiError && err.status === 401) {
          execAbortRef.current?.abort();
          setAuthToken(null);
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
          return;
        }
        setExecutionError(
          err instanceof BloomApiError ? err.message : 'Unable to cancel task plan.',
        );
        return;
      }

      if (executingPlanId === planId) {
        execAbortRef.current?.abort();
      }

      const now = new Date().toISOString();
      const next = taskPlansRef.current.map((p) =>
        p.id === planId
          ? {
              ...p,
              status: 'cancelled' as const,
              pauseRequested: false,
              stopReason: 'cancelled_by_owner' as const,
              updatedAt: now,
              steps: p.steps.map((s) =>
                s.status === 'running' || s.status === 'pending'
                  ? { ...s, status: 'cancelled' as const }
                  : s,
              ),
            }
          : p,
      );
      persistTaskPlans(next);
      if (executingPlanId === planId) {
        setExecutingPlanId(null);
      }
    },
    [authToken, executingPlanId, isUnlocked, persistTaskPlans, refreshAuthStatus],
  );

  const handleEmergencyStopPropagated = useCallback(
    (propagation?: import('./types/bloom').EmergencyStopPropagationSummary) => {
      planAbortRef.current?.abort();
      execAbortRef.current?.abort();
      setIsPlanning(false);
      setExecutingPlanId(null);
      setExecutionError('Emergency Stop active: active agent runs aborted and cancelled.');

      const affectedIds = new Set(propagation?.affectedPlanIds ?? []);
      const now = new Date().toISOString();
      let changed = false;
      const stoppedRunningPlans: TaskPlan[] = [];

      const next = taskPlansRef.current.map((p) => {
        const shouldCancel =
          p.status === 'executing' || p.status === 'paused' || affectedIds.has(p.id);
        if (!shouldCancel || p.status === 'completed' || p.status === 'cancelled') {
          return p;
        }
        changed = true;
        if (p.status === 'executing') {
          stoppedRunningPlans.push(p);
        }
        return {
          ...p,
          status: 'cancelled' as const,
          pauseRequested: false,
          stopReason: 'emergency_stop' as const,
          interruptedNotice:
            'Stopped immediately by owner Emergency Stop. Cancelled work cannot auto-resume.',
          updatedAt: now,
          steps: p.steps.map((s) =>
            s.status === 'running' || s.status === 'pending'
              ? { ...s, status: 'cancelled' as const }
              : s,
          ),
        };
      });

      if (changed) {
        persistTaskPlans(next);
      }

      if (stoppedRunningPlans.length > 0) {
        setActivityEvents((prev) => {
          let updated = prev;
          for (const plan of stoppedRunningPlans) {
            const completedSteps = plan.steps.filter((s) => s.status === 'completed').length;
            updated = appendAgentActivityEvent(
              updated,
              plan,
              {
                type: 'execution_finished',
                planId: plan.id,
                status: 'cancelled',
                stopReason: 'emergency_stop',
                summary: {
                  totalSteps: plan.steps.length,
                  completedSteps,
                  failedSteps: plan.steps.filter((s) => s.status === 'failed').length,
                  blockedSteps: plan.steps.filter((s) => s.status === 'blocked').length,
                  cancelledSteps: plan.steps.filter(
                    (s) => s.status === 'running' || s.status === 'pending' || s.status === 'cancelled',
                  ).length,
                  totalLatencyMs: 0,
                  tokenUsageSource: 'unknown',
                  tokenOptimizationApplied: true,
                  stopReason: 'emergency_stop',
                  recoveryNotice:
                    'Stopped immediately by owner Emergency Stop. Cancelled work cannot auto-resume.',
                  startedAt: plan.executionSummary?.startedAt ?? plan.updatedAt,
                  completedAt: now,
                },
              },
              agents,
              now,
            );
          }
          return updated;
        });
      }
    },
    [agents, persistTaskPlans],
  );

  const handlePauseTaskPlan = useCallback(
    async (planId: string): Promise<void> => {
      if (!isUnlocked) return;
      setExecutionError(null);
      try {
        const res = await pauseAgentTaskPlan(planId, authToken);
        const now = new Date().toISOString();
        const next = taskPlansRef.current.map((p) =>
          p.id === planId
            ? {
                ...p,
                status: res.alreadyPaused ? ('paused' as const) : p.status,
                pauseRequested: res.pauseRequested,
                updatedAt: now,
              }
            : p,
        );
        persistTaskPlans(next);
      } catch (err) {
        if (err instanceof BloomApiError && err.status === 401) {
          execAbortRef.current?.abort();
          setAuthToken(null);
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
          return;
        }
        setExecutionError(
          err instanceof BloomApiError ? err.message : 'Unable to pause task plan.',
        );
      }
    },
    [authToken, isUnlocked, persistTaskPlans, refreshAuthStatus],
  );

  const runPlanExecutionStream = useCallback(
    async (
      plan: TaskPlan,
      mode: 'execute' | 'resume' | 'retry',
      retryStepId?: string,
    ): Promise<void> => {
      if (!isUnlocked || executingPlanId) return;
      if (mode === 'execute' && plan.status !== 'reviewed') return;
      if (mode === 'resume' && plan.status !== 'paused') return;
      if (mode === 'retry' && plan.status !== 'failed') return;

      execAbortRef.current?.abort();
      const controller = new AbortController();
      execAbortRef.current = controller;
      setExecutingPlanId(plan.id);
      setExecutionError(null);

      const targetProject = plan.projectId
        ? projects.find((p) => p.id === plan.projectId) ?? null
        : null;

      // Project-isolated memory retrieval; strictly skipped for private plans
      const retrieval = retrieveRelevantMemories({
        memories,
        query: plan.objective,
        activeProjectId: targetProject?.id ?? null,
        isPrivateChat: plan.isPrivate,
        memoryEnabled: memorySettings.enabled,
        maxItems: Math.min(memorySettings.maxRetrievedItems, 4),
      });

      const mutatePlan = (updater: (current: TaskPlan) => TaskPlan, saveNow: boolean) => {
        const next = taskPlansRef.current.map((p) => (p.id === plan.id ? updater(p) : p));
        taskPlansRef.current = next;
        setTaskPlans(next);
        if (saveNow) {
          void storage.saveTaskPlans(next);
        }
      };

      const idempotencyKey = `${mode}_${plan.id.slice(0, 14)}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;

      const basePayload = {
        routingMode: preferences.routingMode,
        privacyMode: plan.isPrivate ? ('standard' as const) : preferences.privacyMode,
        provider: preferences.routingMode === 'manual' ? preferences.defaultProvider : undefined,
        model: preferences.routingMode === 'manual' ? preferences.defaultModel : undefined,
        personality,
        projectContext: targetProject
          ? {
              projectId: targetProject.id,
              name: targetProject.name,
              instructions: targetProject.customInstructions,
            }
          : undefined,
        memoryContext:
          !plan.isPrivate && retrieval.contextSlices.length > 0
            ? retrieval.contextSlices
            : undefined,
        idempotencyKey,
      };

      let receivedTerminalFinish = false;

      const onStreamEvent = (event: import('./types/bloom').TaskExecutionStreamEvent) => {
        const now = new Date().toISOString();
        const currentPlanSnapshot =
          taskPlansRef.current.find((p) => p.id === plan.id) ?? plan;
        if (event.type !== 'step_delta') {
          setActivityEvents((prev) =>
            appendAgentActivityEvent(prev, currentPlanSnapshot, event, agents, now),
          );
        }
        if (event.type === 'execution_started') {
          setExecutionStartedAtByPlan((prev) => ({
            ...prev,
            [plan.id]: prev[plan.id] && mode !== 'execute' ? prev[plan.id] : event.startedAt || now,
          }));
          const queued = new Set(event.orderedStepIds);
          const preserved = new Set(event.preservedCompletedStepIds ?? []);
          mutatePlan(
            (curr) => ({
              ...curr,
              status: 'executing',
              pauseRequested: false,
              stopReason: undefined,
              interruptedNotice: undefined,
              retryCount: event.retryCycle ?? curr.retryCount,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                queued.has(s.id) && !preserved.has(s.id)
                  ? { ...s, status: 'pending', execution: undefined }
                  : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'pause_requested') {
          mutatePlan(
            (curr) => ({
              ...curr,
              pauseRequested: true,
              updatedAt: now,
            }),
            false,
          );
        } else if (event.type === 'execution_paused') {
          mutatePlan(
            (curr) => ({
              ...curr,
              status: 'paused',
              pauseRequested: false,
              stopReason: 'paused_by_owner',
              interruptedNotice: event.summary.recoveryNotice,
              executionSummary: event.summary,
              updatedAt: now,
            }),
            true,
          );
        } else if (event.type === 'step_retrying') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? { ...s, retryCount: Math.max(0, event.attempt - 1) }
                  : s,
              ),
            }),
            false,
          );
        } else if (event.type === 'step_started') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      status: 'running',
                      execution: {
                        output: '',
                        upstreamStepIds: event.upstreamStepIds,
                        startedAt: event.startedAt,
                        attempt: event.attempt,
                      },
                    }
                  : s,
              ),
            }),
            false,
          );
        } else if (event.type === 'step_delta') {
          mutatePlan(
            (curr) => ({
              ...curr,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      execution: {
                        ...(s.execution ?? { output: '' }),
                        output: `${s.execution?.output ?? ''}${event.text}`,
                      },
                    }
                  : s,
              ),
            }),
            false,
          );
        } else if (event.type === 'step_completed') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? { ...s, status: 'completed', execution: event.result }
                  : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'step_failed') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? { ...s, status: 'failed', execution: event.result }
                  : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'step_blocked') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      status: 'blocked',
                      execution: {
                        output: '',
                        errorCode: 'DEPENDENCY_BLOCKED',
                        errorMessage: event.reason,
                      },
                    }
                  : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'step_cancelled') {
          mutatePlan(
            (curr) => ({
              ...curr,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      status: 'cancelled',
                      execution: {
                        ...(s.execution ?? { output: '' }),
                        errorCode: 'CANCELLED',
                        errorMessage: event.reason,
                      },
                    }
                  : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'execution_interrupted') {
          mutatePlan(
            (curr) => ({
              ...curr,
              status: 'interrupted',
              pauseRequested: false,
              stopReason: event.reason,
              interruptedNotice: event.message,
              executionSummary: event.summary,
              updatedAt: now,
              steps: curr.steps.map((s) =>
                s.status === 'running' ? { ...s, status: 'pending' as const } : s,
              ),
            }),
            true,
          );
        } else if (event.type === 'execution_finished') {
          receivedTerminalFinish = true;
          mutatePlan(
            (curr) => ({
              ...curr,
              status: event.status,
              pauseRequested: false,
              stopReason: event.stopReason ?? event.summary.stopReason,
              retryCount: event.summary.retryCyclesUsed ?? curr.retryCount,
              maxRetries: event.summary.maxRetryCycles ?? curr.maxRetries,
              interruptedNotice: event.summary.recoveryNotice,
              executionSummary: event.summary,
              updatedAt: now,
            }),
            true,
          );
          // Event-driven one-shot M06A telemetry sync upon execution completion (no polling)
          void refreshTokenTelemetry();
        }
      };

      try {
        if (mode === 'resume') {
          await streamResumeAgentTaskPlan(
            plan.id,
            basePayload,
            authToken,
            onStreamEvent,
            controller.signal,
          );
        } else if (mode === 'retry') {
          await streamRetryAgentTaskPlan(
            plan.id,
            { ...basePayload, stepId: retryStepId },
            authToken,
            onStreamEvent,
            controller.signal,
          );
        } else {
          await streamExecuteAgentTaskPlan(
            plan.id,
            basePayload,
            authToken,
            onStreamEvent,
            controller.signal,
          );
        }
      } catch (err) {
        if (controller.signal.aborted) {
          // Cancellation or lock abort already handled cleanly
        } else if (err instanceof BloomApiError && err.status === 401) {
          mutatePlan(
            (curr) =>
              curr.status === 'executing'
                ? {
                    ...curr,
                    status: 'interrupted',
                    pauseRequested: false,
                    stopReason: 'auth_failed',
                    interruptedNotice:
                      'Execution stopped because owner authentication expired or was revoked.',
                    steps: curr.steps.map((s) =>
                      s.status === 'running' ? { ...s, status: 'pending' as const } : s,
                    ),
                  }
                : curr,
            true,
          );
          setAuthToken(null);
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
        } else {
          const message =
            err instanceof BloomApiError
              ? err.message
              : 'Execution stream disconnected before finishing. Completed steps saved locally are preserved.';
          setExecutionError(message);
          if (!receivedTerminalFinish) {
            mutatePlan(
              (curr) =>
                curr.status === 'executing'
                  ? {
                      ...curr,
                      status: 'interrupted',
                      pauseRequested: false,
                      stopReason: 'stream_disconnected',
                      interruptedNotice:
                        'Execution stream was interrupted. Completed outputs are preserved locally, but ephemeral preview storage cannot guarantee automatic recovery.',
                      steps: curr.steps.map((s) =>
                        s.status === 'running' ? { ...s, status: 'pending' as const } : s,
                      ),
                    }
                  : curr,
              true,
            );
          }
        }
      } finally {
        setExecutingPlanId((curr) => (curr === plan.id ? null : curr));
        if (execAbortRef.current === controller) {
          execAbortRef.current = null;
        }
      }
    },
    [
      agents,
      authToken,
      executingPlanId,
      isUnlocked,
      memories,
      memorySettings.enabled,
      memorySettings.maxRetrievedItems,
      personality,
      preferences.defaultModel,
      preferences.defaultProvider,
      preferences.privacyMode,
      preferences.routingMode,
      projects,
      refreshAuthStatus,
      refreshTokenTelemetry,
      storage,
    ],
  );

  const handleExecuteTaskPlan = useCallback(
    async (plan: TaskPlan): Promise<void> => runPlanExecutionStream(plan, 'execute'),
    [runPlanExecutionStream],
  );

  const handleResumeTaskPlan = useCallback(
    async (plan: TaskPlan): Promise<void> => runPlanExecutionStream(plan, 'resume'),
    [runPlanExecutionStream],
  );

  const handleRetryTaskPlan = useCallback(
    async (plan: TaskPlan, stepId?: string): Promise<void> =>
      runPlanExecutionStream(plan, 'retry', stepId),
    [runPlanExecutionStream],
  );

  const handleRefreshSpecialistStep = useCallback(
    async (planId: string, stepId: string): Promise<TaskPlan | null> => {
      if (!isUnlocked) {
        setAuthGateOpen(true);
        return null;
      }
      setExecutionError(null);
      try {
        const res = await createAgentPlanRefreshRevision(planId, stepId, authToken);
        const nextPlans = [res.plan, ...taskPlansRef.current];
        taskPlansRef.current = nextPlans;
        setTaskPlans(nextPlans);
        void storage.saveTaskPlans(nextPlans);
        return res.plan;
      } catch (err) {
        if (err instanceof BloomApiError && err.status === 401) {
          execAbortRef.current?.abort();
          setAuthToken(null);
          void refreshAuthStatus(null);
          setAuthGateOpen(true);
          return null;
        }
        setExecutionError(
          err instanceof BloomApiError
            ? err.message
            : 'Unable to create refresh revision for that step.',
        );
        return null;
      }
    },
    [authToken, isUnlocked, refreshAuthStatus, storage],
  );

  const handleDraftChange = useCallback(
    (text: string) => {
      setDraft(text);
      void storage.saveDraft(activeConversationId ?? 'new', text);
    },
    [activeConversationId, storage],
  );

  const persistConversation = useCallback(
    async (conv: Conversation) => {
      const saved = await storage.saveConversation(conv);
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === saved.id);
        const list = exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...prev];
        return [...list].sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        );
      });
      return saved;
    },
    [storage],
  );

  const handleMoveConversationToProject = useCallback(
    async (conversationId: string, projectId: string | null) => {
      if (!isUnlocked) return;
      const target = conversations.find((c) => c.id === conversationId);
      if (!target) return;
      await persistConversation({ ...target, projectId });
    },
    [conversations, isUnlocked, persistConversation],
  );

  /* ----------------------------- Streaming Turn ----------------------------- */

  const runStreamingTurn = useCallback(
    async (
      targetConversation: Conversation,
      promptText: string,
      historyBeforeTurn: ChatMessage[],
      assistantPlaceholderId: string,
      options?: { bypassCache?: boolean },
    ) => {
      if (inFlightTurnRef.current) return;
      inFlightTurnRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsStreaming(true);
      setMascotMood('thinking');

      let workingConversation = targetConversation;
      let accumulatedText = '';
      let resolvedModel: string | undefined;
      let resolvedProvider = preferences.defaultProvider;
      let finalized = false;
      const attemptIdempotencyKey = generateId();
      const turnStartedAt = Date.now();

      const isPrivate = Boolean(workingConversation.isPrivate);
      const convProject = workingConversation.projectId
        ? projects.find((p) => p.id === workingConversation.projectId) ?? null
        : null;

      // M07 relevant memory retrieval (strictly disabled for private chats & isolated to active project)
      const retrieval = retrieveRelevantMemories({
        memories,
        query: promptText,
        activeProjectId: convProject?.id ?? null,
        isPrivateChat: isPrivate,
        memoryEnabled: memorySettings.enabled,
        maxItems: memorySettings.maxRetrievedItems,
      });

      const updateAssistantMessage = (patch: Partial<ChatMessage>) => {
        workingConversation = {
          ...workingConversation,
          updatedAt: new Date().toISOString(),
          messages: workingConversation.messages.map((m) =>
            m.id === assistantPlaceholderId ? { ...m, ...patch } : m,
          ),
        };
        setConversations((prev) =>
          prev.map((c) => (c.id === workingConversation.id ? workingConversation : c)),
        );
      };

      try {
        await streamBloomChat(
          {
            conversationId: workingConversation.id,
            message: promptText,
            history: historyBeforeTurn
              .filter((m) => m.status !== 'error' && m.content.trim().length > 0)
              .map((m) => ({ role: m.role, content: m.content })),
            routingMode: preferences.routingMode,
            privacyMode: preferences.privacyMode,
            provider: preferences.routingMode === 'manual' ? preferences.defaultProvider : undefined,
            model: preferences.routingMode === 'manual' ? preferences.defaultModel : undefined,
            clientIdempotencyKey: attemptIdempotencyKey,
            isPrivateChat: isPrivate,
            bypassCache: options?.bypassCache,
            personality,
            projectContext: convProject
              ? {
                  projectId: convProject.id,
                  name: convProject.name,
                  instructions: convProject.customInstructions,
                }
              : undefined,
            memoryContext: retrieval.contextSlices.length > 0 ? retrieval.contextSlices : undefined,
          },
          authToken,
          (event) => {
            if (event.type === 'meta') {
              resolvedModel = event.model;
              resolvedProvider = event.provider;
              updateAssistantMessage({
                provider: event.provider,
                modelId: event.model,
                routingMode: event.routingMode ?? preferences.routingMode,
                fallback: event.fallback,
                tokenEngine: {
                  reused: Boolean(event.reused),
                  reuseSource: event.reuseSource,
                  complexityTier: event.complexityTier,
                  estimatedContextCharsTrimmed: event.estimatedContextCharsTrimmed,
                  estimatedContextTokensTrimmed: event.estimatedContextTokensTrimmed,
                  historicalBaselineTokensAvoided: event.historicalBaselineTokensAvoided,
                  historicalBaselineKnown: event.historicalBaselineKnown,
                },
              });
            } else if (event.type === 'delta') {
              accumulatedText += event.text;
              setMascotMood('replying');
              updateAssistantMessage({
                content: accumulatedText,
                status: 'streaming',
              });
            } else if (event.type === 'done') {
              finalized = true;
              setMascotMood('idle');
              updateAssistantMessage({
                content: accumulatedText,
                status: 'complete',
                provider: resolvedProvider,
                modelId: resolvedModel,
                tokenUsage: event.usage,
                latencyMs: event.latencyMs ?? Date.now() - turnStartedAt,
                errorCode: undefined,
                errorMessage: undefined,
              });
              void persistConversation(workingConversation);
            } else if (event.type === 'error') {
              finalized = true;
              setMascotMood('error');
              updateAssistantMessage({
                status: 'error',
                errorCode: event.code,
                errorMessage: event.message,
              });
              void persistConversation(workingConversation);
            }
          },
          controller.signal,
        );

        if (!finalized) {
          setMascotMood('idle');
          updateAssistantMessage({
            content: accumulatedText,
            status: accumulatedText.trim().length > 0 ? 'complete' : 'cancelled',
            provider: resolvedProvider,
            modelId: resolvedModel,
            latencyMs: Date.now() - turnStartedAt,
          });
        }
        await persistConversation(workingConversation);
      } catch (err) {
        if (controller.signal.aborted) {
          setMascotMood('idle');
          updateAssistantMessage({
            content: accumulatedText,
            status: 'cancelled',
          });
          await persistConversation(workingConversation);
        } else {
          setMascotMood('error');
          const message =
            err instanceof BloomApiError
              ? err.message
              : 'Unable to reach Bloom streaming endpoint.';
          const code = err instanceof BloomApiError ? err.code : 'NETWORK_ERROR';
          if (err instanceof BloomApiError && err.status === 401) {
            planAbortRef.current?.abort();
            setAuthToken(null);
            setAgents([]);
            setTaskPlans([]);
            setConversations([]);
            setMemories([]);
            setProjects([]);
            setActiveConversationId(null);
            setDraft('');
            void refreshAuthStatus(null);
            setAuthGateOpen(true);
            return;
          }
          updateAssistantMessage({
            status: 'error',
            errorCode: code,
            errorMessage: message,
          });
          await persistConversation(workingConversation);
        }
      } finally {
        inFlightTurnRef.current = false;
        setIsStreaming(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      authToken,
      memories,
      memorySettings.enabled,
      memorySettings.maxRetrievedItems,
      persistConversation,
      personality,
      preferences.defaultModel,
      preferences.defaultProvider,
      preferences.privacyMode,
      preferences.routingMode,
      projects,
      refreshAuthStatus,
    ],
  );

  const handleSend = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || isStreaming || inFlightTurnRef.current) return;

      if (!authStatus?.authenticated) {
        setAuthGateOpen(true);
        return;
      }

      setDraft('');
      void storage.saveDraft(activeConversationId ?? 'new', '');

      const now = new Date().toISOString();
      const convId = activeConversation?.id ?? generateId();
      const convProjectId = activeConversation ? activeConversation.projectId ?? null : pendingProjectId;
      const isPrivate = activeConversation ? Boolean(activeConversation.isPrivate) : pendingPrivateChat;

      const userMessage: ChatMessage = {
        id: generateId(),
        conversationId: convId,
        role: 'user',
        content: cleaned,
        createdAt: now,
        status: 'complete',
      };
      const assistantMessage: ChatMessage = {
        id: generateId(),
        conversationId: convId,
        role: 'assistant',
        content: '',
        createdAt: now,
        status: 'streaming',
      };

      const priorMessages = activeConversation?.messages ?? [];
      const nextConversation: Conversation = activeConversation
        ? {
            ...activeConversation,
            updatedAt: now,
            messages: [...priorMessages, userMessage, assistantMessage],
          }
        : {
            id: convId,
            title: deriveThreadTitle(cleaned),
            createdAt: now,
            updatedAt: now,
            revision: 1,
            isSyntheticDevData: true,
            projectId: convProjectId,
            isPrivate,
            messages: [userMessage, assistantMessage],
          };

      // M07 optional conservative auto-memory extraction (strictly skipped on Private Chats)
      if (memorySettings.enabled && memorySettings.autoExtract && !isPrivate) {
        const extracted = extractAutoMemoriesFromMessage(cleaned, { isPrivateChat: isPrivate });
        if (extracted.length > 0) {
          let updatedList = memories;
          for (const candidate of extracted) {
            const res = addMemoryItem(updatedList, {
              content: candidate.content,
              category: candidate.category,
              scope: convProjectId ? 'project' : 'global',
              projectId: convProjectId,
              source: 'auto_extracted',
              sourceConversationId: convId,
              sourceConversationTitle: nextConversation.title,
              isPrivateChat: isPrivate,
            });
            if (!res.error) updatedList = res.memories;
          }
          if (updatedList !== memories) {
            persistMemories(updatedList);
          }
        }
      }

      setActiveConversationId(convId);
      setPendingProjectId(null);
      setPendingPrivateChat(false);
      void storage.saveActiveConversationId(convId);
      await persistConversation(nextConversation);
      await runStreamingTurn(nextConversation, cleaned, priorMessages, assistantMessage.id);
    },
    [
      activeConversation,
      activeConversationId,
      authStatus?.authenticated,
      isStreaming,
      memories,
      memorySettings.autoExtract,
      memorySettings.enabled,
      pendingPrivateChat,
      pendingProjectId,
      persistConversation,
      persistMemories,
      runStreamingTurn,
      storage,
    ],
  );

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleRetryMessage = useCallback(
    async (errorAssistantMsgId: string) => {
      if (!activeConversation || isStreaming || !authStatus?.authenticated) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === errorAssistantMsgId);
      if (idx <= 0) return;

      const userTurn = [...activeConversation.messages.slice(0, idx)]
        .reverse()
        .find((m) => m.role === 'user');
      if (!userTurn) return;

      const historyBefore = activeConversation.messages.slice(
        0,
        activeConversation.messages.findIndex((m) => m.id === userTurn.id),
      );

      const resetConv: Conversation = {
        ...activeConversation,
        messages: activeConversation.messages.map((m) =>
          m.id === errorAssistantMsgId
            ? {
                ...m,
                content: '',
                status: 'streaming',
                errorCode: undefined,
                errorMessage: undefined,
                tokenEngine: undefined,
              }
            : m,
        ),
      };
      await persistConversation(resetConv);
      await runStreamingTurn(resetConv, userTurn.content, historyBefore, errorAssistantMsgId);
    },
    [activeConversation, authStatus?.authenticated, isStreaming, persistConversation, runStreamingTurn],
  );

  const handleRefreshReusedMessage = useCallback(
    async (reusedAssistantMsgId: string) => {
      if (!activeConversation || isStreaming || !authStatus?.authenticated) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === reusedAssistantMsgId);
      if (idx <= 0) return;

      const userTurn = [...activeConversation.messages.slice(0, idx)]
        .reverse()
        .find((m) => m.role === 'user');
      if (!userTurn) return;

      const historyBefore = activeConversation.messages.slice(
        0,
        activeConversation.messages.findIndex((m) => m.id === userTurn.id),
      );

      const resetConv: Conversation = {
        ...activeConversation,
        messages: activeConversation.messages.map((m) =>
          m.id === reusedAssistantMsgId
            ? {
                ...m,
                content: '',
                status: 'streaming',
                errorCode: undefined,
                errorMessage: undefined,
                tokenUsage: undefined,
                tokenEngine: undefined,
              }
            : m,
        ),
      };
      await persistConversation(resetConv);
      await runStreamingTurn(resetConv, userTurn.content, historyBefore, reusedAssistantMsgId, {
        bypassCache: true,
      });
    },
    [activeConversation, authStatus?.authenticated, isStreaming, persistConversation, runStreamingTurn],
  );

  const handleEditAndResend = useCallback(
    async (userMessageId: string, nextContent: string) => {
      if (!activeConversation || isStreaming || !authStatus?.authenticated) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === userMessageId);
      if (idx < 0) return;

      const now = new Date().toISOString();
      const historyBefore = activeConversation.messages.slice(0, idx);
      const editedUserMsg: ChatMessage = {
        ...activeConversation.messages[idx],
        content: nextContent,
        createdAt: now,
      };
      const newAssistantMsg: ChatMessage = {
        id: generateId(),
        conversationId: activeConversation.id,
        role: 'assistant',
        content: '',
        createdAt: now,
        status: 'streaming',
      };

      const nextConv: Conversation = {
        ...activeConversation,
        updatedAt: now,
        messages: [...historyBefore, editedUserMsg, newAssistantMsg],
      };

      await persistConversation(nextConv);
      await runStreamingTurn(nextConv, nextContent, historyBefore, newAssistantMsg.id);
    },
    [activeConversation, authStatus?.authenticated, isStreaming, persistConversation, runStreamingTurn],
  );

  const handleRegenerateLatest = useCallback(async () => {
    if (!activeConversation || isStreaming) return;
    const latestAssistant = [...activeConversation.messages]
      .reverse()
      .find((m) => m.role === 'assistant');
    if (!latestAssistant) return;
    await handleRetryMessage(latestAssistant.id);
  }, [activeConversation, handleRetryMessage, isStreaming]);

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setMascotMood('idle');
    setActiveConversationId(null);
    setPendingProjectId(null);
    setPendingPrivateChat(false);
    void storage.saveActiveConversationId(null);
  }, [storage]);

  const handleStartProjectChat = useCallback(
    (projectId: string) => {
      abortRef.current?.abort();
      setIsStreaming(false);
      setMascotMood('idle');
      setActiveConversationId(null);
      setPendingProjectId(projectId);
      setPendingPrivateChat(false);
      setActiveView('chat');
      void storage.saveActiveConversationId(null);
    },
    [storage],
  );

  const handleSelectConversation = useCallback(
    (id: string) => {
      abortRef.current?.abort();
      setIsStreaming(false);
      setMascotMood('idle');
      setPendingProjectId(null);
      setPendingPrivateChat(false);
      setActiveConversationId(id);
      void storage.saveActiveConversationId(id);
    },
    [storage],
  );

  const handleRenameConversation = useCallback(
    async (id: string, nextTitle: string) => {
      if (!isUnlocked) return;
      const target = conversations.find((c) => c.id === id);
      if (!target) return;
      await persistConversation({ ...target, title: nextTitle });
    },
    [conversations, isUnlocked, persistConversation],
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      if (!isUnlocked) return;
      await storage.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMascotMood('idle');
      }
    },
    [activeConversationId, isUnlocked, storage],
  );

  const handleClearSyntheticData = useCallback(async () => {
    abortRef.current?.abort();
    planAbortRef.current?.abort();
    execAbortRef.current?.abort();
    await storage.clearSyntheticData();
    setConversations([]);
    setMemories([]);
    setProjects([]);
    setTaskPlans([]);
    setPlanError(null);
    setExecutingPlanId(null);
    setExecutionError(null);
    setActiveConversationId(null);
    setSelectedProjectId(null);
    setPendingProjectId(null);
    setDraft('');
    setMascotMood('idle');
    setAppearanceOpen(false);
  }, [storage]);

  const handleUnlockPreview = useCallback(
    async (passcode: string) => {
      const result = await unlockIsolatedOwnerSession(passcode);
      setAuthToken(result.accessToken);
      await refreshAuthStatus(result.accessToken);
    },
    [refreshAuthStatus],
  );

  const handleLoginSupabase = useCallback(
    async (email: string, password: string) => {
      await loginSupabaseOwner(email, password);
      setAuthToken(null);
      const status = await refreshAuthStatus(null);
      if (!status?.authenticated) {
        throw new Error('Unable to verify authenticated owner session.');
      }
    },
    [refreshAuthStatus],
  );

  const handleLogout = useCallback(async () => {
    abortRef.current?.abort();
    planAbortRef.current?.abort();
    execAbortRef.current?.abort();
    setIsStreaming(false);
    setIsPlanning(false);
    setExecutingPlanId(null);
    setPlanError(null);
    setExecutionError(null);
    setMascotMood('idle');
    setActivityEvents([]);
    setExecutionStartedAtByPlan({});
    setAgents([]);
    setTaskPlans([]);
    setConversations([]);
    setMemories([]);
    setProjects([]);
    setActiveConversationId(null);
    setSelectedProjectId(null);
    setDraft('');
    await logoutOwnerSession(authToken);
    setAuthToken(null);
    await refreshAuthStatus(null);
  }, [authToken, refreshAuthStatus]);

  const openTaskCount = useMemo(
    () =>
      projects
        .filter((p) => !p.archived)
        .reduce((acc, p) => acc + p.tasks.filter((t) => t.status !== 'done').length, 0),
    [projects],
  );

  const latestAssistantReply = useMemo(() => {
    const msgs = activeConversation?.messages ?? [];
    const last = [...msgs]
      .reverse()
      .find((m) => m.role === 'assistant' && m.status === 'complete' && m.content.trim().length > 0);
    return last?.content ?? null;
  }, [activeConversation]);

  const activeProviderLabel =
    preferences.routingMode === 'auto'
      ? 'Auto (Smart Free)'
      : `${preferences.defaultProvider}/${preferences.defaultModel}`;

  return (
    <div className="bloom-app-shell flex w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        conversations={conversations}
        projects={projects}
        memoryCount={memories.length}
        taskPlanCount={taskPlans.length}
        researchCount={researchCount}
        activeConversationId={activeConversationId}
        desktopOpen={preferences.sidebarOpen}
        mobileOpen={mobileDrawerOpen}
        onCloseMobile={() => setMobileDrawerOpen(false)}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onMoveConversationToProject={(convId, projId) =>
          void handleMoveConversationToProject(convId, projId)
        }
        onOpenAppearance={() => setAppearanceOpen(true)}
        onOpenAuthGate={() => setAuthGateOpen(true)}
        authStatus={authStatus}
      />

      {activeView === 'agents' ? (
        <AgentsWorkspace
          isUnlocked={isUnlocked}
          authToken={authToken}
          onSessionExpired={() => {
            setAuthToken(null);
            void refreshAuthStatus(null);
          }}
          agents={agents}
          agentsLoading={agentsLoading}
          plans={taskPlans}
          projects={projects}
          isPlanning={isPlanning}
          planError={planError}
          executingPlanId={executingPlanId}
          executionStartedAtByPlan={executionStartedAtByPlan}
          activityEvents={activityEvents}
          executionError={executionError}
          tokenTelemetry={tokenTelemetry}
          tokenTelemetryLoading={tokenTelemetryLoading}
          onRefreshTokenTelemetry={() => void refreshTokenTelemetry()}
          onGeneratePlan={handleGenerateTaskPlan}
          onCancelPlanning={handleCancelPlanning}
          onUpdatePlan={handleUpdateTaskPlan}
          onReviewPlan={handleReviewTaskPlan}
          onCancelPlan={handleCancelTaskPlan}
          onExecutePlan={handleExecuteTaskPlan}
          onPausePlan={handlePauseTaskPlan}
          onResumePlan={handleResumeTaskPlan}
          onRetryPlan={handleRetryTaskPlan}
          onRefreshSpecialistStep={handleRefreshSpecialistStep}
          onDeletePlan={handleDeleteTaskPlan}
          onEmergencyStopPropagated={handleEmergencyStopPropagated}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : activeView === 'research' ? (
        <ResearchWorkspace
          isUnlocked={isUnlocked}
          authToken={authToken}
          projects={projects}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
          onHistoryCountChange={setResearchCount}
        />
      ) : activeView === 'desktop' ? (
        <DesktopControlWorkspace
          isUnlocked={isUnlocked}
          authToken={authToken}
          projects={projects}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : activeView === 'memory' ? (
        <MemoryWorkspace
          isUnlocked={isUnlocked}
          memories={memories}
          projects={projects}
          settings={memorySettings}
          onUpdateSettings={handleUpdateMemorySettings}
          onAddMemory={(input) => handleAddMemory({ ...input, source: 'explicit' })}
          onUpdateMemory={handleUpdateMemory}
          onDeleteMemory={handleDeleteMemory}
          onExportMemories={handleExportMemories}
          onImportMemories={handleImportMemories}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : activeView === 'projects' ? (
        <ProjectsWorkspace
          isUnlocked={isUnlocked}
          projects={projects}
          selectedProjectId={selectedProjectId}
          conversations={conversations}
          memories={memories}
          onSelectProject={setSelectedProjectId}
          onCreateProject={handleCreateProject}
          onUpdateProject={handleUpdateProject}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onStartProjectChat={handleStartProjectChat}
          onOpenConversation={(id) => {
            handleSelectConversation(id);
            setActiveView('chat');
          }}
          onMoveConversationToProject={(convId, projId) =>
            void handleMoveConversationToProject(convId, projId)
          }
          onAddProjectMemory={(projectId, content) =>
            handleAddMemory({
              content,
              category: 'fact',
              scope: 'project',
              projectId,
              source: 'explicit',
            })
          }
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : activeView === 'notch_preview' ? (
        <DynamicNotchPreview
          isUnlocked={isUnlocked}
          isStreaming={isStreaming}
          mascotMood={mascotMood}
          assistantName={personality.assistantName}
          openTaskCount={openTaskCount}
          activeProviderLabel={activeProviderLabel}
          onQuickPrompt={(prompt) => {
            setActiveView('chat');
            void handleSend(prompt);
          }}
          onOpenVoicePreview={() => setActiveView('voice_preview')}
          onOpenProjects={() => setActiveView('projects')}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : activeView === 'voice_preview' ? (
        <VoiceCallPreview
          isUnlocked={isUnlocked}
          isStreaming={isStreaming}
          assistantName={personality.assistantName}
          latestAssistantReply={latestAssistantReply}
          onSendVoicePrompt={(transcript) => void handleSend(transcript)}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
        />
      ) : (
        <ChatWorkspace
          conversation={activeConversation}
          activeProject={activeChatProject}
          pendingPrivateChat={pendingPrivateChat}
          onTogglePendingPrivateChat={() => setPendingPrivateChat((prev) => !prev)}
          assistantName={personality.assistantName}
          mascotMood={mascotMood}
          isStreaming={isStreaming}
          draft={draft}
          onDraftChange={handleDraftChange}
          onSend={(text) => void handleSend(text)}
          onStop={handleStop}
          onRetryMessage={(id) => void handleRetryMessage(id)}
          onRefreshReusedMessage={(id) => void handleRefreshReusedMessage(id)}
          onEditAndResend={(msgId, content) => void handleEditAndResend(msgId, content)}
          onRegenerateLatest={() => void handleRegenerateLatest()}
          onQuickRemember={(content) =>
            handleAddMemory({
              content,
              category: 'fact',
              scope: activeChatProject ? 'project' : 'global',
              projectId: activeChatProject?.id ?? null,
              source: 'explicit',
              sourceConversationId: activeConversation?.id ?? null,
              sourceConversationTitle: activeConversation?.title ?? null,
              isPrivateChat: Boolean(activeConversation?.isPrivate ?? pendingPrivateChat),
            })
          }
          onOpenProjectWorkspace={(projectId) => {
            setSelectedProjectId(projectId);
            setActiveView('projects');
          }}
          onToggleDesktopSidebar={() =>
            handleUpdatePreferences({ sidebarOpen: !preferences.sidebarOpen })
          }
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onNewChat={handleNewChat}
          onOpenAppearance={() => setAppearanceOpen(true)}
          onOpenAuthGate={() => setAuthGateOpen(true)}
          authStatus={authStatus}
          layoutDensity={preferences.layoutDensity}
          authorizedModels={authorizedModels}
          routingMode={preferences.routingMode}
          activeProvider={preferences.defaultProvider}
          activeModel={preferences.defaultModel}
          onSelectRoutingOrModel={({ routingMode, provider, modelId }) => {
            handleUpdatePreferences({
              routingMode,
              ...(provider ? { defaultProvider: provider } : {}),
              ...(modelId ? { defaultModel: modelId } : {}),
            });
            if (authStatus?.authenticated) {
              void handleUpdateProvidersConfig({ routingMode });
            }
          }}
        />
      )}

      <AppearanceSheet
        open={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
        isUnlocked={isUnlocked}
        authToken={authToken}
        taskPlans={taskPlans}
        onSessionExpired={() => {
          setAuthToken(null);
          void refreshAuthStatus(null);
        }}
        preferences={preferences}
        onUpdatePreferences={handleUpdatePreferences}
        authorizedModels={authorizedModels}
        storageDescriptor={storage.descriptor}
        onClearSyntheticData={() => void handleClearSyntheticData()}
        providersDashboard={providersDashboard}
        providersLoading={providersLoading}
        providersError={providersError}
        onRefreshProviders={() => void refreshProviders()}
        onUpdateProvidersConfig={handleUpdateProvidersConfig}
        onTestProvider={handleTestProvider}
        tokenTelemetry={tokenTelemetry}
        tokenTelemetryLoading={tokenTelemetryLoading}
        tokenTelemetryError={tokenTelemetryError}
        tokenCacheClearing={tokenCacheClearing}
        onRefreshTokenTelemetry={() => void refreshTokenTelemetry()}
        onClearTokenCache={handleClearTokenCache}
      />

      <OwnerAuthGate
        open={authGateOpen}
        onClose={() => setAuthGateOpen(false)}
        authStatus={authStatus}
        onUnlockPreview={handleUnlockPreview}
        onLoginSupabase={handleLoginSupabase}
        onLogout={handleLogout}
      />

      <OfflineIndicator />
    </div>
  );
}
