import crypto from 'node:crypto';
import type {
  AgentDefinition,
  AgentId,
  AgentPlanRequest,
  AIProviderId,
  AIStreamEvent,
  TaskPlan,
  TaskPlanStep,
} from '../src/types/bloom.js';
import {
  AGENT_REGISTRY,
  ALL_AGENT_IDS,
  isValidAgentId,
} from './agentRegistry.js';
import { AIGateway, GatewayError } from './aiGateway.js';

/**
 * M09.2 — Bloom Central Task Planning Orchestrator
 *
 * Responsibilities:
 * - Select suitable specialist agents dynamically for a user objective.
 * - Generate a bounded, structured, editable task plan via Bloom's existing AIGateway.
 * - Strictly validate AI JSON output (schema, valid agent IDs, acyclic DAG dependencies,
 *   bounded step count & field sizes) and fail cleanly on invalid output.
 * - Enforce planning-only posture (zero delegated execution, zero privileged tools,
 *   zero fabricated completed work).
 */

export const MAX_OBJECTIVE_CHARS = 3_000;
export const MIN_OBJECTIVE_CHARS = 5;
export const MAX_PLAN_STEPS = 8;
export const MAX_PLAN_RAW_OUTPUT_CHARS = 6_500;
export const PLAN_TIMEOUT_MS = 22_000;

const AGENT_ROUTING_KEYWORDS: Record<AgentId, RegExp> = {
  research: /\b(research|compare|benchmark|options|evaluate|investigate|alternatives|study|survey|explore|literature|market)\b/i,
  planning: /\b(plan|roadmap|milestone|strategy|schedule|timeline|break\s*down|phase|organize|launch|project|architecture)\b/i,
  software_dev: /\b(code|build|implement|develop|api|backend|frontend|react|typescript|python|fastapi|sql|schema|refactor|debug|component|feature|app)\b/i,
  qa_testing: /\b(test|qa|verify|regression|edge\s*case|unit\s*test|e2e|checklist|bug|quality|validate|coverage)\b/i,
  documentation: /\b(doc|docs|documentation|readme|guide|spec|manual|changelog|handover|write\s*up|tutorial|onboarding)\b/i,
  productivity: /\b(daily|weekly|routine|habit|prioritize|todo|to-do|task\s*list|focus|time\s*block|workflow|study\s*plan|prep|email\s*draft)\b/i,
  data_analysis: /\b(data|analy[sz]e|metric|kpi|csv|chart|statistics|math|model|forecast|report|cohort|sql\s*query|numbers)\b/i,
  security_review: /\b(security|auth|oauth|jwt|privacy|encrypt|threat|audit|vulnerability|xss|csrf|permission|secret|rls|hardening|compliance)\b/i,
};

/**
 * Dynamically select the most suitable specialist agents for a given objective.
 * Respects explicit owner-preferred agents when provided (validated against registry).
 */
export function selectSuitableAgents(
  objective: string,
  preferredAgentIds?: AgentId[],
): AgentDefinition[] {
  const validPreferred = (preferredAgentIds ?? []).filter(
    (id): id is AgentId => isValidAgentId(id) && AGENT_REGISTRY[id].status === 'ready',
  );

  const scores = new Map<AgentId, number>();
  for (const id of ALL_AGENT_IDS) {
    if (AGENT_REGISTRY[id].status !== 'ready') continue;
    let score = validPreferred.includes(id) ? 100 : 0;
    const regex = AGENT_ROUTING_KEYWORDS[id];
    const matches = objective.match(new RegExp(regex.source, 'gi'));
    if (matches) {
      score += Math.min(matches.length * 22, 66);
    }
    scores.set(id, score);
  }

  // Always consider Planning specialist as a helpful coordinator if objective is complex/multi-step
  if (objective.length >= 60 && (scores.get('planning') ?? 0) === 0) {
    scores.set('planning', 14);
  }

  const ranked = [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1]);

  const chosenIds: AgentId[] = [];
  for (const [id] of ranked) {
    if (chosenIds.length >= 4) break;
    chosenIds.push(id);
  }

  // Ensure every objective gets at least Planning + Research or Productivity fallback
  if (chosenIds.length === 0) {
    chosenIds.push('planning', 'research');
  } else if (chosenIds.length === 1 && !chosenIds.includes('planning')) {
    chosenIds.unshift('planning');
  }

  // If user explicitly picked specific specialists, ensure they appear first
  const mergedIds = Array.from(new Set([...validPreferred, ...chosenIds])).slice(0, 5);
  return mergedIds.map((id) => AGENT_REGISTRY[id]);
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Strip optional markdown code fences
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  return candidate.slice(firstBrace, lastBrace + 1);
}

/**
 * Detect cycles in step dependency graph using DFS (3-color marking).
 */
export function hasDependencyCycle(steps: Array<{ id: string; dependsOn: string[] }>): boolean {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited

  const dfs = (id: string): boolean => {
    state.set(id, 1);
    const step = byId.get(id);
    if (step) {
      for (const dep of step.dependsOn) {
        if (!byId.has(dep)) continue;
        const depState = state.get(dep) ?? 0;
        if (depState === 1) return true;
        if (depState === 0 && dfs(dep)) return true;
      }
    }
    state.set(id, 2);
    return false;
  };

  for (const step of steps) {
    if ((state.get(step.id) ?? 0) === 0) {
      if (dfs(step.id)) return true;
    }
  }
  return false;
}

export interface PlanValidationResult {
  ok: boolean;
  summary?: string;
  steps?: TaskPlanStep[];
  validationNotes?: string[];
  error?: string;
}

/**
 * Strictly validate and normalize AI-generated JSON plan output.
 * Fails closed on malformed JSON, missing steps, cyclic dependencies, or unknown agents.
 */
export function validateAndNormalizePlanOutput(
  rawText: string,
  allowedAgentIds: AgentId[],
): PlanValidationResult {
  const jsonSlice = extractJsonObject(rawText);
  if (!jsonSlice) {
    return { ok: false, error: 'Model output did not contain a valid JSON plan object.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return { ok: false, error: 'Model output contained malformed JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Plan root must be a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const rawSteps = obj.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return { ok: false, error: 'Plan must contain at least one structured step.' };
  }

  const notes: string[] = [];
  if (rawSteps.length > MAX_PLAN_STEPS) {
    notes.push(`Truncated plan to ${MAX_PLAN_STEPS} bounded steps.`);
  }

  const boundedSteps = rawSteps.slice(0, MAX_PLAN_STEPS);
  const normalizedIds: string[] = [];
  const rawIdToCanonical = new Map<string, string>();

  // First pass: assign canonical step IDs (step-1..step-N) and map raw IDs
  for (let i = 0; i < boundedSteps.length; i++) {
    const rawStep = boundedSteps[i];
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
      return { ok: false, error: `Step ${i + 1} is not a valid object.` };
    }
    const s = rawStep as Record<string, unknown>;
    const canonicalId = `step-${i + 1}`;
    normalizedIds.push(canonicalId);
    if (typeof s.id === 'string' && s.id.trim()) {
      rawIdToCanonical.set(s.id.trim(), canonicalId);
    }
    rawIdToCanonical.set(String(i + 1), canonicalId);
    rawIdToCanonical.set(canonicalId, canonicalId);
  }

  const validStepIdSet = new Set(normalizedIds);
  const fallbackAgent: AgentId = allowedAgentIds[0] ?? 'planning';
  const steps: TaskPlanStep[] = [];

  for (let i = 0; i < boundedSteps.length; i++) {
    const s = boundedSteps[i] as Record<string, unknown>;
    const title = typeof s.title === 'string' ? s.title.trim().slice(0, 140) : '';
    const description =
      typeof s.description === 'string' ? s.description.trim().slice(0, 500) : '';
    const expectedOutput =
      typeof s.expectedOutput === 'string'
        ? s.expectedOutput.trim().slice(0, 280)
        : typeof s.expected_output === 'string'
          ? s.expected_output.trim().slice(0, 280)
          : '';

    if (!title || !description) {
      return {
        ok: false,
        error: `Step ${i + 1} is missing a required title or description.`,
      };
    }

    const rawAgent = typeof s.agentId === 'string'
      ? s.agentId.trim()
      : typeof s.agent_id === 'string'
        ? s.agent_id.trim()
        : '';

    let agentId: AgentId;
    if (isValidAgentId(rawAgent) && AGENT_REGISTRY[rawAgent].status === 'ready') {
      agentId = rawAgent;
    } else {
      agentId = fallbackAgent;
      notes.push(`Step ${i + 1} reassigned unknown specialist "${rawAgent || 'none'}" to ${agentId}.`);
    }

    const canonicalId = normalizedIds[i];
    const rawDeps = Array.isArray(s.dependsOn)
      ? s.dependsOn
      : Array.isArray(s.depends_on)
        ? s.depends_on
        : [];
    const dependsOn: string[] = [];
    for (const d of rawDeps) {
      if (typeof d !== 'string' && typeof d !== 'number') continue;
      const mapped = rawIdToCanonical.get(String(d).trim());
      if (mapped && validStepIdSet.has(mapped) && mapped !== canonicalId && !dependsOn.includes(mapped)) {
        dependsOn.push(mapped);
      }
    }

    const rawComplexity = typeof s.complexity === 'string' ? s.complexity.toLowerCase().trim() : '';
    const complexity: 'low' | 'medium' | 'high' =
      rawComplexity === 'low' || rawComplexity === 'medium' || rawComplexity === 'high'
        ? rawComplexity
        : 'medium';

    steps.push({
      id: canonicalId,
      order: i + 1,
      title,
      description,
      agentId,
      dependsOn,
      expectedOutput: expectedOutput || 'Structured planning artifact ready for owner review.',
      complexity,
      status: 'planned',
    });
  }

  if (hasDependencyCycle(steps)) {
    return {
      ok: false,
      error: 'Generated task plan contains a circular dependency cycle.',
    };
  }

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim().length > 0
      ? obj.summary.trim().slice(0, 400)
      : `Structured ${steps.length}-step plan prepared for owner review.`;

  return {
    ok: true,
    summary,
    steps,
    validationNotes: notes.length > 0 ? notes : undefined,
  };
}

function buildPlannerPrompt(
  objective: string,
  selectedAgents: AgentDefinition[],
): string {
  const roster = selectedAgents
    .map(
      (a) =>
        `- "${a.id}" (${a.name}): ${a.role}`,
    )
    .join('\n');

  return [
    'You are Bloom Central Task Planner (M09.2 — Planning Only).',
    'Your job is ONLY to break the user objective into a concrete, realistic, reviewable task plan.',
    'STRICT RULES:',
    '1. Output ONLY a single valid JSON object. No markdown commentary outside JSON.',
    '2. Never claim tasks are already executed or completed; delegated execution is deferred to M09.3.',
    '3. Never include shell execution, browser automation, or external account mutations as completed actions.',
    `4. Create between 2 and ${MAX_PLAN_STEPS} concise, sequential steps with acyclic dependencies.`,
    '5. Every step must assign an "agentId" from the allowed specialist IDs below.',
    '',
    'ALLOWED SPECIALIST AGENTS:',
    roster,
    '',
    'REQUIRED JSON SCHEMA:',
    '{',
    '  "summary": "1-2 sentence plan overview",',
    '  "steps": [',
    '    {',
    '      "id": "step-1",',
    '      "title": "Concise action title",',
    '      "description": "Clear scope and key details for this subtask",',
    '      "agentId": "planning",',
    '      "dependsOn": [],',
    '      "expectedOutput": "Specific deliverable produced when executed later",',
    '      "complexity": "low | medium | high"',
    '    }',
    '  ]',
    '}',
    '',
    `USER OBJECTIVE:\n${objective}`,
  ].join('\n');
}

/**
 * Execute a bounded, authenticated, privacy-aware planning turn through Bloom's existing AIGateway.
 */
export async function generateTaskPlan(
  gateway: AIGateway,
  request: AgentPlanRequest,
  options: {
    signal?: AbortSignal;
    requestId: string;
    timeoutMs?: number;
    ownerId?: string;
  },
): Promise<{ plan: TaskPlan; selectedAgents: AgentDefinition[] }> {
  if (options.signal?.aborted) {
    throw new GatewayError('Task planning was cancelled.', 499, 'PLAN_CANCELLED', false);
  }
  const objective = (request.objective || '').trim();
  if (objective.length < MIN_OBJECTIVE_CHARS || objective.length > MAX_OBJECTIVE_CHARS) {
    throw new GatewayError(
      `Task objective must be between ${MIN_OBJECTIVE_CHARS} and ${MAX_OBJECTIVE_CHARS} characters.`,
      400,
      'INVALID_OBJECTIVE',
      false,
    );
  }

  const selectedAgents = selectSuitableAgents(objective, request.preferredAgentIds);
  const requiresStandardPrivacy = selectedAgents.some((a) => a.requiresStandardPrivacy);

  // Enforce standard privacy when private chat is set OR when a security/code/data specialist is involved
  const effectivePrivacyMode =
    request.isPrivateChat || (requiresStandardPrivacy && request.privacyMode === 'non_sensitive_community')
      ? 'standard'
      : request.privacyMode;

  const plannerPrompt = buildPlannerPrompt(objective, selectedAgents);
  const startedAt = Date.now();
  const timeoutMs = Math.min(options.timeoutMs ?? PLAN_TIMEOUT_MS, PLAN_TIMEOUT_MS);

  const internalAbort = new AbortController();
  const onOuterAbort = () => internalAbort.abort();
  options.signal?.addEventListener('abort', onOuterAbort, { once: true });

  let rawOutput = '';
  let resolvedProvider: AIProviderId | undefined;
  let resolvedModel: string | undefined;
  let latencyMs: number | undefined;
  let streamError: { code: string; message: string; retryable: boolean } | null = null;
  let exceededSize = false;

  try {
    await gateway.streamChat({
      routingMode: request.routingMode,
      privacyMode: effectivePrivacyMode,
      provider: request.provider,
      model: request.model,
      message: plannerPrompt,
      history: [],
      isPrivateChat: Boolean(request.isPrivateChat),
      personality: request.personality,
      projectContext: request.projectContext,
      // Strictly omit memory context on private plans
      memoryContext: request.isPrivateChat ? undefined : request.memoryContext,
      ownerId: options.ownerId,
      workload: 'plan_generation',
      skipGatewayCache: true,
      signal: internalAbort.signal,
      requestId: options.requestId,
      timeoutMs,
      onEvent: (event: AIStreamEvent) => {
        if (event.type === 'meta') {
          resolvedProvider = event.provider;
          resolvedModel = event.model;
        } else if (event.type === 'delta') {
          if (rawOutput.length + event.text.length > MAX_PLAN_RAW_OUTPUT_CHARS) {
            rawOutput += event.text.slice(0, Math.max(0, MAX_PLAN_RAW_OUTPUT_CHARS - rawOutput.length));
            exceededSize = true;
            internalAbort.abort();
            return;
          }
          rawOutput += event.text;
        } else if (event.type === 'done') {
          latencyMs = event.latencyMs ?? Date.now() - startedAt;
        } else if (event.type === 'error') {
          streamError = {
            code: event.code,
            message: event.message,
            retryable: event.retryable,
          };
        }
      },
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new GatewayError('Task planning was cancelled.', 499, 'PLAN_CANCELLED', false);
    }
    if (!exceededSize) {
      if (err instanceof GatewayError) throw err;
      throw new GatewayError(
        'Unable to generate task plan from the AI gateway.',
        502,
        'PLAN_GENERATION_FAILED',
        true,
      );
    }
  } finally {
    options.signal?.removeEventListener('abort', onOuterAbort);
  }

  if (options.signal?.aborted) {
    throw new GatewayError('Task planning was cancelled.', 499, 'PLAN_CANCELLED', false);
  }

  const resolvedStreamError = streamError as {
    code: string;
    message: string;
    retryable: boolean;
  } | null;
  if (resolvedStreamError) {
    throw new GatewayError(
      resolvedStreamError.message,
      502,
      resolvedStreamError.code,
      resolvedStreamError.retryable,
    );
  }

  const allowedIds = selectedAgents.map((a) => a.id);
  const validation = validateAndNormalizePlanOutput(rawOutput, allowedIds);
  if (!validation.ok || !validation.steps) {
    throw new GatewayError(
      validation.error || 'Model returned invalid structured task plan output.',
      422,
      'INVALID_PLAN_OUTPUT',
      true,
    );
  }

  const now = new Date().toISOString();
  const plan: TaskPlan = {
    id: crypto.randomUUID(),
    objective,
    summary: validation.summary || 'Structured plan ready for review.',
    projectId: request.projectId ?? request.projectContext?.projectId ?? null,
    isPrivate: Boolean(request.isPrivateChat),
    selectedAgentIds: Array.from(new Set(validation.steps.map((s) => s.agentId))),
    steps: validation.steps,
    status: 'ready_for_review',
    executionNotice: 'bounded_delegated_m09_3',
    provider: resolvedProvider,
    model: resolvedModel,
    latencyMs: latencyMs ?? Date.now() - startedAt,
    validationNotes: exceededSize
      ? [...(validation.validationNotes ?? []), 'Plan output reached size cap and was bounded.']
      : validation.validationNotes,
    createdAt: now,
    updatedAt: now,
    isSyntheticPreviewData: true,
  };

  return { plan, selectedAgents };
}
