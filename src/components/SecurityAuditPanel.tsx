import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  Filter,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import {
  BloomApiError,
  activateEmergencyStop,
  fetchPermissionAuditLog,
  resetEmergencyStop,
  revokeAllPermissionGrants,
} from '../services/api/bloomClient';
import type {
  AgentDefinition,
  EmergencyStopPropagationSummary,
  PermissionAdapterDomain,
  PermissionAuditEntry,
  PermissionAuditFilter,
  PermissionAuditQueryResult,
  PermissionAuditSeverity,
  PermissionGatewaySnapshot,
  ProjectWorkspace,
} from '../types/bloom';

const RESET_CONFIRM_PHRASE = 'RESET_EMERGENCY_STOP';

export interface SecurityAuditPanelProps {
  isUnlocked: boolean;
  authToken: string | null;
  agents: AgentDefinition[];
  projects: ProjectWorkspace[];
  snapshot: PermissionGatewaySnapshot | null;
  onSnapshotChange: (snapshot: PermissionGatewaySnapshot) => void;
  onRefreshGateway: () => Promise<void>;
  onEmergencyStopPropagated?: (propagation?: EmergencyStopPropagationSummary) => void;
  onSessionExpired?: () => void;
}

const SEVERITY_STYLE: Record<
  PermissionAuditSeverity,
  { label: string; badgeClass: string }
> = {
  critical: {
    label: 'Critical',
    badgeClass: 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
  warning: {
    label: 'Warning',
    badgeClass: 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  info: {
    label: 'Info',
    badgeClass: 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]',
  },
};

const DECISION_STYLE: Record<
  PermissionAuditEntry['decision'],
  { label: string; badgeClass: string }
> = {
  allowed: {
    label: 'Allowed',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  approved: {
    label: 'Approved Once',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  requires_approval: {
    label: 'Approval Needed',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  denied: {
    label: 'Denied',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  revoked: {
    label: 'Revoked',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
};

const EVENT_TYPE_LABELS: Record<PermissionAuditEntry['eventType'], string> = {
  emergency_stop: 'Emergency Stop',
  emergency_stop_reset: 'Emergency Stop Reset',
  plan_execution_blocked: 'Plan Blocked',
  revoke_all: 'Revoke All',
  revoke_plan_scope: 'Plan Scope Revoke',
  revoke: 'Grant Revoked',
  evaluate: 'Policy Evaluate',
  approve: 'Grant Issued',
  execute: 'Synthetic Execute',
  request_approval: 'Approval Queued',
  decide_allow_once: 'Allow Once',
  decide_deny: 'Denied Request',
  resume_waiting: 'Waiting Resumed',
  cancel_waiting: 'Waiting Cancelled',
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

export const SecurityAuditPanel: React.FC<SecurityAuditPanelProps> = ({
  isUnlocked,
  authToken,
  agents,
  projects,
  snapshot,
  onSnapshotChange,
  onRefreshGateway,
  onEmergencyStopPropagated,
  onSessionExpired,
}) => {
  const [auditResult, setAuditResult] = useState<PermissionAuditQueryResult | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    message: string;
  } | null>(null);

  // Emergency Stop & explicit Reset controls
  const [stopReason, setStopReason] = useState('');
  const [resetAckChecked, setResetAckChecked] = useState(false);
  const [resetReason, setResetReason] = useState('');

  // Server-backed audit filters
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<PermissionAuditSeverity | 'all'>('all');
  const [decisionFilter, setDecisionFilter] = useState<PermissionAuditEntry['decision'] | 'all'>('all');
  const [eventTypeFilter, setEventTypeFilter] = useState<PermissionAuditEntry['eventType'] | 'all'>('all');
  const [domainFilter, setDomainFilter] = useState<PermissionAdapterDomain | 'unknown' | 'all'>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [privateOnly, setPrivateOnly] = useState(false);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );
  const agentMap = useMemo(
    () => new Map(agents.map((a) => [a.id, a.shortLabel])),
    [agents],
  );

  const emergencyStop = snapshot?.emergencyStop ?? auditResult?.emergencyStop ?? null;
  const isStopActive = Boolean(emergencyStop?.active);

  const currentFilter: PermissionAuditFilter = useMemo(
    () => ({
      search: search.trim() || undefined,
      severity: severityFilter,
      decision: decisionFilter,
      eventType: eventTypeFilter,
      domain: domainFilter,
      projectId: projectFilter,
      privateOnly,
      limit: 120,
    }),
    [decisionFilter, domainFilter, eventTypeFilter, privateOnly, projectFilter, search, severityFilter],
  );

  const hasActiveFilters = Boolean(
    search.trim() ||
      severityFilter !== 'all' ||
      decisionFilter !== 'all' ||
      eventTypeFilter !== 'all' ||
      domainFilter !== 'all' ||
      projectFilter !== 'all' ||
      privateOnly,
  );

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof BloomApiError && err.status === 401) {
        setFeedback({
          tone: 'error',
          message: 'Session expired. Unlock Bloom to inspect security controls and audit logs.',
        });
        onSessionExpired?.();
        return;
      }
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : fallback,
      });
    },
    [onSessionExpired],
  );

  const loadAuditLog = useCallback(
    async (filterOverride?: PermissionAuditFilter) => {
      if (!isUnlocked) return;
      setAuditLoading(true);
      try {
        const res = await fetchPermissionAuditLog(authToken, filterOverride ?? currentFilter);
        setAuditResult(res);
      } catch (err) {
        handleApiError(err, 'Unable to load security audit feed.');
      } finally {
        setAuditLoading(false);
      }
    },
    [authToken, currentFilter, handleApiError, isUnlocked],
  );

  // Reload audit feed whenever filters, unlock state, or gateway revocation/stop version changes
  useEffect(() => {
    if (!isUnlocked) {
      setAuditResult(null);
      return;
    }
    void loadAuditLog();
  }, [
    isUnlocked,
    loadAuditLog,
    snapshot?.revocationVersion,
    snapshot?.emergencyStop.epoch,
    snapshot?.auditLog.length,
  ]);

  const handleActivateEmergencyStop = async () => {
    if (!isUnlocked || busyAction) return;
    setBusyAction('emergency_stop');
    setFeedback(null);
    try {
      const res = await activateEmergencyStop(authToken, stopReason.trim() || undefined);
      onSnapshotChange(res.snapshot);
      onEmergencyStopPropagated?.(res.propagation);
      setStopReason('');
      setResetAckChecked(false);
      setFeedback({
        tone: 'warn',
        message: res.message,
      });
      await loadAuditLog();
    } catch (err) {
      handleApiError(err, 'Unable to activate Emergency Stop.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetEmergencyStop = async () => {
    if (!isUnlocked || busyAction || !isStopActive || !resetAckChecked) return;
    setBusyAction('emergency_reset');
    setFeedback(null);
    try {
      const res = await resetEmergencyStop(authToken, {
        confirmation: RESET_CONFIRM_PHRASE,
        expectedEpoch: emergencyStop?.epoch,
        reason: resetReason.trim() || undefined,
      });
      onSnapshotChange(res.snapshot);
      if (res.reset) {
        setResetAckChecked(false);
        setResetReason('');
        setFeedback({ tone: 'ok', message: res.message });
      } else {
        setFeedback({ tone: 'warn', message: res.message });
      }
      await loadAuditLog();
    } catch (err) {
      handleApiError(err, 'Unable to reset Emergency Stop.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeAll = async () => {
    if (!isUnlocked || busyAction) return;
    setBusyAction('revoke_all');
    setFeedback(null);
    try {
      const res = await revokeAllPermissionGrants(authToken);
      onSnapshotChange(res.snapshot);
      setFeedback({
        tone: 'ok',
        message: `Revocation propagated: ${res.revokedCount} active grant(s) and all pending/ready waiting approvals revoked.`,
      });
      await loadAuditLog();
    } catch (err) {
      handleApiError(err, 'Unable to revoke permissions.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearFilters = () => {
    setSearch('');
    setSeverityFilter('all');
    setDecisionFilter('all');
    setEventTypeFilter('all');
    setDomainFilter('all');
    setProjectFilter('all');
    setPrivateOnly(false);
  };

  if (!isUnlocked) {
    return (
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
        <Lock className="mx-auto h-7 w-7 text-[var(--semantic-warning)]" />
        <h2 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
          Security Audit &amp; Emergency Stop hidden while locked
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
          Unlock your owner session to inspect redacted audit events or manage Emergency Stop.
        </p>
      </div>
    );
  }

  const entries = auditResult?.entries ?? snapshot?.auditLog ?? [];
  const totalStored = auditResult?.totalStored ?? snapshot?.auditLog.length ?? 0;
  const maxStored = auditResult?.maxStored ?? snapshot?.bounds.maxAuditEntriesPerOwner ?? 120;
  const activeGrantsCount = snapshot?.activeGrants.length ?? 0;
  const pendingApprovalsCount = snapshot?.approvalCounts.pending ?? 0;

  return (
    <div className="space-y-5">
      {/* Feedback alert */}
      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs leading-relaxed ${
            feedback.tone === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : feedback.tone === 'warn'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {feedback.tone === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : feedback.tone === 'warn' ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 break-words">{feedback.message}</span>
        </div>
      )}

      {/* M10.3 Emergency Stop & Central Revocation Command Card */}
      <section
        aria-label="Emergency Stop and Central Revocation"
        className={`rounded-2xl border p-4 sm:p-5 ${
          isStopActive
            ? 'border-rose-500/50 bg-rose-500/[0.07]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {isStopActive ? (
                <AlertOctagon className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : (
                <ShieldCheck className="h-5 w-5 shrink-0 text-[var(--accent)]" />
              )}
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Owner Emergency Stop &amp; Central Revocation
              </h2>
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono-tabular text-[11px] font-semibold ${
                  isStopActive
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {isStopActive
                  ? `STOP ACTIVE · Epoch #${emergencyStop?.epoch ?? 1}`
                  : `Armed · Normal Operations`}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Immediately aborts active agent runs, permanently cancels paused plans and waiting
              approvals, revokes all active single-use grants, and blocks new execution server-side
              with zero AI tokens.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleRevokeAll()}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0 text-rose-500" />
              <span>
                Revoke All ({activeGrantsCount}G / {pendingApprovalsCount}P)
              </span>
            </button>
          </div>
        </div>

        {/* Armed state: fast owner-only Emergency Stop trigger */}
        {!isStopActive ? (
          <div className="mt-4 flex flex-col gap-2.5 border-t border-[var(--border-hairline)]/70 pt-4 sm:flex-row sm:items-center">
            <input
              type="text"
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
              maxLength={140}
              placeholder="Optional stop reason (redacted in audit log)..."
              aria-label="Optional Emergency Stop reason"
              className="min-h-[44px] sm:min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-rose-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleActivateEmergencyStop()}
              className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-600 bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
            >
              <AlertOctagon className="h-4 w-4 shrink-0" />
              <span>
                {busyAction === 'emergency_stop' ? 'Stopping Everything…' : 'Activate Emergency Stop'}
              </span>
            </button>
          </div>
        ) : (
          /* Active Stop state: propagation summary + explicit owner-authorized Reset */
          <div className="mt-4 space-y-3 border-t border-rose-500/30 pt-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-rose-500/25 bg-[var(--bg-canvas)] px-3 py-2">
                <div className="text-[11px] text-[var(--text-muted)]">Aborted Runs</div>
                <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  {emergencyStop?.lastPropagation?.abortedPlanRuns ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-rose-500/25 bg-[var(--bg-canvas)] px-3 py-2">
                <div className="text-[11px] text-[var(--text-muted)]">Paused Cancelled</div>
                <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  {emergencyStop?.lastPropagation?.cancelledPausedPlans ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-rose-500/25 bg-[var(--bg-canvas)] px-3 py-2">
                <div className="text-[11px] text-[var(--text-muted)]">Approvals Cancelled</div>
                <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  {emergencyStop?.lastPropagation?.cancelledWaitingApprovals ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-rose-500/25 bg-[var(--bg-canvas)] px-3 py-2">
                <div className="text-[11px] text-[var(--text-muted)]">Grants Revoked</div>
                <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  {emergencyStop?.lastPropagation?.revokedGrants ?? 0}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-rose-500/25 bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] space-y-1">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">Stop Reason:</span>{' '}
                <span className="break-words">{emergencyStop?.reason || 'Emergency Stop triggered by owner.'}</span>
              </div>
              {emergencyStop?.activatedAt && (
                <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  Activated at {formatTimeShort(emergencyStop.activatedAt)} · Revocation seq #
                  {snapshot?.revocationVersion ?? 0}
                </div>
              )}
              <div className="font-medium text-rose-700 dark:text-rose-300">
                Cancelled runs, approvals, and revoked grants are permanent and will never
                automatically resume after reset.
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Explicit Owner-Authorized Reset
              </div>
              <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={resetAckChecked}
                  onChange={(e) => setResetAckChecked(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
                />
                <span className="leading-relaxed">
                  I confirm as the verified owner that it is safe to lift Emergency Stop (Epoch #
                  {emergencyStop?.epoch ?? 1}). I understand previously cancelled work will not
                  auto-resume.
                </span>
              </label>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  maxLength={140}
                  placeholder="Optional reset note for audit log..."
                  aria-label="Optional reset note"
                  className="min-h-[44px] sm:min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!resetAckChecked || busyAction !== null}
                  onClick={() => void handleResetEmergencyStop()}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {busyAction === 'emergency_reset' ? 'Resetting…' : 'Confirm Reset Emergency Stop'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* M10.3 Centralized, Bounded, Redacted Security Audit Feed */}
      <section
        aria-label="Central Security Audit Feed"
        className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Central Security Audit Feed
              </h2>
              <span className="font-mono-tabular rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                {entries.length} shown · {totalStored}/{maxStored} bounded
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Session-only ephemeral memory · Secrets &amp; private contexts redacted server-side ·
              Synthetic actions only · 0 AI tokens.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Filter className="h-3.5 w-3.5" />
                <span>Clear Filters</span>
              </button>
            )}
            <button
              type="button"
              disabled={auditLoading}
              onClick={() => {
                void onRefreshGateway();
                void loadAuditLog();
              }}
              className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Responsive Filter Bar (zero clipping on 320px; >=16px mobile inputs) */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={64}
              placeholder="Search reason, capability, plan, agent, redacted target..."
              aria-label="Search audit events"
              className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-9 pr-3 text-[16px] sm:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as PermissionAuditSeverity | 'all')}
            className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="all">Severity: All</option>
            <option value="critical">Severity: Critical</option>
            <option value="warning">Severity: Warning</option>
            <option value="info">Severity: Info</option>
          </select>

          <select
            aria-label="Filter by decision"
            value={decisionFilter}
            onChange={(e) =>
              setDecisionFilter(e.target.value as PermissionAuditEntry['decision'] | 'all')
            }
            className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="all">Decision: All</option>
            <option value="allowed">Allowed</option>
            <option value="approved">Approved (Once)</option>
            <option value="requires_approval">Approval Required</option>
            <option value="denied">Denied</option>
            <option value="revoked">Revoked</option>
          </select>

          <select
            aria-label="Filter by event type"
            value={eventTypeFilter}
            onChange={(e) =>
              setEventTypeFilter(e.target.value as PermissionAuditEntry['eventType'] | 'all')
            }
            className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="all">Event: All Types</option>
            <option value="emergency_stop">Emergency Stop</option>
            <option value="emergency_stop_reset">Emergency Stop Reset</option>
            <option value="plan_execution_blocked">Plan Blocked</option>
            <option value="revoke_all">Revoke All</option>
            <option value="revoke_plan_scope">Plan Scope Revoke</option>
            <option value="revoke">Grant Revoked</option>
            <option value="request_approval">Approval Queued</option>
            <option value="decide_allow_once">Allow Once</option>
            <option value="decide_deny">Denied Request</option>
            <option value="resume_waiting">Waiting Resumed</option>
            <option value="cancel_waiting">Waiting Cancelled</option>
            <option value="evaluate">Policy Evaluate</option>
            <option value="approve">Grant Issued</option>
            <option value="execute">Synthetic Execute</option>
          </select>

          <select
            aria-label="Filter by adapter domain"
            value={domainFilter}
            onChange={(e) =>
              setDomainFilter(e.target.value as PermissionAdapterDomain | 'unknown' | 'all')
            }
            className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="all">Domain: All</option>
            <option value="workspace">Workspace</option>
            <option value="filesystem">Filesystem</option>
            <option value="browser">Browser</option>
            <option value="desktop">Desktop</option>
            <option value="mcp">MCP</option>
            <option value="account">Account</option>
            <option value="unknown">Unknown</option>
          </select>

          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="all">Project: All</option>
            <option value="general">General (No Project)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setPrivateOnly((prev) => !prev)}
            className={`inline-flex min-h-[44px] sm:min-h-[36px] w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-medium transition-colors ${
              privateOnly
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
              <span>Private Only</span>
            </span>
            <span className="font-mono-tabular text-[11px]">{privateOnly ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        {/* Audit Entries List */}
        {entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 p-6 text-center text-xs text-[var(--text-muted)]">
            {hasActiveFilters
              ? 'No audit events match the active filters.'
              : 'No security audit events recorded in this session yet. Permission checks, approval decisions, revocations, and Emergency Stop events appear here automatically.'}
          </div>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const sev = SEVERITY_STYLE[entry.severity ?? 'info'];
              const dec = DECISION_STYLE[entry.decision];
              const projName = entry.projectId ? projectMap.get(entry.projectId) ?? entry.projectId : null;
              const agentLabel =
                entry.agentRole === 'owner_tester'
                  ? 'Owner'
                  : entry.agentRole === 'unknown'
                    ? 'Unknown'
                    : agentMap.get(entry.agentRole) ?? entry.agentRole;

              return (
                <article
                  key={entry.id}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${sev.badgeClass}`}
                      >
                        {sev.label}
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${dec.badgeClass}`}
                      >
                        {dec.label}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {EVENT_TYPE_LABELS[entry.eventType] ?? entry.eventType}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] break-all">
                        {entry.reasonCode}
                      </span>
                    </div>
                    <time className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                      {formatTimeShort(entry.timestamp)}
                    </time>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                    <span className="font-mono break-all text-[var(--text-primary)]">
                      {entry.capabilityKey}
                    </span>
                    <span>Domain: {entry.adapterDomain}</span>
                    <span>Actor: {agentLabel}</span>
                    <span>Origin: {entry.requestOrigin}</span>
                    {projName && <span className="truncate max-w-[180px]">Project: {projName}</span>}
                    {entry.planId && (
                      <span className="font-mono-tabular">
                        Plan: {entry.planId.slice(0, 12)}
                        {entry.planRevision !== null ? ` r${entry.planRevision}` : ''}
                      </span>
                    )}
                    {entry.isPrivateContext && (
                      <span className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        <EyeOff className="h-3 w-3" /> Private
                      </span>
                    )}
                    {entry.redactionApplied && (
                      <span className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        <ShieldOff className="h-3 w-3" /> Redacted
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--text-muted)] break-all">
                    <span>Target: {entry.redactedResource}</span>
                    <span>Params: #{entry.paramsFingerprint}</span>
                    {entry.grantIdPrefix && <span>Grant: {entry.grantIdPrefix}</span>}
                    {entry.requestIdPrefix && <span>Req: {entry.requestIdPrefix}</span>}
                  </div>

                  {entry.detail && (
                    <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)] break-words">
                      {entry.detail}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
