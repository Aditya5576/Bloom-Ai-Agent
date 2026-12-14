import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderKanban,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BloomApiError,
  cancelSyntheticWaitingExecution,
  createSyntheticApprovalRequest,
  decideSyntheticApprovalRequest,
  fetchPermissionGatewayState,
  resumeSyntheticWaitingExecution,
  revokeAllPermissionGrants,
} from '../services/api/bloomClient';
import type {
  AgentDefinition,
  CapabilityDefinition,
  PermissionApprovalRequestStatus,
  PermissionApprovalRequestSummary,
  PermissionGatewaySnapshot,
  ProjectWorkspace,
  SyntheticWaitingExecutionStatus,
  TaskPlan,
} from '../types/bloom';

export interface ApprovalDashboardProps {
  isUnlocked: boolean;
  authToken: string | null;
  agents: AgentDefinition[];
  plans: TaskPlan[];
  projects: ProjectWorkspace[];
  snapshot: PermissionGatewaySnapshot | null;
  loading: boolean;
  error: string | null;
  onSnapshotChange: (snapshot: PermissionGatewaySnapshot) => void;
  onRefresh: () => Promise<void>;
  onOpenSecurity?: () => void;
  onSessionExpired?: () => void;
}

type InboxFilter = 'all' | PermissionApprovalRequestStatus;

const STATUS_META: Record<
  PermissionApprovalRequestStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'Pending',
    badgeClass: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  approved: {
    label: 'Approved (Once)',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  denied: {
    label: 'Denied',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  expired: {
    label: 'Expired',
    badgeClass: 'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)]',
  },
  revoked: {
    label: 'Revoked',
    badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
};

const WAITING_RUN_META: Record<
  SyntheticWaitingExecutionStatus,
  { label: string; textClass: string }
> = {
  awaiting_approval: { label: 'Paused · Awaiting Approval', textClass: 'text-amber-700 dark:text-amber-300' },
  ready_to_resume: { label: 'Approved · Ready to Resume', textClass: 'text-[var(--accent-ink)]' },
  completed: { label: 'Resumed · Completed (Synthetic)', textClass: 'text-emerald-700 dark:text-emerald-300' },
  denied: { label: 'Halted · Denied by Owner', textClass: 'text-rose-700 dark:text-rose-300' },
  expired: { label: 'Stopped · Approval Expired', textClass: 'text-[var(--text-muted)]' },
  cancelled: { label: 'Cancelled by Owner', textClass: 'text-[var(--text-muted)]' },
  revoked: { label: 'Stopped · Grant Revoked', textClass: 'text-rose-700 dark:text-rose-300' },
  stale: { label: 'Blocked · Stale Plan Revision', textClass: 'text-amber-700 dark:text-amber-300' },
};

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

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.ceil((Date.parse(expiresAtIso) - nowMs) / 1000);
  if (!Number.isFinite(diffSec) || diffSec <= 0) return '0s';
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs}s`;
}

export const ApprovalDashboard: React.FC<ApprovalDashboardProps> = ({
  isUnlocked,
  authToken,
  agents,
  plans,
  projects,
  snapshot,
  loading,
  error,
  onSnapshotChange,
  onRefresh,
  onOpenSecurity,
  onSessionExpired,
}) => {
  const emergencyStopActive = Boolean(snapshot?.emergencyStop.active);
  const [statusFilter, setStatusFilter] = useState<InboxFilter>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    message: string;
  } | null>(null);

  // Synthetic waiting-execution composer state
  const [capabilityKey, setCapabilityKey] = useState<string>('synthetic.filesystem.write_preview');
  const [resourceTarget, setResourceTarget] = useState<string>('workspace/drafts/report.md');
  const [purpose, setPurpose] = useState<string>(
    'Preview writing a drafted report inside the synthetic workspace sandbox.',
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [selectedStepId, setSelectedStepId] = useState<string>('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [ttlSeconds, setTtlSeconds] = useState<number>(120);
  const [simulatePrivate, setSimulatePrivate] = useState<boolean>(false);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const approvalCapabilities: CapabilityDefinition[] = useMemo(
    () => (snapshot?.capabilities ?? []).filter((c) => c.riskTier === 'approval_required'),
    [snapshot?.capabilities],
  );

  const hasExpiringItems = useMemo(
    () =>
      (snapshot?.approvalRequests ?? []).some(
        (r) =>
          r.status === 'pending' ||
          (r.status === 'approved' && r.waitingExecution.status === 'ready_to_resume'),
      ),
    [snapshot?.approvalRequests],
  );

  // Tick local countdown ONLY while active pending/ready_to_resume items exist; trigger one refresh when an item expires
  useEffect(() => {
    if (!isUnlocked || !hasExpiringItems) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      const anyJustExpired = (snapshot?.approvalRequests ?? []).some(
        (r) =>
          (r.status === 'pending' ||
            (r.status === 'approved' && r.waitingExecution.status === 'ready_to_resume')) &&
          Date.parse(r.expiresAt) <= current,
      );
      if (anyJustExpired) {
        void onRefresh();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasExpiringItems, isUnlocked, onRefresh, snapshot?.approvalRequests]);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof BloomApiError && err.status === 401) {
        setActionFeedback({
          tone: 'error',
          message: 'Session expired. Unlock Bloom to manage approvals.',
        });
        onSessionExpired?.();
        return;
      }
      setActionFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : fallback,
      });
    },
    [onSessionExpired],
  );

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) ?? null,
    [plans, selectedPlanId],
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  const agentMap = useMemo(
    () => new Map(agents.map((a) => [a.id, a.name])),
    [agents],
  );

  const handleSelectCapability = (key: string) => {
    setCapabilityKey(key);
    const cap = approvalCapabilities.find((c) => c.capabilityKey === key);
    if (cap) {
      setResourceTarget(cap.defaultSyntheticResource);
      setPurpose(cap.description);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('create');
    setActionFeedback(null);
    try {
      const cap = approvalCapabilities.find((c) => c.capabilityKey === capabilityKey);
      const effectiveProjectId = selectedPlan
        ? selectedPlan.projectId
        : selectedProjectId || null;
      const projectLabel = effectiveProjectId ? projectMap.get(effectiveProjectId) ?? null : null;

      const res = await createSyntheticApprovalRequest(authToken, {
        capabilityKey,
        resourceTarget,
        actionParams: cap?.defaultSyntheticParams ?? { dryRun: true },
        purpose,
        projectId: effectiveProjectId,
        projectLabel,
        planId: selectedPlan ? selectedPlan.id : null,
        stepId: selectedPlan && selectedStepId ? selectedStepId : null,
        simulatePrivateContext: simulatePrivate,
        ttlSeconds,
      });
      onSnapshotChange(res.snapshot);
      if (res.created && res.request) {
        setActionFeedback({
          tone: 'ok',
          message: `Paused synthetic run (${res.request.waitingExecution.runId}) and added to Pending inbox.`,
        });
        setStatusFilter('pending');
        setComposerOpen(false);
      } else {
        setActionFeedback({
          tone: res.code === 'APPROVAL_REQUEST_DUPLICATE' ? 'warn' : 'error',
          message: `${res.code ?? res.verdict.reasonCode}: ${res.message ?? res.verdict.reason}`,
        });
      }
    } catch (err) {
      handleApiError(err, 'Unable to queue synthetic approval request.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDecide = async (
    requestId: string,
    decision: 'allow_once' | 'deny',
    autoResume = false,
  ) => {
    setBusyKey(`${decision}:${autoResume ? 'resume:' : ''}${requestId}`);
    setActionFeedback(null);
    try {
      const res = await decideSyntheticApprovalRequest(authToken, requestId, decision, {
        autoResume,
      });
      onSnapshotChange(res.snapshot);
      setActionFeedback({
        tone: res.decided ? 'ok' : 'warn',
        message: `${res.reasonCode}: ${res.message}`,
      });
    } catch (err) {
      handleApiError(err, 'Unable to process approval decision.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleResume = async (requestId: string) => {
    setBusyKey(`resume:${requestId}`);
    setActionFeedback(null);
    try {
      const res = await resumeSyntheticWaitingExecution(authToken, requestId);
      onSnapshotChange(res.snapshot);
      setActionFeedback({
        tone: res.resumed ? 'ok' : 'warn',
        message: `${res.reasonCode}: ${res.message}`,
      });
    } catch (err) {
      handleApiError(err, 'Unable to resume waiting synthetic execution.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancel = async (requestId: string) => {
    setBusyKey(`cancel:${requestId}`);
    setActionFeedback(null);
    try {
      const res = await cancelSyntheticWaitingExecution(authToken, requestId);
      onSnapshotChange(res.snapshot);
      setActionFeedback({
        tone: res.cancelled ? 'warn' : 'error',
        message: `${res.reasonCode}: ${res.message}`,
      });
    } catch (err) {
      handleApiError(err, 'Unable to cancel waiting execution.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeAll = async () => {
    setBusyKey('revoke_all');
    setActionFeedback(null);
    try {
      const res = await revokeAllPermissionGrants(authToken);
      onSnapshotChange(res.snapshot);
      setActionFeedback({
        tone: 'warn',
        message: `Revoked all active single-use grants (${res.revokedCount}) and halted pending waiting runs.`,
      });
    } catch (err) {
      handleApiError(err, 'Unable to revoke active grants.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDirectRefresh = async () => {
    setActionFeedback(null);
    try {
      const fresh = await fetchPermissionGatewayState(authToken);
      onSnapshotChange(fresh);
    } catch (err) {
      handleApiError(err, 'Unable to refresh approval inbox.');
    }
  };

  const counts = snapshot?.approvalCounts ?? {
    pending: 0,
    approved: 0,
    denied: 0,
    expired: 0,
    revoked: 0,
    total: 0,
  };

  const filteredRequests: PermissionApprovalRequestSummary[] = useMemo(() => {
    const all = snapshot?.approvalRequests ?? [];
    return all.filter((req) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false;
      if (projectFilter === 'general' && req.projectId !== null) return false;
      if (projectFilter !== 'all' && projectFilter !== 'general' && req.projectId !== projectFilter) {
        return false;
      }
      return true;
    });
  }, [projectFilter, snapshot?.approvalRequests, statusFilter]);

  if (!isUnlocked) {
    return (
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
        <Lock className="mx-auto h-7 w-7 text-[var(--semantic-warning)]" />
        <h2 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
          Approval Dashboard Hidden While Locked
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
          Unlock your owner session to review pending synthetic approvals, issue single-use Allow Once decisions, or revoke active grants.
        </p>
      </div>
    );
  }

  return (
    <section aria-label="Central Approval Dashboard" className="space-y-4">
      {/* Header & Honest Posture Summary */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                M10.2 Approval Dashboard &amp; Permission Inbox
              </h2>
              <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                Single-Use Only · 0 AI Tokens
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              Review server-bound synthetic agent requests, grant explicit single-use <strong>Allow Once</strong> or <strong>Deny</strong> decisions, and safely resume or cancel waiting runs. Private approval-required actions remain blocked; zero real privileged tools are enabled.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={emergencyStopActive}
              onClick={() => setComposerOpen((prev) => !prev)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{emergencyStopActive ? 'Blocked (Stop Active)' : 'Queue Synthetic Run'}</span>
              {composerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => void handleDirectRefresh()}
              disabled={loading || busyKey !== null}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 sm:min-h-[36px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>
            {(counts.pending > 0 || (snapshot?.activeGrants.length ?? 0) > 0) && (
              <button
                type="button"
                onClick={() => void handleRevokeAll()}
                disabled={busyKey !== null}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-medium text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 sm:min-h-[36px]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Revoke All</span>
              </button>
            )}
          </div>
        </div>

        {/* 5-State Metric Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {([
            ['pending', 'Pending', counts.pending, 'text-amber-600 dark:text-amber-300'],
            ['approved', 'Approved', counts.approved, 'text-emerald-600 dark:text-emerald-300'],
            ['denied', 'Denied', counts.denied, 'text-rose-600 dark:text-rose-300'],
            ['expired', 'Expired', counts.expired, 'text-[var(--text-muted)]'],
            ['revoked', 'Revoked', counts.revoked, 'text-rose-600 dark:text-rose-300'],
          ] as const).map(([key, label, value, color]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(statusFilter === key ? 'all' : key)}
              className={`min-h-[56px] rounded-xl border px-3 py-2 text-left transition-colors ${
                statusFilter === key
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              <div className="text-[11px] font-medium text-[var(--text-muted)]">{label}</div>
              <div className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${color}`}>
                {value}
              </div>
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)]">
          <span>
            Bounds: {counts.pending}/{snapshot?.bounds.maxPendingApprovalsPerOwner ?? 16} pending ·{' '}
            {counts.total}/{snapshot?.bounds.maxApprovalRequestsPerOwner ?? 40} session inbox ·{' '}
            {snapshot?.activeGrants.length ?? 0}/{snapshot?.bounds.maxActiveGrantsPerOwner ?? 24} single-use grants
          </span>
          <span className="font-mono">ephemeral_memory · no remembered permissions</span>
        </div>
      </div>

      {/* M10.3 Emergency Stop Active Notice */}
      {emergencyStopActive && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="min-w-0">
              Emergency Stop is active: all pending approvals were revoked and new approval grants or resumes are blocked until explicit owner reset.
            </span>
          </div>
          {onOpenSecurity && (
            <button
              type="button"
              onClick={onOpenSecurity}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 sm:min-h-[34px]"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              <span>Open Security &amp; Reset</span>
            </button>
          )}
        </div>
      )}

      {/* Feedback / Error Banner */}
      {(error || actionFeedback) && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            error || actionFeedback?.tone === 'error'
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : actionFeedback?.tone === 'warn'
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{error ?? actionFeedback?.message}</span>
        </div>
      )}

      {/* Queue Synthetic Waiting Execution Form */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleCreateRequest(e)}
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                Start Synthetic Agent Waiting Execution
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Pauses a server-bound synthetic action in <code className="font-mono">awaiting_approval</code> until you explicitly Allow Once, Deny, or Cancel.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="m102-capability"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Approval-Required Synthetic Action
              </label>
              <select
                id="m102-capability"
                value={capabilityKey}
                onChange={(e) => handleSelectCapability(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              >
                {approvalCapabilities.map((cap) => (
                  <option key={cap.capabilityKey} value={cap.capabilityKey}>
                    {cap.label} ({cap.adapterDomain})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="m102-resource"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Target Resource
              </label>
              <input
                id="m102-resource"
                type="text"
                value={resourceTarget}
                onChange={(e) => setResourceTarget(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
                placeholder="workspace/drafts/report.md"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="m102-purpose"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Purpose (Redacted in Audit)
            </label>
            <input
              id="m102-purpose"
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              maxLength={200}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              placeholder="Explain why this synthetic step needs one-time approval"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="m102-plan"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Bind Server Plan (Optional)
              </label>
              <select
                id="m102-plan"
                value={selectedPlanId}
                onChange={(e) => {
                  setSelectedPlanId(e.target.value);
                  setSelectedStepId('');
                }}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              >
                <option value="">Standalone Synthetic Run</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.isPrivate ? '[Private] ' : ''}
                    {p.objective.slice(0, 36)} (rev {p.revisionNumber ?? 1})
                  </option>
                ))}
              </select>
            </div>

            {selectedPlan ? (
              <div>
                <label
                  htmlFor="m102-step"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Bind Step (Server Agent Role)
                </label>
                <select
                  id="m102-step"
                  value={selectedStepId}
                  onChange={(e) => setSelectedStepId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
                >
                  <option value="">Owner Tester Scope</option>
                  {selectedPlan.steps.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id} ({s.agentId})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="m102-project"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Project Scope
                </label>
                <select
                  id="m102-project"
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
                >
                  <option value="">General Workspace</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="m102-ttl"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Approval Expiry Window
              </label>
              <select
                id="m102-ttl"
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              >
                <option value={15}>15s (Fast expiry test)</option>
                <option value={60}>60s (Short TTL)</option>
                <option value={120}>120s (Default)</option>
                <option value={300}>300s (Max ceiling)</option>
              </select>
            </div>
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] sm:min-h-[36px]">
            <input
              type="checkbox"
              checked={simulatePrivate}
              onChange={(e) => setSimulatePrivate(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--accent)]"
            />
            <span>Simulate Private Context (verifies private approval-required actions remain blocked)</span>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="min-h-[44px] rounded-xl border border-[var(--border-hairline)] px-3.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] sm:min-h-[36px]"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={busyKey !== null || emergencyStopActive}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[36px]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{busyKey === 'create' ? 'Queueing...' : 'Pause & Request Approval'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Approval status filter">
          {(['all', 'pending', 'approved', 'denied', 'expired', 'revoked'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab}
              onClick={() => setStatusFilter(tab)}
              className={`min-h-[40px] rounded-lg px-2.5 text-xs font-medium capitalize transition-colors sm:min-h-[32px] ${
                statusFilter === tab
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <select
            aria-label="Filter approvals by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 text-base text-[var(--text-primary)] sm:min-h-[32px] sm:w-auto sm:text-xs"
          >
            <option value="all">All Projects</option>
            <option value="general">General</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Central Approval Inbox List */}
      {filteredRequests.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
          <ShieldCheck className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
          <h3 className="font-display mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
            No {statusFilter === 'all' ? '' : statusFilter} approval requests
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
            Queue a synthetic waiting execution above to test owner-only Allow Once, Deny, safe Resume, Expiry, and Cancellation flows.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRequests.map((req) => {
            const stMeta = STATUS_META[req.status];
            const runMeta = WAITING_RUN_META[req.waitingExecution.status];
            const projectName = req.projectId
              ? projectMap.get(req.projectId) ?? req.projectLabel ?? req.projectId
              : 'General';
            const agentLabel =
              req.agentRole === 'owner_tester'
                ? 'Owner Tester'
                : agentMap.get(req.agentRole) ?? req.agentRole;
            const isCountdownActive =
              req.status === 'pending' ||
              (req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume');

            return (
              <article
                key={req.requestId}
                className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3"
              >
                {/* Top Row: Action Title + Status Badges */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        {req.capabilityLabel}
                      </h3>
                      <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        {req.riskTier}
                      </span>
                      <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {req.adapterDomain} · synthetic
                      </span>
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] text-[var(--text-muted)]">
                      {req.capabilityKey} · run={req.waitingExecution.runId}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${stMeta.badgeClass}`}
                    >
                      {stMeta.label}
                    </span>
                    {isCountdownActive && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        <Clock className="h-3 w-3" />
                        {formatCountdown(req.expiresAt, nowMs)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Purpose */}
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{req.purpose}</p>

                {/* Structured Scope Details Grid */}
                <div className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      Agent Identity
                    </div>
                    <div className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                      {agentLabel}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">
                      origin={req.requestOrigin}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      Resource Target
                    </div>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-primary)]">
                      {req.redactedResource}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">
                      params#{req.paramsFingerprint}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      Project &amp; Plan Scope
                    </div>
                    <div className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                      {projectName}
                    </div>
                    <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {req.planId
                        ? `plan=${req.planId.slice(0, 12)}… rev#${req.planRevision ?? 1}${req.stepId ? ` · ${req.stepId}` : ''}`
                        : 'standalone synthetic scope'}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      Waiting Execution
                    </div>
                    <div className={`mt-0.5 font-medium ${runMeta.textClass}`}>{runMeta.label}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">
                      created {formatTimeShort(req.createdAt)}
                      {req.grantIdPrefix ? ` · grant ${req.grantIdPrefix}` : ''}
                    </div>
                  </div>
                </div>

                {/* Decision Reason / Completed Synthetic Output */}
                {req.waitingExecution.syntheticOutput && (
                  <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words">
                      {req.waitingExecution.syntheticOutput.summary}
                    </span>
                  </div>
                )}

                {req.decisionReason && (
                  <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    <span className="min-w-0 break-words">
                      Note: {req.decisionReason}
                      {req.waitingExecution.stopReason ? ` (${req.waitingExecution.stopReason})` : ''}
                    </span>
                  </div>
                )}

                {!req.decisionReason && req.waitingExecution.stopReason && req.status !== 'pending' && (
                  <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-muted)]">
                    <ShieldOff className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="font-mono text-[11px]">stopReason={req.waitingExecution.stopReason}</span>
                  </div>
                )}

                {/* Owner-Only Action Controls (No broad/remembered allow options) */}
                {req.status === 'pending' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleDecide(req.requestId, 'allow_once', false)}
                      disabled={busyKey !== null || emergencyStopActive}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300 sm:min-h-[36px]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Allow Once</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecide(req.requestId, 'allow_once', true)}
                      disabled={busyKey !== null || emergencyStopActive}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[36px]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Allow Once &amp; Resume</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecide(req.requestId, 'deny', false)}
                      disabled={busyKey !== null || emergencyStopActive}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-medium text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 sm:min-h-[36px]"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Deny</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancel(req.requestId)}
                      disabled={busyKey !== null}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 sm:min-h-[36px]"
                    >
                      <Square className="h-3.5 w-3.5" />
                      <span>Cancel Run</span>
                    </button>
                  </div>
                )}

                {req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleResume(req.requestId)}
                      disabled={busyKey !== null || emergencyStopActive}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[36px]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Resume Synthetic Run</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancel(req.requestId)}
                      disabled={busyKey !== null}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-medium text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 sm:min-h-[36px]"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      <span>Cancel &amp; Revoke Grant</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
