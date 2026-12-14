import type {
  AgentDefinition,
  AgentPlanExecuteRequest,
  AgentPlanPauseResponse,
  AgentPlanRequest,
  AgentPlanResponse,
  AgentPlanRetryRequest,
  AgentPlanReviewRequest,
  AgentPlanRuntimeState,
  AIChatStreamRequest,
  AIProviderId,
  AIStreamEvent,
  AuthStatusResponse,
  AuthorizedModelInfo,
  BrowserActionKind,
  BrowserActionRunRecord,
  BrowserAdapterId,
  BrowserWorkspaceSnapshot,
  DesktopControlWorkspaceSnapshot,
  DesktopOperationKind,
  DesktopOperationRunRecord,
  EmergencyStopPropagationSummary,
  EmergencyStopState,
  GatewayConfigState,
  LocalWorkerId,
  PermissionApprovalGrantSummary,
  PermissionApprovalRequestSummary,
  PermissionAuditFilter,
  PermissionAuditQueryResult,
  PermissionCanonicalParams,
  PermissionEvaluationVerdict,
  PermissionExecuteResult,
  PermissionGatewaySnapshot,
  PermissionReasonCode,
  PrivacyMode,
  ProviderStatusSummary,
  ProviderTestResult,
  ProvidersDashboardResponse,
  ResearchSearchAdapterId,
  ResearchStreamEvent,
  ResearchWorkspaceSnapshot,
  RoutingMode,
  TaskExecutionStreamEvent,
  TaskPlan,
  TaskPlanStep,
  TokenEngineTelemetrySnapshot,
} from '../../types/bloom';

/**
 * Portable Bloom API Client
 * Speaks versioned /api/v1/* contracts identical to the permanent Python FastAPI backend.
 *
 * Security model:
 * - Supabase owner mode uses server-managed HttpOnly session cookies (credentials: 'same-origin')
 *   with X-Requested-With CSRF protection. Access tokens and refresh tokens never enter browser JS.
 * - Isolated preview mode uses a short-lived in-memory Bearer token (never persisted to storage).
 */

export interface AuthTokenResult {
  accessToken: string;
  expiresAt: string;
  ownerId: string;
}

export interface SupabaseLoginResult {
  authenticated: boolean;
  ownerId: string;
  expiresAt: string | null;
}

export class BloomApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, status: number, code = 'API_ERROR', retryable = false) {
    super(message);
    this.name = 'BloomApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function buildHeaders(token: string | null, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'bloom-client',
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchAuthStatus(token: string | null): Promise<AuthStatusResponse> {
  const res = await fetch('/api/v1/auth/status', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new BloomApiError('Unable to check authentication status.', res.status, 'AUTH_STATUS_ERROR');
  }
  return (await res.json()) as AuthStatusResponse;
}

export async function loginSupabaseOwner(
  email: string,
  password: string,
): Promise<SupabaseLoginResult> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: buildHeaders(null),
    credentials: 'same-origin',
    body: JSON.stringify({ email, password }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Sign-in failed.',
      res.status,
      payload.code || 'LOGIN_FAILED',
    );
  }
  return payload as SupabaseLoginResult;
}

export async function refreshOwnerSession(): Promise<SupabaseLoginResult> {
  const res = await fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: buildHeaders(null),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Session expired. Please sign in again.',
      res.status,
      payload.code || 'SESSION_EXPIRED',
    );
  }
  return payload as SupabaseLoginResult;
}

export async function claimIsolatedOwnerSession(passcode: string): Promise<AuthTokenResult> {
  const res = await fetch('/api/v1/auth/claim', {
    method: 'POST',
    headers: buildHeaders(null),
    credentials: 'same-origin',
    body: JSON.stringify({ passcode }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Could not claim isolated preview session.',
      res.status,
      payload.code || 'CLAIM_FAILED',
    );
  }
  return payload as AuthTokenResult;
}

export async function unlockIsolatedOwnerSession(passcode: string): Promise<AuthTokenResult> {
  const res = await fetch('/api/v1/auth/unlock', {
    method: 'POST',
    headers: buildHeaders(null),
    credentials: 'same-origin',
    body: JSON.stringify({ passcode }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Invalid preview passcode.',
      res.status,
      payload.code || 'UNLOCK_FAILED',
    );
  }
  return payload as AuthTokenResult;
}

export async function logoutOwnerSession(token: string | null): Promise<void> {
  await fetch('/api/v1/auth/logout', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  }).catch(() => {
    // Client-side state is cleared immediately regardless of network result
  });
}

export async function streamBloomChat(
  request: AIChatStreamRequest,
  token: string | null,
  onEvent: (event: AIStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/v1/chat/stream', {
    method: 'POST',
    headers: buildHeaders(token, { Accept: 'text/event-stream' }),
    credentials: 'same-origin',
    body: JSON.stringify(request),
    signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new BloomApiError(
      errBody.message || `Request rejected with status ${res.status}.`,
      res.status,
      errBody.code || (res.status === 401 ? 'UNAUTHORIZED' : 'STREAM_ERROR'),
      Boolean(errBody.retryable),
    );
  }

  if (!res.body) {
    throw new BloomApiError('Streaming response body unavailable.', 502, 'EMPTY_STREAM', true);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processFrame = (frame: string): boolean => {
    const dataLines = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());

    if (dataLines.length === 0) return false;
    const raw = dataLines.join('\n');
    if (raw === '[DONE]') return true;

    try {
      const parsed = JSON.parse(raw) as AIStreamEvent;
      onEvent(parsed);
    } catch {
      // Skip malformed SSE frame safely
    }
    return false;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim().length > 0) {
          processFrame(buffer);
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        if (processFrame(frame)) return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchProvidersDashboard(
  token: string | null,
): Promise<ProvidersDashboardResponse> {
  const res = await fetch('/api/v1/providers', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load AI providers.',
      res.status,
      payload.code || 'PROVIDERS_FETCH_FAILED',
    );
  }
  return payload as ProvidersDashboardResponse;
}

export async function updateProvidersConfig(
  token: string | null,
  patch: Partial<{
    routingMode: RoutingMode;
    privacyMode: PrivacyMode;
    allowCommunityNonSensitive: boolean;
    enabledProviders: Partial<Record<AIProviderId, boolean>>;
    authorizedFallbackProviders: Partial<Record<AIProviderId, boolean>>;
  }>,
): Promise<{
  config: GatewayConfigState;
  providers: ProviderStatusSummary[];
  authorizedModels: AuthorizedModelInfo[];
  activity?: ProvidersDashboardResponse['activity'];
}> {
  const res = await fetch('/api/v1/providers/config', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(patch),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to update AI gateway configuration.',
      res.status,
      payload.code || 'PROVIDERS_CONFIG_FAILED',
    );
  }
  return payload as {
    config: GatewayConfigState;
    providers: ProviderStatusSummary[];
    authorizedModels: AuthorizedModelInfo[];
    activity?: ProvidersDashboardResponse['activity'];
  };
}

export async function testProviderConnection(
  token: string | null,
  providerId: AIProviderId,
): Promise<ProviderTestResult> {
  const res = await fetch(`/api/v1/providers/${encodeURIComponent(providerId)}/test`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Connection test failed.',
      res.status,
      payload.code || 'PROVIDER_TEST_FAILED',
    );
  }
  return payload as ProviderTestResult;
}

export async function fetchAgentsRegistry(
  token: string | null,
): Promise<{ executionMode: 'planning_only' | 'bounded_delegated'; agents: AgentDefinition[] }> {
  const res = await fetch('/api/v1/agents', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load specialist agents.',
      res.status,
      payload.code || 'AGENTS_FETCH_FAILED',
    );
  }
  return payload as { executionMode: 'planning_only' | 'bounded_delegated'; agents: AgentDefinition[] };
}

export async function generateAgentTaskPlan(
  request: AgentPlanRequest,
  token: string | null,
  signal: AbortSignal,
): Promise<AgentPlanResponse> {
  const res = await fetch('/api/v1/agents/plan', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(request),
    signal,
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to generate task plan.',
      res.status,
      payload.code || 'PLAN_GENERATION_FAILED',
      Boolean(payload.retryable),
    );
  }
  return payload as AgentPlanResponse;
}

export async function reviewAgentTaskPlan(
  planId: string,
  request: AgentPlanReviewRequest,
  token: string | null,
): Promise<{
  planId: string;
  status: 'reviewed';
  reviewedAt: string;
  steps: TaskPlanStep[];
  projectId: string | null;
  isPrivate: boolean;
}> {
  const res = await fetch(`/api/v1/agents/plans/${encodeURIComponent(planId)}/review`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(request),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to mark plan as reviewed.',
      res.status,
      payload.code || 'REVIEW_FAILED',
      Boolean(payload.retryable),
    );
  }
  return payload as {
    planId: string;
    status: 'reviewed';
    reviewedAt: string;
    steps: TaskPlanStep[];
    projectId: string | null;
    isPrivate: boolean;
  };
}

export async function cancelAgentTaskPlan(
  planId: string,
  token: string | null,
): Promise<{ planId: string; status: 'cancelled'; abortedActiveRun: boolean }> {
  const res = await fetch(`/api/v1/agents/plans/${encodeURIComponent(planId)}/cancel`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to cancel task plan.',
      res.status,
      payload.code || 'CANCEL_FAILED',
    );
  }
  return payload as { planId: string; status: 'cancelled'; abortedActiveRun: boolean };
}

export async function pauseAgentTaskPlan(
  planId: string,
  token: string | null,
): Promise<AgentPlanPauseResponse> {
  const res = await fetch(`/api/v1/agents/plans/${encodeURIComponent(planId)}/pause`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to pause task plan.',
      res.status,
      payload.code || 'PAUSE_FAILED',
    );
  }
  return payload as AgentPlanPauseResponse;
}

export async function fetchAgentPlanRuntimeStates(
  planIds: string[],
  token: string | null,
): Promise<{ persistenceMode: 'ephemeral_memory'; states: AgentPlanRuntimeState[] }> {
  const query =
    planIds.length > 0 ? `?planIds=${encodeURIComponent(planIds.slice(0, 50).join(','))}` : '';
  const res = await fetch(`/api/v1/agents/plans/runtime-state${query}`, {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to inspect active preview plan runtime states.',
      res.status,
      payload.code || 'RUNTIME_STATE_FAILED',
    );
  }
  return payload as { persistenceMode: 'ephemeral_memory'; states: AgentPlanRuntimeState[] };
}

async function consumeTaskExecutionStream(
  url: string,
  request: AgentPlanExecuteRequest | AgentPlanRetryRequest,
  token: string | null,
  onEvent: (event: TaskExecutionStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(token, { Accept: 'text/event-stream' }),
    credentials: 'same-origin',
    body: JSON.stringify(request),
    signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new BloomApiError(
      errBody.message || `Execution rejected with status ${res.status}.`,
      res.status,
      errBody.code || 'EXECUTION_REJECTED',
      Boolean(errBody.retryable),
    );
  }

  if (!res.body) {
    throw new BloomApiError('Execution stream body unavailable.', 502, 'EMPTY_STREAM', false);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processFrame = (frame: string): boolean => {
    const dataLines = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());

    if (dataLines.length === 0) return false;
    const raw = dataLines.join('\n');
    if (raw === '[DONE]') return true;

    try {
      const parsed = JSON.parse(raw) as TaskExecutionStreamEvent;
      onEvent(parsed);
    } catch {
      // Skip malformed SSE frame safely
    }
    return false;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim().length > 0) {
          processFrame(buffer);
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (processFrame(frame)) return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function streamExecuteAgentTaskPlan(
  planId: string,
  request: AgentPlanExecuteRequest,
  token: string | null,
  onEvent: (event: TaskExecutionStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  return consumeTaskExecutionStream(
    `/api/v1/agents/plans/${encodeURIComponent(planId)}/execute`,
    request,
    token,
    onEvent,
    signal,
  );
}

export async function streamResumeAgentTaskPlan(
  planId: string,
  request: AgentPlanExecuteRequest,
  token: string | null,
  onEvent: (event: TaskExecutionStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  return consumeTaskExecutionStream(
    `/api/v1/agents/plans/${encodeURIComponent(planId)}/resume`,
    request,
    token,
    onEvent,
    signal,
  );
}

export async function streamRetryAgentTaskPlan(
  planId: string,
  request: AgentPlanRetryRequest,
  token: string | null,
  onEvent: (event: TaskExecutionStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  return consumeTaskExecutionStream(
    `/api/v1/agents/plans/${encodeURIComponent(planId)}/retry`,
    request,
    token,
    onEvent,
    signal,
  );
}

export async function createAgentPlanRefreshRevision(
  planId: string,
  refreshStepId: string,
  token: string | null,
): Promise<{
  plan: TaskPlan;
  invalidatedStepIds: string[];
  clearedCacheEntries: number;
}> {
  const res = await fetch(`/api/v1/agents/plans/${encodeURIComponent(planId)}/revision`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify({ refreshStepId }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to create refreshed execution revision.',
      res.status,
      payload.code || 'REVISION_FAILED',
      Boolean(payload.retryable),
    );
  }
  return payload as {
    plan: TaskPlan;
    invalidatedStepIds: string[];
    clearedCacheEntries: number;
  };
}

export async function fetchTokenEngineTelemetry(
  token: string | null,
): Promise<TokenEngineTelemetrySnapshot> {
  const res = await fetch('/api/v1/token-engine/telemetry', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load Token Engine telemetry.',
      res.status,
      payload.code || 'TOKEN_TELEMETRY_FAILED',
    );
  }
  return payload as TokenEngineTelemetrySnapshot;
}

export async function clearTokenEngineCache(
  token: string | null,
  options?: { projectId?: string | null; reason?: string },
): Promise<{
  ok: true;
  clearedEntries: number;
  cache: TokenEngineTelemetrySnapshot['cache'];
}> {
  const res = await fetch('/api/v1/token-engine/cache/clear', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(options ?? { reason: 'manual_clear' }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to clear Token Engine cache.',
      res.status,
      payload.code || 'TOKEN_CACHE_CLEAR_FAILED',
    );
  }
  return payload as {
    ok: true;
    clearedEntries: number;
    cache: TokenEngineTelemetrySnapshot['cache'];
  };
}

export async function invalidateTokenEngineCache(
  token: string | null,
  reason: string,
  projectId?: string | null,
): Promise<void> {
  await fetch('/api/v1/token-engine/cache/invalidate', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify({ reason, ...(projectId !== undefined ? { projectId } : {}) }),
    cache: 'no-store',
  }).catch(() => {
    // Best-effort client invalidation notification; cache keys also bind full context hashes server-side
  });
}

/* ---------------------------------------------------------------------------
   M10.1 — Central Permission Gateway Client API (Synthetic Actions Only)
   --------------------------------------------------------------------------- */

export interface PermissionActionClientPayload {
  capabilityKey: string;
  resourceTarget: string;
  actionParams?: PermissionCanonicalParams;
  projectId?: string | null;
  planId?: string | null;
  stepId?: string | null;
  simulatePrivateContext?: boolean;
  ttlSeconds?: number;
}

export async function fetchPermissionGatewayState(
  token: string | null,
): Promise<PermissionGatewaySnapshot> {
  const res = await fetch('/api/v1/permissions/state', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load Permission Gateway state.',
      res.status,
      payload.code || 'PERMISSION_STATE_FAILED',
    );
  }
  return payload as PermissionGatewaySnapshot;
}

export async function evaluateSyntheticPermission(
  token: string | null,
  body: PermissionActionClientPayload,
): Promise<{
  verdict: PermissionEvaluationVerdict;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/evaluate', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to evaluate synthetic permission.',
      res.status,
      payload.code || 'PERMISSION_EVALUATE_FAILED',
    );
  }
  return payload as {
    verdict: PermissionEvaluationVerdict;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function approveSyntheticPermission(
  token: string | null,
  body: PermissionActionClientPayload,
): Promise<{
  approved: boolean;
  grant?: PermissionApprovalGrantSummary;
  verdict: PermissionEvaluationVerdict;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/grants', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403) {
    throw new BloomApiError(
      payload.message || 'Unable to mint approval grant.',
      res.status,
      payload.code || 'PERMISSION_APPROVE_FAILED',
    );
  }
  return payload as {
    approved: boolean;
    grant?: PermissionApprovalGrantSummary;
    verdict: PermissionEvaluationVerdict;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function executeSyntheticPermission(
  token: string | null,
  body: PermissionActionClientPayload & { grantId?: string | null },
): Promise<{
  result: PermissionExecuteResult;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/execute', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403) {
    throw new BloomApiError(
      payload.message || 'Unable to execute synthetic action.',
      res.status,
      payload.code || 'PERMISSION_EXECUTE_FAILED',
    );
  }
  return payload as {
    result: PermissionExecuteResult;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function revokePermissionGrant(
  token: string | null,
  grantId: string,
): Promise<{
  revoked: boolean;
  grant: PermissionApprovalGrantSummary | null;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch(`/api/v1/permissions/grants/${encodeURIComponent(grantId)}/revoke`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new BloomApiError(
      payload.message || 'Unable to revoke permission grant.',
      res.status,
      payload.code || 'PERMISSION_REVOKE_FAILED',
    );
  }
  return payload as {
    revoked: boolean;
    grant: PermissionApprovalGrantSummary | null;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function revokeAllPermissionGrants(
  token: string | null,
): Promise<{
  ok: true;
  revokedCount: number;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/grants/revoke-all', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to revoke active grants.',
      res.status,
      payload.code || 'PERMISSION_REVOKE_ALL_FAILED',
    );
  }
  return payload as {
    ok: true;
    revokedCount: number;
    snapshot: PermissionGatewaySnapshot;
  };
}

/* ---------------------------------------------------------------------------
   M10.2 — Approval Dashboard & Synthetic Waiting Execution Client API
   --------------------------------------------------------------------------- */

export interface CreateApprovalRequestPayload extends PermissionActionClientPayload {
  purpose?: string;
  projectLabel?: string | null;
  idempotencyKey?: string | null;
}

export async function createSyntheticApprovalRequest(
  token: string | null,
  body: CreateApprovalRequestPayload,
): Promise<{
  created: boolean;
  code?: PermissionReasonCode;
  message?: string;
  request?: PermissionApprovalRequestSummary;
  existingRequest?: PermissionApprovalRequestSummary | null;
  verdict: PermissionEvaluationVerdict;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/requests', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403 && res.status !== 409 && res.status !== 429) {
    throw new BloomApiError(
      payload.message || 'Unable to create synthetic approval request.',
      res.status,
      payload.code || 'APPROVAL_REQUEST_CREATE_FAILED',
    );
  }
  return payload as {
    created: boolean;
    code?: PermissionReasonCode;
    message?: string;
    request?: PermissionApprovalRequestSummary;
    existingRequest?: PermissionApprovalRequestSummary | null;
    verdict: PermissionEvaluationVerdict;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function decideSyntheticApprovalRequest(
  token: string | null,
  requestId: string,
  decision: 'allow_once' | 'deny',
  options?: { reason?: string; autoResume?: boolean; ttlSeconds?: number },
): Promise<{
  decided: boolean;
  reasonCode: PermissionReasonCode;
  message: string;
  request?: PermissionApprovalRequestSummary;
  grant?: PermissionApprovalGrantSummary;
  execution?: PermissionExecuteResult;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch(`/api/v1/permissions/requests/${encodeURIComponent(requestId)}/decide`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify({ decision, ...options }),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403 && res.status !== 404 && res.status !== 409) {
    throw new BloomApiError(
      payload.message || 'Unable to submit approval decision.',
      res.status,
      payload.code || 'APPROVAL_DECIDE_FAILED',
    );
  }
  return payload as {
    decided: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
    grant?: PermissionApprovalGrantSummary;
    execution?: PermissionExecuteResult;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function resumeSyntheticWaitingExecution(
  token: string | null,
  requestId: string,
): Promise<{
  resumed: boolean;
  reasonCode: PermissionReasonCode;
  message: string;
  request?: PermissionApprovalRequestSummary;
  execution?: PermissionExecuteResult;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch(`/api/v1/permissions/requests/${encodeURIComponent(requestId)}/resume`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403 && res.status !== 404 && res.status !== 409) {
    throw new BloomApiError(
      payload.message || 'Unable to resume waiting synthetic execution.',
      res.status,
      payload.code || 'APPROVAL_RESUME_FAILED',
    );
  }
  return payload as {
    resumed: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
    execution?: PermissionExecuteResult;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function cancelSyntheticWaitingExecution(
  token: string | null,
  requestId: string,
  reason?: string,
): Promise<{
  cancelled: boolean;
  reasonCode: PermissionReasonCode;
  message: string;
  request?: PermissionApprovalRequestSummary;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch(`/api/v1/permissions/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(reason ? { reason } : {}),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403 && res.status !== 404 && res.status !== 409) {
    throw new BloomApiError(
      payload.message || 'Unable to cancel waiting synthetic execution.',
      res.status,
      payload.code || 'APPROVAL_CANCEL_FAILED',
    );
  }
  return payload as {
    cancelled: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
    snapshot: PermissionGatewaySnapshot;
  };
}

/* ---------------------------------------------------------------------------
   M10.3 — Central Audit Logs, Emergency Stop & Revocation Client API
   --------------------------------------------------------------------------- */

export async function fetchPermissionAuditLog(
  token: string | null,
  filter: PermissionAuditFilter = {},
): Promise<PermissionAuditQueryResult> {
  const params = new URLSearchParams();
  if (filter.eventType && filter.eventType !== 'all') params.set('eventType', filter.eventType);
  if (filter.decision && filter.decision !== 'all') params.set('decision', filter.decision);
  if (filter.severity && filter.severity !== 'all') params.set('severity', filter.severity);
  if (filter.riskTier && filter.riskTier !== 'all') params.set('riskTier', filter.riskTier);
  if (filter.domain && filter.domain !== 'all') params.set('domain', filter.domain);
  if (filter.projectId && filter.projectId !== 'all') params.set('projectId', filter.projectId);
  if (filter.agentRole && filter.agentRole !== 'all') params.set('agentRole', filter.agentRole);
  if (filter.privateOnly) params.set('privateOnly', 'true');
  if (filter.search && filter.search.trim()) params.set('search', filter.search.trim().slice(0, 64));
  if (typeof filter.limit === 'number' && Number.isFinite(filter.limit)) {
    params.set('limit', String(Math.floor(filter.limit)));
  }

  const query = params.toString();
  const res = await fetch(`/api/v1/permissions/audit${query ? `?${query}` : ''}`, {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load security audit feed.',
      res.status,
      payload.code || 'AUDIT_LOG_FETCH_FAILED',
    );
  }
  return payload as PermissionAuditQueryResult;
}

export async function activateEmergencyStop(
  token: string | null,
  reason?: string,
): Promise<{
  activated: boolean;
  alreadyActive: boolean;
  reasonCode: PermissionReasonCode;
  message: string;
  emergencyStop: EmergencyStopState;
  propagation?: EmergencyStopPropagationSummary;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/emergency-stop', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(reason ? { reason } : {}),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 403) {
    throw new BloomApiError(
      payload.message || 'Unable to activate Emergency Stop.',
      res.status,
      payload.code || 'EMERGENCY_STOP_FAILED',
    );
  }
  return payload as {
    activated: boolean;
    alreadyActive: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    emergencyStop: EmergencyStopState;
    propagation?: EmergencyStopPropagationSummary;
    snapshot: PermissionGatewaySnapshot;
  };
}

export async function resetEmergencyStop(
  token: string | null,
  options: { confirmation: string; expectedEpoch?: number; reason?: string },
): Promise<{
  reset: boolean;
  reasonCode: PermissionReasonCode;
  message: string;
  emergencyStop: EmergencyStopState;
  snapshot: PermissionGatewaySnapshot;
}> {
  const res = await fetch('/api/v1/permissions/emergency-stop/reset', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(options),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 400 && res.status !== 403 && res.status !== 409) {
    throw new BloomApiError(
      payload.message || 'Unable to reset Emergency Stop.',
      res.status,
      payload.code || 'EMERGENCY_STOP_RESET_FAILED',
    );
  }
  return payload as {
    reset: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    emergencyStop: EmergencyStopState;
    snapshot: PermissionGatewaySnapshot;
  };
}

/* ---------------------------------------------------------------------------
   M11.1 & M11.2 — Deep Research Engine & Multi-Source Intelligence Client API
   --------------------------------------------------------------------------- */

export interface StartResearchRunPayload {
  query: string;
  projectId?: string | null;
  projectName?: string | null;
  isPrivate?: boolean;
  adapterId?: ResearchSearchAdapterId;
  maxSources?: number;
  maxTokenBudget?: number;
  deadlineMs?: number;
}

export async function fetchResearchWorkspaceState(
  token: string | null,
): Promise<ResearchWorkspaceSnapshot> {
  const res = await fetch('/api/v1/research/state', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load Research Workspace state.',
      res.status,
      payload.code || 'RESEARCH_STATE_FAILED',
    );
  }
  return payload as ResearchWorkspaceSnapshot;
}

export async function streamResearchRun(params: {
  token: string | null;
  body: StartResearchRunPayload;
  signal?: AbortSignal;
  onEvent: (event: ResearchStreamEvent) => void;
}): Promise<void> {
  const res = await fetch('/api/v1/research/runs', {
    method: 'POST',
    headers: buildHeaders(params.token),
    credentials: 'same-origin',
    body: JSON.stringify(params.body),
    signal: params.signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new BloomApiError(
      payload.message || 'Unable to start Deep Research run.',
      res.status,
      payload.code || 'RESEARCH_START_FAILED',
    );
  }

  if (!res.body) {
    throw new BloomApiError('Research stream body unavailable.', 500, 'RESEARCH_STREAM_EMPTY');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';

      for (const chunk of chunks) {
        const line = chunk
          .split('\n')
          .find((l) => l.startsWith('data:'));
        if (!line) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as ResearchStreamEvent;
          params.onEvent(parsed);
        } catch {
          // Ignore malformed chunk defensively
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function cancelResearchRun(
  token: string | null,
  runId: string,
): Promise<{
  cancelled: boolean;
  runId: string;
  snapshot: ResearchWorkspaceSnapshot;
}> {
  const res = await fetch(`/api/v1/research/runs/${encodeURIComponent(runId)}/cancel`, {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to cancel research run.',
      res.status,
      payload.code || 'RESEARCH_CANCEL_FAILED',
    );
  }
  return payload as {
    cancelled: boolean;
    runId: string;
    snapshot: ResearchWorkspaceSnapshot;
  };
}

export async function deleteResearchHistoryEntry(
  token: string | null,
  runId: string,
): Promise<{
  deleted: boolean;
  snapshot: ResearchWorkspaceSnapshot;
}> {
  const res = await fetch(`/api/v1/research/history/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new BloomApiError(
      payload.message || 'Unable to delete research history entry.',
      res.status,
      payload.code || 'RESEARCH_DELETE_FAILED',
    );
  }
  return payload as {
    deleted: boolean;
    snapshot: ResearchWorkspaceSnapshot;
  };
}

/* ---------------------------------------------------------------------------
   M11.3 — Browser Automation Foundation Client API (Synthetic Fixtures Only)
   --------------------------------------------------------------------------- */

export interface ExecuteBrowserActionPayload {
  action: BrowserActionKind;
  url: string;
  adapterId?: BrowserAdapterId;
  projectId?: string | null;
  isPrivate?: boolean;
  formId?: string;
  formValues?: Record<string, string>;
  selector?: string;
  purpose?: string;
  grantId?: string;
  requestApprovalIfNeeded?: boolean;
  maxTokenBudget?: number;
}

export async function fetchBrowserWorkspaceState(
  token: string | null,
): Promise<BrowserWorkspaceSnapshot> {
  const res = await fetch('/api/v1/browser/state', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load Browser Automation Foundation state.',
      res.status,
      payload.code || 'BROWSER_STATE_FAILED',
    );
  }
  return payload as BrowserWorkspaceSnapshot;
}

export async function executeBrowserAction(
  token: string | null,
  body: ExecuteBrowserActionPayload,
): Promise<{
  run: BrowserActionRunRecord;
  snapshot: BrowserWorkspaceSnapshot;
}> {
  const res = await fetch('/api/v1/browser/execute', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (payload && payload.run && payload.snapshot) {
    return payload as {
      run: BrowserActionRunRecord;
      snapshot: BrowserWorkspaceSnapshot;
    };
  }
  throw new BloomApiError(
    payload.message || 'Unable to execute synthetic browser action.',
    res.status,
    payload.code || 'BROWSER_ACTION_FAILED',
  );
}

export async function deleteBrowserHistoryEntry(
  token: string | null,
  runId: string,
): Promise<{
  deleted: boolean;
  snapshot: BrowserWorkspaceSnapshot;
}> {
  const res = await fetch(`/api/v1/browser/history/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new BloomApiError(
      payload.message || 'Unable to delete browser history entry.',
      res.status,
      payload.code || 'BROWSER_DELETE_FAILED',
    );
  }
  return payload as {
    deleted: boolean;
    snapshot: BrowserWorkspaceSnapshot;
  };
}

/* ---------------------------------------------------------------------------
   M12.1 & M12.2 — Local Worker, Desktop Apps & Filesystem Client API
   --------------------------------------------------------------------------- */

export interface ExecuteDesktopOperationPayload {
  workerId?: LocalWorkerId;
  operation: DesktopOperationKind;
  projectId?: string | null;
  isPrivate?: boolean;
  appId?: string;
  path?: string;
  destinationPath?: string;
  newName?: string;
  searchQuery?: string;
  // M12.3 Screen, Clipboard & Input
  screenId?: string;
  screenScope?: 'active_window' | 'editor_pane' | 'full_workspace';
  clipboardText?: string;
  mouseX?: number;
  mouseY?: number;
  mouseButton?: 'left' | 'right' | 'scroll';
  keyboardText?: string;
  keyboardShortcut?: string;
  // M12.4 Terminal & Coding
  command?: string;
  workingDirectory?: string;
  proposedPatch?: string;
  debugSymptom?: string;
  testSuite?: string;
  purpose?: string;
  grantId?: string;
  requestApprovalIfNeeded?: boolean;
  maxTokenBudget?: number;
}

export async function fetchDesktopControlState(
  token: string | null,
): Promise<DesktopControlWorkspaceSnapshot> {
  const res = await fetch('/api/v1/desktop/state', {
    method: 'GET',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BloomApiError(
      payload.message || 'Unable to load Desktop Control workspace state.',
      res.status,
      payload.code || 'DESKTOP_STATE_FAILED',
    );
  }
  return payload as DesktopControlWorkspaceSnapshot;
}

export async function executeDesktopOperation(
  token: string | null,
  body: ExecuteDesktopOperationPayload,
): Promise<{
  run: DesktopOperationRunRecord;
  snapshot: DesktopControlWorkspaceSnapshot;
}> {
  const res = await fetch('/api/v1/desktop/execute', {
    method: 'POST',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (payload && payload.run && payload.snapshot) {
    return payload as {
      run: DesktopOperationRunRecord;
      snapshot: DesktopControlWorkspaceSnapshot;
    };
  }
  throw new BloomApiError(
    payload.message || 'Unable to execute synthetic desktop operation.',
    res.status,
    payload.code || 'DESKTOP_OPERATION_FAILED',
  );
}

export async function deleteDesktopHistoryEntry(
  token: string | null,
  runId: string,
): Promise<{
  deleted: boolean;
  snapshot: DesktopControlWorkspaceSnapshot;
}> {
  const res = await fetch(`/api/v1/desktop/history/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
    headers: buildHeaders(token),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new BloomApiError(
      payload.message || 'Unable to delete desktop history entry.',
      res.status,
      payload.code || 'DESKTOP_DELETE_FAILED',
    );
  }
  return payload as {
    deleted: boolean;
    snapshot: DesktopControlWorkspaceSnapshot;
  };
}




