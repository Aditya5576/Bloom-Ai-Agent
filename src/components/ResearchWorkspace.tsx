import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  EyeOff,
  FileText,
  Globe,
  History,
  Lock,
  Menu,
  PanelLeft,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { BrowserFoundationPanel } from './BrowserFoundationPanel';
import {
  BloomApiError,
  cancelResearchRun,
  deleteResearchHistoryEntry,
  fetchResearchWorkspaceState,
  streamResearchRun,
} from '../services/api/bloomClient';
import type {
  ProjectWorkspace,
  ResearchRunRecord,
  ResearchSearchAdapterId,
  ResearchSourceCredibilityTier,
  ResearchStageProgress,
  ResearchWorkspaceSnapshot,
} from '../types/bloom';

interface ResearchWorkspaceProps {
  isUnlocked: boolean;
  authToken: string | null;
  projects: ProjectWorkspace[];
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
  onHistoryCountChange?: (count: number) => void;
}

type ReportTab = 'report' | 'sources' | 'conflicts' | 'adapters';

const SAMPLE_TOPICS = [
  {
    label: 'Local AI & Privacy',
    query: 'Compare privacy-first local AI architectures with hybrid free-tier cloud routing',
  },
  {
    label: 'PostgreSQL pgvector',
    query: 'Evaluate PostgreSQL pgvector HNSW vs dedicated vector databases for personal AI memory',
  },
  {
    label: 'PWA Safari Security',
    query: 'Analyze PWA offline service worker caching boundaries and mobile Safari viewport ergonomics',
  },
  {
    label: 'Agent Gateways',
    query: 'Assess zero-trust agent permission gateways and indirect prompt-injection defenses',
  },
] as const;

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function credibilityTextClass(tier: ResearchSourceCredibilityTier): string {
  switch (tier) {
    case 'high':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'medium':
      return 'text-amber-700 dark:text-amber-400';
    case 'low':
    case 'unverified':
      return 'text-rose-700 dark:text-rose-400';
  }
}

function stageStatusText(status: ResearchStageProgress['status']): { label: string; className: string } {
  switch (status) {
    case 'completed':
      return { label: 'Done', className: 'text-emerald-700 dark:text-emerald-400' };
    case 'running':
      return { label: 'Running', className: 'text-[var(--accent-ink)]' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'text-amber-700 dark:text-amber-400' };
    case 'failed':
      return { label: 'Failed', className: 'text-rose-700 dark:text-rose-400' };
    default:
      return { label: 'Pending', className: 'text-[var(--text-tertiary)]' };
  }
}

export const ResearchWorkspace: React.FC<ResearchWorkspaceProps> = ({
  isUnlocked,
  authToken,
  projects,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
  onHistoryCountChange,
}) => {
  const [snapshot, setSnapshot] = useState<ResearchWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Composer inputs
  const [query, setQuery] = useState('');
  const [projectId, setProjectId] = useState<string>('general');
  const [adapterId, setAdapterId] = useState<ResearchSearchAdapterId>('synthetic_preview_fixture');
  const [maxSources, setMaxSources] = useState<number>(6);
  const [maxTokenBudget, setMaxTokenBudget] = useState<number>(4500);
  const [isPrivate, setIsPrivate] = useState<boolean>(false);

  // Live run & selection state
  const [isRunning, setIsRunning] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [liveRun, setLiveRun] = useState<ResearchRunRecord | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<'research' | 'browser'>('research');
  const [activeTab, setActiveTab] = useState<ReportTab>('report');
  const [credibilityFilter, setCredibilityFilter] = useState<'all' | ResearchSourceCredibilityTier>('all');
  const [highlightedSourceId, setHighlightedSourceId] = useState<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const loadState = useCallback(async () => {
    if (!isUnlocked) {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setIsRunning(false);
      setSnapshot(null);
      setLiveRun(null);
      setSelectedRunId(null);
      onHistoryCountChange?.(0);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchResearchWorkspaceState(authToken);
      setSnapshot(next);
      onHistoryCountChange?.(next.history.length);
      if (next.history.length > 0) {
        setSelectedRunId((prev) =>
          prev && next.history.some((r) => r.runId === prev) ? prev : next.history[0].runId,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Research Workspace.');
    } finally {
      setLoading(false);
    }
  }, [authToken, isUnlocked, onHistoryCountChange]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  const displayedRun: ResearchRunRecord | null = useMemo(() => {
    if (liveRun && (!selectedRunId || selectedRunId === liveRun.runId)) {
      return liveRun;
    }
    if (!snapshot) return liveRun;
    if (selectedRunId) {
      return snapshot.history.find((r) => r.runId === selectedRunId) ?? liveRun ?? snapshot.history[0] ?? null;
    }
    return liveRun ?? snapshot.history[0] ?? null;
  }, [liveRun, selectedRunId, snapshot]);

  const filteredSources = useMemo(() => {
    const list = displayedRun?.sources ?? [];
    if (credibilityFilter === 'all') return list;
    return list.filter((s) => s.credibilityTier === credibilityFilter);
  }, [credibilityFilter, displayedRun]);

  const handleStartResearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isUnlocked) {
      onOpenAuthGate();
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 4) {
      setError('Enter a research question of at least 4 characters.');
      return;
    }

    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setError(null);
    setIsRunning(true);
    setActiveTab('report');
    setHighlightedSourceId(null);

    const selectedProject =
      projectId !== 'general' ? activeProjects.find((p) => p.id === projectId) ?? null : null;

    try {
      await streamResearchRun({
        token: authToken,
        signal: controller.signal,
        body: {
          query: trimmed,
          projectId: selectedProject?.id ?? null,
          projectName: selectedProject?.name ?? null,
          isPrivate,
          adapterId,
          maxSources,
          maxTokenBudget,
        },
        onEvent: (evt) => {
          if (evt.type === 'run_started') {
            setLiveRun(evt.run);
            setSelectedRunId(evt.run.runId);
          } else if (evt.type === 'stage_update') {
            setLiveRun((prev) => {
              if (!prev || prev.runId !== evt.runId) return prev;
              const nextStages = prev.stages.map((s) =>
                s.stage === evt.stage.stage ? evt.stage : s,
              );
              return {
                ...prev,
                stages: nextStages,
                progressPercent: evt.progressPercent,
                ...(evt.plannedQueries ? { plannedQueries: evt.plannedQueries } : {}),
              };
            });
          } else if (evt.type === 'source_retrieved') {
            setLiveRun((prev) => {
              if (!prev || prev.runId !== evt.runId) return prev;
              if (prev.sources.some((s) => s.id === evt.source.id)) return prev;
              return { ...prev, sources: [...prev.sources, evt.source] };
            });
          } else if (evt.type === 'run_completed' || evt.type === 'run_cancelled') {
            setLiveRun(evt.run);
            setSelectedRunId(evt.run.runId);
          } else if (evt.type === 'run_error') {
            if (evt.run) {
              setLiveRun(evt.run);
              setSelectedRunId(evt.run.runId);
            }
            setError(evt.message);
          }
        },
      });
      await loadState();
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        await loadState();
      } else if (err instanceof BloomApiError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Research run failed.');
      }
    } finally {
      setIsRunning(false);
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
    }
  };

  const handleCancelRun = async () => {
    const activeId = liveRun?.status === 'running' ? liveRun.runId : snapshot?.activeRunId;
    if (!activeId) {
      streamAbortRef.current?.abort();
      return;
    }
    try {
      // M11.4 fix: issue authoritative server cancellation before closing SSE stream
      const res = await cancelResearchRun(authToken, activeId);
      setSnapshot(res.snapshot);
      onHistoryCountChange?.(res.snapshot.history.length);
      const updated = res.snapshot.history.find((r) => r.runId === activeId) ?? null;
      if (updated) setLiveRun(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel active run.');
    } finally {
      streamAbortRef.current?.abort();
    }
  };

  const handleDeleteHistory = async (runId: string) => {
    try {
      const res = await deleteResearchHistoryEntry(authToken, runId);
      setSnapshot(res.snapshot);
      onHistoryCountChange?.(res.snapshot.history.length);
      if (selectedRunId === runId) {
        setSelectedRunId(res.snapshot.history[0]?.runId ?? null);
        if (liveRun?.runId === runId) setLiveRun(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete history entry.');
    }
  };

  const jumpToCitation = (citationIndex: number) => {
    const target = displayedRun?.sources.find((s) => s.citationIndex === citationIndex);
    if (!target) return;
    setCredibilityFilter('all');
    setHighlightedSourceId(target.id);
    setActiveTab('sources');
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpenMobileDrawer}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            className="hidden h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
            aria-label="Toggle sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <Compass className="h-4 w-4 shrink-0 text-[var(--accent-ink)]" />
            <h1 className="truncate font-display text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-lg">
              Deep Research
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isUnlocked && (
            <button
              type="button"
              onClick={() => void loadState()}
              disabled={loading || isRunning}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      {!isUnlocked ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
            <Lock className="mx-auto mb-3 h-7 w-7 text-[var(--text-secondary)]" />
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              Unlock Owner Session
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Deep Research runs, source inspection, and research history are protected behind verified owner authentication.
            </p>
            <button
              type="button"
              onClick={onOpenAuthGate}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
            >
              Unlock Session
            </button>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-3 py-5 sm:px-6">
            {/* Workspace Mode Switcher: Deep Research (M11.1-M11.2) vs Browser Foundation (M11.3) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('research')}
                  className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    workspaceMode === 'research'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>Deep Research</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('browser')}
                  className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    workspaceMode === 'browser'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                  <span>Browser Foundation</span>
                </button>
              </div>
              <span className="font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                M11.1–M11.4 · Synthetic Preview Only
              </span>
            </div>

            {workspaceMode === 'browser' ? (
              <BrowserFoundationPanel
                isUnlocked={isUnlocked}
                authToken={authToken}
                projects={projects}
              />
            ) : (
            <>
            {/* Honest Synthetic Preview & Security Disclosure Strip */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-[var(--text-primary)]">
                  Synthetic Preview Mode · External Web Retrieval Disabled
                </p>
                <p className="font-mono-tabular tabular-nums text-[var(--text-tertiary)]">
                  0 live AI calls · Bounded ≤ {snapshot?.bounds.maxSources ?? 8} sources · Session memory only
                </p>
              </div>
              <p className="mt-1">
                {snapshot?.externalRetrievalNotice ??
                  'External web retrieval is disabled until permanent authentication and execution security gates pass. Preview runs use clearly labeled local synthetic fixtures.'}
              </p>
            </div>

            {snapshot?.emergencyStopActive && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">Emergency Stop Active</p>
                  <p className="mt-0.5">
                    New research runs are blocked until you explicitly reset Emergency Stop in Agents → Security & Audit.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{error}</span>
              </div>
            )}

            {/* Two-column workspace on wide desktop: Primary Research Pipeline + History Rail */}
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="space-y-6 xl:col-span-8">
                {/* Query & Controls Form */}
                <form
                  onSubmit={(e) => void handleStartResearch(e)}
                  className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="research-query-input"
                      className="font-display text-sm font-semibold text-[var(--text-primary)]"
                    >
                      Research Question
                    </label>
                    <span className="text-xs text-[var(--text-tertiary)]">
                      {snapshot?.specialist.name ?? 'Research Specialist'} · M10 Permission Gated
                    </span>
                  </div>

                  <textarea
                    id="research-query-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    rows={3}
                    maxLength={500}
                    placeholder="Ask a multi-source research question (e.g., compare local AI privacy architectures, pgvector HNSW vs dedicated vector stores, or PWA Safari security)..."
                    className="mt-2.5 w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                  />

                  {/* Preset topic starters */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs text-[var(--text-tertiary)]">Presets:</span>
                    {SAMPLE_TOPICS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setQuery(preset.query);
                          setError(null);
                        }}
                        className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)] whitespace-nowrap"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {/* Bounded Parameters & Scope */}
                  <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label
                        htmlFor="research-adapter"
                        className="block text-xs text-[var(--text-secondary)]"
                      >
                        Search Adapter
                      </label>
                      <select
                        id="research-adapter"
                        value={adapterId}
                        onChange={(e) => setAdapterId(e.target.value as ResearchSearchAdapterId)}
                        className="mt-1 min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {(snapshot?.adapters ?? []).map((ad) => (
                          <option key={ad.id} value={ad.id}>
                            {ad.label} {ad.enabled ? '(Active)' : '(Disabled)'}
                          </option>
                        ))}
                        {!snapshot && (
                          <option value="synthetic_preview_fixture">
                            Synthetic Preview Fixtures (Active)
                          </option>
                        )}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="research-project"
                        className="block text-xs text-[var(--text-secondary)]"
                      >
                        Project Scope
                      </label>
                      <select
                        id="research-project"
                        value={projectId}
                        onChange={(e) => setProjectId(e.target.value)}
                        className="mt-1 min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        <option value="general">General Research</option>
                        {activeProjects.map((proj) => (
                          <option key={proj.id} value={proj.id}>
                            {proj.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="research-max-sources"
                        className="block text-xs text-[var(--text-secondary)]"
                      >
                        Max Sources
                      </label>
                      <select
                        id="research-max-sources"
                        value={maxSources}
                        onChange={(e) => setMaxSources(Number(e.target.value))}
                        className="mt-1 min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono-tabular tabular-nums text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {[2, 4, 6, 8].map((n) => (
                          <option key={n} value={n}>
                            Up to {n} sources
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="research-token-budget"
                        className="block text-xs text-[var(--text-secondary)]"
                      >
                        Token Budget Cap
                      </label>
                      <select
                        id="research-token-budget"
                        value={maxTokenBudget}
                        onChange={(e) => setMaxTokenBudget(Number(e.target.value))}
                        className="mt-1 min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono-tabular tabular-nums text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {[2000, 4500, 8000, 12000].map((budget) => (
                          <option key={budget} value={budget}>
                            {budget.toLocaleString()} tokens
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Privacy Toggle + Action Buttons */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setIsPrivate((v) => !v)}
                      aria-pressed={isPrivate}
                      className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        isPrivate
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      <span>{isPrivate ? 'Private Research Enabled' : 'Standard Scope'}</span>
                    </button>

                    <div className="flex items-center gap-2">
                      {isRunning && (
                        <button
                          type="button"
                          onClick={() => void handleCancelRun()}
                          className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 whitespace-nowrap"
                        >
                          <Square className="h-3.5 w-3.5" />
                          <span>Cancel Run</span>
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={isRunning || Boolean(snapshot?.emergencyStopActive)}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>{isRunning ? 'Running Pipeline...' : 'Run Deep Research'}</span>
                      </button>
                    </div>
                  </div>
                </form>

                {/* Active / Selected Run Pipeline & Output */}
                {displayedRun ? (
                  <div className="space-y-5">
                    {/* Genuine Pipeline Progress Section */}
                    <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="font-display text-base font-semibold text-[var(--text-primary)] break-words">
                            {displayedRun.normalizedTopic}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                            <span className="capitalize font-medium text-[var(--text-primary)]">
                              {displayedRun.status}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular tabular-nums">
                              {displayedRun.progressPercent}% complete
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular tabular-nums">
                              {formatElapsed(displayedRun.elapsedMs)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular tabular-nums">
                              {displayedRun.sources.length} unique / {displayedRun.rawSourceCount} raw ({displayedRun.deduplicatedCount} deduped)
                            </span>
                            {displayedRun.isPrivate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[var(--accent-ink)]">Private isolated</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="font-mono-tabular tabular-nums text-xs text-[var(--text-tertiary)]">
                          Actual AI tokens: {displayedRun.tokenBudget.actualTotalTokens} / cap {displayedRun.tokenBudget.maxTokenBudget.toLocaleString()}
                        </div>
                      </div>

                      {/* Real progress bar */}
                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                          style={{ width: `${displayedRun.progressPercent}%` }}
                        />
                      </div>

                      {/* 6-Stage Pipeline Grid */}
                      <ol className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {displayedRun.stages.map((st, idx) => {
                          const meta = stageStatusText(st.status);
                          return (
                            <li
                              key={st.stage}
                              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-[var(--text-primary)]">
                                  {idx + 1}. {st.label}
                                </span>
                                <span className={`font-mono-tabular tabular-nums text-[11px] font-medium ${meta.className}`}>
                                  {meta.label}
                                  {typeof st.elapsedMs === 'number' ? ` · ${st.elapsedMs}ms` : ''}
                                </span>
                              </div>
                              {st.detail && (
                                <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-secondary)]">
                                  {st.detail}
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ol>

                      {displayedRun.plannedQueries.length > 0 && (
                        <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                          <p className="text-xs font-medium text-[var(--text-secondary)]">
                            Planned Sub-Queries ({displayedRun.plannedQueries.length}/{displayedRun.bounds.maxSubQueries})
                          </p>
                          <ul className="mt-1.5 space-y-1 text-xs text-[var(--text-primary)]">
                            {displayedRun.plannedQueries.map((sq, i) => (
                              <li key={sq} className="flex gap-2">
                                <span className="font-mono-tabular tabular-nums text-[var(--text-tertiary)]">
                                  {i + 1}.
                                </span>
                                <span className="min-w-0 break-words">{sq}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>

                    {/* Segmented Inspection Tabs */}
                    <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-canvas)] p-1">
                        {(
                          [
                            { id: 'report', label: 'Structured Report', icon: FileText },
                            {
                              id: 'sources',
                              label: `Sources (${displayedRun.sources.length})`,
                              icon: Search,
                            },
                            {
                              id: 'conflicts',
                              label: `Conflicts (${displayedRun.report?.conflictingEvidence.length ?? 0})`,
                              icon: Scale,
                            },
                            { id: 'adapters', label: 'Adapters & Safety', icon: ShieldCheck },
                          ] as const
                        ).map((tab) => {
                          const Icon = tab.icon;
                          const active = activeTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setActiveTab(tab.id)}
                              className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span>{tab.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Tab 1: Structured Report */}
                      {activeTab === 'report' && (
                        <div className="mt-5 space-y-5">
                          {displayedRun.report ? (
                            <>
                              <div>
                                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                                  Executive Summary
                                </h3>
                                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
                                  {displayedRun.report.executiveSummary}
                                </p>
                              </div>

                              <div className="border-t border-[var(--border-hairline)] pt-4">
                                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                                  Key Findings
                                </h3>
                                <div className="mt-3 space-y-3">
                                  {displayedRun.report.keyFindings.map((finding) => (
                                    <div
                                      key={finding.id}
                                      className="border-b border-[var(--border-hairline)] pb-3 last:border-b-0 last:pb-0"
                                    >
                                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                                        <p className="text-sm font-medium text-[var(--text-primary)]">
                                          {finding.title}
                                        </p>
                                        <span className="text-xs text-[var(--text-tertiary)] capitalize">
                                          {finding.confidence} confidence
                                        </span>
                                      </div>
                                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                                        {finding.summary}
                                      </p>
                                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                        {finding.citationIndices.map((ci) => (
                                          <button
                                            key={ci}
                                            type="button"
                                            onClick={() => jumpToCitation(ci)}
                                            className="font-mono-tabular tabular-nums text-xs font-medium text-[var(--accent-ink)] underline-offset-2 hover:underline"
                                          >
                                            Inspect source [{ci}]
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <div className="border-t border-[var(--border-hairline)] pt-4">
                                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                                  Verified Citations (1:1 Retrieved Sources)
                                </h3>
                                <ol className="mt-2.5 space-y-2 text-xs">
                                  {displayedRun.report.citations.map((cit) => (
                                    <li
                                      key={cit.sourceId}
                                      className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-hairline)] pb-2 last:border-b-0"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <button
                                          type="button"
                                          onClick={() => jumpToCitation(cit.index)}
                                          className="text-left font-medium text-[var(--text-primary)] hover:text-[var(--accent-ink)]"
                                        >
                                          <span className="font-mono-tabular tabular-nums text-[var(--accent-ink)]">
                                            [{cit.index}]
                                          </span>{' '}
                                          {cit.title}
                                        </button>
                                        <p className="mt-0.5 text-[var(--text-tertiary)] break-all">
                                          {cit.publisher} · {cit.publishedDate} · {cit.canonicalUrl}
                                        </p>
                                      </div>
                                      <span
                                        className={`shrink-0 text-xs font-medium capitalize ${credibilityTextClass(cit.credibilityTier)}`}
                                      >
                                        {cit.credibilityTier} credibility
                                      </span>
                                    </li>
                                  ))}
                                </ol>
                              </div>

                              <div className="border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-secondary)]">
                                <p className="font-medium text-[var(--text-primary)]">
                                  Methodology & Limitations
                                </p>
                                <p className="mt-1 leading-relaxed">
                                  {displayedRun.report.methodologyNotes}
                                </p>
                                <ul className="mt-2 list-disc space-y-1 pl-4">
                                  {displayedRun.report.limitations.map((lim) => (
                                    <li key={lim}>{lim}</li>
                                  ))}
                                </ul>
                              </div>
                            </>
                          ) : (
                            <p className="text-xs text-[var(--text-secondary)]">
                              {displayedRun.status === 'running'
                                ? 'Synthesizing structured report after retrieval, deduplication, and conflict analysis...'
                                : displayedRun.errorMessage ||
                                  'This run ended before synthesis completed. No partial report was fabricated.'}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Tab 2: Sources & Credibility */}
                      {activeTab === 'sources' && (
                        <div className="mt-5 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-[var(--text-secondary)]">
                              Prompt-injection patterns neutralized:{' '}
                              <span className="font-mono-tabular tabular-nums font-semibold text-[var(--text-primary)]">
                                {displayedRun.promptInjectionsNeutralized}
                              </span>
                            </p>
                            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-canvas)] p-1">
                              {(['all', 'high', 'medium', 'low'] as const).map((tier) => (
                                <button
                                  key={tier}
                                  type="button"
                                  onClick={() => setCredibilityFilter(tier)}
                                  className={`min-h-[34px] rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                                    credibilityFilter === tier
                                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {tier}
                                </button>
                              ))}
                            </div>
                          </div>

                          {filteredSources.length === 0 ? (
                            <p className="py-4 text-xs text-[var(--text-secondary)]">
                              No sources match this credibility filter.
                            </p>
                          ) : (
                            <div className="divide-y divide-[var(--border-hairline)]">
                              {filteredSources.map((src) => (
                                <article
                                  key={src.id}
                                  className={`py-4 first:pt-1 last:pb-1 transition-colors ${
                                    highlightedSourceId === src.id
                                      ? 'rounded-xl bg-[var(--accent-soft)]/40 px-3'
                                      : ''
                                  }`}
                                >
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                                      <span className="font-mono-tabular tabular-nums text-[var(--accent-ink)]">
                                        [{src.citationIndex}]
                                      </span>{' '}
                                      {src.title}
                                    </h4>
                                    <span
                                      className={`font-mono-tabular tabular-nums text-xs font-semibold capitalize ${credibilityTextClass(src.credibilityTier)}`}
                                    >
                                      {src.credibilityTier} ({src.credibilityScore}/100)
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-tertiary)]">
                                    <span>{src.publisher}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{src.publishedDate}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="break-all">{src.canonicalUrl}</span>
                                  </div>
                                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-primary)]">
                                    {src.excerpt}
                                  </p>
                                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
                                    <span>{src.fixtureLabel}</span>
                                    {src.promptInjectionFlagsDetected > 0 && (
                                      <span className="font-medium text-amber-700 dark:text-amber-400">
                                        Sanitized {src.promptInjectionFlagsDetected} untrusted instruction pattern(s)
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                                    Rubric: {src.credibilityFactors.join(' · ')}
                                  </p>
                                </article>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Tab 3: Conflicting Evidence */}
                      {activeTab === 'conflicts' && (
                        <div className="mt-5 space-y-4">
                          {(displayedRun.report?.conflictingEvidence.length ?? 0) === 0 ? (
                            <p className="text-xs text-[var(--text-secondary)]">
                              No direct contradictions were detected across the retrieved sources for this run.
                            </p>
                          ) : (
                            displayedRun.report!.conflictingEvidence.map((conflict) => (
                              <div
                                key={conflict.id}
                                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
                              >
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                                    {conflict.topic}
                                  </h4>
                                  <span className="text-xs font-medium capitalize text-amber-700 dark:text-amber-400">
                                    {conflict.severity} conflict
                                  </span>
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                                  {conflict.summary}
                                </p>

                                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                                  {[conflict.sideA, conflict.sideB].map((side, i) => (
                                    <div
                                      key={`${conflict.id}_${i}`}
                                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
                                    >
                                      <div className="flex items-center justify-between gap-2 text-xs">
                                        <button
                                          type="button"
                                          onClick={() => jumpToCitation(side.citationIndex)}
                                          className="font-mono-tabular tabular-nums font-semibold text-[var(--accent-ink)] hover:underline"
                                        >
                                          Position {i === 0 ? 'A' : 'B'} · Source [{side.citationIndex}]
                                        </button>
                                        <span
                                          className={`capitalize ${credibilityTextClass(side.credibilityTier)}`}
                                        >
                                          {side.credibilityTier}
                                        </span>
                                      </div>
                                      <p className="mt-1 text-xs font-medium text-[var(--text-primary)]">
                                        {side.stance}
                                      </p>
                                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                                        {side.claim}
                                      </p>
                                      <p className="mt-1.5 text-[11px] text-[var(--text-tertiary)]">
                                        {side.publisher}
                                      </p>
                                    </div>
                                  ))}
                                </div>

                                <p className="mt-3 text-xs text-[var(--text-secondary)]">
                                  <span className="font-medium text-[var(--text-primary)]">
                                    Resolution guidance:
                                  </span>{' '}
                                  {conflict.resolutionGuidance}
                                </p>
                              </div>
                            ))
                          )}
                        </div>
                      )}

                      {/* Tab 4: Replaceable Free/Local Adapters & Safety */}
                      {activeTab === 'adapters' && (
                        <div className="mt-5 space-y-4">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs">
                              <p className="font-medium text-[var(--text-primary)]">
                                M10 Permission Gateway Check
                              </p>
                              <p className="mt-1 font-mono-tabular text-[var(--text-secondary)] break-all">
                                {displayedRun.permissionCheck.capabilityKey} · {displayedRun.permissionCheck.decision} ({displayedRun.permissionCheck.reasonCode})
                              </p>
                            </div>
                            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs">
                              <p className="font-medium text-[var(--text-primary)]">
                                M06A Token Engine Budget
                              </p>
                              <p className="mt-1 font-mono-tabular tabular-nums text-[var(--text-secondary)]">
                                Tier: {displayedRun.tokenBudget.complexityTier} · Est: {displayedRun.tokenBudget.estimatedBudgetTokens.toLocaleString()} / Cap: {displayedRun.tokenBudget.maxTokenBudget.toLocaleString()} · Actual: 0
                              </p>
                            </div>
                          </div>

                          <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                            {(snapshot?.adapters ?? []).map((ad) => (
                              <div key={ad.id} className="p-3 text-xs">
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <span className="font-medium text-[var(--text-primary)]">
                                    {ad.label}
                                  </span>
                                  <span
                                    className={
                                      ad.enabled
                                        ? 'font-medium text-emerald-700 dark:text-emerald-400'
                                        : 'text-[var(--text-tertiary)]'
                                    }
                                  >
                                    {ad.enabled ? 'Active (Synthetic Preview)' : 'Disabled · Awaiting Security Gate'}
                                  </span>
                                </div>
                                <p className="mt-1 text-[var(--text-secondary)]">{ad.description}</p>
                                <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                                  Cost tier: {ad.costTier.replace(/_/g, ' ')} · Private context:{' '}
                                  {ad.supportsPrivateContext ? 'supported' : 'blocked'}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
                    <Compass className="mx-auto h-7 w-7 text-[var(--text-tertiary)]" />
                    <h2 className="mt-3 font-display text-base font-semibold text-[var(--text-primary)]">
                      No Research Runs Yet
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                      Pick a topic preset above or enter your own question to run the modular 6-stage research pipeline using clearly labeled synthetic preview fixtures.
                    </p>
                  </div>
                )}
              </div>

              {/* Right Rail: Ephemeral Research History */}
              <aside className="xl:col-span-4">
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-[var(--text-secondary)]" />
                      <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Research History
                      </h2>
                    </div>
                    <span className="font-mono-tabular tabular-nums text-xs text-[var(--text-tertiary)]">
                      {snapshot?.history.length ?? 0}/{snapshot?.bounds.maxHistoryPerOwner ?? 20}
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-[var(--text-tertiary)]">
                    Session memory only; clears on logout or server restart.
                  </p>

                  {!snapshot || snapshot.history.length === 0 ? (
                    <p className="mt-4 py-6 text-center text-xs text-[var(--text-secondary)]">
                      Completed and cancelled runs appear here for inspection.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                      {snapshot.history.map((item) => {
                        const selected = displayedRun?.runId === item.runId;
                        return (
                          <li key={item.runId} className="py-2.5 first:pt-1 last:pb-1">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedRunId(item.runId);
                                  setHighlightedSourceId(null);
                                }}
                                className={`min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                  selected
                                    ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                                    : 'hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                                }`}
                              >
                                <p className="line-clamp-2 text-xs font-medium leading-snug">
                                  {item.normalizedTopic}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] opacity-80">
                                  <span className="inline-flex items-center gap-1 capitalize">
                                    {item.status === 'completed' ? (
                                      <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                    ) : item.status === 'failed' || item.status === 'cancelled' ? (
                                      <XCircle className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                                    ) : null}
                                    {item.status}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular tabular-nums">
                                    {item.sources.length} src
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular tabular-nums">
                                    {formatTimestamp(item.startedAt)}
                                  </span>
                                  {item.isPrivate && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Private</span>
                                    </>
                                  )}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteHistory(item.runId)}
                                disabled={item.status === 'running'}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:bg-[var(--bg-surface-hover)] hover:text-rose-600 disabled:opacity-40"
                                aria-label="Delete research run"
                                title="Delete from session history"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </aside>
            </div>
            </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
