import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  EyeOff,
  FolderKanban,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Menu,
  PanelLeft,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentActivityEventEntry,
  AgentDefinition,
  AgentId,
  EmergencyStopPropagationSummary,
  PermissionGatewaySnapshot,
  ProjectWorkspace,
  TaskPlan,
  TaskPlanStep,
  TaskPlanStepStatus,
  TokenEngineTelemetrySnapshot,
} from '../types/bloom';
import {
  BloomApiError,
  activateEmergencyStop,
  fetchPermissionGatewayState,
} from '../services/api/bloomClient';
import { AgentActivityDashboard } from './AgentActivityDashboard';
import { ApprovalDashboard } from './ApprovalDashboard';
import { SecurityAuditPanel } from './SecurityAuditPanel';
import { MarkdownRenderer } from './MarkdownRenderer';

export interface AgentsWorkspaceProps {
  isUnlocked: boolean;
  authToken: string | null;
  onSessionExpired?: () => void;
  agents: AgentDefinition[];
  agentsLoading: boolean;
  plans: TaskPlan[];
  projects: ProjectWorkspace[];
  isPlanning: boolean;
  planError: string | null;
  executingPlanId: string | null;
  executionStartedAtByPlan: Record<string, string>;
  activityEvents: AgentActivityEventEntry[];
  executionError: string | null;
  tokenTelemetry: TokenEngineTelemetrySnapshot | null;
  tokenTelemetryLoading: boolean;
  onRefreshTokenTelemetry: () => void;
  onGeneratePlan: (input: {
    objective: string;
    preferredAgentIds: AgentId[];
    projectId: string | null;
    isPrivate: boolean;
  }) => Promise<TaskPlan | null>;
  onCancelPlanning: () => void;
  onUpdatePlan: (plan: TaskPlan) => void;
  onReviewPlan: (plan: TaskPlan) => Promise<boolean>;
  onCancelPlan: (planId: string) => Promise<void>;
  onExecutePlan: (plan: TaskPlan) => Promise<void>;
  onPausePlan: (planId: string) => Promise<void>;
  onResumePlan: (plan: TaskPlan) => Promise<void>;
  onRetryPlan: (plan: TaskPlan, stepId?: string) => Promise<void>;
  onRefreshSpecialistStep?: (planId: string, stepId: string) => Promise<TaskPlan | null>;
  onDeletePlan: (id: string) => void;
  onEmergencyStopPropagated?: (propagation?: EmergencyStopPropagationSummary) => void;
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

const MAX_STEPS = 8;

function hasLocalDependencyCycle(steps: TaskPlanStep[]): boolean {
  const stepMap = new Map(steps.map((s) => [s.id, s]));
  const color = new Map<string, 0 | 1 | 2>();

  const dfs = (id: string): boolean => {
    const state = color.get(id) ?? 0;
    if (state === 1) return true;
    if (state === 2) return false;
    color.set(id, 1);
    const step = stepMap.get(id);
    if (step) {
      for (const dep of step.dependsOn) {
        if (stepMap.has(dep) && dfs(dep)) return true;
      }
    }
    color.set(id, 2);
    return false;
  };

  for (const s of steps) {
    if (dfs(s.id)) return true;
  }
  return false;
}

function formatPlanStatus(status: TaskPlan['status']): { label: string; tone: string } {
  switch (status) {
    case 'reviewed':
      return {
        label: 'Reviewed · Ready to Run',
        tone: 'border-[var(--semantic-success)]/35 bg-[var(--semantic-success)]/10 text-[var(--semantic-success)]',
      };
    case 'executing':
      return {
        label: 'Executing',
        tone: 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent-ink)]',
      };
    case 'paused':
      return {
        label: 'Paused · Step Boundary',
        tone: 'border-[var(--semantic-warning)]/45 bg-[var(--semantic-warning)]/12 text-[var(--semantic-warning)]',
      };
    case 'interrupted':
      return {
        label: 'Interrupted',
        tone: 'border-[var(--semantic-warning)]/45 bg-[var(--semantic-warning)]/12 text-[var(--semantic-warning)]',
      };
    case 'completed':
      return {
        label: 'Completed',
        tone: 'border-[var(--semantic-success)]/45 bg-[var(--semantic-success)]/15 text-[var(--semantic-success)]',
      };
    case 'failed':
      return {
        label: 'Failed',
        tone: 'border-[var(--semantic-danger)]/40 bg-[var(--semantic-danger)]/10 text-[var(--semantic-danger)]',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        tone: 'border-[var(--semantic-warning)]/35 bg-[var(--semantic-warning)]/10 text-[var(--semantic-warning)]',
      };
    default:
      return {
        label: 'Ready for Review',
        tone: 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent-ink)]',
      };
  }
}

function formatStepStatusBadge(status: TaskPlanStepStatus): { label: string; tone: string } | null {
  switch (status) {
    case 'running':
      return {
        label: 'Running…',
        tone: 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-ink)]',
      };
    case 'pending':
      return {
        label: 'Queued',
        tone: 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]',
      };
    case 'completed':
      return {
        label: 'Completed',
        tone: 'border-[var(--semantic-success)]/35 bg-[var(--semantic-success)]/10 text-[var(--semantic-success)]',
      };
    case 'failed':
      return {
        label: 'Failed',
        tone: 'border-[var(--semantic-danger)]/40 bg-[var(--semantic-danger)]/10 text-[var(--semantic-danger)]',
      };
    case 'blocked':
      return {
        label: 'Blocked',
        tone: 'border-[var(--semantic-warning)]/35 bg-[var(--semantic-warning)]/10 text-[var(--semantic-warning)]',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        tone: 'border-[var(--semantic-warning)]/35 bg-[var(--semantic-warning)]/10 text-[var(--semantic-warning)]',
      };
    case 'edited':
      return {
        label: 'Edited',
        tone: 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]',
      };
    default:
      return null;
  }
}

export const AgentsWorkspace: React.FC<AgentsWorkspaceProps> = ({
  isUnlocked,
  agents,
  agentsLoading,
  plans,
  projects,
  isPlanning,
  planError,
  executingPlanId,
  executionStartedAtByPlan,
  activityEvents,
  executionError,
  tokenTelemetry,
  tokenTelemetryLoading,
  onRefreshTokenTelemetry,
  onGeneratePlan,
  onCancelPlanning,
  onUpdatePlan,
  onReviewPlan,
  onCancelPlan,
  onExecutePlan,
  onPausePlan,
  onResumePlan,
  onRetryPlan,
  onRefreshSpecialistStep,
  onDeletePlan,
  onEmergencyStopPropagated,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
  authToken,
  onSessionExpired,
}) => {
  const [activeTab, setActiveTab] = useState<'planner' | 'activity' | 'approvals' | 'security' | 'registry'>('planner');
  const [permissionSnapshot, setPermissionSnapshot] = useState<PermissionGatewaySnapshot | null>(null);
  const [permissionLoading, setPermissionLoading] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [triggeringEmergencyStop, setTriggeringEmergencyStop] = useState(false);

  const refreshPermissionState = useCallback(async () => {
    if (!isUnlocked) return;
    setPermissionLoading(true);
    setPermissionError(null);
    try {
      const data = await fetchPermissionGatewayState(authToken);
      setPermissionSnapshot(data);
    } catch (err) {
      if (err instanceof BloomApiError && err.status === 401) {
        setPermissionSnapshot(null);
        setPermissionError('Session expired. Unlock Bloom to view approvals.');
        onSessionExpired?.();
      } else {
        setPermissionError(err instanceof Error ? err.message : 'Unable to load approval inbox.');
      }
    } finally {
      setPermissionLoading(false);
    }
  }, [authToken, isUnlocked, onSessionExpired]);

  useEffect(() => {
    if (!isUnlocked) {
      setPermissionSnapshot(null);
      setPermissionError(null);
      return;
    }
    void refreshPermissionState();
  }, [isUnlocked, authToken, refreshPermissionState]);

  const pendingApprovalsCount = permissionSnapshot?.approvalCounts.pending ?? 0;
  const emergencyStopActive = Boolean(permissionSnapshot?.emergencyStop.active);
  const readyToResumeApprovalsCount = useMemo(
    () =>
      (permissionSnapshot?.approvalRequests ?? []).filter(
        (r) => r.status === 'approved' && r.waitingExecution.status === 'ready_to_resume',
      ).length,
    [permissionSnapshot?.approvalRequests],
  );

  const handleQuickEmergencyStop = useCallback(async () => {
    if (!isUnlocked || triggeringEmergencyStop) return;
    setTriggeringEmergencyStop(true);
    setPermissionError(null);
    try {
      const res = await activateEmergencyStop(
        authToken,
        'Owner activated quick Emergency Stop from Agents workspace',
      );
      setPermissionSnapshot(res.snapshot);
      onEmergencyStopPropagated?.(res.propagation);
      setActiveTab('security');
    } catch (err) {
      if (err instanceof BloomApiError && err.status === 401) {
        setPermissionSnapshot(null);
        setPermissionError('Session expired. Unlock Bloom to trigger Emergency Stop.');
        onSessionExpired?.();
      } else {
        setPermissionError(err instanceof Error ? err.message : 'Unable to activate Emergency Stop.');
      }
    } finally {
      setTriggeringEmergencyStop(false);
    }
  }, [authToken, isUnlocked, onEmergencyStopPropagated, onSessionExpired, triggeringEmergencyStop]);

  const handleCancelPlanWithRevocation = useCallback(
    async (planId: string) => {
      await onCancelPlan(planId);
      void refreshPermissionState();
    },
    [onCancelPlan, refreshPermissionState],
  );
  const [objective, setObjective] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [isPrivatePlan, setIsPrivatePlan] = useState(false);
  const [preferredAgentIds, setPreferredAgentIds] = useState<AgentId[]>([]);

  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [refreshingStepId, setRefreshingStepId] = useState<string | null>(null);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [stepDraft, setStepDraft] = useState<{
    title: string;
    description: string;
    agentId: AgentId;
    expectedOutput: string;
    complexity: 'low' | 'medium' | 'high';
    status: TaskPlanStepStatus;
    dependsOn: string[];
  } | null>(null);
  const [stepEditError, setStepEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reviewingPlanId, setReviewingPlanId] = useState<string | null>(null);
  const [pausingPlanId, setPausingPlanId] = useState<string | null>(null);
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const projectMap = useMemo(() => {
    const map = new Map<string, ProjectWorkspace>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const agentMap = useMemo(() => {
    const map = new Map<AgentId, AgentDefinition>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const filteredPlans = useMemo(() => {
    if (!isUnlocked) return [];
    if (projectFilter === 'all') return plans;
    if (projectFilter === 'general') return plans.filter((p) => !p.projectId);
    return plans.filter((p) => p.projectId === projectFilter);
  }, [isUnlocked, plans, projectFilter]);

  const activePlan = useMemo(() => {
    if (!isUnlocked) return null;
    if (activePlanId) {
      const found = filteredPlans.find((p) => p.id === activePlanId);
      if (found) return found;
    }
    return filteredPlans[0] ?? null;
  }, [activePlanId, filteredPlans, isUnlocked]);

  const togglePreferredAgent = (id: AgentId) => {
    setPreferredAgentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmitObjective = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = objective.trim();
    if (cleaned.length < 5 || isPlanning) return;

    const created = await onGeneratePlan({
      objective: cleaned,
      preferredAgentIds,
      projectId: selectedProjectId || null,
      isPrivate: isPrivatePlan,
    });
    if (created) {
      setObjective('');
      setActivePlanId(created.id);
      setEditingStepId(null);
      setStepDraft(null);
      setStepEditError(null);
      setActiveTab('planner');
    }
  };

  const isPlanEditable = (plan: TaskPlan | null): boolean =>
    Boolean(
      plan &&
        (plan.status === 'ready_for_review' ||
          plan.status === 'reviewed' ||
          plan.status === 'failed' ||
          plan.status === 'interrupted'),
    );

  const startEditStep = (step: TaskPlanStep) => {
    if (!isPlanEditable(activePlan)) return;
    setEditingStepId(step.id);
    setStepEditError(null);
    setStepDraft({
      title: step.title,
      description: step.description,
      agentId: step.agentId,
      expectedOutput: step.expectedOutput,
      complexity: step.complexity,
      status: step.status === 'cancelled' ? 'cancelled' : step.status === 'edited' ? 'edited' : 'planned',
      dependsOn: [...step.dependsOn],
    });
  };

  const commitEditStep = () => {
    if (!activePlan || !isPlanEditable(activePlan) || !editingStepId || !stepDraft) return;
    const title = stepDraft.title.trim();
    if (!title) {
      setStepEditError('Step title cannot be empty.');
      return;
    }

    const updatedSteps: TaskPlanStep[] = activePlan.steps.map((s) =>
      s.id === editingStepId
        ? {
            ...s,
            title: title.slice(0, 140),
            description: stepDraft.description.trim().slice(0, 600),
            agentId: stepDraft.agentId,
            expectedOutput:
              stepDraft.expectedOutput.trim().slice(0, 260) || 'Structured milestone deliverable',
            complexity: stepDraft.complexity,
            status: stepDraft.status === 'planned' ? 'edited' : stepDraft.status,
            dependsOn: stepDraft.dependsOn.filter((d) => d !== s.id),
          }
        : s,
    );

    if (hasLocalDependencyCycle(updatedSteps)) {
      setStepEditError('Circular step dependency detected. Remove the cycle before saving.');
      return;
    }

    const selectedAgentIds = Array.from(new Set(updatedSteps.map((s) => s.agentId)));
    onUpdatePlan({
      ...activePlan,
      status: 'ready_for_review',
      steps: updatedSteps,
      selectedAgentIds,
      updatedAt: new Date().toISOString(),
    });
    setEditingStepId(null);
    setStepDraft(null);
    setStepEditError(null);
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    if (!activePlan || !isPlanEditable(activePlan)) return;
    const target = index + delta;
    if (target < 0 || target >= activePlan.steps.length) return;
    const nextSteps = [...activePlan.steps];
    const [item] = nextSteps.splice(index, 1);
    nextSteps.splice(target, 0, item);
    const reordered = nextSteps.map((s, i) => ({ ...s, order: i + 1 }));
    onUpdatePlan({
      ...activePlan,
      status: 'ready_for_review',
      steps: reordered,
      updatedAt: new Date().toISOString(),
    });
  };

  const addBlankStep = () => {
    if (!activePlan || !isPlanEditable(activePlan) || activePlan.steps.length >= MAX_STEPS) return;
    const existingIds = new Set(activePlan.steps.map((s) => s.id));
    let n = activePlan.steps.length + 1;
    while (existingIds.has(`step-${n}`)) n += 1;
    const newStep: TaskPlanStep = {
      id: `step-${n}`,
      order: activePlan.steps.length + 1,
      title: 'New reviewable step',
      description: 'Specify scope, inputs, and verification criteria for this step.',
      agentId: 'planning',
      dependsOn: activePlan.steps.length > 0 ? [activePlan.steps[activePlan.steps.length - 1].id] : [],
      expectedOutput: 'Reviewed subtask deliverable',
      complexity: 'medium',
      status: 'edited',
    };
    const nextSteps = [...activePlan.steps, newStep];
    onUpdatePlan({
      ...activePlan,
      status: 'ready_for_review',
      steps: nextSteps,
      selectedAgentIds: Array.from(new Set(nextSteps.map((s) => s.agentId))),
      updatedAt: new Date().toISOString(),
    });
    startEditStep(newStep);
  };

  const removeStep = (stepId: string) => {
    if (!activePlan || !isPlanEditable(activePlan) || activePlan.steps.length <= 1) return;
    const nextSteps = activePlan.steps
      .filter((s) => s.id !== stepId)
      .map((s, i) => ({
        ...s,
        order: i + 1,
        dependsOn: s.dependsOn.filter((d) => d !== stepId),
      }));
    onUpdatePlan({
      ...activePlan,
      status: 'ready_for_review',
      steps: nextSteps,
      selectedAgentIds: Array.from(new Set(nextSteps.map((s) => s.agentId))),
      updatedAt: new Date().toISOString(),
    });
    if (editingStepId === stepId) {
      setEditingStepId(null);
      setStepDraft(null);
    }
  };

  const handleApproveReview = async () => {
    if (!activePlan || reviewingPlanId) return;
    setEditingStepId(null);
    setStepDraft(null);
    setReviewingPlanId(activePlan.id);
    try {
      await onReviewPlan(activePlan);
    } finally {
      setReviewingPlanId(null);
    }
  };

  const handlePauseActivePlan = async () => {
    if (!activePlan || pausingPlanId || activePlan.pauseRequested) return;
    setPausingPlanId(activePlan.id);
    try {
      await onPausePlan(activePlan.id);
    } finally {
      setPausingPlanId(null);
    }
  };

  const handleCancelActivePlan = async () => {
    if (!activePlan || cancellingPlanId) return;
    setEditingStepId(null);
    setStepDraft(null);
    setCancellingPlanId(activePlan.id);
    try {
      await handleCancelPlanWithRevocation(activePlan.id);
    } finally {
      setCancellingPlanId(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* Header */}
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 px-2.5 backdrop-blur-md pt-safe sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenMobileDrawer}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:flex"
            aria-label="Toggle sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h1 className="font-display truncate text-[15px] font-semibold text-[var(--text-primary)]">
              Agents &amp; Task Planner
            </h1>
            {isUnlocked && (
              <span className="font-mono-tabular hidden text-xs text-[var(--text-muted)] lg:inline whitespace-nowrap">
                · {agents.length} specialists · {plans.length} plans
              </span>
            )}
          </div>
        </div>

        {/* Desktop / tablet segmented switcher */}
        {isUnlocked && (
          <div className="hidden sm:flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'planner'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Planner
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('activity')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'activity'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {executingPlanId && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Activity</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('approvals');
                void refreshPermissionState();
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'approvals'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <KeyRound className="h-3 w-3 shrink-0" />
              <span>Approvals</span>
              {pendingApprovalsCount > 0 && (
                <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  {pendingApprovalsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('security');
                void refreshPermissionState();
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'security'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : emergencyStopActive
                    ? 'bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <AlertOctagon className="h-3 w-3 shrink-0" />
              <span>Security</span>
              {emergencyStopActive && (
                <span className="rounded-md bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                  STOP
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('registry')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'registry'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Agents ({agents.length})
            </button>
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-5xl space-y-5">
          {!isUnlocked ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
              <Lock className="mx-auto h-7 w-7 text-[var(--semantic-warning)]" />
              <h2 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
                Agents &amp; task plans hidden while locked
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                Unlock your preview session to inspect specialist agents, generate structured task
                plans, and edit saved preview plans.
              </p>
              <button
                type="button"
                onClick={onOpenAuthGate}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Unlock Preview</span>
              </button>
            </div>
          ) : (
            <>
              {/* Clean 2x2 stacked tab switcher inside workspace body on mobile (<640px) */}
              <div
                role="tablist"
                aria-label="Agents workspace views"
                className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 sm:hidden"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'planner'}
                  onClick={() => setActiveTab('planner')}
                  className={`min-h-[44px] rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === 'planner'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Planner
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'activity'}
                  onClick={() => setActiveTab('activity')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === 'activity'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {executingPlanId && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
                  <span>Activity</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'approvals'}
                  onClick={() => {
                    setActiveTab('approvals');
                    void refreshPermissionState();
                  }}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === 'approvals'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <KeyRound className="h-3 w-3 shrink-0" />
                  <span>Approvals</span>
                  {pendingApprovalsCount > 0 && (
                    <span className="rounded bg-amber-500/20 px-1 font-mono text-[10px] font-semibold">
                      {pendingApprovalsCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'registry'}
                  onClick={() => setActiveTab('registry')}
                  className={`min-h-[44px] rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === 'registry'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Agents ({agents.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'security'}
                  onClick={() => {
                    setActiveTab('security');
                    void refreshPermissionState();
                  }}
                  className={`col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === 'security'
                      ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                      : emergencyStopActive
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
                  <span>Security &amp; Audit</span>
                  {emergencyStopActive && (
                    <span className="rounded bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                      STOP ACTIVE
                    </span>
                  )}
                </button>
              </div>

              {/* Honest M09.3–M10.3 Boundary + Owner Emergency Stop Strip */}
              {emergencyStopActive ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/50 bg-rose-500/12 px-4 py-3 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5 text-rose-800 dark:text-rose-200">
                    <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    <div className="min-w-0 leading-relaxed">
                      <span className="font-semibold">Emergency Stop Active:</span> All new agent
                      plans, executions, approvals, and synthetic actions are blocked. Cancelled
                      work will never automatically resume.
                    </div>
                  </div>
                  {activeTab !== 'security' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('security');
                        void refreshPermissionState();
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 sm:min-h-[34px]"
                    >
                      <AlertOctagon className="h-3.5 w-3.5" />
                      <span>Review &amp; Reset</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <div className="min-w-0 leading-relaxed">
                      <span className="font-semibold text-[var(--text-primary)]">
                        M09.3–M10.3 Bounded Execution, Approvals &amp; Security Audit:
                      </span>{' '}
                      Reviewed plans run sequentially via verified free providers with always-active
                      token optimization; single-use grants, central audit, and Emergency Stop
                      operate deterministically with zero AI tokens (synthetic actions only until Step F).
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={triggeringEmergencyStop}
                    onClick={() => void handleQuickEmergencyStop()}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300 sm:min-h-[34px]"
                  >
                    <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
                    <span>{triggeringEmergencyStop ? 'Stopping…' : 'Emergency Stop'}</span>
                  </button>
                </div>
              )}

              {activeTab === 'activity' ? (
                <AgentActivityDashboard
                  isUnlocked={isUnlocked}
                  plans={plans}
                  agents={agents}
                  projects={projects}
                  executingPlanId={executingPlanId}
                  executionStartedAtByPlan={executionStartedAtByPlan}
                  activityEvents={activityEvents}
                  executionError={executionError}
                  tokenTelemetry={tokenTelemetry}
                  tokenTelemetryLoading={tokenTelemetryLoading}
                  onRefreshTokenTelemetry={onRefreshTokenTelemetry}
                  onPausePlan={onPausePlan}
                  onResumePlan={onResumePlan}
                  onRetryPlan={onRetryPlan}
                  onCancelPlan={handleCancelPlanWithRevocation}
                  onRefreshSpecialistStep={onRefreshSpecialistStep}
                  onOpenPlanInPlanner={(planId) => {
                    setActivePlanId(planId);
                    setActiveTab('planner');
                  }}
                  onGoToPlanner={() => setActiveTab('planner')}
                  pendingApprovalsCount={pendingApprovalsCount}
                  readyToResumeApprovalsCount={readyToResumeApprovalsCount}
                  onOpenApprovals={() => {
                    setActiveTab('approvals');
                    void refreshPermissionState();
                  }}
                  emergencyStop={permissionSnapshot?.emergencyStop ?? null}
                  onOpenSecurity={() => {
                    setActiveTab('security');
                    void refreshPermissionState();
                  }}
                />
              ) : activeTab === 'approvals' ? (
                <ApprovalDashboard
                  isUnlocked={isUnlocked}
                  authToken={authToken}
                  agents={agents}
                  plans={plans}
                  projects={projects}
                  snapshot={permissionSnapshot}
                  loading={permissionLoading}
                  error={permissionError}
                  onSnapshotChange={setPermissionSnapshot}
                  onRefresh={refreshPermissionState}
                  onOpenSecurity={() => {
                    setActiveTab('security');
                    void refreshPermissionState();
                  }}
                  onSessionExpired={onSessionExpired}
                />
              ) : activeTab === 'security' ? (
                <SecurityAuditPanel
                  isUnlocked={isUnlocked}
                  authToken={authToken}
                  agents={agents}
                  projects={projects}
                  snapshot={permissionSnapshot}
                  onSnapshotChange={setPermissionSnapshot}
                  onRefreshGateway={refreshPermissionState}
                  onEmergencyStopPropagated={onEmergencyStopPropagated}
                  onSessionExpired={onSessionExpired}
                />
              ) : activeTab === 'registry' ? (
                <section aria-label="Specialist Agent Registry" className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Modular Specialist Registry
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Select specialists to bias the orchestrator for your next task plan.
                      </p>
                    </div>
                    {preferredAgentIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPreferredAgentIds([])}
                        className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Clear Preferred ({preferredAgentIds.length})
                      </button>
                    )}
                  </div>

                  {agentsLoading && agents.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-xs text-[var(--text-secondary)]">
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                      <span>Loading specialist registry…</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {agents.map((agent) => {
                        const isPreferred = preferredAgentIds.includes(agent.id);
                        return (
                          <article
                            key={agent.id}
                            className={`flex flex-col justify-between rounded-2xl border p-4 transition-colors ${
                              isPreferred
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/35'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                            }`}
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                                    {agent.name}
                                  </h3>
                                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                                    {agent.role}
                                  </p>
                                </div>
                                <span className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono-tabular text-[10.5px] text-[var(--text-secondary)]">
                                  {agent.status === 'ready' ? 'Ready · Bounded' : 'Disabled'}
                                </span>
                              </div>

                              <div>
                                <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                                  Capabilities
                                </div>
                                <ul className="mt-1 space-y-0.5 text-xs text-[var(--text-secondary)]">
                                  {agent.capabilities.map((cap) => (
                                    <li key={cap} className="flex items-start gap-1.5">
                                      <Check className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
                                      <span>{cap}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>

                              <div>
                                <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                                  Restrictions
                                </div>
                                <ul className="mt-1 space-y-0.5 text-xs text-[var(--text-muted)]">
                                  {agent.restrictions.map((res) => (
                                    <li key={res} className="flex items-start gap-1.5">
                                      <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-[var(--semantic-warning)]" />
                                      <span>{res}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>

                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)]">
                              <span className="font-mono-tabular">
                                Min {(agent.minContextTokens / 1000).toFixed(0)}k ctx ·{' '}
                                {agent.compatibleCapabilities.join(', ')}
                                {agent.requiresStandardPrivacy ? ' · Standard Privacy' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => togglePreferredAgent(agent.id)}
                                className={`min-h-[30px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                                  isPreferred
                                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-on)]'
                                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                                }`}
                              >
                                {isPreferred ? 'Preferred' : 'Prefer'}
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : (
                <>
                  {/* Task Plan Generator Form */}
                  <section
                    aria-label="Generate Task Plan"
                    className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
                  >
                    <form onSubmit={(e) => void handleSubmitObjective(e)} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="bloom-task-objective"
                          className="font-display text-sm font-semibold text-[var(--text-primary)]"
                        >
                          Describe your objective
                        </label>
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          {objective.length}/3000 · Max {MAX_STEPS} steps
                        </span>
                      </div>

                      <textarea
                        id="bloom-task-objective"
                        value={objective}
                        onChange={(e) => setObjective(e.target.value)}
                        rows={4}
                        maxLength={3000}
                        placeholder="Example: Plan an offline-first recipe export feature with schema validation, security review, and user documentation."
                        className="min-h-[112px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[16px] sm:text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex min-w-0 flex-col gap-1.5 text-xs text-[var(--text-secondary)]">
                          <span className="font-medium">Project Context (Isolated)</span>
                          <select
                            value={selectedProjectId}
                            onChange={(e) => setSelectedProjectId(e.target.value)}
                            className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          >
                            <option value="">General (No Project)</option>
                            {activeProjects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <div className="flex min-w-0 flex-col justify-end">
                          <button
                            type="button"
                            onClick={() => setIsPrivatePlan((prev) => !prev)}
                            className={`flex min-h-[44px] sm:min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                              isPrivatePlan
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <EyeOff className="h-4 w-4 shrink-0" />
                              <span className="leading-snug">Private Plan (No memory)</span>
                            </span>
                            <span className="font-mono-tabular shrink-0 text-[11px]">
                              {isPrivatePlan ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Optional specialist preference selectors */}
                      {agents.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-medium text-[var(--text-secondary)]">
                            Preferred specialists (optional · auto-selected if empty)
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {agents.map((a) => {
                              const active = preferredAgentIds.includes(a.id);
                              return (
                                <button
                                  key={a.id}
                                  type="button"
                                  onClick={() => togglePreferredAgent(a.id)}
                                  className={`min-h-[40px] sm:min-h-[32px] rounded-xl sm:rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                                    active
                                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent-ink)]'
                                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {a.shortLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {planError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2 rounded-xl border border-[var(--semantic-danger)]/35 bg-[var(--semantic-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--semantic-danger)]"
                        >
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <span className="min-w-0 break-words">{planError}</span>
                        </div>
                      )}

                      <div className="flex flex-col gap-3 border-t border-[var(--border-hairline)]/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-[11.5px] leading-snug text-[var(--text-muted)]">
                          Uses active Auto/Manual free provider routing · Zero paid fallback
                        </span>
                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
                          {isPlanning && (
                            <button
                              type="button"
                              onClick={onCancelPlanning}
                              className="inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-[var(--semantic-warning)]/40 bg-[var(--semantic-warning)]/10 px-4 py-2 text-xs font-medium text-[var(--semantic-warning)] hover:bg-[var(--semantic-warning)]/20"
                            >
                              <Square className="h-3.5 w-3.5 fill-current" />
                              <span>Cancel</span>
                            </button>
                          )}
                          <button
                            type="submit"
                            disabled={isPlanning || emergencyStopActive || objective.trim().length < 5}
                            className="inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isPlanning ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>Generating Plan…</span>
                              </>
                            ) : emergencyStopActive ? (
                              <>
                                <AlertOctagon className="h-3.5 w-3.5" />
                                <span>Blocked (Emergency Stop)</span>
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                <span>Generate Task Plan</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </form>
                  </section>

                  {/* Saved Plans + Active Plan Editor */}
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    {/* Left: Saved Plans List */}
                    <section
                      aria-label="Saved Task Plans"
                      className="min-w-0 space-y-3 lg:col-span-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Saved Plans ({filteredPlans.length})
                        </h2>
                        <select
                          aria-label="Filter plans by project"
                          value={projectFilter}
                          onChange={(e) => setProjectFilter(e.target.value)}
                          className="min-h-[40px] sm:min-h-[32px] max-w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[16px] sm:text-[11px] text-[var(--text-secondary)]"
                        >
                          <option value="all">All</option>
                          <option value="general">General</option>
                          {activeProjects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {filteredPlans.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 p-5 text-center text-xs text-[var(--text-muted)]">
                          No task plans yet. Enter an objective above to generate a structured
                          multi-agent plan.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {filteredPlans.map((plan) => {
                            const selected = activePlan?.id === plan.id;
                            const badge = formatPlanStatus(plan.status);
                            const proj = plan.projectId ? projectMap.get(plan.projectId) : null;
                            return (
                              <button
                                key={plan.id}
                                type="button"
                                onClick={() => {
                                  setActivePlanId(plan.id);
                                  setEditingStepId(null);
                                  setStepDraft(null);
                                  setConfirmDeleteId(null);
                                }}
                                className={`w-full rounded-2xl border p-3 text-left transition-colors ${
                                  selected
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/35'
                                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="line-clamp-2 text-xs font-medium text-[var(--text-primary)]">
                                    {plan.objective}
                                  </p>
                                  <span
                                    className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${badge.tone}`}
                                  >
                                    {badge.label}
                                  </span>
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                                  <span>{plan.steps.length} steps</span>
                                  {proj && (
                                    <span className="inline-flex items-center gap-1 truncate text-[var(--accent-ink)]">
                                      <FolderKanban className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{proj.name}</span>
                                    </span>
                                  )}
                                  {plan.isPrivate && (
                                    <span className="inline-flex items-center gap-1">
                                      <EyeOff className="h-3 w-3" />
                                      <span>Private</span>
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    {/* Right: Active Plan Review & Editor */}
                    <section
                      aria-label="Active Plan Review"
                      className="min-w-0 lg:col-span-8"
                    >
                      {!activePlan ? (
                        <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
                          <Layers className="h-6 w-6 text-[var(--text-muted)]" />
                          <p className="mt-2 text-xs text-[var(--text-secondary)]">
                            Select or generate a task plan to inspect dependencies, reassign
                            specialists, or edit subtasks.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
                          {/* Plan Header — stacked vertically on mobile so actions never squeeze title */}
                          <div className="flex flex-col gap-3.5 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${formatPlanStatus(activePlan.status).tone}`}
                                >
                                  {formatPlanStatus(activePlan.status).label}
                                </span>
                                {activePlan.projectId && projectMap.get(activePlan.projectId) && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                    <FolderKanban className="h-3 w-3 text-[var(--accent)]" />
                                    {projectMap.get(activePlan.projectId)?.name}
                                  </span>
                                )}
                                {activePlan.isPrivate && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                    <EyeOff className="h-3 w-3" />
                                    Private
                                  </span>
                                )}
                              </div>
                              <h3 className="font-display break-words text-base font-semibold text-[var(--text-primary)]">
                                {activePlan.objective}
                              </h3>
                              <p className="break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                                {activePlan.summary}
                              </p>
                              {(activePlan.provider || activePlan.model) && (
                                <p className="font-mono-tabular break-all text-[11px] text-[var(--text-muted)]">
                                  Planned by {activePlan.provider ?? 'gateway'}
                                  {activePlan.model ? ` / ${activePlan.model}` : ''}
                                  {activePlan.latencyMs ? ` · ${activePlan.latencyMs}ms` : ''}
                                </p>
                              )}
                            </div>

                            {/* Server-enforced Plan Lifecycle Actions */}
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {activePlan.status === 'failed' &&
                                (activePlan.retryCount ??
                                  activePlan.executionSummary?.retryCyclesUsed ??
                                  0) <
                                  (activePlan.maxRetries ??
                                    activePlan.executionSummary?.maxRetryCycles ??
                                    2) &&
                                activePlan.stopReason !== 'token_budget_exceeded' &&
                                activePlan.stopReason !== 'retry_limit_reached' && (
                                  <button
                                    type="button"
                                    disabled={Boolean(executingPlanId) || emergencyStopActive}
                                    onClick={() => void onRetryPlan(activePlan)}
                                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    <span>
                                      Retry Failed (
                                      {activePlan.retryCount ??
                                        activePlan.executionSummary?.retryCyclesUsed ??
                                        0}
                                      /
                                      {activePlan.maxRetries ??
                                        activePlan.executionSummary?.maxRetryCycles ??
                                        2}
                                      )
                                    </span>
                                  </button>
                                )}
                              {(activePlan.status === 'ready_for_review' ||
                                activePlan.status === 'failed' ||
                                activePlan.status === 'interrupted') && (
                                <button
                                  type="button"
                                  disabled={
                                    reviewingPlanId === activePlan.id ||
                                    Boolean(executingPlanId) ||
                                    emergencyStopActive
                                  }
                                  onClick={() => void handleApproveReview()}
                                  className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-2 sm:py-1.5 text-xs font-medium disabled:opacity-50 ${
                                    activePlan.status === 'failed'
                                      ? 'border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                                      : 'bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)]'
                                  }`}
                                >
                                  {reviewingPlanId === activePlan.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {activePlan.status === 'interrupted'
                                      ? 'Re-Approve Fresh Run'
                                      : activePlan.status === 'failed'
                                        ? 'Re-Approve All'
                                        : 'Approve for Execution'}
                                  </span>
                                </button>
                              )}
                              {activePlan.status === 'reviewed' && (
                                <button
                                  type="button"
                                  disabled={Boolean(executingPlanId) || emergencyStopActive}
                                  onClick={() => void onExecutePlan(activePlan)}
                                  className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                  <span>Execute Plan</span>
                                </button>
                              )}
                              {activePlan.status === 'paused' && (
                                <button
                                  type="button"
                                  disabled={Boolean(executingPlanId) || emergencyStopActive}
                                  onClick={() => void onResumePlan(activePlan)}
                                  className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                  <span>Resume Execution</span>
                                </button>
                              )}
                              {activePlan.status === 'executing' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={
                                      Boolean(activePlan.pauseRequested) ||
                                      pausingPlanId === activePlan.id
                                    }
                                    onClick={() => void handlePauseActivePlan()}
                                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--semantic-warning)]/45 bg-[var(--semantic-warning)]/10 px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--semantic-warning)] hover:bg-[var(--semantic-warning)]/20 disabled:opacity-55"
                                  >
                                    <Pause className="h-3.5 w-3.5" />
                                    <span>
                                      {activePlan.pauseRequested || pausingPlanId === activePlan.id
                                        ? 'Pausing after step…'
                                        : 'Pause'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cancellingPlanId === activePlan.id}
                                    onClick={() => void handleCancelActivePlan()}
                                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--semantic-danger)]/45 bg-[var(--semantic-danger)]/10 px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--semantic-danger)] hover:bg-[var(--semantic-danger)]/20"
                                  >
                                    <Square className="h-3.5 w-3.5 fill-current" />
                                    <span>Stop Execution</span>
                                  </button>
                                </>
                              )}
                              {activePlan.status !== 'cancelled' &&
                                activePlan.status !== 'completed' &&
                                activePlan.status !== 'executing' && (
                                  <button
                                    type="button"
                                    disabled={cancellingPlanId === activePlan.id}
                                    onClick={() => void handleCancelActivePlan()}
                                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    <span>Cancel Plan</span>
                                  </button>
                                )}
                              {confirmDeleteId === activePlan.id ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onDeletePlan(activePlan.id);
                                      setConfirmDeleteId(null);
                                      setActivePlanId(null);
                                    }}
                                    className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-[var(--semantic-danger)] px-3 py-1.5 text-xs font-medium text-white"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                                  >
                                    Keep
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={activePlan.status === 'executing'}
                                  onClick={() => setConfirmDeleteId(activePlan.id)}
                                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--semantic-danger)]/40 hover:text-[var(--semantic-danger)] disabled:opacity-35"
                                  aria-label="Delete plan"
                                >
                                  <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {(activePlan.status === 'paused' ||
                            activePlan.status === 'interrupted') && (
                            <div className="flex items-start gap-2 rounded-xl border border-[var(--semantic-warning)]/40 bg-[var(--semantic-warning)]/10 px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--semantic-warning)]" />
                              <span className="min-w-0 break-words leading-relaxed">
                                {activePlan.interruptedNotice ||
                                  (activePlan.status === 'paused'
                                    ? 'Paused safely at a step boundary in ephemeral preview memory. Completed steps are preserved.'
                                    : 'Execution was interrupted. Temporary preview storage does not guarantee persistent recovery; completed outputs saved locally are preserved.')}
                              </span>
                            </div>
                          )}

                          {executionError && (
                            <div
                              role="alert"
                              className="flex items-start gap-2 rounded-xl border border-[var(--semantic-danger)]/35 bg-[var(--semantic-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--semantic-danger)]"
                            >
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                              <span className="min-w-0 break-words">{executionError}</span>
                            </div>
                          )}

                          {/* Execution Summary Bar */}
                          {activePlan.executionSummary && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                              <span>
                                Completed {activePlan.executionSummary.completedSteps}/
                                {activePlan.executionSummary.totalSteps}
                              </span>
                              {activePlan.executionSummary.failedSteps > 0 && (
                                <span className="text-[var(--semantic-danger)]">
                                  Failed: {activePlan.executionSummary.failedSteps}
                                </span>
                              )}
                              {activePlan.executionSummary.blockedSteps > 0 && (
                                <span className="text-[var(--semantic-warning)]">
                                  Blocked: {activePlan.executionSummary.blockedSteps}
                                </span>
                              )}
                              <span>Latency: {activePlan.executionSummary.totalLatencyMs}ms</span>
                              <span>
                                Actual tokens:{' '}
                                {activePlan.executionSummary.actualTotalTokens !== undefined
                                  ? `${activePlan.executionSummary.actualTotalTokens} (${activePlan.executionSummary.tokenUsageSource})`
                                  : 'Usage unknown'}
                              </span>
                              {typeof activePlan.executionSummary.reusedSteps === 'number' &&
                                activePlan.executionSummary.reusedSteps > 0 && (
                                  <span className="text-[var(--accent-ink)]">
                                    Reused: {activePlan.executionSummary.reusedSteps}
                                  </span>
                                )}
                              {typeof activePlan.executionSummary.historicalBaselineTokensAvoided ===
                                'number' &&
                                activePlan.executionSummary.historicalBaselineTokensAvoided > 0 && (
                                  <span title="Historical baseline provider tokens avoided via specialist reuse">
                                    Avoided baseline:{' '}
                                    {activePlan.executionSummary.historicalBaselineTokensAvoided} tok
                                  </span>
                                )}
                              <span className="text-[var(--accent-ink)]">Token Engine: Active</span>
                            </div>
                          )}

                          {/* Validation Notes if any */}
                          {activePlan.validationNotes && activePlan.validationNotes.length > 0 && (
                            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                              <span className="font-medium text-[var(--text-primary)]">
                                Validation notes:
                              </span>{' '}
                              {activePlan.validationNotes.join(' · ')}
                            </div>
                          )}

                          {/* Steps List */}
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                Execution Order &amp; Subtasks ({activePlan.steps.length}/{MAX_STEPS})
                              </h4>
                              {isPlanEditable(activePlan) && activePlan.steps.length < MAX_STEPS && (
                                <button
                                  type="button"
                                  onClick={addBlankStep}
                                  className="inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1 rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  <span>Add Step</span>
                                </button>
                              )}
                            </div>

                            <ol className="space-y-3">
                              {activePlan.steps.map((step, index) => {
                                const specialist = agentMap.get(step.agentId);
                                const isEditing = editingStepId === step.id && stepDraft !== null;
                                const isCancelledStep = step.status === 'cancelled';

                                return (
                                  <li
                                    key={step.id}
                                    className={`rounded-xl border p-3.5 sm:p-4 ${
                                      isCancelledStep
                                        ? 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 opacity-65'
                                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                                    }`}
                                  >
                                    {isEditing ? (
                                      <div className="space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-mono-tabular text-xs font-semibold text-[var(--accent-ink)]">
                                            Editing {step.id}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingStepId(null);
                                              setStepDraft(null);
                                              setStepEditError(null);
                                            }}
                                            className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                            aria-label="Cancel step edit"
                                          >
                                            <X className="h-4 w-4" />
                                          </button>
                                        </div>

                                        <input
                                          type="text"
                                          value={stepDraft.title}
                                          onChange={(e) =>
                                            setStepDraft({ ...stepDraft, title: e.target.value })
                                          }
                                          placeholder="Step title"
                                          className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-xs font-medium text-[var(--text-primary)]"
                                        />

                                        <textarea
                                          value={stepDraft.description}
                                          onChange={(e) =>
                                            setStepDraft({
                                              ...stepDraft,
                                              description: e.target.value,
                                            })
                                          }
                                          rows={3}
                                          placeholder="Actionable subtask description"
                                          className="min-h-[84px] w-full resize-y rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)]"
                                        />

                                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                                          <label className="flex flex-col gap-1 text-xs sm:text-[11px] text-[var(--text-secondary)]">
                                            <span>Specialist</span>
                                            <select
                                              value={stepDraft.agentId}
                                              onChange={(e) =>
                                                setStepDraft({
                                                  ...stepDraft,
                                                  agentId: e.target.value as AgentId,
                                                })
                                              }
                                              className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)]"
                                            >
                                              {agents.map((a) => (
                                                <option key={a.id} value={a.id}>
                                                  {a.name}
                                                </option>
                                              ))}
                                            </select>
                                          </label>

                                          <label className="flex flex-col gap-1 text-xs sm:text-[11px] text-[var(--text-secondary)]">
                                            <span>Complexity</span>
                                            <select
                                              value={stepDraft.complexity}
                                              onChange={(e) =>
                                                setStepDraft({
                                                  ...stepDraft,
                                                  complexity: e.target.value as
                                                    | 'low'
                                                    | 'medium'
                                                    | 'high',
                                                })
                                              }
                                              className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)]"
                                            >
                                              <option value="low">Low</option>
                                              <option value="medium">Medium</option>
                                              <option value="high">High</option>
                                            </select>
                                          </label>

                                          <label className="flex flex-col gap-1 text-xs sm:text-[11px] text-[var(--text-secondary)]">
                                            <span>Status</span>
                                            <select
                                              value={stepDraft.status}
                                              onChange={(e) =>
                                                setStepDraft({
                                                  ...stepDraft,
                                                  status: e.target.value as TaskPlanStepStatus,
                                                })
                                              }
                                              className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)]"
                                            >
                                              <option value="planned">Planned</option>
                                              <option value="edited">Edited</option>
                                              <option value="cancelled">Cancelled</option>
                                            </select>
                                          </label>
                                        </div>

                                        <input
                                          type="text"
                                          value={stepDraft.expectedOutput}
                                          onChange={(e) =>
                                            setStepDraft({
                                              ...stepDraft,
                                              expectedOutput: e.target.value,
                                            })
                                          }
                                          placeholder="Expected deliverable output"
                                          className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)]"
                                        />

                                        {/* Dependencies */}
                                        {activePlan.steps.length > 1 && (
                                          <div className="space-y-1.5">
                                            <span className="text-xs sm:text-[11px] text-[var(--text-secondary)]">
                                              Depends on:
                                            </span>
                                            <div className="flex flex-wrap gap-2">
                                              {activePlan.steps
                                                .filter((other) => other.id !== step.id)
                                                .map((other) => {
                                                  const checked = stepDraft.dependsOn.includes(
                                                    other.id,
                                                  );
                                                  return (
                                                    <button
                                                      key={other.id}
                                                      type="button"
                                                      onClick={() =>
                                                        setStepDraft({
                                                          ...stepDraft,
                                                          dependsOn: checked
                                                            ? stepDraft.dependsOn.filter(
                                                                (d) => d !== other.id,
                                                              )
                                                            : [...stepDraft.dependsOn, other.id],
                                                        })
                                                      }
                                                      className={`min-h-[36px] sm:min-h-[28px] rounded-lg border px-2.5 py-1 font-mono-tabular text-xs sm:text-[11px] ${
                                                        checked
                                                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                                                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                                                      }`}
                                                    >
                                                      #{other.order} {other.id}
                                                    </button>
                                                  );
                                                })}
                                            </div>
                                          </div>
                                        )}

                                        {stepEditError && (
                                          <p className="text-xs text-[var(--semantic-danger)]">
                                            {stepEditError}
                                          </p>
                                        )}

                                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingStepId(null);
                                              setStepDraft(null);
                                              setStepEditError(null);
                                            }}
                                            className="min-h-[44px] sm:min-h-[34px] rounded-xl sm:rounded-lg border border-[var(--border-hairline)] px-4 py-1.5 text-xs text-[var(--text-secondary)]"
                                          >
                                            Cancel
                                          </button>
                                          <button
                                            type="button"
                                            onClick={commitEditStep}
                                            className="min-h-[44px] sm:min-h-[34px] rounded-xl sm:rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-on)]"
                                          >
                                            Save Step
                                          </button>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="space-y-2.5">
                                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                          <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span className="font-mono-tabular rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                                                #{step.order}
                                              </span>
                                              <span
                                                className={`break-words text-sm font-medium text-[var(--text-primary)] ${
                                                  isCancelledStep ? 'line-through' : ''
                                                }`}
                                              >
                                                {step.title}
                                              </span>
                                              <span className="rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-ink)]">
                                                {specialist?.shortLabel ?? step.agentId}
                                              </span>
                                              <span className="font-mono-tabular text-[10.5px] uppercase text-[var(--text-muted)]">
                                                {step.complexity}
                                              </span>
                                              {(() => {
                                                const stBadge = formatStepStatusBadge(step.status);
                                                if (!stBadge) return null;
                                                return (
                                                  <span
                                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-tabular text-[10.5px] font-medium ${stBadge.tone}`}
                                                  >
                                                    {step.status === 'running' && (
                                                      <Loader2 className="h-3 w-3 animate-spin" />
                                                    )}
                                                    {step.status === 'completed' && (
                                                      <CheckCircle2 className="h-3 w-3" />
                                                    )}
                                                    {step.status === 'failed' && (
                                                      <XCircle className="h-3 w-3" />
                                                    )}
                                                    <span>{stBadge.label}</span>
                                                  </span>
                                                );
                                              })()}
                                            </div>
                                            {step.description && (
                                              <p className="mt-1.5 break-words text-xs leading-relaxed text-[var(--text-secondary)]">
                                                {step.description}
                                              </p>
                                            )}
                                          </div>

                                          {isPlanEditable(activePlan) && (
                                            <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                                              <button
                                                type="button"
                                                onClick={() => moveStep(index, -1)}
                                                disabled={index === 0}
                                                className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                                                aria-label="Move step up"
                                              >
                                                <ArrowUp className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => moveStep(index, 1)}
                                                disabled={index === activePlan.steps.length - 1}
                                                className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                                                aria-label="Move step down"
                                              >
                                                <ArrowDown className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => startEditStep(step)}
                                                className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                                aria-label="Edit step"
                                              >
                                                <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                              </button>
                                              {activePlan.steps.length > 1 && (
                                                <button
                                                  type="button"
                                                  onClick={() => removeStep(step.id)}
                                                  className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--semantic-danger)]"
                                                  aria-label="Remove step"
                                                >
                                                  <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                                </button>
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-hairline)]/60 pt-2 text-[11px] text-[var(--text-muted)]">
                                          <span>
                                            <strong className="font-medium text-[var(--text-secondary)]">
                                              Output:
                                            </strong>{' '}
                                            {step.expectedOutput}
                                          </span>
                                          {step.dependsOn.length > 0 && (
                                            <span className="inline-flex items-center gap-1 font-mono-tabular">
                                              <GitBranch className="h-3 w-3 text-[var(--accent)]" />
                                              Depends on: {step.dependsOn.join(', ')}
                                            </span>
                                          )}
                                        </div>

                                        {/* M09.3 Genuine Per-Step Execution Output & Telemetry */}
                                        {step.execution && (
                                          <div className="mt-2.5 space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                                              {step.execution.provider && (
                                                <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                                                  <Cpu className="h-3 w-3 text-[var(--accent)]" />
                                                  <span>
                                                    {step.execution.provider}
                                                    {step.execution.model ? ` / ${step.execution.model}` : ''}
                                                  </span>
                                                </span>
                                              )}
                                              {typeof step.execution.latencyMs === 'number' && (
                                                <span className="inline-flex items-center gap-1">
                                                  <Clock className="h-3 w-3" />
                                                  <span>{step.execution.latencyMs}ms</span>
                                                </span>
                                              )}
                                              <span>
                                                {step.execution.reused
                                                  ? typeof step.execution.historicalBaselineTokensAvoided ===
                                                      'number' &&
                                                    step.execution.historicalBaselineKnown
                                                    ? `Reused · avoided ${step.execution.historicalBaselineTokensAvoided} baseline tok`
                                                    : 'Reused · baseline unknown'
                                                  : step.execution.tokenUsage?.source === 'actual' &&
                                                      typeof step.execution.tokenUsage.totalTokens ===
                                                        'number'
                                                    ? `${step.execution.tokenUsage.totalTokens} tokens`
                                                    : step.status === 'running'
                                                      ? 'Streaming…'
                                                      : 'Usage unknown'}
                                              </span>
                                              {step.execution.upstreamStepIds &&
                                                step.execution.upstreamStepIds.length > 0 && (
                                                  <span>
                                                    Inputs: {step.execution.upstreamStepIds.join(', ')}
                                                  </span>
                                                )}
                                              {step.execution.reused &&
                                                onRefreshSpecialistStep &&
                                                activePlan.status !== 'executing' &&
                                                activePlan.status !== 'cancelled' && (
                                                  <button
                                                    type="button"
                                                    disabled={
                                                      refreshingStepId === step.id ||
                                                      executingPlanId !== null
                                                    }
                                                    onClick={async () => {
                                                      setRefreshingStepId(step.id);
                                                      try {
                                                        const revised =
                                                          await onRefreshSpecialistStep(
                                                            activePlan.id,
                                                            step.id,
                                                          );
                                                        if (revised) {
                                                          setActivePlanId(revised.id);
                                                          setEditingStepId(null);
                                                          setStepDraft(null);
                                                        }
                                                      } finally {
                                                        setRefreshingStepId(null);
                                                      }
                                                    }}
                                                    title="Invalidate this reused step and downstream dependents into a new reviewable plan revision"
                                                    className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-[var(--accent-ink)] hover:underline disabled:opacity-50"
                                                  >
                                                    <RotateCcw className="h-3 w-3" />
                                                    <span>
                                                      {refreshingStepId === step.id
                                                        ? 'Creating revision…'
                                                        : 'Refresh step'}
                                                    </span>
                                                  </button>
                                                )}
                                            </div>

                                            {step.execution.output && (
                                              <div className="min-w-0 text-xs leading-relaxed text-[var(--text-primary)]">
                                                <MarkdownRenderer content={step.execution.output} />
                                              </div>
                                            )}

                                            {step.execution.outputTruncated && (
                                              <p className="font-mono-tabular text-[10.5px] text-[var(--semantic-warning)]">
                                                Output reached M09.3 bounded step character cap and was safely truncated.
                                              </p>
                                            )}

                                            {step.execution.errorMessage && (
                                              <div className="flex items-start gap-1.5 rounded-lg border border-[var(--semantic-danger)]/30 bg-[var(--semantic-danger)]/10 px-2.5 py-2 text-xs text-[var(--semantic-danger)]">
                                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                                <span className="min-w-0 break-words">
                                                  {step.execution.errorCode ? `[${step.execution.errorCode}] ` : ''}
                                                  {step.execution.errorMessage}
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </li>
                                );
                              })}
                            </ol>
                          </div>

                          {/* Honest M09.3–M09.5 lifecycle footer */}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 px-3.5 py-2.5 text-[11.5px] text-[var(--text-secondary)]">
                            <span>
                              {activePlan.status === 'cancelled'
                                ? 'Cancelled plans are terminal and cannot be resumed, retried, or restarted.'
                                : activePlan.status === 'completed'
                                  ? 'Completed plans are locked against duplicate execution.'
                                  : activePlan.status === 'paused'
                                    ? 'Paused safely at a step boundary in ephemeral preview memory. Resume to continue without repeating completed steps.'
                                    : activePlan.status === 'interrupted'
                                      ? 'Interrupted run detected. Preview storage is ephemeral; re-approve to run fresh or cancel.'
                                      : activePlan.status === 'reviewed'
                                        ? 'Plan approved server-side. Click Execute Plan for bounded sequential specialist runs.'
                                        : activePlan.status === 'executing'
                                          ? activePlan.pauseRequested
                                            ? 'Pause requested: completing current step safely before pausing.'
                                            : 'Executing approved steps sequentially via verified free providers.'
                                          : 'Edit steps if needed, then Approve for Execution before running specialists.'}
                            </span>
                            <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                              Mode: bounded_delegated · Token Engine: ON
                            </span>
                          </div>
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
