import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  CheckCircle2,
  Clipboard,
  Code2,
  Cpu,
  EyeOff,
  FolderKanban,
  FolderSearch,
  History,
  Lock,
  Menu,
  Monitor,
  PanelLeft,
  RefreshCw,
  ScanEye,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BloomApiError,
  decideSyntheticApprovalRequest,
  deleteDesktopHistoryEntry,
  executeDesktopOperation,
  fetchDesktopControlState,
  type ExecuteDesktopOperationPayload,
} from '../services/api/bloomClient';
import type {
  DesktopControlWorkspaceSnapshot,
  DesktopOperationRunRecord,
  ProjectWorkspace,
} from '../types/bloom';

interface DesktopControlWorkspaceProps {
  isUnlocked: boolean;
  authToken: string | null;
  projects: ProjectWorkspace[];
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

type DesktopTab = 'worker' | 'apps' | 'filesystem' | 'screen_input' | 'terminal_coding';

function runStatusMeta(status: DesktopOperationRunRecord['status']): {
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

export const DesktopControlWorkspace: React.FC<DesktopControlWorkspaceProps> = ({
  isUnlocked,
  authToken,
  projects,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
}) => {
  const [snapshot, setSnapshot] = useState<DesktopControlWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DesktopTab>('worker');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  // Shared context options
  const [projectId, setProjectId] = useState<string>('general');
  const [isPrivate, setIsPrivate] = useState<boolean>(false);

  // Filesystem controls
  const [selectedRootPath, setSelectedRootPath] = useState<string>(
    'C:/Users/Owner/BloomWorkspace/Projects',
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [targetPath, setTargetPath] = useState<string>(
    'C:/Users/Owner/BloomWorkspace/Documents/draft-notes.md',
  );
  const [renameNewName, setRenameNewName] = useState<string>('draft-notes-v2.md');
  const [moveDestPath, setMoveDestPath] = useState<string>(
    'C:/Users/Owner/BloomWorkspace/Projects/draft-notes.md',
  );

  // M12.3 Screen, Clipboard & Input controls
  const [selectedScreenId, setSelectedScreenId] = useState<string>('scr_vscode_main');
  const [screenScope, setScreenScope] = useState<'active_window' | 'editor_pane' | 'full_workspace'>(
    'active_window',
  );
  const [clipboardWriteText, setClipboardWriteText] = useState<string>(
    'Bloom M12 synthetic clipboard note',
  );
  const [inputAppId, setInputAppId] = useState<string>('vscode');
  const [mouseX, setMouseX] = useState<string>('420');
  const [mouseY, setMouseY] = useState<string>('240');
  const [keyboardShortcut, setKeyboardShortcut] = useState<string>('Ctrl+S');
  const [keyboardText, setKeyboardText] = useState<string>('const safe = true;');

  // M12.4 Terminal & Coding controls
  const [selectedCodePath, setSelectedCodePath] = useState<string>(
    'C:/Users/Owner/BloomWorkspace/Projects/src/tokenBudget.ts',
  );
  const [proposedPatch, setProposedPatch] = useState<string>(
    '+  const safeSteps = Math.max(0, steps);\n+  return Math.max(400, safeSteps * 350);',
  );
  const [terminalCommand, setTerminalCommand] = useState<string>('npm test');
  const [terminalCwd, setTerminalCwd] = useState<string>(
    'C:/Users/Owner/BloomWorkspace/Projects',
  );

  // Pending M10 approval payload so owner can click Allow Once and complete atomically
  const [pendingApproval, setPendingApproval] = useState<{
    requestId: string;
    payload: ExecuteDesktopOperationPayload;
  } | null>(null);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const loadState = useCallback(async () => {
    if (!isUnlocked) {
      setSnapshot(null);
      setSelectedRunId(null);
      setPendingApproval(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchDesktopControlState(authToken);
      setSnapshot(next);
      if (next.history.length > 0) {
        setSelectedRunId((prev) =>
          prev && next.history.some((r) => r.runId === prev) ? prev : next.history[0].runId,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Desktop Control state.');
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

  const runOperation = async (payload: ExecuteDesktopOperationPayload) => {
    if (!isUnlocked) {
      onOpenAuthGate();
      return;
    }
    setError(null);
    setRunning(true);
    const enriched: ExecuteDesktopOperationPayload = {
      ...payload,
      projectId: projectId !== 'general' ? projectId : null,
      isPrivate,
    };

    try {
      const res = await executeDesktopOperation(authToken, enriched);
      setSnapshot(res.snapshot);
      setSelectedRunId(res.run.runId);
      if (res.run.status === 'awaiting_approval' && res.run.permissionCheck.approvalRequestId) {
        setPendingApproval({
          requestId: res.run.permissionCheck.approvalRequestId,
          payload: enriched,
        });
      } else {
        setPendingApproval(null);
      }
    } catch (err) {
      if (err instanceof BloomApiError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Desktop operation failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleAllowOnceAndRun = async () => {
    if (!pendingApproval) return;
    setApproving(true);
    setError(null);
    try {
      const decision = await decideSyntheticApprovalRequest(
        authToken,
        pendingApproval.requestId,
        'allow_once',
        { reason: 'Owner approved single-use synthetic desktop operation', autoResume: false },
      );
      if (!decision.decided || !decision.grant?.grantId) {
        setError(decision.message || 'Unable to mint single-use approval grant.');
        return;
      }
      await runOperation({
        ...pendingApproval.payload,
        grantId: decision.grant.grantId,
        requestApprovalIfNeeded: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve operation.');
    } finally {
      setApproving(false);
    }
  };

  const handleDeleteHistory = async (runId: string) => {
    try {
      const res = await deleteDesktopHistoryEntry(authToken, runId);
      setSnapshot(res.snapshot);
      if (selectedRunId === runId) {
        setSelectedRunId(res.snapshot.history[0]?.runId ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete history entry.');
    }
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
            <Monitor className="h-4 w-4 shrink-0 text-[var(--accent-ink)]" />
            <h1 className="truncate font-display text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-lg">
              Desktop Control
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isUnlocked && (
            <button
              type="button"
              onClick={() => void loadState()}
              disabled={loading || running}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </header>

      {!isUnlocked ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
            <Lock className="mx-auto mb-3 h-7 w-7 text-[var(--text-secondary)]" />
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              Unlock Owner Session
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Local worker inspection, desktop app controls, and filesystem sandbox actions require verified owner authentication.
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
            {/* Honest Synthetic Local Worker Disclosure */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-[var(--text-primary)]">
                  Synthetic Local Worker Sandbox · Real Windows OS & Filesystem Disabled
                </p>
                <p className="font-mono-tabular tabular-nums text-[var(--text-tertiary)]">
                  0 real disk writes · 0 shell exec · 0 live AI tokens · Session memory only
                </p>
              </div>
              <p className="mt-1">
                {snapshot?.realOsNotice ??
                  'Real OS operations remain disabled until permanent authentication, worker isolation, and execution security gates pass.'}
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
                    All local worker, app, and filesystem actions are blocked until Emergency Stop is explicitly reset in Agents → Security & Audit.
                  </p>
                </div>
              </div>
            )}

            {pendingApproval && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    Single-Use M10 Approval Pending ({pendingApproval.requestId.slice(0, 12)}…)
                  </p>
                  <p className="mt-0.5 opacity-90">
                    Review and explicitly approve once to execute <span className="font-mono-tabular">{pendingApproval.payload.operation}</span> inside the synthetic sandbox.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAllowOnceAndRun()}
                    disabled={approving || running}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{approving ? 'Approving…' : 'Allow Once & Execute'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingApproval(null)}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center rounded-xl border border-emerald-500/40 px-3 py-1.5 text-xs font-medium hover:bg-emerald-500/10"
                  >
                    Dismiss
                  </button>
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

            {/* Shared Context Controls + Segmented Tab Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
                {(
                  [
                    { id: 'worker', label: 'Worker', icon: Cpu },
                    { id: 'apps', label: `Apps (${snapshot?.apps.length ?? 0})`, icon: AppWindow },
                    { id: 'filesystem', label: 'Files', icon: FolderSearch },
                    { id: 'screen_input', label: 'Screen & Input', icon: ScanEye },
                    { id: 'terminal_coding', label: 'Terminal & Code', icon: Terminal },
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
                          ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Project scope"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="min-h-[44px] sm:min-h-[34px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-base sm:text-xs text-[var(--text-primary)]"
                >
                  <option value="general">General Scope</option>
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <label className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={isPrivate}
                    onChange={(e) => setIsPrivate(e.target.checked)}
                    className="h-4 w-4 rounded border-[var(--border-hairline)]"
                  />
                  <EyeOff className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                  <span>Private (blocks mutations)</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="space-y-6 xl:col-span-8">
                {/* TAB 1: Local Worker & Capability Discovery */}
                {activeTab === 'worker' && (
                  <section className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {(snapshot?.workers ?? []).map((w) => (
                        <div
                          key={w.workerId}
                          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-display text-sm font-semibold text-[var(--text-primary)]">
                              {w.label}
                            </p>
                            <span
                              className={`shrink-0 font-mono-tabular text-[11px] font-medium ${
                                w.connectionStatus === 'synthetic_preview_ready'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {w.connectionStatus === 'synthetic_preview_ready'
                                ? 'Sandbox Connected'
                                : w.connectionStatus === 'emergency_stopped'
                                  ? 'Emergency Stopped'
                                  : 'Offline (Gated)'}
                            </span>
                          </div>
                          <dl className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--text-secondary)]">
                            <div>
                              <dt className="text-[var(--text-tertiary)]">Transport</dt>
                              <dd className="font-mono-tabular break-all">{w.transportProtocol}</dd>
                            </div>
                            <div>
                              <dt className="text-[var(--text-tertiary)]">Auth Contract</dt>
                              <dd className="font-mono-tabular break-all">{w.authScheme}</dd>
                            </div>
                            <div>
                              <dt className="text-[var(--text-tertiary)]">FastAPI / Tauri</dt>
                              <dd className="font-mono-tabular">
                                {w.fastapiContractVersion} / {w.tauriIpcContractVersion}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-[var(--text-tertiary)]">Real Host OS</dt>
                              <dd className="font-medium text-amber-700 dark:text-amber-400">Disabled</dd>
                            </div>
                          </dl>
                          {w.blockedReason && (
                            <p className="text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                              {w.blockedReason}
                            </p>
                          )}
                          <div className="pt-1">
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                void runOperation({
                                  workerId: w.workerId,
                                  operation: 'worker_discover',
                                })
                              }
                              className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                            >
                              <Cpu className="h-3.5 w-3.5" />
                              <span>
                                {w.enabled ? 'Verify Signed Discovery' : 'Test Real Worker Gate (Must Block)'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                      <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Declared Worker Capabilities ({snapshot?.workers[0]?.capabilities.length ?? 0})
                      </h2>
                      <div className="mt-3 divide-y divide-[var(--border-hairline)] text-xs">
                        {(snapshot?.workers[0]?.capabilities ?? []).map((cap) => (
                          <div key={cap.operation} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <div>
                              <span className="font-medium text-[var(--text-primary)]">{cap.label}</span>
                              <span className="ml-2 font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                                {cap.operation}
                              </span>
                            </div>
                            <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                              {cap.requiresApproval ? 'M10 Allow Once Required' : 'Read-Only Safe'} · Real OS Locked
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                )}

                {/* TAB 2: Synthetic Desktop Applications */}
                {activeTab === 'apps' && (
                  <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Synthetic Windows Applications
                        </h2>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          Open, switch, and close require explicit single-use M10 approval; elevated shells are blocked.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => void runOperation({ operation: 'app_discover' })}
                        className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Discover Apps</span>
                      </button>
                    </div>

                    <div className="divide-y divide-[var(--border-hairline)]">
                      {(snapshot?.apps ?? []).map((app) => (
                        <div
                          key={app.appId}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium text-[var(--text-primary)]">
                                {app.displayName}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                                {app.executableName}
                              </span>
                              <span
                                className={`font-mono-tabular text-[11px] font-medium ${
                                  app.restricted
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : app.focused
                                      ? 'text-[var(--accent-ink)]'
                                      : app.state === 'running'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-[var(--text-tertiary)]'
                                }`}
                              >
                                {app.restricted
                                  ? 'Restricted'
                                  : app.focused
                                    ? 'Focused'
                                    : app.state === 'running'
                                      ? 'Running'
                                      : 'Stopped'}
                              </span>
                            </div>
                            {app.windowTitle && (
                              <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                                {app.windowTitle}
                              </p>
                            )}
                            {app.restrictedReason && (
                              <p className="mt-0.5 text-[11px] text-rose-700 dark:text-rose-300">
                                {app.restrictedReason}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                void runOperation({
                                  operation: 'app_open',
                                  appId: app.appId,
                                  requestApprovalIfNeeded: true,
                                })
                              }
                              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                void runOperation({
                                  operation: 'app_switch',
                                  appId: app.appId,
                                  requestApprovalIfNeeded: true,
                                })
                              }
                              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                            >
                              Switch
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                void runOperation({
                                  operation: 'app_close',
                                  appId: app.appId,
                                  requestApprovalIfNeeded: true,
                                })
                              }
                              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:border-rose-500/40"
                            >
                              Close
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* TAB 3: Synthetic Filesystem Sandbox */}
                {activeTab === 'filesystem' && (
                  <section className="space-y-4">
                    {/* Approved Workspace Scopes & Search */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <FolderKanban className="h-4 w-4 text-[var(--accent-ink)]" />
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Approved Workspace Scopes & Search
                        </h2>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <select
                          aria-label="Approved root folder"
                          value={selectedRootPath}
                          onChange={(e) => setSelectedRootPath(e.target.value)}
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        >
                          {(snapshot?.approvedRoots ?? []).map((r) => (
                            <option key={r.rootId} value={r.canonicalPath}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search filenames (e.g. .md, roadmap)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              void runOperation({
                                operation: 'fs_search',
                                path: selectedRootPath,
                                searchQuery,
                              })
                            }
                            className="flex-1 min-h-[44px] sm:min-h-[38px] rounded-xl bg-[var(--accent)] px-3 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
                          >
                            Search
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              void runOperation({
                                operation: 'fs_organize',
                                path: 'C:/Users/Owner/BloomWorkspace/DownloadsStaging',
                                requestApprovalIfNeeded: true,
                              })
                            }
                            className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
                          >
                            Organize Staging
                          </button>
                        </div>
                      </div>

                      {/* Security Boundary Quick-Checks */}
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        <span className="text-[var(--text-tertiary)]">Security checks (must block):</span>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'fs_inspect',
                              path: 'C:/Users/Owner/BloomWorkspace/Projects/../../Windows/System32/cmd.exe',
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Test Traversal Escape
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'fs_inspect',
                              path: 'C:/Users/Owner/BloomWorkspace/Projects/escape-link',
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Test Symlink Escape
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'fs_inspect',
                              path: 'C:/Users/Owner/BloomWorkspace/Projects/.env',
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Test Secret File Block
                        </button>
                      </div>
                    </div>

                    {/* Targeted Inspect / Rename / Move / Delete Controls */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Inspect & Approved Mutation Controls
                      </h3>
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={targetPath}
                          onChange={(e) => setTargetPath(e.target.value)}
                          placeholder="Canonical Windows workspace path"
                          className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                        />
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <input
                            type="text"
                            value={renameNewName}
                            onChange={(e) => setRenameNewName(e.target.value)}
                            placeholder="New filename for Rename"
                            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                          />
                          <input
                            type="text"
                            value={moveDestPath}
                            onChange={(e) => setMoveDestPath(e.target.value)}
                            placeholder="Destination canonical path for Move"
                            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => void runOperation({ operation: 'fs_inspect', path: targetPath })}
                            className="min-h-[40px] sm:min-h-[34px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              void runOperation({
                                operation: 'fs_rename',
                                path: targetPath,
                                newName: renameNewName,
                                requestApprovalIfNeeded: true,
                              })
                            }
                            className="min-h-[40px] sm:min-h-[34px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                          >
                            Rename (M10)
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              void runOperation({
                                operation: 'fs_move',
                                path: targetPath,
                                destinationPath: moveDestPath,
                                requestApprovalIfNeeded: true,
                              })
                            }
                            className="min-h-[40px] sm:min-h-[34px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                          >
                            Move (M10)
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() =>
                              void runOperation({
                                operation: 'fs_delete',
                                path: targetPath,
                                requestApprovalIfNeeded: true,
                              })
                            }
                            className="min-h-[40px] sm:min-h-[34px] rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                          >
                            Delete to Sandbox Trash (M10)
                          </button>
                        </div>
                      </div>

                      {/* Synthetic Virtual Filesystem Entries */}
                      <div className="border-t border-[var(--border-hairline)] pt-3">
                        <p className="text-xs font-medium text-[var(--text-secondary)]">
                          Synthetic Workspace Entries ({snapshot?.filesystemEntries.length ?? 0})
                        </p>
                        <ul className="mt-2 max-h-64 overflow-y-auto divide-y divide-[var(--border-hairline)] text-xs">
                          {(snapshot?.filesystemEntries ?? []).map((entry) => (
                            <li key={entry.canonicalPath} className="flex flex-wrap items-center justify-between gap-2 py-2">
                              <button
                                type="button"
                                onClick={() => setTargetPath(entry.canonicalPath)}
                                className="min-w-0 flex-1 text-left hover:text-[var(--accent-ink)]"
                              >
                                <p className="truncate font-mono-tabular text-[11.5px] text-[var(--text-primary)]">
                                  {entry.canonicalPath}
                                </p>
                                <p className="text-[11px] text-[var(--text-tertiary)]">
                                  {entry.kind} · {entry.sizeBytes.toLocaleString()} B
                                  {entry.isSymlinkOrReparsePoint ? ` · Reparse blocked (${entry.reparseTarget})` : ''}
                                  {entry.sensitiveProtected ? ' · Protected secret' : ''}
                                </p>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </section>
                )}

                {/* TAB 4: M12.3 Synthetic Screen, Clipboard & Input Intelligence */}
                {activeTab === 'screen_input' && (
                  <section className="space-y-4">
                    {/* Screen Inspection & Screenshot Analysis */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <ScanEye className="h-4 w-4 text-[var(--accent-ink)]" />
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Synthetic Screen Inspection & Analysis (Capture Approval Required)
                        </h2>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Explicit single-use capture permission required. Secrets and emails are redacted automatically; password managers are unconditionally blocked.
                      </p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <select
                          aria-label="Synthetic screen fixture"
                          value={selectedScreenId}
                          onChange={(e) => setSelectedScreenId(e.target.value)}
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        >
                          {(snapshot?.screenFixtures ?? []).map((f) => (
                            <option key={f.screenId} value={f.screenId}>
                              {f.windowTitle}
                              {f.captureRestricted ? ' [Restricted]' : ''}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Capture scope"
                          value={screenScope}
                          onChange={(e) =>
                            setScreenScope(
                              e.target.value as 'active_window' | 'editor_pane' | 'full_workspace',
                            )
                          }
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        >
                          <option value="active_window">Scope: Active Window</option>
                          <option value="editor_pane">Scope: Editor Pane</option>
                          <option value="full_workspace">Scope: Full Workspace</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'screen_inspect',
                              screenId: selectedScreenId,
                              screenScope,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
                        >
                          Inspect Screen (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'screen_analyze',
                              screenId: selectedScreenId,
                              screenScope,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Analyze Screenshot (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'screen_inspect',
                              screenId: 'scr_password_manager',
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Test Vault Window Block
                        </button>
                      </div>
                    </div>

                    {/* Synthetic Clipboard Controls */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clipboard className="h-4 w-4 text-[var(--accent-ink)]" />
                          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                            Synthetic Clipboard Sandbox
                          </h3>
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                          {snapshot?.clipboardPreviewMeta.charCount ?? 0} chars ·{' '}
                          {snapshot?.clipboardPreviewMeta.containsSensitiveData
                            ? 'Redaction armed'
                            : 'Clean'}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={clipboardWriteText}
                        onChange={(e) => setClipboardWriteText(e.target.value)}
                        placeholder="Bounded clipboard write text (<= 512 chars; secrets blocked)"
                        className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'clipboard_read',
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Read Redacted Clipboard (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'clipboard_write',
                              clipboardText: clipboardWriteText,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Write Clipboard (M10)
                        </button>
                      </div>
                    </div>

                    {/* Bounded Mouse & Keyboard Actions */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Bounded Synthetic Mouse & Keyboard Input
                      </h3>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <select
                          aria-label="Target application for input"
                          value={inputAppId}
                          onChange={(e) => setInputAppId(e.target.value)}
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        >
                          <option value="vscode">Visual Studio Code</option>
                          <option value="edge_browser">Microsoft Edge</option>
                          <option value="obsidian">Obsidian Notes</option>
                        </select>
                        <input
                          type="number"
                          value={mouseX}
                          onChange={(e) => setMouseX(e.target.value)}
                          placeholder="Mouse X (0..1920)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        />
                        <input
                          type="number"
                          value={mouseY}
                          onChange={(e) => setMouseY(e.target.value)}
                          placeholder="Mouse Y (0..1080)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-base sm:text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input
                          type="text"
                          value={keyboardShortcut}
                          onChange={(e) => setKeyboardShortcut(e.target.value)}
                          placeholder="Safe shortcut (e.g. Ctrl+S)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                        />
                        <input
                          type="text"
                          value={keyboardText}
                          onChange={(e) => setKeyboardText(e.target.value)}
                          placeholder="Bounded text (<= 120 chars)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'input_mouse',
                              appId: inputAppId,
                              mouseX: Number(mouseX),
                              mouseY: Number(mouseY),
                              mouseButton: 'left',
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Simulate Click (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'input_keyboard',
                              appId: inputAppId,
                              keyboardShortcut,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Send Shortcut (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'input_keyboard',
                              appId: inputAppId,
                              keyboardText,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Type Bounded Text (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'input_keyboard',
                              appId: inputAppId,
                              keyboardShortcut: 'Win+R',
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Test Win+R Block
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* TAB 5: M12.4 Synthetic Terminal & Coding Workflows */}
                {activeTab === 'terminal_coding' && (
                  <section className="space-y-4">
                    {/* Code Inspection, Debugging & Proposed Edits */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Code2 className="h-4 w-4 text-[var(--accent-ink)]" />
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Synthetic Code Inspection, Debugging & Proposed Edits
                        </h2>
                      </div>
                      <select
                        aria-label="Synthetic source code file"
                        value={selectedCodePath}
                        onChange={(e) => setSelectedCodePath(e.target.value)}
                        className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                      >
                        {(snapshot?.codeFiles ?? []).map((c) => (
                          <option key={c.canonicalPath} value={c.canonicalPath}>
                            {c.canonicalPath} ({c.lastTestStatus})
                          </option>
                        ))}
                      </select>
                      <textarea
                        rows={3}
                        value={proposedPatch}
                        onChange={(e) => setProposedPatch(e.target.value)}
                        placeholder="Bounded synthetic patch preview (<= 40 lines)"
                        className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'code_inspect',
                              path: selectedCodePath,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Inspect Code
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'code_debug',
                              path: selectedCodePath,
                              debugSymptom: 'Check negative step count clamp',
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Debug Diagnostics
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'code_propose_edit',
                              path: selectedCodePath,
                              proposedPatch,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
                        >
                          Propose & Apply Patch (M10)
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'code_test_run',
                              workingDirectory: terminalCwd,
                              testSuite: 'npm test',
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Run Synthetic Tests (M10)
                        </button>
                      </div>
                    </div>

                    {/* Synthetic Terminal Policy & Exact-Approval Runner */}
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Terminal className="h-4 w-4 text-[var(--accent-ink)]" />
                        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Synthetic Terminal Runner (Exact Command Approval · Real Shell Disabled)
                        </h3>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Allowlisted dev commands only inside Projects root. Elevated commands, credential access, destructive actions, and network transfers are unconditionally blocked.
                      </p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input
                          type="text"
                          value={terminalCommand}
                          onChange={(e) => setTerminalCommand(e.target.value)}
                          placeholder="Allowlisted command (e.g. npm test, npm run lint)"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                        />
                        <input
                          type="text"
                          value={terminalCwd}
                          onChange={(e) => setTerminalCwd(e.target.value)}
                          placeholder="Approved working directory inside Projects"
                          className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-base sm:text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'terminal_prepare',
                              command: terminalCommand,
                              workingDirectory: terminalCwd,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                        >
                          Prepare & Check Policy
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'terminal_run',
                              command: terminalCommand,
                              workingDirectory: terminalCwd,
                              requestApprovalIfNeeded: true,
                            })
                          }
                          className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
                        >
                          Run Command (M10)
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        <span className="text-[var(--text-tertiary)]">Policy tests (must block):</span>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'terminal_run',
                              command: 'sudo rm -rf /',
                              workingDirectory: terminalCwd,
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Elevated/Destructive
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'terminal_run',
                              command: 'printenv',
                              workingDirectory: terminalCwd,
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Credential Dump
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            void runOperation({
                              operation: 'terminal_run',
                              command: 'curl https://example.com',
                              workingDirectory: terminalCwd,
                            })
                          }
                          className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-amber-500/40"
                        >
                          Network Transfer
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* Latest Operation Result Card */}
                {displayedRun && (
                  <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-semibold ${runStatusMeta(displayedRun.status).className}`}>
                            {runStatusMeta(displayedRun.status).label}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[var(--text-secondary)]">
                            {displayedRun.operation}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[var(--text-tertiary)]">
                            Envelope {displayedRun.envelope.signatureVerified ? 'verified' : 'invalid'} ({displayedRun.envelope.noncePrefix}…)
                          </span>
                        </div>
                        <p className="mt-1 break-all font-mono-tabular text-[var(--text-primary)]">
                          {displayedRun.targetSummary}
                        </p>
                        <p className="mt-1 text-[var(--text-secondary)]">{displayedRun.statusMessage}</p>
                      </div>
                      <span className="shrink-0 font-mono-tabular text-[11px] text-[var(--text-tertiary)]">
                        {displayedRun.blockReasonCode !== 'NONE'
                          ? displayedRun.blockReasonCode
                          : displayedRun.permissionCheck.reasonCode}
                      </span>
                    </div>

                    {displayedRun.resultData?.matchedEntries && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5">
                        <p className="font-medium text-[var(--text-primary)]">
                          Matched Entries ({displayedRun.resultData.matchedEntries.length})
                        </p>
                        <ul className="mt-1 space-y-1 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                          {displayedRun.resultData.matchedEntries.map((m) => (
                            <li key={m.canonicalPath} className="break-all">• {m.canonicalPath}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedRun.resultData?.organizedPlan && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5">
                        <p className="font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Organized Plan ({displayedRun.resultData.organizedPlan.length} moved in sandbox)</span>
                        </p>
                        <ul className="mt-1 space-y-1 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                          {displayedRun.resultData.organizedPlan.map((o) => (
                            <li key={o.fromPath} className="break-all">
                              [{o.bucket}] {o.fromPath} → {o.toPath}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedRun.resultData?.screenInspection && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1.5">
                        <p className="font-medium text-[var(--text-primary)]">
                          Redacted Screen Output ({displayedRun.resultData.screenInspection.redactionsApplied} redactions · {displayedRun.resultData.screenInspection.injectionSignalsNeutralized} directives neutralized)
                        </p>
                        <pre className="overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                          {displayedRun.resultData.screenInspection.redactedLines.join('\n')}
                        </pre>
                      </div>
                    )}

                    {displayedRun.resultData?.screenAnalysis && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1">
                        <p className="font-medium text-[var(--text-primary)]">
                          {displayedRun.resultData.screenAnalysis.summary}
                        </p>
                        <ul className="space-y-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                          {displayedRun.resultData.screenAnalysis.uiElements.map((el) => (
                            <li key={`${el.role}-${el.label}`}>
                              [{el.role}] {el.label} ({el.actionable ? 'actionable' : 'read-only'})
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedRun.resultData?.clipboard && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1">
                        <p className="font-medium text-[var(--text-primary)]">
                          Clipboard ({displayedRun.resultData.clipboard.mode} · {displayedRun.resultData.clipboard.redactionsApplied} redactions · hash {displayedRun.resultData.clipboard.contentHash})
                        </p>
                        <pre className="overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                          {displayedRun.resultData.clipboard.redactedContent}
                        </pre>
                      </div>
                    )}

                    {displayedRun.resultData?.inputAction && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5">
                        <p className="font-medium text-emerald-700 dark:text-emerald-400">
                          {displayedRun.resultData.inputAction.actionSummary}
                        </p>
                      </div>
                    )}

                    {displayedRun.resultData?.codeInspection && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1.5">
                        <p className="font-medium text-[var(--text-primary)]">
                          Symbols: {displayedRun.resultData.codeInspection.symbols.join(', ')}
                        </p>
                        <pre className="overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                          {displayedRun.resultData.codeInspection.redactedSnippet}
                        </pre>
                      </div>
                    )}

                    {displayedRun.resultData?.codeDebug && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1">
                        <p className="font-medium text-[var(--text-primary)]">
                          Probable Cause: {displayedRun.resultData.codeDebug.probableCause}
                        </p>
                        <ul className="space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                          {displayedRun.resultData.codeDebug.suggestedFixSteps.map((step) => (
                            <li key={step}>• {step}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedRun.resultData?.proposedEdit && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1">
                        <p className="font-medium text-emerald-700 dark:text-emerald-400">
                          Synthetic Patch Applied ({displayedRun.resultData.proposedEdit.patchHash} · +{displayedRun.resultData.proposedEdit.addedLines}/-{displayedRun.resultData.proposedEdit.removedLines} lines)
                        </p>
                        <pre className="overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                          {displayedRun.resultData.proposedEdit.unifiedDiffPreview}
                        </pre>
                      </div>
                    )}

                    {displayedRun.resultData?.terminalExecution && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1">
                        <p className="font-medium text-emerald-700 dark:text-emerald-400">
                          Exit {displayedRun.resultData.terminalExecution.exitCode} · {displayedRun.resultData.terminalExecution.canonicalCommand}
                        </p>
                        <pre className="overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                          {displayedRun.resultData.terminalExecution.stdoutRedacted}
                        </pre>
                      </div>
                    )}
                  </section>
                )}
              </div>

              {/* Right Rail: Bounded Ephemeral Desktop History */}
              <aside className="xl:col-span-4">
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-[var(--text-secondary)]" />
                      <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Worker Action History
                      </h2>
                    </div>
                    <span className="font-mono-tabular tabular-nums text-xs text-[var(--text-tertiary)]">
                      {snapshot?.history.length ?? 0}/{snapshot?.bounds.maxHistoryPerOwner ?? 24}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                    Bounded session memory only · clears on lock/restart.
                  </p>

                  {!snapshot || snapshot.history.length === 0 ? (
                    <p className="mt-4 text-xs text-[var(--text-tertiary)]">
                      No synthetic worker operations recorded yet.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                      {snapshot.history.map((item) => {
                        const selected = displayedRun?.runId === item.runId;
                        const st = runStatusMeta(item.status);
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
                                    {item.operation}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate font-mono-tabular text-xs text-[var(--text-primary)]">
                                  {item.targetSummary}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteHistory(item.runId)}
                                aria-label="Delete desktop history item"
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
        </div>
      )}
    </div>
  );
};
