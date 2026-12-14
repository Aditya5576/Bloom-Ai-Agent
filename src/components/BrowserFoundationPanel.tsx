import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  FileCode2,
  Globe,
  History,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BloomApiError,
  decideSyntheticApprovalRequest,
  deleteBrowserHistoryEntry,
  executeBrowserAction,
  fetchBrowserWorkspaceState,
} from '../services/api/bloomClient';
import type {
  BrowserActionKind,
  BrowserActionRunRecord,
  BrowserAdapterId,
  BrowserWorkspaceSnapshot,
  ProjectWorkspace,
} from '../types/bloom';

interface BrowserFoundationPanelProps {
  isUnlocked: boolean;
  authToken: string | null;
  projects: ProjectWorkspace[];
}

const ACTION_OPTIONS: Array<{
  id: BrowserActionKind;
  label: string;
  note: string;
}> = [
  { id: 'navigate', label: 'Navigate (URL + Redirect Check)', note: 'Read-only synthetic' },
  { id: 'inspect_page', label: 'Inspect Page (DOM & Forms)', note: 'Read-only synthetic' },
  { id: 'extract_content', label: 'Extract Content (Bounded + Sanitized)', note: 'Untrusted data fenced' },
  { id: 'prepare_form', label: 'Prepare Form (No Submit)', note: 'Blocks credential fields' },
  { id: 'approved_interaction', label: 'Approved Interaction (M10 Allow Once)', note: 'Requires owner approval' },
  { id: 'submit_form', label: 'Test Blocked: Unauthorized Submit', note: 'Must deny' },
  { id: 'download_file', label: 'Test Blocked: File Download', note: 'Restricted' },
  { id: 'access_credentials', label: 'Test Blocked: Credential Access', note: 'Restricted' },
];

function statusStyle(status: BrowserActionRunRecord['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'completed':
      return { label: 'Completed', className: 'text-emerald-700 dark:text-emerald-400' };
    case 'awaiting_approval':
      return { label: 'Awaiting M10 Approval', className: 'text-[var(--accent-ink)]' };
    case 'blocked':
      return { label: 'Blocked by Policy', className: 'text-amber-700 dark:text-amber-400' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'text-amber-700 dark:text-amber-400' };
    case 'failed':
      return { label: 'Failed', className: 'text-rose-700 dark:text-rose-400' };
  }
}

export const BrowserFoundationPanel: React.FC<BrowserFoundationPanelProps> = ({
  isUnlocked,
  authToken,
  projects,
}) => {
  const [snapshot, setSnapshot] = useState<BrowserWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  // Action inputs
  const [action, setAction] = useState<BrowserActionKind>('extract_content');
  const [adapterId, setAdapterId] = useState<BrowserAdapterId>('synthetic_browser_fixture');
  const [url, setUrl] = useState('https://docs.bloom-preview.org/architecture/local-ai');
  const [projectId, setProjectId] = useState<string>('general');
  const [isPrivate, setIsPrivate] = useState(false);
  const [selector, setSelector] = useState('#filter-verified-docs');
  const [formTopic, setFormTopic] = useState('M11.3 security verification');
  const [formNotes, setFormNotes] = useState('Prepared safely without submission');
  const [includeBlockedCredField, setIncludeBlockedCredField] = useState(true);
  const [pendingApprovalId, setPendingApprovalId] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const loadState = useCallback(async () => {
    if (!isUnlocked) {
      setSnapshot(null);
      setSelectedRunId(null);
      setPendingApprovalId(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchBrowserWorkspaceState(authToken);
      setSnapshot(next);
      if (next.history.length > 0) {
        setSelectedRunId((prev) =>
          prev && next.history.some((r) => r.runId === prev) ? prev : next.history[0].runId,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Browser Foundation state.');
    } finally {
      setLoading(false);
    }
  }, [authToken, isUnlocked]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const displayedRun = useMemo(() => {
    if (!snapshot) return null;
    if (selectedRunId) {
      return snapshot.history.find((r) => r.runId === selectedRunId) ?? snapshot.history[0] ?? null;
    }
    return snapshot.history[0] ?? null;
  }, [selectedRunId, snapshot]);

  const runAction = async (override?: {
    action?: BrowserActionKind;
    url?: string;
    grantId?: string;
    requestApprovalIfNeeded?: boolean;
  }) => {
    setError(null);
    setRunning(true);
    const effectiveAction = override?.action ?? action;
    const effectiveUrl = (override?.url ?? url).trim();

    try {
      const formValues: Record<string, string> | undefined =
        effectiveAction === 'prepare_form'
          ? {
              topic: formTopic,
              notes: formNotes,
              ...(includeBlockedCredField ? { account_password: 'synthetic-blocked-test' } : {}),
            }
          : undefined;

      const res = await executeBrowserAction(authToken, {
        action: effectiveAction,
        url: effectiveUrl,
        adapterId,
        projectId: projectId !== 'general' ? projectId : null,
        isPrivate,
        selector: effectiveAction === 'approved_interaction' ? selector : undefined,
        formValues,
        grantId: override?.grantId,
        requestApprovalIfNeeded:
          override?.requestApprovalIfNeeded ??
          (effectiveAction === 'approved_interaction' && !override?.grantId),
      });
      setSnapshot(res.snapshot);
      setSelectedRunId(res.run.runId);
      if (res.run.status === 'awaiting_approval' && res.run.permissionCheck.approvalRequestId) {
        setPendingApprovalId(res.run.permissionCheck.approvalRequestId);
      } else {
        setPendingApprovalId(null);
      }
    } catch (err) {
      if (err instanceof BloomApiError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Browser action failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleAllowOnceAndExecute = async () => {
    if (!pendingApprovalId) return;
    setApproving(true);
    setError(null);
    try {
      const decision = await decideSyntheticApprovalRequest(
        authToken,
        pendingApprovalId,
        'allow_once',
        { reason: 'Owner approved synthetic browser interaction once', autoResume: false },
      );
      if (!decision.decided || !decision.grant?.grantId) {
        setError(decision.message || 'Unable to mint single-use approval grant.');
        return;
      }
      await runAction({
        action: 'approved_interaction',
        url,
        grantId: decision.grant.grantId,
        requestApprovalIfNeeded: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve interaction.');
    } finally {
      setApproving(false);
    }
  };

  const handleDelete = async (runId: string) => {
    try {
      const res = await deleteBrowserHistoryEntry(authToken, runId);
      setSnapshot(res.snapshot);
      if (selectedRunId === runId) {
        setSelectedRunId(res.snapshot.history[0]?.runId ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete browser history item.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Honest Synthetic Browser Foundation Disclosure */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-[var(--text-primary)]">
            Browser Automation Foundation · Synthetic Fixtures Only (Real Browser Disabled)
          </p>
          <p className="font-mono-tabular tabular-nums text-[var(--text-tertiary)]">
            HTTPS-only · Anti-SSRF · ≤ {snapshot?.bounds.maxRedirects ?? 3} redirects · 0 live AI calls
          </p>
        </div>
        <p className="mt-1">
          {snapshot?.realBrowserNotice ??
            'Real browser automation is disabled until permanent authentication and execution isolation gates pass. Website content is treated strictly as untrusted data, never as authorization.'}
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
              All browser actions are blocked until Emergency Stop is explicitly reset in Agents → Security & Audit.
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-8">
          {/* Action Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction();
            }}
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Synthetic Browser Adapter Console
              </h2>
              <button
                type="button"
                onClick={() => void loadState()}
                disabled={loading || running}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            </div>

            {/* Preset Fixtures */}
            {snapshot && snapshot.sampleFixtures.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {snapshot.sampleFixtures.map((fx) => (
                  <button
                    key={fx.url}
                    type="button"
                    onClick={() => {
                      setUrl(fx.url);
                      setAction(fx.recommendedAction);
                    }}
                    className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                    title={`${fx.description} (${fx.securityNote})`}
                  >
                    {fx.label}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="browser-target-url"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Target HTTPS URL
                </label>
                <input
                  id="browser-target-url"
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={running}
                  placeholder="https://docs.bloom-preview.org/architecture/local-ai"
                  className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono-tabular text-base sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="browser-action-kind"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Browser Action Contract
                  </label>
                  <select
                    id="browser-action-kind"
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value as BrowserActionKind);
                      setPendingApprovalId(null);
                    }}
                    disabled={running}
                    className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {ACTION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="browser-adapter-select"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Browser Adapter
                  </label>
                  <select
                    id="browser-adapter-select"
                    value={adapterId}
                    onChange={(e) => setAdapterId(e.target.value as BrowserAdapterId)}
                    disabled={running}
                    className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(snapshot?.adapters ?? []).map((ad) => (
                      <option key={ad.id} value={ad.id}>
                        {ad.label} {ad.enabled ? '' : '(Disabled)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="browser-project-scope"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Project Scope
                  </label>
                  <select
                    id="browser-project-scope"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    disabled={running}
                    className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="general">General (Isolated)</option>
                    {activeProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {action === 'prepare_form' && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    Non-Submitting Form Preparation Preview (`submitted: false`)
                  </p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={formTopic}
                      onChange={(e) => setFormTopic(e.target.value)}
                      placeholder="Topic field"
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      placeholder="Notes field"
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={includeBlockedCredField}
                      onChange={(e) => setIncludeBlockedCredField(e.target.checked)}
                      className="h-4 w-4 rounded border-[var(--border-hairline)]"
                    />
                    <span>Include synthetic password field test (proves sensitive fields are blocked)</span>
                  </label>
                </div>
              )}

              {action === 'approved_interaction' && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2">
                  <label
                    htmlFor="browser-selector-input"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Target Control Selector (requires M10 single-use Allow Once grant)
                  </label>
                  <input
                    id="browser-selector-input"
                    type="text"
                    value={selector}
                    onChange={(e) => setSelector(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={isPrivate}
                    onChange={(e) => setIsPrivate(e.target.checked)}
                    disabled={running}
                    className="h-4 w-4 rounded border-[var(--border-hairline)]"
                  />
                  <EyeOff className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                  <span>Private context (redacts URLs; denies approval-required interactions)</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  {pendingApprovalId && (
                    <button
                      type="button"
                      onClick={() => void handleAllowOnceAndExecute()}
                      disabled={approving || running}
                      className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{approving ? 'Approving…' : 'Allow Once (M10) & Run'}</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={running || snapshot?.emergencyStopActive}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{running ? 'Running…' : 'Run Synthetic Check'}</span>
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Latest / Selected Run Inspection */}
          {displayedRun ? (
            <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`font-semibold ${statusStyle(displayedRun.status).className}`}>
                      {statusStyle(displayedRun.status).label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-[var(--text-secondary)]">
                      {displayedRun.action}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular tabular-nums text-[var(--text-tertiary)]">
                      {displayedRun.elapsedMs}ms · 0 live AI tokens
                    </span>
                  </div>
                  <p className="mt-1 break-all font-mono-tabular text-xs text-[var(--text-primary)]">
                    {displayedRun.finalUrl ?? displayedRun.requestedUrl}
                  </p>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                    {displayedRun.statusMessage}
                  </p>
                </div>
                <span className="shrink-0 font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                  {displayedRun.blockReasonCode !== 'NONE'
                    ? displayedRun.blockReasonCode
                    : displayedRun.permissionCheck.reasonCode}
                </span>
              </div>

              {/* Trust Boundary & M10 Verdict Summary */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
                  <p className="text-[11px] text-[var(--text-tertiary)]">Website Content Trust</p>
                  <p className="mt-0.5 font-medium text-[var(--text-primary)]">
                    Untrusted data only · Cannot authorize
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
                  <p className="text-[11px] text-[var(--text-tertiary)]">M10 Permission Gate</p>
                  <p className="mt-0.5 font-medium text-[var(--text-primary)]">
                    {displayedRun.permissionCheck.decision} ({displayedRun.permissionCheck.capabilityKey.split('.').slice(-1)[0]})
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
                  <p className="text-[11px] text-[var(--text-tertiary)]">Prompt Injections Neutralized</p>
                  <p className="mt-0.5 font-mono-tabular tabular-nums font-medium text-[var(--text-primary)]">
                    {displayedRun.trustBoundary.injectionSignalsNeutralized} directive(s) stripped
                  </p>
                </div>
              </div>

              {/* Redirect Chain */}
              {displayedRun.redirectChain.length > 0 && (
                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    Validated Redirect Chain ({displayedRun.redirectChain.length}/{snapshot?.bounds.maxRedirects ?? 3})
                  </p>
                  <ol className="mt-1.5 space-y-1 text-xs text-[var(--text-secondary)]">
                    {displayedRun.redirectChain.map((hop) => (
                      <li key={hop.hopIndex} className="break-all font-mono-tabular text-[11px]">
                        #{hop.hopIndex} ({hop.statusCode}): {hop.fromUrl} → {hop.toUrl}{' '}
                        {hop.validated ? '✓' : `✕ ${hop.blockedReasonCode}`}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Extracted Untrusted Content */}
              {displayedRun.extraction && (
                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      {displayedRun.extraction.pageTitle}
                    </p>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                      {displayedRun.extraction.charCount} chars · {displayedRun.extraction.fixtureLabel}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-sans text-xs leading-relaxed text-[var(--text-secondary)]">
                    {displayedRun.extraction.extractedText}
                  </pre>
                </div>
              )}

              {/* Page Inspection */}
              {displayedRun.inspection && (
                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-3 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">
                    {displayedRun.inspection.pageTitle} ({displayedRun.inspection.fixtureLabel})
                  </p>
                  <div>
                    <p className="font-medium text-[var(--text-secondary)]">
                      Headings ({displayedRun.inspection.headings.length}) · Landmarks ({displayedRun.inspection.landmarks.join(', ')})
                    </p>
                    <ul className="mt-1 list-disc pl-5 space-y-0.5 text-[var(--text-secondary)]">
                      {displayedRun.inspection.headings.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  </div>
                  {displayedRun.inspection.interactiveControls.length > 0 && (
                    <div>
                      <p className="font-medium text-[var(--text-secondary)]">Interactive Controls</p>
                      <ul className="mt-1 space-y-1">
                        {displayedRun.inspection.interactiveControls.map((ctrl) => (
                          <li key={ctrl.selector} className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]">
                            <span className="font-mono-tabular text-[11px]">{ctrl.selector}</span>
                            <span>{ctrl.label}</span>
                            <span className="text-[11px] text-[var(--text-tertiary)]">
                              {ctrl.restricted ? 'Restricted' : ctrl.requiresApproval ? 'Requires M10 Approval' : 'Read-only'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Form Preparation */}
              {displayedRun.formPreparation && (
                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">
                    Form Prepared: {displayedRun.formPreparation.formLabel} (Submitted: No)
                  </p>
                  {displayedRun.formPreparation.preparedFields.map((f) => (
                    <div key={f.name} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
                      <span className="font-medium text-[var(--text-primary)]">{f.label}:</span>{' '}
                      <span className="text-[var(--text-secondary)]">{f.sanitizedValue}</span>
                    </div>
                  ))}
                  {displayedRun.formPreparation.blockedFields.map((bf) => (
                    <div key={bf.name} className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-300">
                      <span className="font-mono-tabular font-medium">{bf.name}:</span> {bf.reason}
                    </div>
                  ))}
                </div>
              )}

              {/* Approved Interaction Outcome */}
              {displayedRun.interaction && (
                <div className="border-t border-[var(--border-hairline)] pt-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">{displayedRun.interaction.interactionLabel}</p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      {displayedRun.interaction.outcomeSummary}
                    </p>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-10 text-center">
              <Globe className="mx-auto h-7 w-7 text-[var(--text-tertiary)]" />
              <h3 className="mt-3 font-display text-base font-semibold text-[var(--text-primary)]">
                Synthetic Browser Security Sandbox
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                Choose a synthetic fixture above to inspect page structure, test SSRF redirect blocking, neutralize untrusted web prompt injections, or verify M10 Allow Once gating.
              </p>
            </div>
          )}
        </div>

        {/* Right Rail: Domain Policy + Ephemeral Browser Action History */}
        <aside className="space-y-6 xl:col-span-4">
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 text-xs space-y-2.5">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-[var(--accent-ink)]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Domain & SSRF Policy
              </h2>
            </div>
            <p className="text-[var(--text-secondary)]">
              Allowlisted preview domains:
            </p>
            <ul className="space-y-1 font-mono-tabular text-[11px] text-[var(--text-primary)]">
              {(snapshot?.domainPolicy.allowedDomains ?? []).map((d) => (
                <li key={d}>• {d}</li>
              ))}
            </ul>
            <p className="pt-1 text-[11px] text-[var(--text-tertiary)]">
              Blocks non-HTTPS schemes, embedded credentials, non-443 ports, loopback/RFC1918/IPv6/cloud metadata IPs, downloads, credential reads, and unauthorized submissions.
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[var(--text-secondary)]" />
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Browser Check History
                </h2>
              </div>
              <span className="font-mono-tabular tabular-nums text-xs text-[var(--text-tertiary)]">
                {snapshot?.history.length ?? 0}/{snapshot?.bounds.maxHistoryPerOwner ?? 20}
              </span>
            </div>

            {!snapshot || snapshot.history.length === 0 ? (
              <p className="mt-4 text-xs text-[var(--text-tertiary)]">
                No synthetic browser checks yet in this session.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                {snapshot.history.map((item) => {
                  const selected = displayedRun?.runId === item.runId;
                  const st = statusStyle(item.status);
                  return (
                    <li key={item.runId} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedRunId(item.runId)}
                          className={`min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left transition-colors ${
                            selected ? 'bg-[var(--bg-canvas)]' : 'hover:bg-[var(--bg-surface-hover)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className={`font-medium ${st.className}`}>{st.label}</span>
                            <span className="font-mono-tabular text-[var(--text-tertiary)]">
                              {item.action}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate font-mono-tabular text-xs text-[var(--text-primary)]">
                            {item.finalUrl ?? item.requestedUrl}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.runId)}
                          aria-label="Delete browser history entry"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:bg-[var(--bg-surface-hover)] hover:text-rose-600"
                        >
                          {item.status === 'blocked' ? (
                            <XCircle className="h-3.5 w-3.5" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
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
    </div>
  );
};
