import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  EyeOff,
  FolderKanban,
  GitBranch,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import type {
  AgentActivityEventEntry,
  AgentActivityPlanRunSnapshot,
  AgentActivityRunStatus,
  AgentActivityStepSnapshot,
  AgentDefinition,
  EmergencyStopState,
  ProjectWorkspace,
  TaskPlan,
  TokenEngineTelemetrySnapshot,
} from '../types/bloom';
import {
  buildAgentActivitySnapshot,
  formatElapsedDuration,
} from '../services/agents/activityModel';
import { MarkdownRenderer } from './MarkdownRenderer';

export interface AgentActivityDashboardProps {
  isUnlocked: boolean;
  plans: TaskPlan[];
  agents: AgentDefinition[];
  projects: ProjectWorkspace[];
  executingPlanId: string | null;
  executionStartedAtByPlan: Record<string, string>;
  activityEvents: AgentActivityEventEntry[];
  executionError: string | null;
  tokenTelemetry: TokenEngineTelemetrySnapshot | null;
  tokenTelemetryLoading: boolean;
  onRefreshTokenTelemetry: () => void;
  onPausePlan: (planId: string) => Promise<void>;
  onResumePlan: (plan: TaskPlan) => Promise<void>;
  onRetryPlan: (plan: TaskPlan, stepId?: string) => Promise<void>;
  onCancelPlan: (planId: string) => Promise<void>;
  onRefreshSpecialistStep?: (planId: string, stepId: string) => Promise<TaskPlan | null>;
  onOpenPlanInPlanner: (planId: string) => void;
  onGoToPlanner: () => void;
  pendingApprovalsCount?: number;
  readyToResumeApprovalsCount?: number;
  onOpenApprovals?: () => void;
  emergencyStop?: EmergencyStopState | null;
  onOpenSecurity?: () => void;
}

type StatusFilter = 'all' | 'active' | 'completed' | 'failed';

function statusMeta(status: AgentActivityRunStatus): {
  label: string;
  textClass: string;
} {
  switch (status) {
    case 'running':
      return { label: 'Running', textClass: 'text-[var(--accent-ink)]' };
    case 'paused':
      return { label: 'Paused', textClass: 'text-[var(--semantic-warning)]' };
    case 'completed':
      return { label: 'Completed', textClass: 'text-[var(--semantic-success)]' };
    case 'failed':
      return { label: 'Failed', textClass: 'text-[var(--semantic-danger)]' };
    case 'interrupted':
      return { label: 'Interrupted', textClass: 'text-[var(--semantic-warning)]' };
    case 'cancelled':
      return { label: 'Cancelled', textClass: 'text-[var(--semantic-warning)]' };
    default:
      return { label: 'Idle', textClass: 'text-[var(--text-muted)]' };
  }
}

function stepStatusMeta(status: AgentActivityStepSnapshot['status']): {
  label: string;
  textClass: string;
} {
  switch (status) {
    case 'running':
      return { label: 'Running', textClass: 'text-[var(--accent-ink)]' };
    case 'completed':
      return { label: 'Completed', textClass: 'text-[var(--semantic-success)]' };
    case 'failed':
      return { label: 'Failed', textClass: 'text-[var(--semantic-danger)]' };
    case 'blocked':
      return { label: 'Blocked', textClass: 'text-[var(--semantic-warning)]' };
    case 'cancelled':
      return { label: 'Cancelled', textClass: 'text-[var(--semantic-warning)]' };
    case 'pending':
      return { label: 'Queued', textClass: 'text-[var(--text-muted)]' };
    default:
      return { label: 'Planned', textClass: 'text-[var(--text-muted)]' };
  }
}

function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const AgentActivityDashboard: React.FC<AgentActivityDashboardProps> = ({
  isUnlocked,
  plans,
  agents,
  projects,
  executingPlanId,
  executionStartedAtByPlan,
  activityEvents,
  executionError,
  tokenTelemetry,
  tokenTelemetryLoading,
  onRefreshTokenTelemetry,
  onPausePlan,
  onResumePlan,
  onRetryPlan,
  onCancelPlan,
  onRefreshSpecialistStep,
  onOpenPlanInPlanner,
  onGoToPlanner,
  pendingApprovalsCount = 0,
  readyToResumeApprovalsCount = 0,
  onOpenApprovals,
  emergencyStop = null,
  onOpenSecurity,
}) => {
  const emergencyStopActive = Boolean(emergencyStop?.active);
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [pausingPlanId, setPausingPlanId] = useState<string | null>(null);
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null);
  const [refreshingStepKey, setRefreshingStepKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const planMap = useMemo(() => {
    const map = new Map<string, TaskPlan>();
    for (const p of plans) map.set(p.id, p);
    return map;
  }, [plans]);

  const hasLiveExecution = useMemo(
    () => Boolean(executingPlanId || plans.some((p) => p.status === 'executing')),
    [executingPlanId, plans],
  );

  // Local elapsed clock ticks strictly while an execution is genuinely running (zero server polling)
  useEffect(() => {
    if (!isUnlocked || !hasLiveExecution) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(id);
  }, [hasLiveExecution, isUnlocked]);

  const snapshot = useMemo(
    () =>
      buildAgentActivitySnapshot({
        isUnlocked,
        plans,
        agents,
        projects,
        executingPlanId,
        executionStartedAtByPlan,
        events: activityEvents,
        projectFilter,
        nowMs,
      }),
    [
      activityEvents,
      agents,
      executingPlanId,
      executionStartedAtByPlan,
      isUnlocked,
      nowMs,
      plans,
      projectFilter,
      projects,
    ],
  );

  const visibleRuns = useMemo(() => {
    if (statusFilter === 'all') return snapshot.runs;
    if (statusFilter === 'active') {
      return snapshot.runs.filter((r) => r.runStatus === 'running' || r.runStatus === 'paused');
    }
    if (statusFilter === 'failed') {
      return snapshot.runs.filter(
        (r) =>
          r.runStatus === 'failed' ||
          r.runStatus === 'cancelled' ||
          r.runStatus === 'interrupted',
      );
    }
    return snapshot.runs.filter((r) => r.runStatus === statusFilter);
  }, [snapshot.runs, statusFilter]);

  const selectedRun: AgentActivityPlanRunSnapshot | null = useMemo(() => {
    if (visibleRuns.length === 0) return null;
    if (selectedPlanId) {
      const match = visibleRuns.find((r) => r.planId === selectedPlanId);
      if (match) return match;
    }
    return (
      visibleRuns.find((r) => r.runStatus === 'running') ??
      visibleRuns.find((r) => r.runStatus === 'paused') ??
      visibleRuns[0]
    );
  }, [selectedPlanId, visibleRuns]);

  const selectedPlanObject = selectedRun ? planMap.get(selectedRun.planId) ?? null : null;

  const selectedRunEvents = useMemo(() => {
    if (!selectedRun) return [];
    return snapshot.events.filter((e) => e.planId === selectedRun.planId);
  }, [selectedRun, snapshot.events]);

  const toggleStepExpanded = (stepKey: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }));
  };

  const handlePauseRun = async (planId: string) => {
    setPausingPlanId(planId);
    try {
      await onPausePlan(planId);
    } finally {
      setPausingPlanId(null);
    }
  };

  const handleStopRun = async (planId: string) => {
    setCancellingPlanId(planId);
    try {
      await onCancelPlan(planId);
    } finally {
      setCancellingPlanId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* M10.3 Emergency Stop Active Strip */}
      {emergencyStopActive && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="min-w-0">
              Emergency Stop is active (epoch #{emergencyStop?.epoch ?? 1}). Resuming, retrying, or starting new specialist runs is blocked until explicit owner reset.
            </span>
          </div>
          {onOpenSecurity && (
            <button
              type="button"
              onClick={onOpenSecurity}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 sm:min-h-[34px]"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              <span>Security &amp; Reset</span>
            </button>
          )}
        </div>
      )}

      {/* M10.2 Waiting Synthetic Approvals Bridge Strip */}
      {(pendingApprovalsCount > 0 || readyToResumeApprovalsCount > 0) && onOpenApprovals && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs">
          <div className="flex min-w-0 items-start gap-2 text-amber-800 dark:text-amber-200">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0">
              {pendingApprovalsCount > 0
                ? `${pendingApprovalsCount} synthetic execution${pendingApprovalsCount > 1 ? 's' : ''} awaiting owner Allow Once / Deny decision.`
                : ''}
              {pendingApprovalsCount > 0 && readyToResumeApprovalsCount > 0 ? ' ' : ''}
              {readyToResumeApprovalsCount > 0
                ? `${readyToResumeApprovalsCount} approved synthetic run${readyToResumeApprovalsCount > 1 ? 's' : ''} ready to resume.`
                : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenApprovals}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] sm:min-h-[34px]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Open Approvals</span>
          </button>
        </div>
      )}

      {/* Top Filter & Status Control Strip */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {hasLiveExecution ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
            ) : (
              <Activity className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            )}
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Live Agent Activity
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Event-driven view of M09.3 specialist runs and M06A session telemetry.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="sr-only" htmlFor="activity-project-filter">
            Filter activity by project scope
          </label>
          <select
            id="activity-project-filter"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:w-auto"
          >
            <option value="all">All scopes</option>
            <option value="general">General (no project)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Filter runs by status"
            className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1 sm:flex sm:items-center"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active' },
                { id: 'completed', label: 'Done' },
                { id: 'failed', label: 'Issues' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`min-h-[36px] sm:min-h-[30px] rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Honest Execution Error Banner */}
      {executionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--semantic-danger)]/35 bg-[var(--semantic-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--semantic-danger)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{executionError}</span>
        </div>
      )}

      {/* 4-Column KPI Summary Strip (Strictly separating Actual vs. Reused vs. Status) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Active Runs</div>
          <div className="font-mono-tabular mt-1 text-lg font-semibold text-[var(--text-primary)]">
            {snapshot.totals.runningRuns}
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {snapshot.activeAgents.length > 0
              ? snapshot.activeAgents.map((a) => a.agentName).join(', ')
              : snapshot.totals.pausedRuns > 0
                ? `${snapshot.totals.pausedRuns} paused · ${snapshot.totals.trackedRuns} tracked`
                : `${snapshot.totals.trackedRuns} tracked`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Completed Steps</div>
          <div className="font-mono-tabular mt-1 text-lg font-semibold text-[var(--text-primary)]">
            {snapshot.totals.completedSteps}
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {snapshot.totals.failedSteps > 0
              ? `${snapshot.totals.failedSteps} failed`
              : `${snapshot.totals.completedRuns} completed plans`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Actual Live Tokens</div>
          <div className="font-mono-tabular mt-1 text-lg font-semibold text-[var(--text-primary)]">
            {typeof snapshot.totals.actualTotalTokens === 'number'
              ? snapshot.totals.actualTotalTokens.toLocaleString()
              : 'Unknown'}
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {snapshot.totals.hasUnknownUsage ? 'Partial · some unknown' : 'Provider-reported only'}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Reused Steps</div>
          <div className="font-mono-tabular mt-1 text-lg font-semibold text-[var(--accent-ink)]">
            {snapshot.totals.reusedSteps}
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {snapshot.totals.historicalBaselineTokensAvoided > 0
              ? `Avoided ${snapshot.totals.historicalBaselineTokensAvoided.toLocaleString()} baseline tok`
              : 'No reused baseline yet'}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {visibleRuns.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
          <Activity className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
          <h3 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
            {snapshot.runs.length === 0
              ? 'No specialist execution activity yet'
              : 'No runs match the selected filter'}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
            {snapshot.runs.length === 0
              ? 'Generate, review, and execute a plan in Task Planner to see real-time specialist progress, dependencies, outputs, and verified token telemetry here.'
              : 'Switch the scope or status filter to inspect other executed plans.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {snapshot.runs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setProjectFilter('all');
                  setStatusFilter('all');
                }}
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={onGoToPlanner}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
            >
              Open Task Planner
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Run Selector List */}
          <div className="space-y-2 lg:col-span-4">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                Executed Plans ({visibleRuns.length})
              </h3>
            </div>
            <div className="space-y-2">
              {visibleRuns.map((run) => {
                const active = selectedRun?.planId === run.planId;
                const meta = statusMeta(run.runStatus);
                return (
                  <button
                    key={run.planId}
                    type="button"
                    onClick={() => setSelectedPlanId(run.planId)}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-surface)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/65 hover:bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-xs font-semibold text-[var(--text-primary)]">
                        {run.objective}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 font-mono-tabular text-[11px] font-medium ${meta.textClass}`}
                      >
                        {run.runStatus === 'running' && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        {meta.label}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      <span>
                        {run.completedSteps}/{run.totalActiveSteps} steps
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatElapsedDuration(run.elapsedMs)}</span>
                      {run.reusedSteps > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--accent-ink)]">{run.reusedSteps} reused</span>
                        </>
                      )}
                      {run.isPrivate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[var(--semantic-warning)]">
                            <EyeOff className="h-3 w-3" />
                            Private
                          </span>
                        </>
                      )}
                      {run.projectName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 truncate max-w-[140px]">
                            <FolderKanban className="h-3 w-3 shrink-0" />
                            {run.projectName}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Honest step-completion progress bar */}
                    <div
                      className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]"
                      aria-label={`Progress ${run.progressPercent}%`}
                    >
                      <div
                        className={`h-full transition-all duration-200 ${
                          run.runStatus === 'failed'
                            ? 'bg-[var(--semantic-danger)]'
                            : run.runStatus === 'cancelled' ||
                                run.runStatus === 'paused' ||
                                run.runStatus === 'interrupted'
                              ? 'bg-[var(--semantic-warning)]'
                              : run.runStatus === 'completed'
                                ? 'bg-[var(--semantic-success)]'
                                : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${run.progressPercent}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Detailed Activity Inspector */}
          {selectedRun && (
            <div className="space-y-4 lg:col-span-8">
              {/* Selected Run Header & Controls */}
              <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      <span className={`font-semibold ${statusMeta(selectedRun.runStatus).textClass}`}>
                        {statusMeta(selectedRun.runStatus).label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {selectedRun.completedSteps}/{selectedRun.totalActiveSteps} steps ({selectedRun.progressPercent}%)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Elapsed {formatElapsedDuration(selectedRun.elapsedMs)}</span>
                      {selectedRun.revisionNumber && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Rev {selectedRun.revisionNumber}</span>
                        </>
                      )}
                      {selectedRun.isPrivate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[var(--semantic-warning)]">
                            <EyeOff className="h-3 w-3" />
                            Private plan (no cache)
                          </span>
                        </>
                      )}
                      {selectedRun.projectName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Project: {selectedRun.projectName}</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)] break-words">
                      {selectedRun.objective}
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedRun.runStatus === 'running' && (
                      <>
                        <button
                          type="button"
                          disabled={
                            !selectedRun.canPause ||
                            selectedRun.pauseRequested ||
                            pausingPlanId === selectedRun.planId
                          }
                          onClick={() => void handlePauseRun(selectedRun.planId)}
                          className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--semantic-warning)]/45 bg-[var(--semantic-warning)]/10 px-3.5 py-2 text-xs font-medium text-[var(--semantic-warning)] hover:bg-[var(--semantic-warning)]/20 disabled:opacity-55 whitespace-nowrap"
                        >
                          <Pause className="h-3.5 w-3.5" />
                          <span>
                            {selectedRun.pauseRequested || pausingPlanId === selectedRun.planId
                              ? 'Pausing after step…'
                              : 'Pause'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={cancellingPlanId === selectedRun.planId}
                          onClick={() => void handleStopRun(selectedRun.planId)}
                          className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--semantic-danger)]/40 bg-[var(--semantic-danger)]/10 px-3.5 py-2 text-xs font-medium text-[var(--semantic-danger)] hover:bg-[var(--semantic-danger)]/20 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Square className="h-3.5 w-3.5" />
                          <span>
                            {cancellingPlanId === selectedRun.planId ? 'Stopping…' : 'Stop Run'}
                          </span>
                        </button>
                      </>
                    )}
                    {selectedRun.canResume && selectedPlanObject && (
                      <button
                        type="button"
                        disabled={Boolean(executingPlanId) || emergencyStopActive}
                        onClick={() => void onResumePlan(selectedPlanObject)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Resume Run</span>
                      </button>
                    )}
                    {selectedRun.canRetry && selectedPlanObject && (
                      <button
                        type="button"
                        disabled={Boolean(executingPlanId) || emergencyStopActive}
                        onClick={() => void onRetryPlan(selectedPlanObject)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>
                          Retry Failed ({selectedRun.retryCyclesUsed ?? 0}/
                          {selectedRun.maxRetryCycles ?? 2})
                        </span>
                      </button>
                    )}
                    {selectedRun.canCancel && selectedRun.runStatus !== 'running' && (
                      <button
                        type="button"
                        disabled={cancellingPlanId === selectedRun.planId}
                        onClick={() => void handleStopRun(selectedRun.planId)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>Cancel Plan</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenPlanInPlanner(selectedRun.planId)}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                    >
                      Open in Planner
                    </button>
                  </div>
                </div>

                {/* Active Agent & Current Step Live Banner */}
                {selectedRun.runStatus === 'running' && (
                  <div className="rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/50 px-3.5 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                        <span>
                          Active specialist:{' '}
                          <strong>{selectedRun.activeAgentName ?? 'Preparing next step'}</strong>
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                        {formatElapsedDuration(selectedRun.elapsedMs)}
                      </span>
                    </div>
                    {selectedRun.activeStepTitle && (
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Current step: {selectedRun.activeStepTitle}
                      </p>
                    )}
                    {selectedRun.pauseRequested && (
                      <p className="mt-1.5 font-medium text-[var(--semantic-warning)]">
                        Pause queued: finishing active step safely before pausing. Completed results
                        will be preserved.
                      </p>
                    )}
                  </div>
                )}

                {/* Honest Paused / Interrupted / Emergency-Stopped / Quota-Stopped Notice Banner */}
                {(selectedRun.runStatus === 'paused' ||
                  selectedRun.runStatus === 'interrupted' ||
                  selectedRun.stopReason === 'emergency_stop' ||
                  selectedRun.stopReason === 'quota_exhausted' ||
                  selectedRun.stopReason === 'token_budget_exceeded') && (
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs text-[var(--text-primary)] ${
                      selectedRun.stopReason === 'emergency_stop'
                        ? 'border-rose-500/45 bg-rose-500/10'
                        : 'border-[var(--semantic-warning)]/40 bg-[var(--semantic-warning)]/10'
                    }`}
                  >
                    {selectedRun.stopReason === 'emergency_stop' ? (
                      <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--semantic-warning)]" />
                    )}
                    <div className="min-w-0 space-y-0.5 leading-relaxed">
                      <div className="font-semibold">
                        {selectedRun.stopReason === 'emergency_stop'
                          ? 'Stopped immediately by Owner Emergency Stop — cancelled work will not auto-resume'
                          : selectedRun.runStatus === 'paused'
                            ? 'Paused safely at step boundary (ephemeral preview memory)'
                            : selectedRun.runStatus === 'interrupted'
                              ? 'Execution interrupted — no persistent server recovery in preview'
                              : selectedRun.stopReason === 'quota_exhausted'
                                ? 'Stopped safely: free-tier provider quota exhausted (zero paid fallback)'
                                : 'Stopped safely: plan token budget reached'}
                      </div>
                      <p className="text-[var(--text-secondary)]">
                        {selectedRun.interruptedNotice ||
                          (selectedRun.stopReason === 'emergency_stop'
                            ? 'All pending grants and approvals were revoked. After an explicit owner reset, create or re-approve a new plan to run again.'
                            : selectedRun.runStatus === 'paused'
                              ? 'Completed step results are preserved. Resume within this active session to continue without repeating completed steps.'
                              : 'Completed outputs saved locally remain available for inspection.')}
                      </p>
                    </div>
                  </div>
                )}

                {/* Honest Run Telemetry Breakdown */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--border-hairline)] pt-3 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                  <span>
                    Actual tokens:{' '}
                    {typeof selectedRun.actualTotalTokens === 'number'
                      ? `${selectedRun.actualTotalTokens.toLocaleString()} (${selectedRun.tokenUsageSource})`
                      : 'Usage unknown'}
                  </span>
                  {selectedRun.tokenBudgetLimit && (
                    <span>Budget: {selectedRun.tokenBudgetLimit.toLocaleString()} tok</span>
                  )}
                  {(selectedRun.retryCyclesUsed ?? 0) > 0 && (
                    <span>
                      Retries: {selectedRun.retryCyclesUsed}/{selectedRun.maxRetryCycles ?? 2}
                    </span>
                  )}
                  {selectedRun.reusedSteps > 0 && (
                    <span className="text-[var(--accent-ink)]">
                      Reused steps: {selectedRun.reusedSteps}
                    </span>
                  )}
                  {selectedRun.historicalBaselineTokensAvoided > 0 && (
                    <span>
                      Avoided baseline: {selectedRun.historicalBaselineTokensAvoided.toLocaleString()} tok
                    </span>
                  )}
                  {selectedRun.providersUsed.length > 0 && (
                    <span>
                      Providers:{' '}
                      {selectedRun.providersUsed
                        .map((p) => (p.model ? `${p.provider}/${p.model}` : p.provider))
                        .join(', ')}
                    </span>
                  )}
                </div>

                {/* Participating Specialists Table */}
                <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                  <h4 className="text-xs font-semibold text-[var(--text-secondary)]">
                    Participating Specialists ({selectedRun.participants.length})
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] text-[11px] text-[var(--text-muted)]">
                          <th className="py-2 pr-3 font-medium">Specialist</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium text-right">Steps</th>
                          <th className="py-2 pr-3 font-medium text-right">Reused</th>
                          <th className="py-2 font-medium text-right">Actual Tokens</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {selectedRun.participants.map((agent) => (
                          <tr key={agent.agentId} className="text-[var(--text-primary)]">
                            <td className="py-2 pr-3">
                              <div className="font-medium">{agent.agentName}</div>
                              {agent.currentStepTitle && (
                                <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[200px]">
                                  {agent.currentStepTitle}
                                </div>
                              )}
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[11px] capitalize text-[var(--text-secondary)]">
                              {agent.state}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono-tabular">
                              {agent.completedSteps}/{agent.totalAssignedSteps}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono-tabular text-[var(--accent-ink)]">
                              {agent.reusedSteps}
                            </td>
                            <td className="py-2 text-right font-mono-tabular text-[var(--text-secondary)]">
                              {typeof agent.actualTotalTokens === 'number'
                                ? agent.actualTotalTokens.toLocaleString()
                                : agent.reusedSteps === agent.completedSteps && agent.completedSteps > 0
                                  ? '0 (reused)'
                                  : 'Unknown'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Step-by-Step Timeline with Dependencies, Results, Errors & Refresh */}
                <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-3">
                  <h4 className="text-xs font-semibold text-[var(--text-secondary)]">
                    Step Execution &amp; Dependencies ({selectedRun.steps.length})
                  </h4>
                  <ol className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                    {selectedRun.steps.map((step) => {
                      const sMeta = stepStatusMeta(step.status);
                      const stepKey = `${selectedRun.planId}:${step.stepId}`;
                      const hasExpandableBody = Boolean(step.output || step.errorMessage);
                      const isExpanded =
                        expandedStepIds[stepKey] ??
                        (step.status === 'running' || step.status === 'failed');

                      return (
                        <li key={step.stepId} className="p-3.5 space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                <span className="font-mono-tabular text-[var(--text-muted)]">
                                  {step.order}.
                                </span>
                                <span className="font-semibold text-[var(--text-primary)] break-words">
                                  {step.title}
                                </span>
                                <span className="text-[var(--text-muted)]" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-[var(--text-secondary)]">
                                  {step.agentName}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                <span className={`inline-flex items-center gap-1 font-medium ${sMeta.textClass}`}>
                                  {step.status === 'running' && (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  )}
                                  {step.status === 'completed' && (
                                    <CheckCircle2 className="h-3 w-3" />
                                  )}
                                  {step.status === 'failed' && <XCircle className="h-3 w-3" />}
                                  {step.status === 'blocked' && <Ban className="h-3 w-3" />}
                                  {sMeta.label}
                                </span>

                                {step.provider && (
                                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                                    <Cpu className="h-3 w-3 text-[var(--accent)]" />
                                    {step.provider}
                                    {step.model ? `/${step.model}` : ''}
                                  </span>
                                )}

                                {typeof step.elapsedMs === 'number' && (
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="h-3 w-3" />
                                    {formatElapsedDuration(step.elapsedMs)}
                                  </span>
                                )}

                                <span>
                                  {step.reused
                                    ? step.historicalBaselineKnown &&
                                      typeof step.historicalBaselineTokensAvoided === 'number'
                                      ? `Reused · avoided ${step.historicalBaselineTokensAvoided} baseline tok`
                                      : 'Reused · baseline unknown'
                                    : step.tokenUsageSource === 'actual' &&
                                        typeof step.actualTokens === 'number'
                                      ? `${step.actualTokens.toLocaleString()} tok`
                                      : step.status === 'running'
                                        ? 'Streaming…'
                                        : step.status === 'pending' || step.status === 'planned'
                                          ? 'Not run'
                                          : 'Usage unknown'}
                                </span>

                                {step.attempt && step.attempt > 1 && (
                                  <span className="text-[var(--accent-ink)]">
                                    Attempt #{step.attempt}
                                  </span>
                                )}

                                {step.dependsOn.length > 0 && (
                                  <span className="inline-flex items-center gap-1">
                                    <GitBranch className="h-3 w-3 text-[var(--accent)]" />
                                    Deps: {step.dependsOn.join(', ')}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {step.status === 'failed' &&
                                selectedRun.canRetry &&
                                selectedPlanObject &&
                                step.dependsOn.every((depId) =>
                                  selectedRun.steps.some(
                                    (s) => s.stepId === depId && s.status === 'completed',
                                  ),
                                ) && (
                                  <button
                                    type="button"
                                    disabled={executingPlanId !== null || emergencyStopActive}
                                    onClick={() => void onRetryPlan(selectedPlanObject, step.stepId)}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 px-2.5 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] disabled:opacity-50 whitespace-nowrap"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    <span>Retry step</span>
                                  </button>
                                )}

                              {step.reused &&
                                onRefreshSpecialistStep &&
                                selectedRun.runStatus !== 'running' &&
                                selectedRun.runStatus !== 'paused' &&
                                selectedRun.runStatus !== 'cancelled' && (
                                  <button
                                    type="button"
                                    disabled={
                                      refreshingStepKey === stepKey || executingPlanId !== null
                                    }
                                    onClick={async () => {
                                      setRefreshingStepKey(stepKey);
                                      try {
                                        const revised = await onRefreshSpecialistStep(
                                          selectedRun.planId,
                                          step.stepId,
                                        );
                                        if (revised) {
                                          onOpenPlanInPlanner(revised.id);
                                        }
                                      } finally {
                                        setRefreshingStepKey(null);
                                      }
                                    }}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 whitespace-nowrap"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    <span>
                                      {refreshingStepKey === stepKey ? 'Refreshing…' : 'Refresh'}
                                    </span>
                                  </button>
                                )}

                              {hasExpandableBody && (
                                <button
                                  type="button"
                                  onClick={() => toggleStepExpanded(stepKey)}
                                  aria-expanded={isExpanded}
                                  className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                                  aria-label={
                                    isExpanded ? 'Collapse step details' : 'Expand step details'
                                  }
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-4 w-4" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && step.output && (
                            <div className="min-w-0 border-t border-[var(--border-hairline)] pt-2.5 text-xs leading-relaxed text-[var(--text-primary)]">
                              <MarkdownRenderer content={step.output} />
                              {step.outputTruncated && (
                                <p className="mt-1.5 font-mono-tabular text-[11px] text-[var(--semantic-warning)]">
                                  Output reached bounded M09.3 step character cap and was safely truncated.
                                </p>
                              )}
                            </div>
                          )}

                          {isExpanded && step.errorMessage && (
                            <div className="flex items-start gap-2 rounded-lg border border-[var(--semantic-danger)]/30 bg-[var(--semantic-danger)]/10 px-3 py-2 text-xs text-[var(--semantic-danger)]">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span className="min-w-0 break-words">
                                {step.errorCode ? `[${step.errorCode}] ` : ''}
                                {step.errorMessage}
                              </span>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </section>

              {/* Event-Driven Session Timeline + M06A Specialist Telemetry */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                      Execution Events (Session)
                    </h4>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {selectedRunEvents.length} events
                    </span>
                  </div>
                  {selectedRunEvents.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">
                      No live SSE events captured in this browser session for this plan yet. Run a
                      plan to stream live transitions here.
                    </p>
                  ) : (
                    <ul className="max-h-60 divide-y divide-[var(--border-hairline)] overflow-y-auto text-xs">
                      {selectedRunEvents.map((ev) => (
                        <li key={ev.id} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                            <span>{ev.eventType.replace(/_/g, ' ')}</span>
                            <span>{formatTimeShort(ev.timestamp)}</span>
                          </div>
                          <p className="mt-0.5 text-[var(--text-primary)] break-words">
                            {ev.summary}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                        M06A Specialist Telemetry (Session)
                      </h4>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Session-only server metrics · no polling
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={tokenTelemetryLoading}
                      onClick={onRefreshTokenTelemetry}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${tokenTelemetryLoading ? 'animate-spin' : ''}`}
                      />
                      <span>Sync</span>
                    </button>
                  </div>

                  {!tokenTelemetry || tokenTelemetry.bySpecialist.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">
                      No specialist telemetry recorded in the current server session yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] text-[11px] text-[var(--text-muted)]">
                            <th className="py-1.5 pr-2 font-medium">Specialist</th>
                            <th className="py-1.5 pr-2 font-medium text-right">Runs</th>
                            <th className="py-1.5 pr-2 font-medium text-right">Reused</th>
                            <th className="py-1.5 font-medium text-right">Actual Tok</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)] font-mono-tabular">
                          {tokenTelemetry.bySpecialist.map(({ agentId, bucket }) => (
                            <tr key={agentId}>
                              <td className="py-1.5 pr-2 font-sans text-[var(--text-primary)]">
                                {agents.find((a) => a.id === agentId)?.name ?? agentId}
                              </td>
                              <td className="py-1.5 pr-2 text-right text-[var(--text-secondary)]">
                                {bucket.requests}
                              </td>
                              <td className="py-1.5 pr-2 text-right text-[var(--accent-ink)]">
                                {bucket.reusedRequests}
                              </td>
                              <td className="py-1.5 text-right text-[var(--text-secondary)]">
                                {bucket.requestsWithActualUsage > 0
                                  ? bucket.actualTotalTokens.toLocaleString()
                                  : 'Unknown'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
