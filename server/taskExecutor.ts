import crypto from 'node:crypto';
import type {
  AgentId,
  AgentPlanExecuteRequest,
  AgentPlanPauseResponse,
  AgentPlanRetryRequest,
  AgentPlanReviewRequest,
  AgentPlanRuntimeState,
  AIProviderId,
  AIStreamEvent,
  MemoryContextSlice,
  TaskExecutionStreamEvent,
  TaskPlan,
  TaskPlanExecutionSummary,
  TaskPlanStatus,
  TaskPlanStep,
  TaskPlanStopReason,
  TaskStepExecutionResult,
  TokenUsage,
} from '../src/types/bloom.js';
import { AGENT_REGISTRY, isValidAgentId } from './agentRegistry.js';
import { AIGateway, GatewayError, classifyRequestPrivacy } from './aiGateway.js';
import { hasDependencyCycle, MAX_PLAN_STEPS } from './taskOrchestrator.js';
import {
  BloomTokenEngine,
  tokenEngine as defaultTokenEngine,
} from './tokenEngine.js';

/**
 * M09.3 & M09.5 — Bounded Delegated Specialist Execution Engine & Safe Execution Controls
 *
 * Security & Correctness Invariants:
 * 1. Authoritative server-side plan state machine scoped by ownerId + planId:
 *    - ready_for_review -> reviewed | cancelled
 *    - reviewed -> executing | cancelled
 *    - executing -> paused (at safe step boundary) | completed | failed | cancelled | interrupted
 *    - paused -> executing (via resume, preserving completed steps) | cancelled
 *    - failed -> executing (via bounded retry, preserving completed steps) | reviewed | cancelled
 *    - interrupted -> reviewed (explicit re-review) | cancelled (never pretends durable recovery)
 *    - cancelled -> TERMINAL (prevents unauthorized restart of cancelled plans)
 *    - completed -> TERMINAL (prevents duplicate execution; refresh via revision only)
 * 2. Sequential dependency-ordered execution (Kahn topological sort, bounded <= 8 steps).
 * 3. Always-active Token Optimization Engine (no OFF toggle) + cumulative plan token & call budgets.
 * 4. Strict deadlines, output caps, quota-exhaustion safe stop (zero paid fallback), idempotency keys,
 *    owner session/lock enforcement, private-plan memory stripping, and project isolation.
 * 5. Strictly non-privileged: zero shell, filesystem, browser, external tools, or background actions.
 */

export const MAX_EXECUTABLE_STEPS = MAX_PLAN_STEPS;
export const STEP_TIMEOUT_MS = 25_000;
export const TOTAL_EXECUTION_DEADLINE_MS = 120_000;
export const MAX_STEP_OUTPUT_CHARS = 3_500;
export const MAX_UPSTREAM_CHARS_PER_DEP = 900;
export const MAX_TOTAL_UPSTREAM_CHARS = 2_200;
export const MAX_EXEC_PROJECT_INSTRUCTIONS_CHARS = 800;
export const MAX_EXEC_MEMORY_SLICES = 4;
export const MAX_EXEC_MEMORY_SLICE_CHARS = 180;
export const MAX_RETRIES_PER_STEP = 2;
export const MAX_PLAN_RETRY_CYCLES = 2;
export const MAX_PLAN_TOKEN_BUDGET = 24_000;
export const MAX_PLAN_LIVE_STEP_CALLS = 16;
const MAX_TRACKED_PLANS = 200;
const MAX_IDEMPOTENCY_KEYS_PER_PLAN = 32;
const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9_.:-]{8,80}$/;

const QUOTA_STOP_ERROR_CODES = new Set<string>([
  'QUOTA_EXHAUSTED',
  'CREDITS_EXHAUSTED',
  'RATE_LIMITED',
  'PROVIDER_QUOTA_EXCEEDED',
  'ALL_PROVIDERS_QUOTA_EXHAUSTED',
  'FREE_TIER_EXHAUSTED',
  'PAID_FALLBACK_BLOCKED',
]);

export function isQuotaStopErrorCode(code?: string): boolean {
  if (!code) return false;
  return QUOTA_STOP_ERROR_CODES.has(code.toUpperCase());
}

export interface ServerPlanRecord {
  planId: string;
  ownerId: string;
  objective: string;
  summary: string;
  projectId: string | null;
  isPrivate: boolean;
  steps: TaskPlanStep[];
  status: TaskPlanStatus;
  reviewedAt?: string;
  updatedAt: string;
  parentPlanId?: string;
  revisionNumber?: number;
  bypassReuseStepIds?: string[];
  stepCacheKeys?: Record<string, string>;
  /** M09.5: Server-authoritative preservation of completed step outputs across pause/resume/retry. */
  completedStepsById: Record<string, TaskStepExecutionResult>;
  stepRetryCounts: Record<string, number>;
  planRetryCycles: number;
  liveStepCallsUsed: number;
  cumulativeActualTokens: number;
  cumulativeActualStepsCount: number;
  cumulativeReusedSteps: number;
  cumulativeHistoricalBaselineAvoided: number;
  cumulativeEstimatedContextTrimmed: number;
  cumulativeLatencyMs: number;
  firstStartedAt?: string;
  pauseRequested: boolean;
  stopReason?: TaskPlanStopReason;
  processedIdempotencyKeys: Set<string>;
  activeRunIdempotencyKey?: string;
  activeController?: AbortController;
  activePauseListener?: (requestedAt: string) => void;
  activeInterruptReason?: TaskPlanStopReason;
  executionSummary?: TaskPlanExecutionSummary;
}

/**
 * Compact upstream step output while preserving headings, bullets, and concise technical signal.
 * Always active by default (no OFF toggle).
 */
export function compactUpstreamOutput(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;

  const lines = cleaned.split('\n');
  const kept: string[] = [];
  let used = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const addition = (kept.length > 0 ? 1 : 0) + trimmed.length;
    if (used + addition > maxChars - 24) {
      const remaining = Math.max(0, maxChars - 24 - used);
      if (remaining >= 40) {
        kept.push(`${trimmed.slice(0, remaining).trim()}…`);
      }
      break;
    }
    kept.push(trimmed);
    used += addition;
  }

  return `${kept.join('\n')}\n[bounded upstream summary]`;
}

/**
 * Compute deterministic topological execution order for active (non-cancelled) steps,
 * respecting both `dependsOn` edges and user-defined `order`.
 */
export function resolveExecutionOrder(steps: TaskPlanStep[]): TaskPlanStep[] {
  const activeSteps = steps.filter((s) => s.status !== 'cancelled');
  const byId = new Map(activeSteps.map((s) => [s.id, s]));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const s of activeSteps) {
    inDegree.set(s.id, 0);
    dependents.set(s.id, []);
  }

  for (const s of activeSteps) {
    for (const dep of s.dependsOn) {
      if (!byId.has(dep)) continue;
      inDegree.set(s.id, (inDegree.get(s.id) ?? 0) + 1);
      dependents.get(dep)?.push(s.id);
    }
  }

  const ready: TaskPlanStep[] = activeSteps
    .filter((s) => (inDegree.get(s.id) ?? 0) === 0)
    .sort((a, b) => a.order - b.order);

  const ordered: TaskPlanStep[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    ordered.push(current);

    for (const nextId of dependents.get(current.id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        const nextStep = byId.get(nextId);
        if (nextStep) {
          ready.push(nextStep);
          ready.sort((a, b) => a.order - b.order);
        }
      }
    }
  }

  if (ordered.length !== activeSteps.length) {
    throw new GatewayError(
      'Plan contains a circular step dependency and cannot be executed.',
      400,
      'CYCLIC_PLAN_DEPENDENCY',
      false,
    );
  }

  return ordered;
}

/**
 * Build a token-optimized, specialist-scoped, non-privileged execution prompt.
 * Only direct upstream dependency results (`step.dependsOn`) are injected.
 */
export function buildOptimizedStepPrompt(input: {
  objective: string;
  step: TaskPlanStep;
  upstreamResults: Array<{ step: TaskPlanStep; output: string }>;
}): string {
  const agent = AGENT_REGISTRY[input.step.agentId];
  const compactObjective = compactUpstreamOutput(input.objective, 500);

  const lines: string[] = [
    `ROLE: ${agent.name} (${agent.id}) — ${agent.role}`,
    'SCOPE: Bloom M09.3 Bounded Non-Privileged Execution. Produce ONLY this step deliverable directly and concisely. Never claim to have run shell commands, modified files, browsed the live web, or accessed external accounts.',
    'EFFICIENCY: Be direct, structured, high-signal, and concise (zero filler) without sacrificing correctness or security.',
    '',
    `OBJECTIVE: ${compactObjective}`,
    `STEP #${input.step.order} (${input.step.id}): ${input.step.title}`,
    `TASK: ${input.step.description}`,
    `EXPECTED OUTPUT: ${input.step.expectedOutput}`,
  ];

  if (input.upstreamResults.length > 0) {
    lines.push('', 'DIRECT UPSTREAM DEPENDENCY RESULTS:');
    let remainingBudget = MAX_TOTAL_UPSTREAM_CHARS;
    const perDepCap = Math.min(
      MAX_UPSTREAM_CHARS_PER_DEP,
      Math.max(320, Math.floor(MAX_TOTAL_UPSTREAM_CHARS / input.upstreamResults.length)),
    );

    for (const up of input.upstreamResults) {
      if (remainingBudget <= 80) break;
      const budget = Math.min(perDepCap, remainingBudget);
      const compacted = compactUpstreamOutput(up.output, budget);
      lines.push(`[${up.step.id} · ${up.step.title}]`, compacted);
      remainingBudget -= compacted.length;
    }
  }

  return lines.join('\n');
}

function validateAndSanitizeReviewedSteps(
  rawSteps: AgentPlanReviewRequest['steps'],
): TaskPlanStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new GatewayError('Reviewed plan must contain at least one step.', 400, 'INVALID_PLAN_STEPS', false);
  }
  if (rawSteps.length > MAX_EXECUTABLE_STEPS) {
    throw new GatewayError(
      `Plan exceeds maximum bounded limit of ${MAX_EXECUTABLE_STEPS} steps.`,
      400,
      'PLAN_STEP_LIMIT_EXCEEDED',
      false,
    );
  }

  const seenIds = new Set<string>();
  const sanitized: TaskPlanStep[] = [];

  for (let i = 0; i < rawSteps.length; i++) {
    const raw = rawSteps[i];
    if (!raw || typeof raw !== 'object') {
      throw new GatewayError(`Step ${i + 1} is invalid.`, 400, 'INVALID_PLAN_STEPS', false);
    }
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 40) : `step-${i + 1}`;
    if (seenIds.has(id)) {
      throw new GatewayError(`Duplicate step ID "${id}".`, 400, 'INVALID_PLAN_STEPS', false);
    }
    seenIds.add(id);

    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
    const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 600) : '';
    if (!title || !description) {
      throw new GatewayError(`Step "${id}" requires a title and description.`, 400, 'INVALID_PLAN_STEPS', false);
    }

    if (!isValidAgentId(raw.agentId) || AGENT_REGISTRY[raw.agentId].status !== 'ready') {
      throw new GatewayError(`Step "${id}" references an unavailable specialist.`, 400, 'INVALID_AGENT', false);
    }

    const complexity =
      raw.complexity === 'low' || raw.complexity === 'medium' || raw.complexity === 'high'
        ? raw.complexity
        : 'medium';

    const status = raw.status === 'cancelled' ? 'cancelled' : raw.status === 'edited' ? 'edited' : 'planned';
    const dependsOn = Array.isArray(raw.dependsOn)
      ? Array.from(
          new Set(
            raw.dependsOn
              .filter((d): d is string => typeof d === 'string' && d.trim().length > 0 && d.trim() !== id)
              .map((d) => d.trim()),
          ),
        )
      : [];

    sanitized.push({
      id,
      order: i + 1,
      title,
      description,
      agentId: raw.agentId,
      dependsOn,
      expectedOutput:
        typeof raw.expectedOutput === 'string' && raw.expectedOutput.trim()
          ? raw.expectedOutput.trim().slice(0, 260)
          : 'Structured specialist deliverable',
      complexity,
      status,
    });
  }

  const activeIds = new Set(sanitized.filter((s) => s.status !== 'cancelled').map((s) => s.id));
  if (activeIds.size === 0) {
    throw new GatewayError(
      'Plan has no active executable steps (all steps are cancelled).',
      400,
      'NO_EXECUTABLE_STEPS',
      false,
    );
  }

  for (const step of sanitized) {
    for (const dep of step.dependsOn) {
      if (!seenIds.has(dep)) {
        throw new GatewayError(
          `Step "${step.id}" depends on unknown step "${dep}".`,
          400,
          'INVALID_STEP_DEPENDENCY',
          false,
        );
      }
      if (step.status !== 'cancelled' && !activeIds.has(dep)) {
        throw new GatewayError(
          `Active step "${step.id}" cannot depend on cancelled step "${dep}".`,
          400,
          'INVALID_STEP_DEPENDENCY',
          false,
        );
      }
    }
  }

  if (hasDependencyCycle(sanitized)) {
    throw new GatewayError(
      'Plan contains a circular dependency cycle.',
      400,
      'CYCLIC_PLAN_DEPENDENCY',
      false,
    );
  }

  return sanitized;
}

export type EmergencyStopChecker = (ownerId: string) => { active: boolean; epoch: number };

export class TaskExecutionManager {
  private readonly plans = new Map<string, ServerPlanRecord>();
  private emergencyStopChecker?: EmergencyStopChecker;

  setEmergencyStopChecker(checker: EmergencyStopChecker | undefined): void {
    this.emergencyStopChecker = checker;
  }

  private getEmergencyStopStatus(ownerId: string): { active: boolean; epoch: number } {
    return this.emergencyStopChecker ? this.emergencyStopChecker(ownerId) : { active: false, epoch: 0 };
  }

  private assertEmergencyStopInactive(ownerId: string, actionLabel: string): number {
    const status = this.getEmergencyStopStatus(ownerId);
    if (status.active) {
      throw new GatewayError(
        `Emergency Stop is active. Cannot ${actionLabel} until the owner explicitly resets Emergency Stop.`,
        423,
        'EMERGENCY_STOP_ACTIVE',
        false,
      );
    }
    return status.epoch;
  }

  private pruneIfNeeded(): void {
    if (this.plans.size <= MAX_TRACKED_PLANS) return;
    const entries = [...this.plans.entries()].sort((a, b) =>
      a[1].updatedAt.localeCompare(b[1].updatedAt),
    );
    for (const [key, rec] of entries) {
      if (this.plans.size <= MAX_TRACKED_PLANS) break;
      if (rec.status !== 'executing') {
        this.plans.delete(key);
      }
    }
  }

  registerGeneratedPlan(ownerId: string, plan: TaskPlan): ServerPlanRecord {
    const now = new Date().toISOString();
    const record: ServerPlanRecord = {
      planId: plan.id,
      ownerId,
      objective: plan.objective,
      summary: plan.summary,
      projectId: plan.projectId,
      isPrivate: Boolean(plan.isPrivate),
      steps: plan.steps.map((s) => ({ ...s, dependsOn: [...s.dependsOn] })),
      status: 'ready_for_review',
      updatedAt: now,
      completedStepsById: {},
      stepRetryCounts: {},
      planRetryCycles: 0,
      liveStepCallsUsed: 0,
      cumulativeActualTokens: 0,
      cumulativeActualStepsCount: 0,
      cumulativeReusedSteps: 0,
      cumulativeHistoricalBaselineAvoided: 0,
      cumulativeEstimatedContextTrimmed: 0,
      cumulativeLatencyMs: 0,
      pauseRequested: false,
      processedIdempotencyKeys: new Set<string>(),
    };
    this.plans.set(plan.id, record);
    this.pruneIfNeeded();
    return record;
  }

  getPlanRecord(ownerId: string, planId: string): ServerPlanRecord | null {
    const rec = this.plans.get(planId);
    if (!rec) return null;
    if (rec.ownerId !== ownerId) {
      throw new GatewayError('You do not have access to this task plan.', 403, 'FORBIDDEN_PLAN', false);
    }
    return rec;
  }

  /**
   * One-shot ephemeral runtime status snapshot for honest client reconciliation after reload.
   * Never claims persistent recovery — only reports what is genuinely alive in server memory.
   */
  getOwnerRuntimeStates(ownerId: string, planIds?: string[]): AgentPlanRuntimeState[] {
    const filterSet = Array.isArray(planIds) && planIds.length > 0 ? new Set(planIds) : null;
    const states: AgentPlanRuntimeState[] = [];
    for (const rec of this.plans.values()) {
      if (rec.ownerId !== ownerId) continue;
      if (filterSet && !filterSet.has(rec.planId)) continue;
      states.push({
        planId: rec.planId,
        status: rec.status,
        pauseRequested: rec.pauseRequested,
        completedStepIds: Object.keys(rec.completedStepsById),
        retryCyclesUsed: rec.planRetryCycles,
        maxRetryCycles: MAX_PLAN_RETRY_CYCLES,
        stopReason: rec.stopReason,
        persistenceMode: 'ephemeral_memory',
        updatedAt: rec.updatedAt,
      });
    }
    return states;
  }

  /**
   * Explicitly transition a plan to `reviewed` server-side, locking its validated steps,
   * privacy flag, and project binding before execution is permitted.
   */
  reviewPlan(ownerId: string, planId: string, payload: AgentPlanReviewRequest): ServerPlanRecord {
    this.assertEmergencyStopInactive(ownerId, 'review task plans');
    const existing = this.getPlanRecord(ownerId, planId);

    if (existing) {
      if (existing.status === 'cancelled') {
        throw new GatewayError(
          'Cancelled plans cannot be reviewed or restarted. Create a new plan instead.',
          409,
          'PLAN_CANCELLED_TERMINAL',
          false,
        );
      }
      if (existing.status === 'executing') {
        throw new GatewayError(
          'Plan is currently executing and cannot be modified.',
          409,
          'EXECUTION_ALREADY_RUNNING',
          false,
        );
      }
      if (existing.status === 'paused') {
        throw new GatewayError(
          'Plan is paused. Resume or cancel it before editing.',
          409,
          'PLAN_PAUSED',
          false,
        );
      }
      if (existing.status === 'completed') {
        throw new GatewayError(
          'Completed plans cannot be re-executed. Generate a new plan for another run.',
          409,
          'EXECUTION_ALREADY_COMPLETED',
          false,
        );
      }
      if (existing.liveStepCallsUsed >= MAX_PLAN_LIVE_STEP_CALLS) {
        throw new GatewayError(
          `Execution step budget reached (${MAX_PLAN_LIVE_STEP_CALLS} live step calls maximum per plan). Create a new plan instead.`,
          409,
          'EXECUTION_BUDGET_EXHAUSTED',
          false,
        );
      }
      if (existing.cumulativeActualTokens >= MAX_PLAN_TOKEN_BUDGET) {
        throw new GatewayError(
          `Plan token budget reached (${MAX_PLAN_TOKEN_BUDGET.toLocaleString()} actual tokens). Create a new plan instead.`,
          409,
          'TOKEN_BUDGET_EXCEEDED',
          false,
        );
      }
    }

    const objective = typeof payload.objective === 'string' ? payload.objective.trim().slice(0, 3_000) : '';
    if (objective.length < 5) {
      throw new GatewayError('Plan objective must be at least 5 characters.', 400, 'INVALID_OBJECTIVE', false);
    }

    const steps = validateAndSanitizeReviewedSteps(payload.steps);
    const now = new Date().toISOString();

    // Preserve immutable privacy & project isolation from initial generation if already registered
    const projectId = existing
      ? existing.projectId
      : typeof payload.projectId === 'string' && payload.projectId.trim()
        ? payload.projectId.trim().slice(0, 80)
        : null;
    const isPrivate = existing ? existing.isPrivate : Boolean(payload.isPrivate);

    const record: ServerPlanRecord = {
      planId,
      ownerId,
      objective,
      summary:
        typeof payload.summary === 'string' && payload.summary.trim()
          ? payload.summary.trim().slice(0, 500)
          : existing?.summary || `Reviewed ${steps.length}-step plan.`,
      projectId,
      isPrivate,
      steps,
      status: 'reviewed',
      reviewedAt: now,
      updatedAt: now,
      parentPlanId: existing?.parentPlanId,
      revisionNumber: existing?.revisionNumber,
      bypassReuseStepIds: existing?.bypassReuseStepIds ? [...existing.bypassReuseStepIds] : undefined,
      stepCacheKeys: existing?.stepCacheKeys ? { ...existing.stepCacheKeys } : undefined,
      // Re-reviewing clears prior step results while strictly preserving cumulative per-plan budgets
      completedStepsById: {},
      stepRetryCounts: existing ? { ...existing.stepRetryCounts } : {},
      planRetryCycles: existing?.planRetryCycles ?? 0,
      liveStepCallsUsed: existing?.liveStepCallsUsed ?? 0,
      cumulativeActualTokens: existing?.cumulativeActualTokens ?? 0,
      cumulativeActualStepsCount: existing?.cumulativeActualStepsCount ?? 0,
      cumulativeReusedSteps: existing?.cumulativeReusedSteps ?? 0,
      cumulativeHistoricalBaselineAvoided: existing?.cumulativeHistoricalBaselineAvoided ?? 0,
      cumulativeEstimatedContextTrimmed: existing?.cumulativeEstimatedContextTrimmed ?? 0,
      cumulativeLatencyMs: existing?.cumulativeLatencyMs ?? 0,
      pauseRequested: false,
      stopReason: undefined,
      processedIdempotencyKeys: existing?.processedIdempotencyKeys ?? new Set<string>(),
    };

    this.plans.set(planId, record);
    this.pruneIfNeeded();
    return record;
  }

  /**
   * M09.5: Request a safe step-boundary pause on an executing plan.
   * Allows the currently running step to complete cleanly, preserves its result,
   * and pauses before launching any subsequent step. Idempotent if already pausing/paused.
   */
  requestPause(ownerId: string, planId: string): AgentPlanPauseResponse {
    const existing = this.getPlanRecord(ownerId, planId);
    if (!existing) {
      throw new GatewayError('Task plan not found in active server memory.', 404, 'PLAN_NOT_FOUND', false);
    }
    if (existing.status === 'paused') {
      return {
        planId,
        status: 'paused',
        pauseRequested: false,
        alreadyPaused: true,
        message: 'Plan is already paused at a safe step boundary.',
      };
    }
    if (existing.status === 'cancelled') {
      throw new GatewayError(
        'Cancelled plans cannot be paused.',
        409,
        'PLAN_CANCELLED_TERMINAL',
        false,
      );
    }
    if (existing.status === 'completed') {
      throw new GatewayError(
        'Completed plans cannot be paused.',
        409,
        'EXECUTION_ALREADY_COMPLETED',
        false,
      );
    }
    if (existing.status !== 'executing') {
      throw new GatewayError(
        `Plan in state "${existing.status}" is not actively executing and cannot be paused.`,
        409,
        'INVALID_PAUSE_STATE',
        false,
      );
    }

    if (existing.pauseRequested) {
      return {
        planId,
        status: 'executing',
        pauseRequested: true,
        alreadyPaused: false,
        message: 'Pause already requested. Waiting for the active step to finish cleanly.',
      };
    }

    const now = new Date().toISOString();
    existing.pauseRequested = true;
    existing.updatedAt = now;
    existing.activePauseListener?.(now);

    return {
      planId,
      status: 'executing',
      pauseRequested: true,
      alreadyPaused: false,
      message: 'Pause requested. Execution will pause safely after the current step completes.',
    };
  }

  /**
   * Authoritatively cancel a plan server-side and immediately abort any active execution.
   * Cancelled plans are terminal and cannot be resumed, retried, or restarted.
   * Idempotent if already cancelled.
   */
  cancelPlan(
    ownerId: string,
    planId: string,
  ): { planId: string; status: 'cancelled'; abortedActiveRun: boolean; alreadyCancelled?: boolean } {
    const existing = this.getPlanRecord(ownerId, planId);
    const now = new Date().toISOString();

    if (!existing) {
      // Record tombstone so a cancelled preview plan cannot later be submitted as reviewed/executed
      this.plans.set(planId, {
        planId,
        ownerId,
        objective: 'Cancelled plan',
        summary: 'Cancelled by owner.',
        projectId: null,
        isPrivate: true,
        steps: [],
        status: 'cancelled',
        updatedAt: now,
        completedStepsById: {},
        stepRetryCounts: {},
        planRetryCycles: 0,
        liveStepCallsUsed: 0,
        cumulativeActualTokens: 0,
        cumulativeActualStepsCount: 0,
        cumulativeReusedSteps: 0,
        cumulativeHistoricalBaselineAvoided: 0,
        cumulativeEstimatedContextTrimmed: 0,
        cumulativeLatencyMs: 0,
        pauseRequested: false,
        stopReason: 'cancelled_by_owner',
        processedIdempotencyKeys: new Set<string>(),
      });
      this.pruneIfNeeded();
      return { planId, status: 'cancelled', abortedActiveRun: false };
    }

    if (existing.status === 'cancelled') {
      return { planId, status: 'cancelled', abortedActiveRun: false, alreadyCancelled: true };
    }

    if (existing.status === 'completed') {
      throw new GatewayError(
        'Completed plans cannot be cancelled.',
        409,
        'EXECUTION_ALREADY_COMPLETED',
        false,
      );
    }

    const abortedActiveRun = Boolean(existing.activeController && !existing.activeController.signal.aborted);
    existing.status = 'cancelled';
    existing.pauseRequested = false;
    existing.stopReason = 'cancelled_by_owner';
    existing.updatedAt = now;
    if (existing.activeController) {
      existing.activeController.abort();
      existing.activeController = undefined;
    }

    return { planId, status: 'cancelled', abortedActiveRun };
  }

  /**
   * M09.5: Immediately stop any active runs belonging to an owner upon session lock/logout.
   * Marks interrupted runs honestly without losing already-completed step metadata.
   */
  abortActiveRunsForOwner(
    ownerId: string,
    reason: 'session_locked' | 'auth_failed' = 'session_locked',
  ): number {
    let abortedCount = 0;
    const now = new Date().toISOString();
    for (const rec of this.plans.values()) {
      if (rec.ownerId !== ownerId) continue;
      if (rec.status === 'executing' && rec.activeController) {
        rec.activeInterruptReason = reason;
        rec.stopReason = reason;
        rec.pauseRequested = false;
        rec.updatedAt = now;
        rec.activeController.abort();
        abortedCount += 1;
      }
    }
    return abortedCount;
  }

  /**
   * M10.3: Central Emergency Stop propagation for M09 agent execution.
   * Immediately aborts ALL active runs AND cancels ALL paused plans to terminal `cancelled`
   * with stopReason `emergency_stop` so cancelled work can NEVER auto-resume after reset.
   */
  emergencyStopActiveRunsForOwner(
    ownerId: string,
    _reason = 'emergency_stop',
  ): {
    abortedPlanIds: string[];
    cancelledPausedPlanIds: string[];
    totalAffected: number;
  } {
    const abortedPlanIds: string[] = [];
    const cancelledPausedPlanIds: string[] = [];
    const now = new Date().toISOString();

    for (const rec of this.plans.values()) {
      if (rec.ownerId !== ownerId) continue;

      if (rec.status === 'executing') {
        rec.status = 'cancelled';
        rec.pauseRequested = false;
        rec.stopReason = 'emergency_stop';
        rec.updatedAt = now;
        for (const step of rec.steps) {
          if (step.status === 'running' || step.status === 'pending') {
            step.status = 'cancelled';
          }
        }
        if (rec.activeController) {
          rec.activeController.abort();
          rec.activeController = undefined;
        }
        abortedPlanIds.push(rec.planId);
      } else if (rec.status === 'paused') {
        rec.status = 'cancelled';
        rec.pauseRequested = false;
        rec.stopReason = 'emergency_stop';
        rec.updatedAt = now;
        for (const step of rec.steps) {
          if (step.status === 'pending' || step.status === 'running') {
            step.status = 'cancelled';
          }
        }
        cancelledPausedPlanIds.push(rec.planId);
      }
    }

    return {
      abortedPlanIds,
      cancelledPausedPlanIds,
      totalAffected: abortedPlanIds.length + cancelledPausedPlanIds.length,
    };
  }

  /**
   * Create a new `ready_for_review` execution revision to refresh a specialist step and
   * invalidate all transitively dependent downstream results.
   * Preserves server-enforced terminal immutability of completed/cancelled plans and
   * requires explicit owner review before executing the new revision.
   */
  createRefreshRevision(
    ownerId: string,
    sourcePlanId: string,
    refreshStepId: string,
    engine: BloomTokenEngine = defaultTokenEngine,
  ): {
    plan: TaskPlan;
    invalidatedStepIds: string[];
    clearedCacheEntries: number;
  } {
    this.assertEmergencyStopInactive(ownerId, 'create refresh revisions');
    const source = this.getPlanRecord(ownerId, sourcePlanId);
    if (!source) {
      throw new GatewayError('Source task plan not found.', 404, 'PLAN_NOT_FOUND', false);
    }
    if (source.status === 'cancelled') {
      throw new GatewayError(
        'Cancelled plans cannot be refreshed or restarted. Create a new plan instead.',
        409,
        'PLAN_CANCELLED_TERMINAL',
        false,
      );
    }
    if (source.status === 'executing') {
      throw new GatewayError(
        'Cannot create a refresh revision while this plan is currently executing.',
        409,
        'EXECUTION_ALREADY_RUNNING',
        false,
      );
    }
    if (source.status === 'paused') {
      throw new GatewayError(
        'Cannot create a refresh revision while this plan is paused. Resume or cancel it first.',
        409,
        'PLAN_PAUSED',
        false,
      );
    }

    const targetStep = source.steps.find((s) => s.id === refreshStepId);
    if (!targetStep) {
      throw new GatewayError(`Step "${refreshStepId}" was not found in this plan.`, 404, 'STEP_NOT_FOUND', false);
    }
    if (targetStep.status === 'cancelled') {
      throw new GatewayError(
        `Cancelled step "${refreshStepId}" cannot be refreshed.`,
        409,
        'STEP_CANCELLED',
        false,
      );
    }

    // Compute transitive closure of refreshStepId + all downstream dependent steps
    const invalidatedSet = new Set<string>([refreshStepId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const step of source.steps) {
        if (invalidatedSet.has(step.id)) continue;
        if (step.dependsOn.some((dep) => invalidatedSet.has(dep))) {
          invalidatedSet.add(step.id);
          changed = true;
        }
      }
    }
    const invalidatedStepIds = Array.from(invalidatedSet);

    // Invalidate cached specialist entries for target step and dependents
    let clearedCacheEntries = 0;
    for (const stepId of invalidatedStepIds) {
      const cacheKey = source.stepCacheKeys?.[stepId];
      if (cacheKey) {
        clearedCacheEntries += engine.invalidateOwnerCache(ownerId, {
          cacheKey,
          reason: `specialist_step_refresh:${stepId}`,
        });
      }
    }

    const now = new Date().toISOString();
    const newPlanId = `plan_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const nextRevision = (source.revisionNumber ?? 1) + 1;

    const revisedSteps: TaskPlanStep[] = source.steps.map((s) => ({
      id: s.id,
      order: s.order,
      title: s.title,
      description: s.description,
      agentId: s.agentId,
      dependsOn: [...s.dependsOn],
      expectedOutput: s.expectedOutput,
      complexity: s.complexity,
      status: s.status === 'cancelled' ? 'cancelled' : 'planned',
    }));

    const newRecord: ServerPlanRecord = {
      planId: newPlanId,
      ownerId,
      objective: source.objective,
      summary: source.summary,
      projectId: source.projectId,
      isPrivate: source.isPrivate,
      steps: revisedSteps,
      status: 'ready_for_review',
      updatedAt: now,
      parentPlanId: source.planId,
      revisionNumber: nextRevision,
      bypassReuseStepIds: invalidatedStepIds,
      stepCacheKeys: {},
      completedStepsById: {},
      stepRetryCounts: {},
      planRetryCycles: 0,
      liveStepCallsUsed: 0,
      cumulativeActualTokens: 0,
      cumulativeActualStepsCount: 0,
      cumulativeReusedSteps: 0,
      cumulativeHistoricalBaselineAvoided: 0,
      cumulativeEstimatedContextTrimmed: 0,
      cumulativeLatencyMs: 0,
      pauseRequested: false,
      processedIdempotencyKeys: new Set<string>(),
    };

    this.plans.set(newPlanId, newRecord);
    this.pruneIfNeeded();

    const plan: TaskPlan = {
      id: newPlanId,
      objective: source.objective,
      summary: source.summary,
      projectId: source.projectId,
      isPrivate: source.isPrivate,
      selectedAgentIds: Array.from(new Set(revisedSteps.map((s) => s.agentId))),
      steps: revisedSteps,
      status: 'ready_for_review',
      executionNotice: 'bounded_delegated_m09_3',
      parentPlanId: source.planId,
      revisionNumber: nextRevision,
      bypassReuseStepIds: invalidatedStepIds,
      validationNotes: [
        `Refresh revision #${nextRevision}: step "${refreshStepId}" and ${Math.max(0, invalidatedStepIds.length - 1)} dependent step(s) invalidated and queued for fresh execution after explicit review.`,
      ],
      createdAt: now,
      updatedAt: now,
      isSyntheticPreviewData: true,
    };

    return {
      plan,
      invalidatedStepIds,
      clearedCacheEntries,
    };
  }

  /**
   * Execute an explicitly reviewed plan sequentially in dependency order using Bloom's
   * existing AIGateway and zero-cost free providers.
   */
  async executePlan(
    gateway: AIGateway,
    ownerId: string,
    planId: string,
    request: AgentPlanExecuteRequest,
    options: {
      signal?: AbortSignal;
      onEvent: (event: TaskExecutionStreamEvent) => void;
      stepTimeoutMs?: number;
      totalDeadlineMs?: number;
      verifySessionActive?: () => Promise<boolean> | boolean;
      maxPlanTokenBudget?: number;
      maxPlanLiveStepCalls?: number;
    },
  ): Promise<TaskPlanExecutionSummary> {
    return this.runPlanExecution(gateway, ownerId, planId, request, {
      ...options,
      mode: 'execute',
    });
  }

  /**
   * M09.5: Resume a paused plan from the next uncompleted step in dependency order,
   * preserving all already-completed step results without repeating successful steps.
   */
  async resumePlan(
    gateway: AIGateway,
    ownerId: string,
    planId: string,
    request: AgentPlanExecuteRequest,
    options: {
      signal?: AbortSignal;
      onEvent: (event: TaskExecutionStreamEvent) => void;
      stepTimeoutMs?: number;
      totalDeadlineMs?: number;
      verifySessionActive?: () => Promise<boolean> | boolean;
      maxPlanTokenBudget?: number;
      maxPlanLiveStepCalls?: number;
    },
  ): Promise<TaskPlanExecutionSummary> {
    return this.runPlanExecution(gateway, ownerId, planId, request, {
      ...options,
      mode: 'resume',
    });
  }

  /**
   * M09.5: Bounded retry of failed/blocked steps in a failed plan, strictly preserving
   * completed steps, enforcing retry/token/step budgets, and validating dependency integrity.
   */
  async retryPlan(
    gateway: AIGateway,
    ownerId: string,
    planId: string,
    request: AgentPlanRetryRequest,
    options: {
      signal?: AbortSignal;
      onEvent: (event: TaskExecutionStreamEvent) => void;
      stepTimeoutMs?: number;
      totalDeadlineMs?: number;
      verifySessionActive?: () => Promise<boolean> | boolean;
      maxPlanTokenBudget?: number;
      maxPlanLiveStepCalls?: number;
      maxRetriesPerStep?: number;
      maxPlanRetryCycles?: number;
    },
  ): Promise<TaskPlanExecutionSummary> {
    return this.runPlanExecution(gateway, ownerId, planId, request, {
      ...options,
      mode: 'retry',
      retryStepId: request.stepId,
    });
  }

  private async runPlanExecution(
    gateway: AIGateway,
    ownerId: string,
    planId: string,
    request: AgentPlanExecuteRequest,
    options: {
      mode: 'execute' | 'resume' | 'retry';
      retryStepId?: string;
      signal?: AbortSignal;
      onEvent: (event: TaskExecutionStreamEvent) => void;
      stepTimeoutMs?: number;
      totalDeadlineMs?: number;
      verifySessionActive?: () => Promise<boolean> | boolean;
      maxPlanTokenBudget?: number;
      maxPlanLiveStepCalls?: number;
      maxRetriesPerStep?: number;
      maxPlanRetryCycles?: number;
    },
  ): Promise<TaskPlanExecutionSummary> {
    const startStopEpoch = this.assertEmergencyStopInactive(ownerId, `${options.mode} task plans`);
    const record = this.getPlanRecord(ownerId, planId);
    if (!record) {
      throw new GatewayError(
        options.mode === 'execute'
          ? 'Plan must be explicitly reviewed and approved before execution.'
          : 'Task plan is not available in active server memory. Ephemeral preview runs cannot be resumed after a server restart.',
        options.mode === 'execute' ? 409 : 404,
        options.mode === 'execute' ? 'PLAN_NOT_REVIEWED' : 'EPHEMERAL_PLAN_STATE_UNAVAILABLE',
        false,
      );
    }

    // Validate optional client idempotency key to prevent duplicate execution / retry bursts
    let validatedIdempotencyKey: string | undefined;
    if (request.idempotencyKey !== undefined) {
      const trimmed = typeof request.idempotencyKey === 'string' ? request.idempotencyKey.trim() : '';
      if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
        throw new GatewayError(
          'Invalid idempotencyKey format (expected 8-80 alphanumeric/._:- characters).',
          400,
          'INVALID_IDEMPOTENCY_KEY',
          false,
        );
      }
      validatedIdempotencyKey = trimmed;
      if (record.activeRunIdempotencyKey === validatedIdempotencyKey) {
        throw new GatewayError(
          'An execution with this idempotency key is already running.',
          409,
          'EXECUTION_ALREADY_RUNNING',
          false,
        );
      }
      if (record.processedIdempotencyKeys.has(validatedIdempotencyKey)) {
        throw new GatewayError(
          'This execution request was already processed (duplicate idempotency key).',
          409,
          'DUPLICATE_IDEMPOTENCY_KEY',
          false,
        );
      }
    }

    // Authoritative server-side state machine gate
    if (record.status === 'cancelled') {
      throw new GatewayError(
        'Cancelled plans cannot be resumed, retried, or restarted. Create a new plan instead.',
        409,
        'PLAN_CANCELLED_TERMINAL',
        false,
      );
    }
    if (record.status === 'executing') {
      throw new GatewayError(
        'This plan is already executing. Duplicate execution is blocked.',
        409,
        'EXECUTION_ALREADY_RUNNING',
        false,
      );
    }
    if (record.status === 'completed') {
      throw new GatewayError(
        'This plan has already completed execution. Duplicate execution is blocked.',
        409,
        'EXECUTION_ALREADY_COMPLETED',
        false,
      );
    }

    if (options.mode === 'execute') {
      if (record.status !== 'reviewed') {
        throw new GatewayError(
          `Plan in state "${record.status}" cannot be started. Explicit review is required.`,
          409,
          'PLAN_NOT_REVIEWED',
          false,
        );
      }
    } else if (options.mode === 'resume') {
      if (record.status === 'interrupted') {
        throw new GatewayError(
          'Interrupted runs cannot claim automatic recovery in ephemeral preview mode. Re-review or create a new plan.',
          409,
          'PLAN_INTERRUPTED_NO_DURABLE_RECOVERY',
          false,
        );
      }
      if (record.status !== 'paused') {
        throw new GatewayError(
          `Plan in state "${record.status}" is not paused and cannot be resumed.`,
          409,
          'PLAN_NOT_PAUSED',
          false,
        );
      }
    } else if (options.mode === 'retry') {
      if (record.status !== 'failed') {
        throw new GatewayError(
          `Plan in state "${record.status}" cannot be retried. Only failed plans support bounded retry.`,
          409,
          'PLAN_NOT_FAILED',
          false,
        );
      }
    }

    // Strict project context isolation check
    if (record.projectId && request.projectContext && request.projectContext.projectId !== record.projectId) {
      throw new GatewayError(
        'Project context does not match the reviewed plan project scope.',
        403,
        'PROJECT_SCOPE_MISMATCH',
        false,
      );
    }
    const scopedProjectContext =
      record.projectId && request.projectContext && request.projectContext.projectId === record.projectId
        ? {
            projectId: record.projectId,
            name: request.projectContext.name.slice(0, 80),
            instructions: compactUpstreamOutput(
              request.projectContext.instructions,
              MAX_EXEC_PROJECT_INSTRUCTIONS_CHARS,
            ),
          }
        : undefined;

    // Strictly strip memory context on private plans; compact bounded slices otherwise
    const scopedMemoryContext: MemoryContextSlice[] | undefined =
      record.isPrivate || !Array.isArray(request.memoryContext)
        ? undefined
        : request.memoryContext.slice(0, MAX_EXEC_MEMORY_SLICES).map((m) => ({
            category: m.category,
            scope: m.scope,
            content: m.content.slice(0, MAX_EXEC_MEMORY_SLICE_CHARS),
          }));

    const orderedSteps = resolveExecutionOrder(record.steps);

    const maxPlanTokenBudget = Math.min(
      options.maxPlanTokenBudget ?? MAX_PLAN_TOKEN_BUDGET,
      MAX_PLAN_TOKEN_BUDGET,
    );
    const maxPlanLiveStepCalls = Math.min(
      options.maxPlanLiveStepCalls ?? MAX_PLAN_LIVE_STEP_CALLS,
      MAX_PLAN_LIVE_STEP_CALLS,
    );
    const maxRetriesPerStep = Math.min(
      options.maxRetriesPerStep ?? MAX_RETRIES_PER_STEP,
      MAX_RETRIES_PER_STEP,
    );
    const maxPlanRetryCycles = Math.min(
      options.maxPlanRetryCycles ?? MAX_PLAN_RETRY_CYCLES,
      MAX_PLAN_RETRY_CYCLES,
    );

    // Build preserved completed map for resume/retry (initial execute starts clean)
    const preservedCompletedStepIds: string[] =
      options.mode === 'execute'
        ? []
        : orderedSteps
            .filter((s) => Boolean(record.completedStepsById[s.id]))
            .map((s) => s.id);
    const preservedCompletedSet = new Set(preservedCompletedStepIds);

    // Determine exact target steps to run in this invocation while preserving completed steps
    let targetStepIdSet: Set<string>;
    const retryTargetStepIds = new Set<string>();

    if (options.mode === 'execute') {
      targetStepIdSet = new Set(orderedSteps.map((s) => s.id));
    } else if (options.mode === 'resume') {
      const remaining = orderedSteps.filter((s) => !preservedCompletedSet.has(s.id));
      if (remaining.length === 0) {
        throw new GatewayError(
          'All steps in this paused plan are already completed.',
          409,
          'EXECUTION_ALREADY_COMPLETED',
          false,
        );
      }
      targetStepIdSet = new Set(remaining.map((s) => s.id));
    } else {
      // mode === 'retry': Enforce bounded plan retry budget, token/call budgets, and DAG dependency integrity
      if (record.planRetryCycles >= maxPlanRetryCycles) {
        throw new GatewayError(
          `Bounded retry limit reached (${maxPlanRetryCycles} retry cycles maximum per plan).`,
          409,
          'RETRY_BUDGET_EXHAUSTED',
          false,
        );
      }
      if (record.liveStepCallsUsed >= maxPlanLiveStepCalls) {
        throw new GatewayError(
          `Execution step budget reached (${maxPlanLiveStepCalls} live step calls maximum per plan).`,
          409,
          'EXECUTION_BUDGET_EXHAUSTED',
          false,
        );
      }
      if (record.cumulativeActualTokens >= maxPlanTokenBudget) {
        throw new GatewayError(
          `Plan token budget reached (${maxPlanTokenBudget.toLocaleString()} actual tokens). Retry blocked to keep execution bounded.`,
          409,
          'TOKEN_BUDGET_EXCEEDED',
          false,
        );
      }

      if (options.retryStepId) {
        const cleanStepId = options.retryStepId.trim();
        const targetStep = record.steps.find((s) => s.id === cleanStepId);
        if (!targetStep) {
          throw new GatewayError(`Step "${cleanStepId}" not found in this plan.`, 404, 'STEP_NOT_FOUND', false);
        }
        if (targetStep.status === 'cancelled') {
          throw new GatewayError(`Cancelled step "${cleanStepId}" cannot be retried.`, 409, 'STEP_CANCELLED', false);
        }
        if (preservedCompletedSet.has(cleanStepId)) {
          throw new GatewayError(
            `Step "${cleanStepId}" already completed successfully. Completed steps are preserved; use Refresh Revision to re-run.`,
            409,
            'STEP_ALREADY_COMPLETED',
            false,
          );
        }
        const missingDep = targetStep.dependsOn.find((depId) => !preservedCompletedSet.has(depId));
        if (missingDep) {
          throw new GatewayError(
            `Cannot retry step "${cleanStepId}" because upstream dependency "${missingDep}" has not completed.`,
            409,
            'DEPENDENCY_NOT_COMPLETED',
            false,
          );
        }

        // Compute transitive downstream uncompleted steps depending on targetStep
        const scopeSet = new Set<string>([cleanStepId]);
        let added = true;
        while (added) {
          added = false;
          for (const s of orderedSteps) {
            if (scopeSet.has(s.id) || preservedCompletedSet.has(s.id)) continue;
            if (s.dependsOn.some((dep) => scopeSet.has(dep))) {
              scopeSet.add(s.id);
              added = true;
            }
          }
        }
        targetStepIdSet = scopeSet;
      } else {
        const uncompleted = orderedSteps.filter((s) => !preservedCompletedSet.has(s.id));
        if (uncompleted.length === 0) {
          throw new GatewayError(
            'No uncompleted or failed steps remain to retry.',
            409,
            'NO_RETRYABLE_STEPS',
            false,
          );
        }
        targetStepIdSet = new Set(uncompleted.map((s) => s.id));
      }

      // Enforce per-step bounded retry cap on every previously failed step being retried
      for (const s of orderedSteps) {
        if (!targetStepIdSet.has(s.id)) continue;
        if (s.status === 'failed' || s.id === options.retryStepId) {
          const used = record.stepRetryCounts[s.id] ?? 0;
          if (used >= maxRetriesPerStep) {
            throw new GatewayError(
              `Step "${s.id}" has reached its maximum bounded retries (${maxRetriesPerStep}).`,
              409,
              'STEP_RETRY_LIMIT_EXHAUSTED',
              false,
            );
          }
          retryTargetStepIds.add(s.id);
        }
      }
    }

    // Atomic state transition into `executing`
    const runController = new AbortController();
    const runStartedMs = Date.now();
    const runStartedIso = new Date(runStartedMs).toISOString();

    if (options.mode === 'execute') {
      record.completedStepsById = {};
      if (!record.firstStartedAt) {
        record.firstStartedAt = runStartedIso;
      }
    } else if (options.mode === 'retry') {
      record.planRetryCycles += 1;
      for (const stepId of retryTargetStepIds) {
        record.stepRetryCounts[stepId] = (record.stepRetryCounts[stepId] ?? 0) + 1;
      }
    }

    record.status = 'executing';
    record.pauseRequested = false;
    record.stopReason = undefined;
    record.activeInterruptReason = undefined;
    record.activeController = runController;
    record.activeRunIdempotencyKey = validatedIdempotencyKey;
    record.updatedAt = runStartedIso;

    // Sync queued step statuses on the server record without touching preserved completed steps
    for (const step of record.steps) {
      if (targetStepIdSet.has(step.id) && !preservedCompletedSet.has(step.id)) {
        step.status = 'pending';
        step.retryCount = record.stepRetryCounts[step.id] ?? step.retryCount ?? 0;
      }
    }

    let outerStreamDisconnected = false;
    const onOuterAbort = () => {
      if ((record.status as TaskPlanStatus) === 'executing' && !record.activeInterruptReason) {
        outerStreamDisconnected = true;
      }
      runController.abort();
    };
    options.signal?.addEventListener('abort', onOuterAbort, { once: true });

    record.activePauseListener = (requestedAt: string) => {
      options.onEvent({
        type: 'pause_requested',
        planId,
        requestedAt,
        message: 'Pause requested. Finishing current step safely before pausing.',
      });
    };

    const totalDeadlineMs = Math.min(
      options.totalDeadlineMs ?? TOTAL_EXECUTION_DEADLINE_MS,
      TOTAL_EXECUTION_DEADLINE_MS,
    );
    const stepTimeoutCap = Math.min(options.stepTimeoutMs ?? STEP_TIMEOUT_MS, STEP_TIMEOUT_MS);

    let deadlineExceeded = false;
    const deadlineTimer = setTimeout(() => {
      deadlineExceeded = true;
      runController.abort();
    }, totalDeadlineMs);

    const stepsToQueue = orderedSteps.filter((s) => targetStepIdSet.has(s.id));

    options.onEvent({
      type: 'execution_started',
      planId,
      orderedStepIds: stepsToQueue.map((s) => s.id),
      startedAt: runStartedIso,
      deadlineMs: totalDeadlineMs,
      tokenOptimizationApplied: true,
      mode: options.mode,
      preservedCompletedStepIds,
      retryCycle: options.mode === 'retry' ? record.planRetryCycles : undefined,
      tokenBudgetLimit: maxPlanTokenBudget,
    });

    // Hydrate completedOutputs map from server-preserved completed steps (zero re-execution)
    const completedOutputs = new Map<string, { step: TaskPlanStep; output: string }>();
    for (const s of orderedSteps) {
      const saved = record.completedStepsById[s.id];
      if (saved) {
        completedOutputs.set(s.id, { step: s, output: saved.output });
      }
    }

    const failedStepIds = new Set<string>();
    const blockedStepIds = new Set<string>();
    const cancelledStepIds = new Set<string>();

    // Preserve any non-targeted previously failed/blocked steps when doing a single-step retry
    for (const s of orderedSteps) {
      if (preservedCompletedSet.has(s.id) || targetStepIdSet.has(s.id)) continue;
      if (s.status === 'failed') failedStepIds.add(s.id);
      else if (s.status === 'blocked') blockedStepIds.add(s.id);
    }

    let pausedAtBoundary = false;
    let quotaExhaustedStopped = false;
    let tokenBudgetStopped = false;
    let liveCallBudgetStopped = false;
    let authFailureStopped: 'auth_failed' | 'session_locked' | null = null;

    const tokenEngine = gateway.tokenEngine ?? defaultTokenEngine;
    record.stepCacheKeys = record.stepCacheKeys ?? {};
    const effectiveRoutingMode = request.routingMode ?? gateway.getConfig().routingMode;
    const effectiveModelFingerprint = gateway.getEffectiveModelConfigFingerprint(
      effectiveRoutingMode,
      request.provider,
      request.model,
    );

    let emergencyStopped = false;
    const isEmergencyStopped = (): boolean => {
      if (emergencyStopped || record.stopReason === 'emergency_stop') {
        emergencyStopped = true;
        return true;
      }
      const status = this.getEmergencyStopStatus(ownerId);
      if (status.active || status.epoch !== startStopEpoch) {
        emergencyStopped = true;
        record.status = 'cancelled';
        record.stopReason = 'emergency_stop';
        record.pauseRequested = false;
        return true;
      }
      return false;
    };
    const isOwnerCancelled = (): boolean =>
      isEmergencyStopped() || (record.status as TaskPlanStatus) === 'cancelled';

    try {
      for (let idx = 0; idx < stepsToQueue.length; idx++) {
        const step = stepsToQueue[idx];

        // Safety gate 1: Session / owner auth check before launching any step
        if (options.verifySessionActive) {
          let active = false;
          try {
            active = Boolean(await options.verifySessionActive());
          } catch {
            active = false;
          }
          if (!active) {
            authFailureStopped = 'auth_failed';
            break;
          }
        }
        if (record.activeInterruptReason) {
          authFailureStopped =
            record.activeInterruptReason === 'session_locked' ? 'session_locked' : 'auth_failed';
          break;
        }

        // Safety gate 2: Pause at safe step boundary BEFORE launching the next step
        if (record.pauseRequested && !isOwnerCancelled() && !runController.signal.aborted) {
          pausedAtBoundary = true;
          break;
        }

        // Safety gate 3: Cancellation / stream disconnect / deadline
        const remainingMs = totalDeadlineMs - (Date.now() - runStartedMs);
        if (runController.signal.aborted || isOwnerCancelled()) {
          if (record.activeInterruptReason && !isEmergencyStopped()) {
            authFailureStopped =
              record.activeInterruptReason === 'session_locked' ? 'session_locked' : 'auth_failed';
            break;
          }
          if (outerStreamDisconnected && !isOwnerCancelled() && !deadlineExceeded) {
            break;
          }
          if (remainingMs <= 0 && !isOwnerCancelled()) {
            deadlineExceeded = true;
          }
          const reason = isEmergencyStopped()
            ? 'Aborted immediately by Emergency Stop.'
            : deadlineExceeded
              ? 'Execution stopped: total execution deadline reached.'
              : 'Cancelled by owner.';
          cancelledStepIds.add(step.id);
          step.status = 'cancelled';
          options.onEvent({ type: 'step_cancelled', planId, stepId: step.id, reason });
          continue;
        }

        if (remainingMs <= 1_500) {
          deadlineExceeded = true;
          cancelledStepIds.add(step.id);
          step.status = 'cancelled';
          options.onEvent({
            type: 'step_cancelled',
            planId,
            stepId: step.id,
            reason: 'Execution stopped: insufficient remaining time before global deadline.',
          });
          continue;
        }

        // Safety gate 4: Stop safely after quota exhaustion (zero paid fallback)
        if (quotaExhaustedStopped) {
          blockedStepIds.add(step.id);
          step.status = 'blocked';
          options.onEvent({
            type: 'step_blocked',
            planId,
            stepId: step.id,
            reason: 'Stopped safely: free-tier provider quota exhausted (zero paid fallback).',
          });
          continue;
        }

        // Safety gate 5: Dependency integrity gate
        const brokenDep = step.dependsOn.find(
          (depId) =>
            failedStepIds.has(depId) ||
            blockedStepIds.has(depId) ||
            cancelledStepIds.has(depId) ||
            !completedOutputs.has(depId),
        );
        if (brokenDep) {
          blockedStepIds.add(step.id);
          step.status = 'blocked';
          options.onEvent({
            type: 'step_blocked',
            planId,
            stepId: step.id,
            reason: `Skipped because required dependency ${brokenDep} did not complete.`,
          });
          continue;
        }

        const upstreamResults = step.dependsOn
          .map((depId) => completedOutputs.get(depId))
          .filter((item): item is { step: TaskPlanStep; output: string } => Boolean(item));

        const stepPrompt = buildOptimizedStepPrompt({
          objective: record.objective,
          step,
          upstreamResults,
        });

        const agentDef = AGENT_REGISTRY[step.agentId];
        const basePrivacyMode = request.privacyMode ?? gateway.getConfig().privacyMode;
        const effectivePrivacyMode =
          record.isPrivate ||
          (agentDef.requiresStandardPrivacy && basePrivacyMode === 'non_sensitive_community')
            ? 'standard'
            : basePrivacyMode;

        const stepOptimization = tokenEngine.optimizeContext({
          workload: 'specialist_step',
          message: stepPrompt,
          history: [],
          memoryContext: scopedMemoryContext,
          personality: request.personality,
          isPrivate: record.isPrivate,
          stepComplexity: step.complexity,
        });
        record.cumulativeEstimatedContextTrimmed += stepOptimization.estimatedContextCharsTrimmed;

        const privacyClassification = classifyRequestPrivacy({
          isPrivateChat: record.isPrivate,
          message: stepPrompt,
          history: [],
        });

        const upstreamDigest = crypto
          .createHash('sha256')
          .update(
            upstreamResults
              .map((u) => `${u.step.id}:${u.output.trim()}`)
              .sort()
              .join('\n\u001e\n'),
          )
          .digest('hex');

        const isExplicitRetryStep = retryTargetStepIds.has(step.id);
        const forceFreshStep =
          Boolean(request.bypassReuse) ||
          isExplicitRetryStep ||
          Boolean(record.bypassReuseStepIds?.includes(step.id));

        const reuseEligibility = tokenEngine.checkCacheEligibility({
          isPrivate: record.isPrivate,
          blockCommunityOrSensitive: privacyClassification.blockCommunityProviders,
          prompt: `${record.objective}\n${step.title}\n${step.description}`,
          bypassCache: forceFreshStep,
        });

        if (!reuseEligibility.eligible && reuseEligibility.reason) {
          tokenEngine.noteCacheBypass(ownerId, reuseEligibility.reason);
        }

        const stepCacheKey = reuseEligibility.eligible
          ? tokenEngine.buildCacheKey({
              ownerId,
              workload: 'specialist_step',
              projectId: record.projectId,
              privacyMode: effectivePrivacyMode,
              routingMode: effectiveRoutingMode,
              effectiveModelConfigFingerprint: effectiveModelFingerprint,
              personality: request.personality,
              projectContext: scopedProjectContext,
              memoryContext: stepOptimization.optimizedMemory,
              history: [],
              prompt: stepPrompt,
              specialistMeta: {
                agentId: step.agentId,
                stepTitle: step.title,
                stepDescription: step.description,
                expectedOutput: step.expectedOutput,
                upstreamDigest,
              },
            })
          : null;

        const attemptNumber = 1 + (record.stepRetryCounts[step.id] ?? 0);
        const stepStartedMs = Date.now();
        const stepStartedIso = new Date(stepStartedMs).toISOString();

        // Check M06A safe specialist reuse first (does not consume live call/token budget)
        if (stepCacheKey) {
          const cachedStep = tokenEngine.lookupCache(ownerId, stepCacheKey);
          if (cachedStep) {
            step.status = 'running';
            options.onEvent({
              type: 'step_started',
              planId,
              stepId: step.id,
              agentId: step.agentId,
              upstreamStepIds: upstreamResults.map((u) => u.step.id),
              startedAt: stepStartedIso,
              attempt: attemptNumber,
            });

            const reuseLatencyMs = Math.max(1, Date.now() - stepStartedMs);
            const baselineTokens =
              cachedStep.originalActualUsage?.source === 'actual'
                ? cachedStep.originalActualUsage.totalTokens ??
                  (cachedStep.originalActualUsage.promptTokens ?? 0) +
                    (cachedStep.originalActualUsage.completionTokens ?? 0)
                : undefined;
            const baselineKnown = typeof baselineTokens === 'number' && baselineTokens > 0;
            if (baselineKnown && baselineTokens) {
              record.cumulativeHistoricalBaselineAvoided += baselineTokens;
            }
            record.cumulativeReusedSteps += 1;
            record.stepCacheKeys[step.id] = stepCacheKey;

            options.onEvent({
              type: 'step_delta',
              planId,
              stepId: step.id,
              text: cachedStep.output,
            });

            const reusedResult: TaskStepExecutionResult = {
              output: cachedStep.output,
              outputTruncated: false,
              provider: cachedStep.provider,
              model: cachedStep.model,
              latencyMs: reuseLatencyMs,
              upstreamStepIds: upstreamResults.map((u) => u.step.id),
              startedAt: stepStartedIso,
              completedAt: new Date().toISOString(),
              reused: true,
              cacheKey: stepCacheKey,
              complexityTier: stepOptimization.budget.complexityTier,
              historicalBaselineTokensAvoided: baselineKnown ? baselineTokens : undefined,
              historicalBaselineKnown: baselineKnown,
              estimatedContextCharsTrimmed: stepOptimization.estimatedContextCharsTrimmed,
              attempt: attemptNumber,
            };

            tokenEngine.recordTelemetry({
              ownerId,
              workload: 'specialist_step',
              complexityTier: stepOptimization.budget.complexityTier,
              provider: cachedStep.provider,
              model: cachedStep.model,
              routingMode: effectiveRoutingMode,
              agentId: step.agentId,
              reused: true,
              historicalBaselineTokensAvoided: baselineKnown ? baselineTokens : undefined,
              historicalBaselineKnown: baselineKnown,
              estimatedContextCharsTrimmed: stepOptimization.estimatedContextCharsTrimmed,
              latencyMs: reuseLatencyMs,
            });

            step.status = 'completed';
            step.execution = reusedResult;
            record.completedStepsById[step.id] = reusedResult;
            completedOutputs.set(step.id, { step, output: reusedResult.output });
            options.onEvent({
              type: 'step_completed',
              planId,
              stepId: step.id,
              result: reusedResult,
            });

            // Safe step-boundary pause check after reused step completes
            if (record.pauseRequested && idx < stepsToQueue.length - 1 && !isOwnerCancelled()) {
              pausedAtBoundary = true;
              break;
            }
            continue;
          }
        }

        // Safety gate 6: Plan-level live step call & cumulative token budgets before live provider call
        if (record.liveStepCallsUsed >= maxPlanLiveStepCalls) {
          liveCallBudgetStopped = true;
          blockedStepIds.add(step.id);
          step.status = 'blocked';
          options.onEvent({
            type: 'step_blocked',
            planId,
            stepId: step.id,
            reason: `Stopped safely: plan live execution budget (${maxPlanLiveStepCalls} step calls) reached.`,
          });
          continue;
        }
        if (record.cumulativeActualTokens >= maxPlanTokenBudget) {
          tokenBudgetStopped = true;
          blockedStepIds.add(step.id);
          step.status = 'blocked';
          options.onEvent({
            type: 'step_blocked',
            planId,
            stepId: step.id,
            reason: `Stopped safely: plan token budget (${maxPlanTokenBudget.toLocaleString()} actual tokens) reached.`,
          });
          continue;
        }

        if (isExplicitRetryStep) {
          options.onEvent({
            type: 'step_retrying',
            planId,
            stepId: step.id,
            agentId: step.agentId,
            attempt: attemptNumber,
            maxAttempts: maxRetriesPerStep + 1,
            startedAt: stepStartedIso,
          });
        }

        step.status = 'running';
        record.liveStepCallsUsed += 1;
        options.onEvent({
          type: 'step_started',
          planId,
          stepId: step.id,
          agentId: step.agentId,
          upstreamStepIds: upstreamResults.map((u) => u.step.id),
          startedAt: stepStartedIso,
          attempt: attemptNumber,
        });

        const stepController = new AbortController();
        const forwardAbort = () => stepController.abort();
        runController.signal.addEventListener('abort', forwardAbort, { once: true });

        let stepOutput = '';
        let outputTruncated = false;
        let resolvedProvider: AIProviderId | undefined;
        let resolvedModel: string | undefined;
        let stepLatencyMs: number | undefined;
        let stepTokenUsage: TokenUsage | undefined;
        let stepStreamError: { code: string; message: string } | null = null;

        try {
          await gateway.streamChat({
            routingMode: effectiveRoutingMode,
            privacyMode: effectivePrivacyMode,
            provider: request.provider,
            model: request.model,
            message: stepPrompt,
            history: [],
            isPrivateChat: record.isPrivate,
            personality: request.personality,
            projectContext: scopedProjectContext,
            memoryContext: stepOptimization.optimizedMemory,
            ownerId,
            workload: 'specialist_step',
            agentId: step.agentId,
            stepComplexity: step.complexity,
            skipGatewayCache: true,
            signal: stepController.signal,
            requestId: `${planId}:${step.id}:${crypto.randomUUID().slice(0, 8)}`,
            timeoutMs: Math.min(stepTimeoutCap, remainingMs),
            onEvent: (event: AIStreamEvent) => {
              if (event.type === 'meta') {
                resolvedProvider = event.provider;
                resolvedModel = event.model;
              } else if (event.type === 'delta') {
                if (runController.signal.aborted) return;
                if (stepOutput.length >= MAX_STEP_OUTPUT_CHARS) {
                  outputTruncated = true;
                  stepController.abort();
                  return;
                }
                const allowed = MAX_STEP_OUTPUT_CHARS - stepOutput.length;
                const chunk = event.text.length > allowed ? event.text.slice(0, allowed) : event.text;
                if (event.text.length > allowed) {
                  outputTruncated = true;
                }
                stepOutput += chunk;
                options.onEvent({
                  type: 'step_delta',
                  planId,
                  stepId: step.id,
                  text: chunk,
                });
                if (outputTruncated) {
                  stepController.abort();
                }
              } else if (event.type === 'done') {
                stepLatencyMs = event.latencyMs ?? Date.now() - stepStartedMs;
                stepTokenUsage = event.usage;
              } else if (event.type === 'error') {
                stepStreamError = { code: event.code, message: event.message };
              }
            },
          });
        } catch (err) {
          if (runController.signal.aborted && !outputTruncated) {
            // Cancelled, interrupted by lock/disconnect, or global deadline
          } else if (!outputTruncated) {
            const gwErr =
              err instanceof GatewayError
                ? err
                : new GatewayError(
                    'Specialist step failed during provider execution.',
                    502,
                    'STEP_EXECUTION_FAILED',
                    false,
                  );
            stepStreamError = { code: gwErr.code, message: gwErr.message };
          }
        } finally {
          runController.signal.removeEventListener('abort', forwardAbort);
        }

        const stepCompletedIso = new Date().toISOString();
        const elapsedStepMs = stepLatencyMs ?? Date.now() - stepStartedMs;

        if ((runController.signal.aborted || isOwnerCancelled()) && !outputTruncated) {
          if (record.activeInterruptReason && !isEmergencyStopped()) {
            authFailureStopped =
              record.activeInterruptReason === 'session_locked' ? 'session_locked' : 'auth_failed';
            step.status = 'pending';
            break;
          }
          if (outerStreamDisconnected && !isOwnerCancelled() && !deadlineExceeded) {
            step.status = 'pending';
            break;
          }
          if (Date.now() - runStartedMs >= totalDeadlineMs && !isOwnerCancelled()) {
            deadlineExceeded = true;
          }
          cancelledStepIds.add(step.id);
          step.status = 'cancelled';
          options.onEvent({
            type: 'step_cancelled',
            planId,
            stepId: step.id,
            reason: isEmergencyStopped()
              ? 'Step aborted immediately by Emergency Stop.'
              : deadlineExceeded
                ? 'Step aborted because total execution deadline elapsed.'
                : 'Step cancelled by owner.',
          });
          continue;
        }

        if (stepStreamError || !stepOutput.trim()) {
          const errInfo = stepStreamError ?? {
            code: 'EMPTY_STEP_OUTPUT',
            message: 'Provider returned an empty response for this step.',
          };
          failedStepIds.add(step.id);
          if (isQuotaStopErrorCode(errInfo.code)) {
            quotaExhaustedStopped = true;
          }
          const failResult: TaskStepExecutionResult = {
            output: stepOutput.trim(),
            outputTruncated,
            provider: resolvedProvider,
            model: resolvedModel,
            latencyMs: elapsedStepMs,
            tokenUsage: stepTokenUsage,
            errorCode: errInfo.code,
            errorMessage: errInfo.message,
            upstreamStepIds: upstreamResults.map((u) => u.step.id),
            startedAt: stepStartedIso,
            completedAt: stepCompletedIso,
            attempt: attemptNumber,
          };
          step.status = 'failed';
          step.execution = failResult;
          options.onEvent({ type: 'step_failed', planId, stepId: step.id, result: failResult });

          // If owner requested pause while this step failed, pause cleanly before subsequent steps
          if (
            record.pauseRequested &&
            !quotaExhaustedStopped &&
            idx < stepsToQueue.length - 1 &&
            !isOwnerCancelled()
          ) {
            pausedAtBoundary = true;
            break;
          }
          continue;
        }

        // Re-check authoritative cancellation & Emergency Stop epoch before committing step completion or cache entry
        if (isOwnerCancelled()) {
          cancelledStepIds.add(step.id);
          step.status = 'cancelled';
          options.onEvent({
            type: 'step_cancelled',
            planId,
            stepId: step.id,
            reason: isEmergencyStopped()
              ? 'Step discarded because Emergency Stop intervened.'
              : 'Step cancelled by owner.',
          });
          continue;
        }

        if (stepTokenUsage?.source === 'actual' && typeof stepTokenUsage.totalTokens === 'number') {
          record.cumulativeActualTokens += stepTokenUsage.totalTokens;
          record.cumulativeActualStepsCount += 1;
        }

        // Cache ONLY safe, stable, completed, non-truncated non-private specialist outputs
        if (stepCacheKey && !outputTruncated && resolvedProvider && resolvedModel) {
          const stored = tokenEngine.storeCache({
            key: stepCacheKey,
            ownerId,
            workload: 'specialist_step',
            projectId: record.projectId,
            output: stepOutput.trim(),
            provider: resolvedProvider,
            model: resolvedModel,
            routingMode: effectiveRoutingMode,
            complexityTier: stepOptimization.budget.complexityTier,
            originalActualUsage: stepTokenUsage,
            outputTruncated,
          });
          if (stored) {
            record.stepCacheKeys[step.id] = stepCacheKey;
          }
        }

        const okResult: TaskStepExecutionResult = {
          output: stepOutput.trim(),
          outputTruncated,
          provider: resolvedProvider,
          model: resolvedModel,
          latencyMs: elapsedStepMs,
          tokenUsage: stepTokenUsage ?? { source: 'unknown' },
          upstreamStepIds: upstreamResults.map((u) => u.step.id),
          startedAt: stepStartedIso,
          completedAt: stepCompletedIso,
          reused: false,
          cacheKey: stepCacheKey ?? undefined,
          complexityTier: stepOptimization.budget.complexityTier,
          estimatedContextCharsTrimmed: stepOptimization.estimatedContextCharsTrimmed,
          attempt: attemptNumber,
        };
        step.status = 'completed';
        step.execution = okResult;
        record.completedStepsById[step.id] = okResult;
        completedOutputs.set(step.id, { step, output: okResult.output });
        options.onEvent({ type: 'step_completed', planId, stepId: step.id, result: okResult });

        // Safe step-boundary pause check: active step finished cleanly and was preserved!
        if (record.pauseRequested && idx < stepsToQueue.length - 1 && !isOwnerCancelled()) {
          pausedAtBoundary = true;
          break;
        }
      }
    } finally {
      clearTimeout(deadlineTimer);
      options.signal?.removeEventListener('abort', onOuterAbort);
      if (record.activeController === runController) {
        record.activeController = undefined;
      }
      record.activePauseListener = undefined;
      record.activeRunIdempotencyKey = undefined;
      if (validatedIdempotencyKey) {
        record.processedIdempotencyKeys.add(validatedIdempotencyKey);
        if (record.processedIdempotencyKeys.size > MAX_IDEMPOTENCY_KEYS_PER_PLAN) {
          const oldest = record.processedIdempotencyKeys.values().next().value;
          if (oldest) record.processedIdempotencyKeys.delete(oldest);
        }
      }
    }

    const finishedIso = new Date().toISOString();
    record.cumulativeLatencyMs += Date.now() - runStartedMs;

    // Tally authoritative counts across ALL active steps in the plan (including preserved steps)
    let totalCompleted = 0;
    let totalFailed = 0;
    let totalBlocked = 0;
    let totalCancelled = 0;
    let totalPausedPending = 0;
    const completedIds: string[] = [];
    const remainingIds: string[] = [];

    for (const s of orderedSteps) {
      if (record.completedStepsById[s.id]) {
        totalCompleted += 1;
        completedIds.push(s.id);
      } else if (s.status === 'failed') {
        totalFailed += 1;
        remainingIds.push(s.id);
      } else if (s.status === 'blocked') {
        totalBlocked += 1;
        remainingIds.push(s.id);
      } else if (s.status === 'cancelled') {
        totalCancelled += 1;
      } else {
        totalPausedPending += 1;
        remainingIds.push(s.id);
      }
    }

    let finalStatus: 'completed' | 'failed' | 'cancelled' | 'paused' | 'interrupted';
    let stopReason: TaskPlanStopReason;
    let recoveryNotice: string | undefined;

    if (isOwnerCancelled()) {
      finalStatus = 'cancelled';
      stopReason = isEmergencyStopped() ? 'emergency_stop' : 'cancelled_by_owner';
    } else if (authFailureStopped) {
      finalStatus = 'interrupted';
      stopReason = authFailureStopped;
      recoveryNotice =
        authFailureStopped === 'session_locked'
          ? 'Execution stopped immediately because the owner session was locked. Completed steps are preserved in this temporary preview session only.'
          : 'Execution stopped immediately because owner authorization could not be verified.';
    } else if (outerStreamDisconnected && !deadlineExceeded) {
      finalStatus = 'interrupted';
      stopReason = 'stream_disconnected';
      recoveryNotice =
        'Execution stream disconnected before completion. Completed outputs saved locally are preserved, but preview storage is ephemeral and does not guarantee persistent recovery.';
    } else if (pausedAtBoundary && remainingIds.length > 0) {
      finalStatus = 'paused';
      stopReason = 'paused_by_owner';
      recoveryNotice =
        'Paused safely at a step boundary in ephemeral preview memory. Resume within this active server session to continue without repeating completed steps.';
    } else if (quotaExhaustedStopped) {
      finalStatus = 'failed';
      stopReason = 'quota_exhausted';
    } else if (tokenBudgetStopped) {
      finalStatus = 'failed';
      stopReason = 'token_budget_exceeded';
    } else if (liveCallBudgetStopped) {
      finalStatus = 'failed';
      stopReason = 'retry_limit_reached';
    } else if (deadlineExceeded) {
      finalStatus = 'failed';
      stopReason = 'deadline_exceeded';
    } else if (totalFailed > 0 || totalBlocked > 0 || totalCancelled > 0) {
      finalStatus = 'failed';
      stopReason = 'step_failed';
    } else {
      finalStatus = 'completed';
      stopReason = 'completed';
    }

    const tokenUsageSource: 'actual' | 'partial' | 'unknown' =
      record.liveStepCallsUsed === 0 || record.cumulativeActualStepsCount === 0
        ? 'unknown'
        : record.cumulativeActualStepsCount >= record.liveStepCallsUsed
          ? 'actual'
          : 'partial';

    const summary: TaskPlanExecutionSummary = {
      completedSteps: totalCompleted,
      failedSteps: totalFailed,
      cancelledSteps: totalCancelled,
      blockedSteps: totalBlocked,
      pausedSteps: finalStatus === 'paused' ? totalPausedPending : undefined,
      reusedSteps: record.cumulativeReusedSteps,
      totalSteps: orderedSteps.length,
      totalLatencyMs: record.cumulativeLatencyMs,
      actualTotalTokens:
        record.cumulativeActualStepsCount > 0 ? record.cumulativeActualTokens : undefined,
      historicalBaselineTokensAvoided:
        record.cumulativeHistoricalBaselineAvoided > 0
          ? record.cumulativeHistoricalBaselineAvoided
          : undefined,
      estimatedContextCharsTrimmed:
        record.cumulativeEstimatedContextTrimmed > 0
          ? record.cumulativeEstimatedContextTrimmed
          : undefined,
      tokenUsageSource,
      tokenOptimizationApplied: true,
      startedAt: record.firstStartedAt ?? runStartedIso,
      completedAt: finalStatus === 'paused' ? undefined : finishedIso,
      retryCyclesUsed: record.planRetryCycles,
      maxRetryCycles: maxPlanRetryCycles,
      liveStepCallsUsed: record.liveStepCallsUsed,
      maxLiveStepCalls: maxPlanLiveStepCalls,
      tokenBudgetLimit: maxPlanTokenBudget,
      stopReason,
      recoveryNotice,
      persistenceMode: 'ephemeral_memory',
    };

    record.status = finalStatus;
    record.pauseRequested = false;
    record.stopReason = stopReason;
    record.executionSummary = summary;
    record.updatedAt = finishedIso;

    if (finalStatus === 'paused') {
      options.onEvent({
        type: 'execution_paused',
        planId,
        pausedAt: finishedIso,
        completedStepIds: completedIds,
        remainingStepIds: remainingIds,
        summary,
        message: `Paused safely after ${completedIds.length}/${orderedSteps.length} steps. Completed results are preserved.`,
      });
    } else if (finalStatus === 'interrupted') {
      options.onEvent({
        type: 'execution_interrupted',
        planId,
        interruptedAt: finishedIso,
        reason: stopReason,
        summary,
        message:
          recoveryNotice ??
          'Execution was interrupted before completion. Temporary preview storage cannot guarantee persistent recovery.',
      });
    }

    const finishMessage =
      finalStatus === 'cancelled'
        ? stopReason === 'emergency_stop'
          ? 'Plan execution aborted immediately by Emergency Stop. Cancelled plans will never auto-resume after reset.'
          : 'Plan execution cancelled. Cancelled plans cannot be resumed or restarted.'
        : finalStatus === 'paused'
          ? `Paused safely at step boundary (${completedIds.length}/${orderedSteps.length} completed). Resume when ready.`
          : finalStatus === 'interrupted'
            ? recoveryNotice ?? 'Plan execution interrupted.'
            : stopReason === 'quota_exhausted'
              ? 'Plan execution stopped safely because free-tier provider quota was exhausted (zero paid fallback).'
              : stopReason === 'token_budget_exceeded'
                ? `Plan execution stopped safely after reaching the ${maxPlanTokenBudget.toLocaleString()}-token execution budget.`
                : stopReason === 'deadline_exceeded'
                  ? 'Plan execution stopped after reaching the global execution deadline.'
                  : finalStatus === 'failed'
                    ? 'Plan execution finished with failed or blocked steps. Bounded retry is available while preserving completed outputs.'
                    : record.cumulativeReusedSteps > 0
                      ? `All reviewed specialist steps completed (${record.cumulativeReusedSteps} safely reused).`
                      : 'All reviewed specialist steps completed safely.';

    options.onEvent({
      type: 'execution_finished',
      planId,
      status: finalStatus,
      summary,
      stopReason,
      message: finishMessage,
    });

    return summary;
  }
}

export const taskExecutionManager = new TaskExecutionManager();
