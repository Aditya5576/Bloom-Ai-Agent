import type {
  AgentActivityEventEntry,
  AgentActivityParticipantSnapshot,
  AgentActivityPlanRunSnapshot,
  AgentActivityRunStatus,
  AgentActivitySnapshot,
  AgentActivityStepSnapshot,
  AgentDefinition,
  AgentId,
  AIProviderId,
  DynamicNotchActivityFeed,
  ProjectWorkspace,
  TaskExecutionStreamEvent,
  TaskPlan,
  TaskPlanStep,
} from '../../types/bloom';

export const MAX_ACTIVITY_EVENTS = 80;

function safeParseMs(iso?: string): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapPlanStatusToRunStatus(plan: TaskPlan, executingPlanId: string | null): AgentActivityRunStatus {
  if (plan.id === executingPlanId || plan.status === 'executing') return 'running';
  if (plan.status === 'paused') return 'paused';
  if (plan.status === 'interrupted') return 'interrupted';
  if (plan.status === 'completed') return 'completed';
  if (plan.status === 'failed') return 'failed';
  if (plan.status === 'cancelled') return 'cancelled';
  return 'idle';
}

function hasExecutionActivity(plan: TaskPlan, executingPlanId: string | null): boolean {
  if (plan.id === executingPlanId) return true;
  if (
    plan.status === 'executing' ||
    plan.status === 'paused' ||
    plan.status === 'interrupted' ||
    plan.status === 'completed' ||
    plan.status === 'failed' ||
    plan.status === 'cancelled'
  ) {
    return true;
  }
  if (plan.executionSummary) return true;
  return plan.steps.some(
    (s) =>
      Boolean(s.execution) ||
      s.status === 'running' ||
      s.status === 'completed' ||
      s.status === 'failed' ||
      s.status === 'blocked' ||
      s.status === 'pending',
  );
}

/**
 * Pure event-driven reducer that records real M09.3 SSE lifecycle transitions
 * into a bounded activity feed without polling or synthetic events.
 * Skips `step_delta` chunks (those stream directly into step output) to keep the log crisp.
 */
export function appendAgentActivityEvent(
  prevEvents: AgentActivityEventEntry[],
  plan: Pick<TaskPlan, 'id' | 'projectId' | 'isPrivate' | 'steps'>,
  event: TaskExecutionStreamEvent,
  agents: AgentDefinition[],
  nowIso = new Date().toISOString(),
  maxEvents = MAX_ACTIVITY_EVENTS,
): AgentActivityEventEntry[] {
  if (event.type === 'step_delta') return prevEvents;

  const agentById = new Map<AgentId, AgentDefinition>();
  for (const a of agents) agentById.set(a.id, a);

  const stepById = new Map<string, TaskPlanStep>();
  for (const s of plan.steps) stepById.set(s.id, s);

  const id = `${event.planId}:${event.type}:${'stepId' in event ? event.stepId : 'plan'}:${nowIso}:${prevEvents.length}`;

  let entry: AgentActivityEventEntry;

  switch (event.type) {
    case 'execution_started': {
      const modeVerb =
        event.mode === 'resume'
          ? 'Resumed execution'
          : event.mode === 'retry'
            ? `Started bounded retry #${event.retryCycle ?? 1}`
            : 'Started execution';
      const preservedSuffix =
        event.preservedCompletedStepIds && event.preservedCompletedStepIds.length > 0
          ? `, preserving ${event.preservedCompletedStepIds.length} completed`
          : '';
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.startedAt || nowIso,
        eventType: 'execution_started',
        summary: `${modeVerb} (${event.orderedStepIds.length} queued ${
          event.orderedStepIds.length === 1 ? 'step' : 'steps'
        }${preservedSuffix}).`,
      };
      break;
    }
    case 'pause_requested': {
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.requestedAt || nowIso,
        eventType: 'pause_requested',
        summary: event.message || 'Pause requested at next safe step boundary.',
      };
      break;
    }
    case 'execution_paused': {
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.pausedAt || nowIso,
        eventType: 'execution_paused',
        summary:
          event.message ||
          `Paused safely (${event.completedStepIds.length} completed, ${event.remainingStepIds.length} remaining).`,
      };
      break;
    }
    case 'step_retrying': {
      const step = stepById.get(event.stepId);
      const agent = agentById.get(event.agentId);
      const agentName = agent?.name ?? event.agentId;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.startedAt || nowIso,
        eventType: 'step_retrying',
        stepId: event.stepId,
        agentId: event.agentId,
        agentName,
        summary: `${agentName} retrying ${stepLabel} (attempt ${event.attempt}/${event.maxAttempts}).`,
      };
      break;
    }
    case 'step_started': {
      const step = stepById.get(event.stepId);
      const agent = agentById.get(event.agentId);
      const agentName = agent?.name ?? event.agentId;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.startedAt || nowIso,
        eventType: 'step_started',
        stepId: event.stepId,
        agentId: event.agentId,
        agentName,
        summary: `${agentName} started ${stepLabel}${
          event.upstreamStepIds.length > 0 ? ` (inputs: ${event.upstreamStepIds.join(', ')})` : ''
        }.`,
      };
      break;
    }
    case 'step_completed': {
      const step = stepById.get(event.stepId);
      const agentId = step?.agentId;
      const agentName = agentId ? agentById.get(agentId)?.name ?? agentId : undefined;
      const actualTokens =
        !event.result.reused &&
        event.result.tokenUsage?.source === 'actual' &&
        typeof event.result.tokenUsage.totalTokens === 'number'
          ? event.result.tokenUsage.totalTokens
          : undefined;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.result.completedAt || nowIso,
        eventType: 'step_completed',
        stepId: event.stepId,
        agentId,
        agentName,
        provider: event.result.provider,
        model: event.result.model,
        reused: Boolean(event.result.reused),
        latencyMs: event.result.latencyMs,
        actualTokens,
        tokenUsageSource: actualTokens !== undefined ? 'actual' : 'unknown',
        historicalBaselineTokensAvoided: event.result.historicalBaselineKnown
          ? event.result.historicalBaselineTokensAvoided
          : undefined,
        summary: event.result.reused
          ? `${agentName ?? 'Specialist'} reused verified result for ${stepLabel}.`
          : `${agentName ?? 'Specialist'} completed ${stepLabel}.`,
      };
      break;
    }
    case 'step_failed': {
      const step = stepById.get(event.stepId);
      const agentId = step?.agentId;
      const agentName = agentId ? agentById.get(agentId)?.name ?? agentId : undefined;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.result.completedAt || nowIso,
        eventType: 'step_failed',
        stepId: event.stepId,
        agentId,
        agentName,
        provider: event.result.provider,
        model: event.result.model,
        latencyMs: event.result.latencyMs,
        errorCode: event.result.errorCode,
        summary: `${agentName ?? 'Specialist'} failed on ${stepLabel}: ${
          event.result.errorMessage || 'Provider error'
        }`,
      };
      break;
    }
    case 'step_blocked': {
      const step = stepById.get(event.stepId);
      const agentId = step?.agentId;
      const agentName = agentId ? agentById.get(agentId)?.name ?? agentId : undefined;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: nowIso,
        eventType: 'step_blocked',
        stepId: event.stepId,
        agentId,
        agentName,
        errorCode: 'DEPENDENCY_BLOCKED',
        summary: `${stepLabel} blocked: ${event.reason}`,
      };
      break;
    }
    case 'step_cancelled': {
      const step = stepById.get(event.stepId);
      const agentId = step?.agentId;
      const agentName = agentId ? agentById.get(agentId)?.name ?? agentId : undefined;
      const stepLabel = plan.isPrivate
        ? `Step ${step?.order ?? event.stepId}`
        : step?.title || event.stepId;
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: nowIso,
        eventType: 'step_cancelled',
        stepId: event.stepId,
        agentId,
        agentName,
        errorCode: 'CANCELLED',
        summary: `${stepLabel} cancelled: ${event.reason}`,
      };
      break;
    }
    case 'execution_interrupted': {
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.interruptedAt || nowIso,
        eventType: 'execution_interrupted',
        errorCode: event.reason.toUpperCase(),
        summary:
          event.message ||
          `Execution interrupted (${event.reason.replace(/_/g, ' ')}).`,
      };
      break;
    }
    case 'execution_finished': {
      entry = {
        id,
        planId: event.planId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        timestamp: event.summary.completedAt || nowIso,
        eventType: 'execution_finished',
        latencyMs: event.summary.totalLatencyMs,
        actualTokens: event.summary.actualTotalTokens,
        tokenUsageSource:
          event.summary.actualTotalTokens !== undefined ? 'actual' : 'unknown',
        historicalBaselineTokensAvoided: event.summary.historicalBaselineTokensAvoided,
        summary:
          event.message ||
          `Execution ${event.status} (${event.summary.completedSteps}/${event.summary.totalSteps} completed).`,
      };
      break;
    }
  }

  return [entry, ...prevEvents].slice(0, maxEvents);
}

function buildPlanRunSnapshot(params: {
  plan: TaskPlan;
  executingPlanId: string | null;
  startedAtOverride?: string;
  agentById: Map<AgentId, AgentDefinition>;
  projectById: Map<string, ProjectWorkspace>;
  nowMs: number;
}): AgentActivityPlanRunSnapshot {
  const { plan, executingPlanId, startedAtOverride, agentById, projectById, nowMs } = params;
  const runStatus = mapPlanStatusToRunStatus(plan, executingPlanId);
  const projectName = plan.projectId ? projectById.get(plan.projectId)?.name ?? null : null;

  const steps: AgentActivityStepSnapshot[] = plan.steps.map((step) => {
    const exec = step.execution;
    const agent = agentById.get(step.agentId);
    const reused = Boolean(exec?.reused);
    const hasActual =
      !reused &&
      exec?.tokenUsage?.source === 'actual' &&
      typeof exec.tokenUsage.totalTokens === 'number';
    const actualTokens = hasActual ? exec?.tokenUsage?.totalTokens : undefined;

    let elapsedMs = exec?.latencyMs;
    if (step.status === 'running' && exec?.startedAt) {
      const startMs = safeParseMs(exec.startedAt);
      if (startMs !== null) {
        elapsedMs = Math.max(0, nowMs - startMs);
      }
    }

    return {
      stepId: step.id,
      order: step.order,
      title: step.title,
      agentId: step.agentId,
      agentName: agent?.name ?? step.agentId,
      status: step.status,
      dependsOn: step.dependsOn,
      upstreamStepIds: exec?.upstreamStepIds ?? step.dependsOn,
      provider: exec?.provider,
      model: exec?.model,
      reused,
      attempt: exec?.attempt,
      retryCount: step.retryCount,
      latencyMs: exec?.latencyMs,
      elapsedMs,
      startedAt: exec?.startedAt,
      completedAt: exec?.completedAt,
      actualTokens,
      tokenUsageSource: reused ? 'reused' : hasActual ? 'actual' : 'unknown',
      historicalBaselineTokensAvoided: exec?.historicalBaselineKnown
        ? exec.historicalBaselineTokensAvoided
        : undefined,
      historicalBaselineKnown: exec?.historicalBaselineKnown,
      estimatedContextCharsTrimmed: exec?.estimatedContextCharsTrimmed,
      output: exec?.output,
      outputTruncated: exec?.outputTruncated,
      errorCode: exec?.errorCode,
      errorMessage: exec?.errorMessage,
    };
  });

  const nonPreCancelled = steps.filter((s) => !(s.status === 'cancelled' && !s.startedAt && !s.errorMessage));
  const totalActiveSteps =
    plan.executionSummary?.totalSteps ?? (nonPreCancelled.length > 0 ? nonPreCancelled.length : steps.length);

  const completedSteps = steps.filter((s) => s.status === 'completed').length;
  const runningSteps = steps.filter((s) => s.status === 'running').length;
  const pendingSteps = steps.filter(
    (s) => s.status === 'pending' || s.status === 'planned' || s.status === 'edited',
  ).length;
  const failedSteps = steps.filter((s) => s.status === 'failed').length;
  const blockedSteps = steps.filter((s) => s.status === 'blocked').length;
  const cancelledSteps = steps.filter((s) => s.status === 'cancelled').length;
  const reusedSteps = steps.filter((s) => s.status === 'completed' && s.reused).length;

  // Strictly real progress based only on completed steps — never fabricated!
  const progressPercent =
    totalActiveSteps > 0 ? Math.min(100, Math.round((completedSteps / totalActiveSteps) * 100)) : 0;

  const activeStep = steps.find((s) => s.status === 'running');

  // Compute honest actual tokens (live steps only; reused steps tracked separately)
  const liveCompletedOrFailed = steps.filter(
    (s) => !s.reused && (s.status === 'completed' || s.status === 'failed'),
  );
  let liveActualSum = 0;
  let actualCount = 0;
  let unknownCount = 0;
  for (const s of liveCompletedOrFailed) {
    if (s.tokenUsageSource === 'actual' && typeof s.actualTokens === 'number') {
      liveActualSum += s.actualTokens;
      actualCount += 1;
    } else {
      unknownCount += 1;
    }
  }

  let actualTotalTokens: number | undefined;
  let tokenUsageSource: 'actual' | 'partial' | 'unknown';
  if (plan.executionSummary) {
    actualTotalTokens = plan.executionSummary.actualTotalTokens;
    tokenUsageSource = plan.executionSummary.tokenUsageSource;
  } else if (actualCount > 0) {
    actualTotalTokens = liveActualSum;
    tokenUsageSource = unknownCount > 0 ? 'partial' : 'actual';
  } else {
    actualTotalTokens = undefined;
    tokenUsageSource = 'unknown';
  }

  const historicalBaselineTokensAvoided =
    plan.executionSummary?.historicalBaselineTokensAvoided ??
    steps.reduce(
      (sum, s) =>
        sum + (s.reused && s.historicalBaselineKnown ? s.historicalBaselineTokensAvoided ?? 0 : 0),
      0,
    );

  const estimatedContextCharsTrimmed =
    plan.executionSummary?.estimatedContextCharsTrimmed ??
    steps.reduce((sum, s) => sum + (s.estimatedContextCharsTrimmed ?? 0), 0);

  // Elapsed time: authoritative summary latency when finished, live clock delta ONLY while running
  const earliestStepStart = steps
    .map((s) => s.startedAt)
    .filter((v): v is string => Boolean(v))
    .sort()[0];
  const startedAt = plan.executionSummary?.startedAt ?? startedAtOverride ?? earliestStepStart;
  const completedAt = plan.executionSummary?.completedAt;

  let elapsedMs: number | null = null;
  if (typeof plan.executionSummary?.totalLatencyMs === 'number') {
    elapsedMs = plan.executionSummary.totalLatencyMs;
  } else if (runStatus === 'running' && startedAt) {
    const startMs = safeParseMs(startedAt);
    if (startMs !== null) {
      elapsedMs = Math.max(0, nowMs - startMs);
    }
  } else {
    const summedLatency = steps.reduce((sum, s) => sum + (s.latencyMs ?? 0), 0);
    elapsedMs = summedLatency > 0 ? summedLatency : null;
  }

  // Distinct providers used across steps
  const providerSeen = new Set<string>();
  const providersUsed: Array<{ provider: AIProviderId; model?: string }> = [];
  for (const s of steps) {
    if (!s.provider) continue;
    const key = `${s.provider}::${s.model ?? ''}`;
    if (providerSeen.has(key)) continue;
    providerSeen.add(key);
    providersUsed.push({ provider: s.provider, model: s.model });
  }

  // Per-specialist participant breakdown
  const participantMap = new Map<AgentId, AgentActivityParticipantSnapshot>();
  for (const s of steps) {
    let p = participantMap.get(s.agentId);
    if (!p) {
      const def = agentById.get(s.agentId);
      p = {
        agentId: s.agentId,
        agentName: def?.name ?? s.agentId,
        roleTitle: def?.role ?? 'Specialist',
        state: 'queued',
        completedSteps: 0,
        reusedSteps: 0,
        failedSteps: 0,
        totalAssignedSteps: 0,
        actualTotalTokens: undefined,
        hasUnknownUsage: false,
        providersUsed: [],
      };
      participantMap.set(s.agentId, p);
    }
    p.totalAssignedSteps += 1;
    if (s.status === 'running') {
      p.state = 'running';
      p.currentStepId = s.stepId;
      p.currentStepTitle = s.title;
    } else if (s.status === 'completed') {
      p.completedSteps += 1;
      if (s.reused) p.reusedSteps += 1;
    } else if (s.status === 'failed') {
      p.failedSteps += 1;
    }
    if (s.tokenUsageSource === 'actual' && typeof s.actualTokens === 'number') {
      p.actualTotalTokens = (p.actualTotalTokens ?? 0) + s.actualTokens;
    } else if (!s.reused && (s.status === 'completed' || s.status === 'failed')) {
      p.hasUnknownUsage = true;
    }
    if (s.provider && !p.providersUsed.includes(s.provider)) {
      p.providersUsed.push(s.provider);
    }
  }

  // Resolve participant aggregate states deterministically
  for (const p of participantMap.values()) {
    if (p.state === 'running') continue;
    const agentSteps = steps.filter((s) => s.agentId === p.agentId);
    if (agentSteps.some((s) => s.status === 'failed')) {
      p.state = 'failed';
    } else if (agentSteps.length > 0 && agentSteps.every((s) => s.status === 'completed')) {
      p.state = 'completed';
    } else if (runStatus === 'paused' && agentSteps.some((s) => s.status === 'pending')) {
      p.state = 'paused';
    } else if (runStatus === 'interrupted' && agentSteps.some((s) => s.status !== 'completed')) {
      p.state = 'interrupted';
    } else if (agentSteps.some((s) => s.status === 'blocked')) {
      p.state = 'blocked';
    } else if (agentSteps.every((s) => s.status === 'cancelled')) {
      p.state = 'cancelled';
    } else {
      p.state = 'queued';
    }
  }

  const retryCyclesUsed = plan.executionSummary?.retryCyclesUsed ?? plan.retryCount ?? 0;
  const maxRetryCycles = plan.executionSummary?.maxRetryCycles ?? plan.maxRetries ?? 2;
  const stopReason = plan.executionSummary?.stopReason ?? plan.stopReason;
  const interruptedNotice = plan.interruptedNotice ?? plan.executionSummary?.recoveryNotice;

  const canPause = runStatus === 'running' && !plan.pauseRequested;
  const canResume = runStatus === 'paused' && executingPlanId === null;
  const canRetry =
    runStatus === 'failed' &&
    executingPlanId === null &&
    retryCyclesUsed < maxRetryCycles &&
    stopReason !== 'token_budget_exceeded' &&
    stopReason !== 'retry_limit_reached' &&
    completedSteps < totalActiveSteps;
  const canCancel =
    runStatus === 'running' ||
    runStatus === 'paused' ||
    runStatus === 'failed' ||
    runStatus === 'interrupted';

  return {
    planId: plan.id,
    objective: plan.objective,
    summary: plan.summary,
    projectId: plan.projectId,
    projectName,
    isPrivate: plan.isPrivate,
    planStatus: plan.status,
    runStatus,
    pauseRequested: Boolean(plan.pauseRequested),
    stopReason,
    interruptedNotice,
    retryCyclesUsed,
    maxRetryCycles,
    tokenBudgetLimit: plan.executionSummary?.tokenBudgetLimit,
    canPause,
    canResume,
    canRetry,
    canCancel,
    revisionNumber: plan.revisionNumber,
    parentPlanId: plan.parentPlanId,
    activeAgentId: activeStep?.agentId,
    activeAgentName: activeStep?.agentName,
    activeStepId: activeStep?.stepId,
    activeStepTitle: activeStep?.title,
    completedSteps,
    runningSteps,
    pendingSteps,
    failedSteps,
    blockedSteps,
    cancelledSteps,
    reusedSteps,
    totalActiveSteps,
    progressPercent,
    startedAt,
    completedAt,
    elapsedMs,
    actualTotalTokens,
    tokenUsageSource,
    historicalBaselineTokensAvoided,
    estimatedContextCharsTrimmed,
    providersUsed,
    participants: Array.from(participantMap.values()),
    steps,
    updatedAt: plan.updatedAt,
  };
}

/**
 * Reusable selector producing a privacy-safe Dynamic Notch activity payload.
 * Private plans mask objective and step titles so compact/overlay surfaces never leak private text.
 */
export function selectDynamicNotchActivityFeed(
  runs: AgentActivityPlanRunSnapshot[],
  isUnlocked: boolean,
): DynamicNotchActivityFeed {
  if (!isUnlocked || runs.length === 0) {
    return {
      state: 'idle',
      activePlanId: null,
      projectId: null,
      isPrivate: false,
      headline: 'No active agent run',
      detail: 'Idle',
      completedSteps: 0,
      totalSteps: 0,
      reusedSteps: 0,
      progressPercent: 0,
      elapsedMs: null,
      tokenUsageSource: 'unknown',
      updatedAt: null,
    };
  }

  const featured =
    runs.find((r) => r.runStatus === 'running') ??
    runs.find((r) => r.runStatus === 'paused') ??
    runs[0];

  const primaryProvider = featured.providersUsed[featured.providersUsed.length - 1];
  const failedStep = featured.steps.find((s) => s.status === 'failed');

  const headline = featured.isPrivate
    ? featured.runStatus === 'running'
      ? featured.pauseRequested
        ? 'Private plan pausing'
        : 'Private plan running'
      : `Private plan ${featured.runStatus}`
    : featured.runStatus === 'running' && featured.activeStepTitle
      ? featured.activeStepTitle
      : featured.objective;

  const detail =
    featured.runStatus === 'running'
      ? `${featured.activeAgentName ?? 'Specialist'} · ${featured.completedSteps}/${featured.totalActiveSteps} steps${
          featured.pauseRequested ? ' · pausing' : ''
        }`
      : featured.runStatus === 'paused'
        ? `Paused · ${featured.completedSteps}/${featured.totalActiveSteps} steps preserved`
        : featured.runStatus === 'interrupted'
          ? `Interrupted · ${featured.completedSteps}/${featured.totalActiveSteps} completed`
          : `${featured.completedSteps}/${featured.totalActiveSteps} steps${
              featured.reusedSteps > 0 ? ` · ${featured.reusedSteps} reused` : ''
            }`;

  return {
    state: featured.runStatus,
    activePlanId: featured.planId,
    projectId: featured.projectId,
    isPrivate: featured.isPrivate,
    activeAgentId: featured.activeAgentId,
    activeAgentName: featured.activeAgentName,
    headline,
    detail,
    completedSteps: featured.completedSteps,
    totalSteps: featured.totalActiveSteps,
    reusedSteps: featured.reusedSteps,
    progressPercent: featured.progressPercent,
    elapsedMs: featured.elapsedMs,
    actualTotalTokens: featured.actualTotalTokens,
    tokenUsageSource: featured.tokenUsageSource,
    provider: primaryProvider?.provider,
    model: primaryProvider?.model,
    errorSummary: failedStep
      ? featured.isPrivate
        ? failedStep.errorCode || 'Step failed'
        : failedStep.errorMessage || failedStep.errorCode || 'Step failed'
      : featured.runStatus === 'interrupted'
        ? featured.stopReason || 'interrupted'
        : undefined,
    updatedAt: featured.updatedAt,
  };
}

/**
 * Pure, event-driven selector computing the full M09.4 Live Agent Activity Dashboard snapshot.
 * Enforces owner lock gating, project isolation, private-plan protections, and honest telemetry.
 */
export function buildAgentActivitySnapshot(params: {
  isUnlocked: boolean;
  plans: TaskPlan[];
  agents: AgentDefinition[];
  projects: ProjectWorkspace[];
  executingPlanId: string | null;
  executionStartedAtByPlan?: Record<string, string>;
  events: AgentActivityEventEntry[];
  projectFilter?: string;
  nowMs?: number;
}): AgentActivitySnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const projectFilter = params.projectFilter ?? 'all';

  if (!params.isUnlocked) {
    return {
      isUnlocked: false,
      activeRun: null,
      runs: [],
      activeAgents: [],
      events: [],
      totals: {
        trackedRuns: 0,
        runningRuns: 0,
        pausedRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        cancelledRuns: 0,
        interruptedRuns: 0,
        completedSteps: 0,
        reusedSteps: 0,
        failedSteps: 0,
        actualTotalTokens: undefined,
        hasUnknownUsage: false,
        historicalBaselineTokensAvoided: 0,
      },
      notchFeed: selectDynamicNotchActivityFeed([], false),
    };
  }

  const agentById = new Map<AgentId, AgentDefinition>();
  for (const a of params.agents) agentById.set(a.id, a);

  const projectById = new Map<string, ProjectWorkspace>();
  for (const p of params.projects) projectById.set(p.id, p);

  const scopedPlans = params.plans.filter((p) => {
    if (!hasExecutionActivity(p, params.executingPlanId)) return false;
    if (projectFilter === 'all') return true;
    if (projectFilter === 'general') return !p.projectId;
    return p.projectId === projectFilter;
  });

  const runs = scopedPlans
    .map((plan) =>
      buildPlanRunSnapshot({
        plan,
        executingPlanId: params.executingPlanId,
        startedAtOverride: params.executionStartedAtByPlan?.[plan.id],
        agentById,
        projectById,
        nowMs,
      }),
    )
    .sort((a, b) => {
      const rank = (s: AgentActivityRunStatus) =>
        s === 'running' ? 0 : s === 'paused' ? 1 : 2;
      const diff = rank(a.runStatus) - rank(b.runStatus);
      if (diff !== 0) return diff;
      return (safeParseMs(b.updatedAt) ?? 0) - (safeParseMs(a.updatedAt) ?? 0);
    });

  const scopedPlanIds = new Set(runs.map((r) => r.planId));
  const scopedEvents = params.events.filter((ev) => {
    if (projectFilter === 'all') return true;
    if (projectFilter === 'general') return !ev.projectId;
    return ev.projectId === projectFilter || scopedPlanIds.has(ev.planId);
  });

  const activeRun = runs.find((r) => r.runStatus === 'running') ?? null;
  const activeAgents = activeRun
    ? activeRun.participants.filter((p) => p.state === 'running')
    : [];

  let actualSum = 0;
  let hasAnyActual = false;
  let hasUnknownUsage = false;
  let historicalBaselineTokensAvoided = 0;
  let completedSteps = 0;
  let reusedSteps = 0;
  let failedSteps = 0;

  for (const r of runs) {
    completedSteps += r.completedSteps;
    reusedSteps += r.reusedSteps;
    failedSteps += r.failedSteps;
    historicalBaselineTokensAvoided += r.historicalBaselineTokensAvoided;
    if (typeof r.actualTotalTokens === 'number') {
      actualSum += r.actualTotalTokens;
      hasAnyActual = true;
    }
    if (r.tokenUsageSource === 'unknown' || r.tokenUsageSource === 'partial') {
      if (r.completedSteps - r.reusedSteps + r.failedSteps > 0) {
        hasUnknownUsage = true;
      }
    }
  }

  return {
    isUnlocked: true,
    activeRun,
    runs,
    activeAgents,
    events: scopedEvents,
    totals: {
      trackedRuns: runs.length,
      runningRuns: runs.filter((r) => r.runStatus === 'running').length,
      pausedRuns: runs.filter((r) => r.runStatus === 'paused').length,
      completedRuns: runs.filter((r) => r.runStatus === 'completed').length,
      failedRuns: runs.filter((r) => r.runStatus === 'failed').length,
      cancelledRuns: runs.filter((r) => r.runStatus === 'cancelled').length,
      interruptedRuns: runs.filter((r) => r.runStatus === 'interrupted').length,
      completedSteps,
      reusedSteps,
      failedSteps,
      actualTotalTokens: hasAnyActual ? actualSum : undefined,
      hasUnknownUsage,
      historicalBaselineTokensAvoided,
    },
    notchFeed: selectDynamicNotchActivityFeed(runs, true),
  };
}

export function formatElapsedDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1_000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.floor(totalSec % 60);
  return `${mins}m ${String(remSec).padStart(2, '0')}s`;
}
