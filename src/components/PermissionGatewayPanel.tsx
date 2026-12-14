import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import {
  BloomApiError,
  approveSyntheticPermission,
  evaluateSyntheticPermission,
  executeSyntheticPermission,
  fetchPermissionGatewayState,
  revokeAllPermissionGrants,
  revokePermissionGrant,
} from '../services/api/bloomClient';
import type {
  CapabilityDefinition,
  PermissionCanonicalParams,
  PermissionEvaluationVerdict,
  PermissionExecuteResult,
  PermissionGatewaySnapshot,
  PermissionRiskTier,
  TaskPlan,
} from '../types/bloom';

interface PermissionGatewayPanelProps {
  isUnlocked: boolean;
  authToken: string | null;
  taskPlans: TaskPlan[];
  onSessionExpired?: () => void;
}

const RISK_TIER_STYLE: Record<
  PermissionRiskTier,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  auto_safe: {
    label: 'Auto Safe',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    icon: <ShieldCheck className="h-3.5 w-3.5 shrink-0" />,
  },
  approval_required: {
    label: 'Approval Required',
    badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    icon: <KeyRound className="h-3.5 w-3.5 shrink-0" />,
  },
  restricted: {
    label: 'Restricted (Denied)',
    badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    icon: <ShieldOff className="h-3.5 w-3.5 shrink-0" />,
  },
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

export const PermissionGatewayPanel: React.FC<PermissionGatewayPanelProps> = ({
  isUnlocked,
  authToken,
  taskPlans,
  onSessionExpired,
}) => {
  const [snapshot, setSnapshot] = useState<PermissionGatewaySnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedCapabilityKey, setSelectedCapabilityKey] = useState<string>(
    'synthetic.filesystem.write_preview',
  );
  const [resourceTarget, setResourceTarget] = useState<string>('workspace/drafts/report.md');
  const [paramsText, setParamsText] = useState<string>(
    JSON.stringify({ dryRun: true, mode: 'preview' }),
  );
  const [simulatePrivate, setSimulatePrivate] = useState<boolean>(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [selectedStepId, setSelectedStepId] = useState<string>('');

  const [lastVerdict, setLastVerdict] = useState<PermissionEvaluationVerdict | null>(null);
  const [lastExecuteResult, setLastExecuteResult] = useState<PermissionExecuteResult | null>(null);
  const [activeGrantId, setActiveGrantId] = useState<string | null>(null);
  const [lastConsumedGrantId, setLastConsumedGrantId] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof BloomApiError && err.status === 401) {
        setSnapshot(null);
        setActiveGrantId(null);
        setLastConsumedGrantId(null);
        setError('Session expired. Unlock Bloom to inspect permissions.');
        onSessionExpired?.();
        return;
      }
      setError(err instanceof Error ? err.message : fallback);
    },
    [onSessionExpired],
  );

  const refreshState = useCallback(async () => {
    if (!isUnlocked) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPermissionGatewayState(authToken);
      setSnapshot(data);
    } catch (err) {
      handleApiError(err, 'Unable to load Permission Gateway state.');
    } finally {
      setLoading(false);
    }
  }, [authToken, handleApiError, isUnlocked]);

  useEffect(() => {
    if (!isUnlocked) {
      setSnapshot(null);
      setLastVerdict(null);
      setLastExecuteResult(null);
      setActiveGrantId(null);
      setLastConsumedGrantId(null);
      setError(null);
      return;
    }
    void refreshState();
  }, [isUnlocked, authToken, refreshState]);

  const capabilities = snapshot?.capabilities ?? [];
  const selectedCapability: CapabilityDefinition | undefined = useMemo(
    () => capabilities.find((c) => c.capabilityKey === selectedCapabilityKey) ?? capabilities[0],
    [capabilities, selectedCapabilityKey],
  );

  const selectedPlan = useMemo(
    () => taskPlans.find((p) => p.id === selectedPlanId) ?? null,
    [selectedPlanId, taskPlans],
  );

  const handleSelectCapability = (key: string) => {
    setSelectedCapabilityKey(key);
    const cap = capabilities.find((c) => c.capabilityKey === key);
    if (cap) {
      setResourceTarget(cap.defaultSyntheticResource);
      setParamsText(JSON.stringify(cap.defaultSyntheticParams));
    }
    setLastVerdict(null);
    setLastExecuteResult(null);
    setActiveGrantId(null);
    setLastConsumedGrantId(null);
    setError(null);
  };

  const parseCanonicalParams = (): { ok: true; value: PermissionCanonicalParams } | { ok: false; message: string } => {
    const trimmed = paramsText.trim();
    if (!trimmed) return { ok: true, value: {} };
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, message: 'Parameters must be a flat JSON object.' };
      }
      return { ok: true, value: parsed as PermissionCanonicalParams };
    } catch {
      return { ok: false, message: 'Parameters JSON is invalid.' };
    }
  };

  const buildRequestPayload = () => {
    const parsed = parseCanonicalParams();
    if (!parsed.ok) {
      setError(parsed.message);
      return null;
    }
    return {
      capabilityKey: selectedCapability?.capabilityKey ?? selectedCapabilityKey,
      resourceTarget,
      actionParams: parsed.value,
      projectId: selectedPlan ? selectedPlan.projectId : null,
      planId: selectedPlan ? selectedPlan.id : null,
      stepId: selectedPlan && selectedStepId ? selectedStepId : null,
      simulatePrivateContext: simulatePrivate,
    };
  };

  const handleEvaluate = async () => {
    const payload = buildRequestPayload();
    if (!payload) return;
    setBusyAction('evaluate');
    setError(null);
    setLastExecuteResult(null);
    try {
      const res = await evaluateSyntheticPermission(authToken, payload);
      setLastVerdict(res.verdict);
      setSnapshot(res.snapshot);
    } catch (err) {
      handleApiError(err, 'Permission evaluation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveOnce = async () => {
    const payload = buildRequestPayload();
    if (!payload) return;
    setBusyAction('approve');
    setError(null);
    setLastExecuteResult(null);
    try {
      const res = await approveSyntheticPermission(authToken, payload);
      setLastVerdict(res.verdict);
      setSnapshot(res.snapshot);
      if (res.approved && res.grant) {
        setActiveGrantId(res.grant.grantId);
      } else {
        setActiveGrantId(null);
      }
    } catch (err) {
      handleApiError(err, 'Unable to mint single-use grant.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecute = async (grantOverride?: string | null) => {
    const payload = buildRequestPayload();
    if (!payload) return;
    const usedGrant = grantOverride !== undefined ? grantOverride : activeGrantId;
    setBusyAction(grantOverride ? 'replay' : 'execute');
    setError(null);
    try {
      const res = await executeSyntheticPermission(authToken, {
        ...payload,
        grantId: usedGrant,
      });
      setLastExecuteResult(res.result);
      setLastVerdict(res.result.verdict);
      setSnapshot(res.snapshot);
      if (res.result.executed && res.result.grantIdUsed) {
        setLastConsumedGrantId(res.result.grantIdUsed);
        setActiveGrantId(null);
      }
    } catch (err) {
      handleApiError(err, 'Synthetic execution failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeOne = async (grantId: string) => {
    setBusyAction(`revoke:${grantId}`);
    setError(null);
    try {
      const res = await revokePermissionGrant(authToken, grantId);
      setSnapshot(res.snapshot);
      if (activeGrantId === grantId) {
        setActiveGrantId(null);
      }
    } catch (err) {
      handleApiError(err, 'Unable to revoke grant.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeAll = async () => {
    setBusyAction('revoke_all');
    setError(null);
    try {
      const res = await revokeAllPermissionGrants(authToken);
      setSnapshot(res.snapshot);
      setActiveGrantId(null);
    } catch (err) {
      handleApiError(err, 'Unable to revoke active grants.');
    } finally {
      setBusyAction(null);
    }
  };

  if (!isUnlocked) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-5 text-center">
        <Lock className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
        <h3 className="mt-2 font-display text-sm font-semibold text-[var(--text-primary)]">
          Permission Gateway Locked
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
          Unlock Bloom with your owner session to inspect synthetic policies, single-use grants, and redacted audit events.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Honest Posture Strip */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Central Permission Gateway (M10.1)
              </h3>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Server-enforced, deny-by-default authorization using synthetic actions only. Real privileged tools remain locked until permanent auth (Step F).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshState()}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50 sm:min-h-[34px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
            <div className="text-[var(--text-muted)]">Mode</div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--text-primary)]">Deny-by-Default</div>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
            <div className="text-[var(--text-muted)]">Execution</div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--text-primary)]">Synthetic Only</div>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
            <div className="text-[var(--text-muted)]">AI Tokens</div>
            <div className="mt-0.5 font-mono font-semibold text-emerald-600 dark:text-emerald-400">0 (Deterministic)</div>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
            <div className="text-[var(--text-muted)]">Storage</div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--text-primary)]">Session-Only</div>
          </div>
        </div>
      </div>

      {snapshot?.emergencyStop.active && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">
            <strong>Emergency Stop Active (epoch #{snapshot.emergencyStop.epoch}):</strong> All
            synthetic execution, approvals, and agent runs are blocked. Open{' '}
            <strong>Agents → Security &amp; Audit</strong> to explicitly reset.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* Synthetic Action Tester */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Synthetic Action Tester
          </h4>
          {selectedCapability && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                RISK_TIER_STYLE[selectedCapability.riskTier].badgeClass
              }`}
            >
              {RISK_TIER_STYLE[selectedCapability.riskTier].icon}
              {RISK_TIER_STYLE[selectedCapability.riskTier].label}
            </span>
          )}
        </div>

        <div className="mt-3 space-y-3">
          <div>
            <label
              htmlFor="perm-capability-select"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Synthetic Capability
            </label>
            <select
              id="perm-capability-select"
              value={selectedCapabilityKey}
              onChange={(e) => handleSelectCapability(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
            >
              {capabilities.map((cap) => (
                <option key={cap.capabilityKey} value={cap.capabilityKey}>
                  {cap.capabilityKey} [{cap.riskTier}]
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="perm-resource-input"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Target Resource
            </label>
            <input
              id="perm-resource-input"
              type="text"
              value={resourceTarget}
              onChange={(e) => {
                setResourceTarget(e.target.value);
                setActiveGrantId(null);
              }}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              placeholder="workspace/drafts/report.md"
            />
          </div>

          <div>
            <label
              htmlFor="perm-params-input"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Canonical Action Parameters (Flat JSON)
            </label>
            <input
              id="perm-params-input"
              type="text"
              value={paramsText}
              onChange={(e) => {
                setParamsText(e.target.value);
                setActiveGrantId(null);
              }}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-mono text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
              placeholder='{"dryRun":true,"mode":"preview"}'
            />
          </div>

          {taskPlans.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="perm-plan-select"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Bind Server Plan (Optional)
                </label>
                <select
                  id="perm-plan-select"
                  value={selectedPlanId}
                  onChange={(e) => {
                    setSelectedPlanId(e.target.value);
                    setSelectedStepId('');
                    setActiveGrantId(null);
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
                >
                  <option value="">Standalone Tester (No Plan)</option>
                  {taskPlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.isPrivate ? '[Private] ' : ''}
                      {plan.objective.slice(0, 42)} (rev {plan.revisionNumber ?? 1})
                    </option>
                  ))}
                </select>
              </div>
              {selectedPlan && (
                <div>
                  <label
                    htmlFor="perm-step-select"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Bind Step ID (Server Agent Role)
                  </label>
                  <select
                    id="perm-step-select"
                    value={selectedStepId}
                    onChange={(e) => {
                      setSelectedStepId(e.target.value);
                      setActiveGrantId(null);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-base text-[var(--text-primary)] sm:min-h-[38px] sm:text-xs"
                  >
                    <option value="">Owner Tester Scope</option>
                    {selectedPlan.steps.map((step) => (
                      <option key={step.id} value={step.id}>
                        {step.id} ({step.agentId})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] sm:min-h-[36px]">
            <input
              type="checkbox"
              checked={simulatePrivate}
              onChange={(e) => {
                setSimulatePrivate(e.target.checked);
                setActiveGrantId(null);
              }}
              className="h-4 w-4 rounded accent-[var(--accent-primary)]"
            />
            <span>Simulate Private Context (strict-only: denies approval-required &amp; restricted actions)</span>
          </label>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleEvaluate()}
              disabled={busyAction !== null}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 sm:min-h-[38px]"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>{busyAction === 'evaluate' ? 'Evaluating...' : '1. Evaluate Policy'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleApproveOnce()}
              disabled={busyAction !== null}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300 sm:min-h-[38px]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{busyAction === 'approve' ? 'Minting...' : '2. Approve Once'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExecute()}
              disabled={busyAction !== null}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 text-xs font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-50 sm:min-h-[38px]"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{busyAction === 'execute' ? 'Executing...' : '3. Execute Synthetic'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExecute(lastConsumedGrantId)}
              disabled={busyAction !== null || !lastConsumedGrantId}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-45 sm:min-h-[38px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{busyAction === 'replay' ? 'Testing...' : 'Test Replay Block'}</span>
            </button>
          </div>
        </div>

        {/* Last Verdict / Synthetic Outcome */}
        {lastVerdict && (
          <div className="mt-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[var(--text-primary)]">
                {lastVerdict.decision === 'allowed' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : lastVerdict.decision === 'requires_approval' ? (
                  <KeyRound className="h-4 w-4 text-amber-500" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-rose-500" />
                )}
                {lastVerdict.reasonCode}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                origin={lastVerdict.resolvedContext.requestOrigin} · role={lastVerdict.resolvedContext.agentRole}
              </span>
            </div>
            <p className="mt-1 text-[var(--text-secondary)]">{lastVerdict.reason}</p>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--text-muted)]">
              <span>params#{lastVerdict.resolvedContext.paramsFingerprint}</span>
              <span>privacy={lastVerdict.resolvedContext.isPrivateContext ? 'private' : 'standard'} ({lastVerdict.resolvedContext.privacySource})</span>
              {lastVerdict.resolvedContext.planRevision !== null && (
                <span>rev#{lastVerdict.resolvedContext.planRevision}</span>
              )}
            </div>
            {lastExecuteResult?.executed && lastExecuteResult.syntheticOutput && (
              <div className="mt-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-700 dark:text-emerald-300">
                {lastExecuteResult.syntheticOutput.summary}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Active Single-Use Grants */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Active Single-Use Grants ({snapshot?.activeGrants.length ?? 0}/
            {snapshot?.bounds.maxActiveGrantsPerOwner ?? 24})
          </h4>
          {(snapshot?.activeGrants.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void handleRevokeAll()}
              disabled={busyAction !== null}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 sm:min-h-[32px]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Revoke All</span>
            </button>
          )}
        </div>

        {(snapshot?.activeGrants.length ?? 0) === 0 ? (
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            No active single-use grants in this session.
          </p>
        ) : (
          <div className="mt-2.5 space-y-2">
            {snapshot?.activeGrants.map((grant) => (
              <div
                key={grant.grantId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono font-medium text-[var(--text-primary)]">
                    {grant.capabilityKey}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {grant.redactedResource} · params#{grant.paramsFingerprint} · exp {formatTimeShort(grant.expiresAt)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveGrantId(grant.grantId)}
                    className={`min-h-[44px] rounded-md border px-2.5 text-[11px] font-medium sm:min-h-[30px] ${
                      activeGrantId === grant.grantId
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {activeGrantId === grant.grantId ? 'Selected' : 'Use'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRevokeOne(grant.grantId)}
                    disabled={busyAction !== null}
                    className="min-h-[44px] rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 sm:min-h-[30px]"
                  >
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Registered Synthetic Capability Policy Table */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          Registered Synthetic Policy Catalog ({capabilities.length})
        </h4>
        <div className="mt-2.5 space-y-2">
          {capabilities.map((cap) => {
            const tierStyle = RISK_TIER_STYLE[cap.riskTier];
            return (
              <div
                key={cap.capabilityKey}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-all font-mono font-medium text-[var(--text-primary)]">
                    {cap.capabilityKey}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${tierStyle.badgeClass}`}
                  >
                    {tierStyle.icon}
                    {tierStyle.label}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">{cap.description}</p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--text-muted)]">
                  <span>adapter={cap.adapterDomain}</span>
                  <span>private={cap.allowInPrivateContext ? 'scoped_read' : 'denied'}</span>
                  <span>synthetic_only=true</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Redacted Session Audit Log */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-display text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Redacted Session Audit ({snapshot?.auditLog.length ?? 0}/
            {snapshot?.bounds.maxAuditEntriesPerOwner ?? 120})
          </h4>
          <span className="font-mono text-[10px] text-[var(--text-muted)]">ephemeral_memory</span>
        </div>

        {(snapshot?.auditLog.length ?? 0) === 0 ? (
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            No permission decisions recorded yet in this session.
          </p>
        ) : (
          <div className="mt-2.5 max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
            {snapshot?.auditLog.slice(0, 15).map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {entry.eventType.toUpperCase()} · {entry.reasonCode}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {formatTimeShort(entry.timestamp)}
                  </span>
                </div>
                <div className="mt-0.5 break-all font-mono text-[10px] text-[var(--text-muted)]">
                  {entry.capabilityKey} → {entry.redactedResource} · params#{entry.paramsFingerprint}
                  {entry.redactionApplied ? ' · redacted' : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
