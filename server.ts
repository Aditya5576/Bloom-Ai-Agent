import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  AuthOperationError,
  claimIsolatedOwner,
  clearOwnerSessionCookie,
  enforceChatRateLimit,
  extractSessionCookieId,
  getAuthConfigDiagnostics,
  getAuthMode,
  isOwnerClaimed,
  loginSupabaseOwner,
  logoutSupabaseOwnerSession,
  refreshSupabaseOwnerSession,
  requireOwnerAuth,
  resolveOwnerFromRequest,
  revokeSessionJti,
  setOwnerSessionCookie,
  unlockIsolatedOwner,
  verifyCsrfBoundary,
} from './server/auth.js';
import { GatewayError, aiGateway, chatIdempotencyGuard } from './server/aiGateway.js';
import { isValidAgentId, listAgentDefinitions } from './server/agentRegistry.js';
import { taskExecutionManager } from './server/taskExecutor.js';
import { generateTaskPlan } from './server/taskOrchestrator.js';
import { tokenEngine } from './server/tokenEngine.js';
import {
  CentralPermissionGateway,
  type PermissionActionInput,
  type TrustedPermissionCaller,
} from './server/permissionGateway.js';
import { DeepResearchEngine, ResearchEngineError } from './server/researchEngine.js';
import {
  BrowserAutomationEngine,
  BrowserAutomationError,
} from './server/browserAutomation.js';
import {
  DesktopControlEngine,
  DesktopControlError,
} from './server/desktopControl.js';
import { ALL_PROVIDER_IDS } from './server/providerRegistry.js';
import type {
  AgentId,
  AIChatHistoryTurn,
  AIProviderId,
  AIStreamEvent,
  BrowserActionKind,
  BrowserAdapterId,
  DesktopOperationKind,
  LocalWorkerId,
  MemoryCategory,
  MemoryContextSlice,
  PermissionAdapterDomain,
  PermissionAuditEntry,
  PermissionAuditFilter,
  PermissionAuditSeverity,
  PermissionRiskTier,
  PersonalitySettings,
  PrivacyMode,
  ResearchSearchAdapterId,
  ResearchStreamEvent,
  RoutingMode,
  TaskExecutionStreamEvent,
} from './src/types/bloom.js';

/**
 * Temporary AI Studio Express Compatibility Adapter
 * Implements portable /api/v1/* HTTP & SSE contracts designed to map 1:1
 * to the permanent Python FastAPI backend without frontend changes.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function isValidProviderId(value: unknown): value is AIProviderId {
  return typeof value === 'string' && (ALL_PROVIDER_IDS as readonly string[]).includes(value);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // M10.1–M10.3 Central Permission Gateway (synthetic actions only, 0 AI tokens)
  const permissionGateway = new CentralPermissionGateway({
    planContextResolver: (ownerId, planId, stepId) => {
      let record = null;
      try {
        record = taskExecutionManager.getPlanRecord(ownerId, planId);
      } catch {
        // Fail closed on cross-owner FORBIDDEN_PLAN without leaking plan existence or throwing 500
        return { foundPlan: false };
      }
      if (!record) return { foundPlan: false };
      const matchedStep = stepId ? record.steps.find((s) => s.id === stepId) : undefined;
      return {
        foundPlan: true,
        foundStep: !stepId || Boolean(matchedStep),
        context: {
          planId: record.planId,
          ownerId: record.ownerId,
          projectId: record.projectId,
          isPrivate: record.isPrivate,
          revisionNumber: record.revisionNumber ?? 1,
          ...(matchedStep ? { step: { stepId: matchedStep.id, agentId: matchedStep.agentId } } : {}),
        },
      };
    },
    abortActiveAgentRuns: (ownerId, reason) => {
      researchEngine.abortActiveRunsForOwner(ownerId, 'emergency_stop');
      browserEngine.abortActiveRunsForOwner(ownerId, 'emergency_stop');
      desktopEngine.abortActiveRunsForOwner(ownerId, 'emergency_stop');
      return taskExecutionManager.emergencyStopActiveRunsForOwner(ownerId, reason);
    },
  });

  // M11.1 & M11.2 Deep Research Engine & Multi-Source Intelligence (synthetic preview fixtures only)
  const researchEngine = new DeepResearchEngine({ permissionGateway });

  // M11.3 Browser Automation Foundation (synthetic browser fixtures only; real browser disabled)
  const browserEngine = new BrowserAutomationEngine({ permissionGateway });

  // M12.1 & M12.2 Local Worker Foundation, Desktop Apps & Filesystem (synthetic fixtures only; real OS disabled)
  const desktopEngine = new DesktopControlEngine({ permissionGateway });

  // Propagate Emergency Stop status directly into M09 TaskExecutionManager
  taskExecutionManager.setEmergencyStopChecker((ownerId) =>
    permissionGateway.getEmergencyStopStatus(ownerId),
  );

  // Ensure API responses are never cached by browsers, proxies, or service workers
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Minimal public liveness probe (no secrets or internal metadata)
  app.get('/api/v1/health', (_req, res) => {
    res.json({ ok: true, service: 'bloom-api-adapter' });
  });

  // Authorized free-tier model catalog (no secrets; never includes paid models)
  app.get('/api/v1/models', (_req, res) => {
    const active = aiGateway.getActiveProviderInfo();
    res.json({
      provider: active.provider,
      defaultModel: active.model,
      routingMode: active.routingMode,
      models: aiGateway.getAuthorizedModels(),
    });
  });

  // Protected M06 AI Provider Management Dashboard (requires verified owner auth; zero secrets exposed)
  app.get('/api/v1/providers', requireOwnerAuth, (_req, res) => {
    res.json({
      config: aiGateway.getConfig(),
      providers: aiGateway.getProvidersSummary(),
      authorizedModels: aiGateway.getAuthorizedModels(),
      activity: aiGateway.getRoutingActivity(),
    });
  });

  // Protected M06 Provider Configuration Mutation (requires owner auth + CSRF boundary)
  // Supports both POST (proxy/iframe safe) and PATCH (FastAPI REST contract)
  const handleUpdateProviderConfig: express.RequestHandler = (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = aiGateway.updateConfig({
      routingMode: body.routingMode === 'auto' || body.routingMode === 'manual' ? body.routingMode : undefined,
      privacyMode:
        body.privacyMode === 'standard' ||
        body.privacyMode === 'local_only' ||
        body.privacyMode === 'non_sensitive_community'
          ? body.privacyMode
          : undefined,
      allowCommunityNonSensitive:
        typeof body.allowCommunityNonSensitive === 'boolean'
          ? body.allowCommunityNonSensitive
          : undefined,
      enabledProviders:
        body.enabledProviders && typeof body.enabledProviders === 'object'
          ? body.enabledProviders
          : undefined,
      authorizedFallbackProviders:
        body.authorizedFallbackProviders && typeof body.authorizedFallbackProviders === 'object'
          ? body.authorizedFallbackProviders
          : undefined,
    });

    tokenEngine.invalidateOwnerCache(req.bloomOwner?.ownerId || 'owner', {
      reason: 'provider_config_changed',
    });

    res.json({
      config: updated,
      providers: aiGateway.getProvidersSummary(),
      authorizedModels: aiGateway.getAuthorizedModels(),
      activity: aiGateway.getRoutingActivity(),
    });
  };
  app.patch('/api/v1/providers/config', requireOwnerAuth, handleUpdateProviderConfig);
  app.post('/api/v1/providers/config', requireOwnerAuth, handleUpdateProviderConfig);

  // Protected M06 Live Provider Health / Connection Test (rate-limited + CSRF-protected)
  app.post('/api/v1/providers/:providerId/test', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const providerId = req.params.providerId;
    if (!isValidProviderId(providerId)) {
      res.status(400).json({
        code: 'UNKNOWN_PROVIDER',
        message: 'Unknown provider identifier.',
      });
      return;
    }

    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const result = await aiGateway.testProviderConnection(providerId, controller.signal);
      res.json(result);
    } catch (err) {
      if (err instanceof GatewayError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(502).json({
        code: 'PROVIDER_TEST_FAILED',
        message: 'Unable to test provider connection.',
      });
    }
  });

  // Protected Sanitized Routing Activity Feed (zero prompts, zero secrets)
  app.get('/api/v1/providers/activity', requireOwnerAuth, (_req, res) => {
    res.json({ activity: aiGateway.getRoutingActivity() });
  });

  // Protected M06A Token Engine Telemetry (always active, session-only in-memory stats, fail-closed)
  app.get('/api/v1/token-engine/telemetry', requireOwnerAuth, (req, res) => {
    const ownerId = req.bloomOwner?.ownerId || 'owner';
    res.json(tokenEngine.getTelemetrySnapshot(ownerId));
  });

  // Protected M06A Token Engine Cache Clear / Invalidation (owner-scoped + CSRF)
  const handleInvalidateTokenCache: express.RequestHandler = (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const ownerId = req.bloomOwner?.ownerId || 'owner';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const projectId =
      body.projectId === null
        ? null
        : typeof body.projectId === 'string' && body.projectId.trim()
          ? body.projectId.trim().slice(0, 80)
          : undefined;
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 80)
        : 'manual_clear';

    const clearedEntries = tokenEngine.invalidateOwnerCache(ownerId, {
      projectId,
      reason,
    });
    const snapshot = tokenEngine.getTelemetrySnapshot(ownerId);
    res.status(200).json({
      ok: true,
      clearedEntries,
      cache: snapshot.cache,
    });
  };
  app.post('/api/v1/token-engine/cache/clear', requireOwnerAuth, handleInvalidateTokenCache);
  app.post('/api/v1/token-engine/cache/invalidate', requireOwnerAuth, handleInvalidateTokenCache);

  // Auth posture & automatic session restoration (never returns access/refresh tokens)
  app.get('/api/v1/auth/status', async (req, res) => {
    const mode = getAuthMode();
    const verified = await resolveOwnerFromRequest(req, res);
    const active = aiGateway.getActiveProviderInfo();

    res.json({
      authMode: mode,
      configured: mode === 'supabase_jwt',
      ownerClaimed: isOwnerClaimed(),
      authenticated: Boolean(verified),
      ownerId: verified?.ownerId ?? null,
      sessionExpiresAt: verified?.expiresAt ?? null,
      missingConfig: mode === 'supabase_misconfigured' ? getAuthConfigDiagnostics() : undefined,
      liveInferenceAllowed: Boolean(verified),
      activeProvider: active.provider,
      activeModel: active.model,
      routingMode: active.routingMode,
      authorizedModels: aiGateway.getAuthorizedModels(),
      runtimeAdapter: 'express_compatibility_adapter',
      storageMode: 'isolated_browser_preview',
    });
  });

  // Single-owner Supabase email/password sign-in (sets HttpOnly session cookie; never returns tokens)
  app.post('/api/v1/auth/login', async (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const ipKey = req.ip || 'unknown';

    try {
      const session = await loginSupabaseOwner({
        email,
        password,
        ipKey,
        userAgent: req.headers['user-agent'],
      });
      setOwnerSessionCookie(req, res, session.sid);
      res.status(200).json({
        authenticated: true,
        ownerId: session.ownerId,
        expiresAt: session.expiresAt,
      });
    } catch (err) {
      if (err instanceof AuthOperationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({
        code: 'AUTH_ERROR',
        message: 'Unable to complete sign-in right now.',
      });
    }
  });

  // Proactive server-side Supabase session refresh (rotates refresh token & re-verifies ES256)
  app.post('/api/v1/auth/refresh', async (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    if (getAuthMode() !== 'supabase_jwt') {
      res.status(400).json({
        code: 'REFRESH_UNAVAILABLE',
        message: 'Session refresh is only available in Supabase authentication mode.',
      });
      return;
    }

    const sid = extractSessionCookieId(req);
    if (!sid) {
      res.status(401).json({ code: 'UNAUTHORIZED', message: 'No active owner session.' });
      return;
    }

    const refreshed = await refreshSupabaseOwnerSession(sid, req.headers['user-agent']);
    if (!refreshed) {
      clearOwnerSessionCookie(req, res);
      res.status(401).json({
        code: 'SESSION_EXPIRED',
        message: 'Session expired. Please sign in again.',
      });
      return;
    }

    res.json({
      authenticated: true,
      ownerId: refreshed.ownerId,
      expiresAt: refreshed.expiresAt ?? null,
    });
  });

  // One-time claim for isolated preview gate (disabled when Supabase auth is configured or misconfigured)
  app.post('/api/v1/auth/claim', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const ipKey = req.ip || 'unknown';
    try {
      const result = await claimIsolatedOwner(passcode, ipKey, req.headers['user-agent']);
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof AuthOperationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(400).json({ code: 'CLAIM_REJECTED', message: 'Claim rejected.' });
    }
  });

  // Unlock isolated preview gate (disabled when Supabase auth is configured or misconfigured)
  app.post('/api/v1/auth/unlock', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const ipKey = req.ip || 'unknown';
    try {
      const result = await unlockIsolatedOwner(passcode, ipKey, req.headers['user-agent']);
      res.json(result);
    } catch (err) {
      if (err instanceof AuthOperationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(401).json({ code: 'UNLOCK_REJECTED', message: 'Invalid preview passcode.' });
    }
  });

  // Revoke active owner session (CSRF-checked, clears HttpOnly cookie + upstream Supabase signOut)
  app.post('/api/v1/auth/logout', async (req, res) => {
    const sid = extractSessionCookieId(req);
    if (sid && !verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    // Resolve verified owner BEFORE deleting the session so active runs abort & cache clears in Supabase mode too
    const verified = await resolveOwnerFromRequest(req, res);

    if (sid) {
      await logoutSupabaseOwnerSession(sid);
    }

    if (verified?.jti) {
      revokeSessionJti(verified.jti);
    }
    if (verified?.ownerId) {
      taskExecutionManager.abortActiveRunsForOwner(verified.ownerId, 'session_locked');
      researchEngine.clearOwnerState(verified.ownerId);
      browserEngine.clearOwnerState(verified.ownerId);
      desktopEngine.clearOwnerState(verified.ownerId);
      tokenEngine.invalidateOwnerCache(verified.ownerId, { reason: 'session_logout' });
      permissionGateway.revokeAllForOwner(verified.ownerId, 'session_logout');
    }

    clearOwnerSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Protected streaming AI chat endpoint (fail-closed: requires verified owner auth + rate limit)
  app.post('/api/v1/chat/stream', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 12000) {
      res.status(400).json({
        code: 'INVALID_MESSAGE',
        message: 'Message must be a non-empty string up to 12,000 characters.',
        retryable: false,
      });
      return;
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history: AIChatHistoryTurn[] = rawHistory
      .filter(
        (item: unknown): item is AIChatHistoryTurn =>
          Boolean(item) &&
          typeof item === 'object' &&
          ((item as AIChatHistoryTurn).role === 'user' ||
            (item as AIChatHistoryTurn).role === 'assistant') &&
          typeof (item as AIChatHistoryTurn).content === 'string',
      )
      .slice(-20);

    const routingMode: RoutingMode | undefined =
      req.body?.routingMode === 'auto' || req.body?.routingMode === 'manual'
        ? req.body.routingMode
        : undefined;
    const privacyMode: PrivacyMode | undefined =
      req.body?.privacyMode === 'standard' ||
      req.body?.privacyMode === 'local_only' ||
      req.body?.privacyMode === 'non_sensitive_community'
        ? req.body.privacyMode
        : undefined;
    const provider: AIProviderId | undefined =
      typeof req.body?.provider === 'string' ? (req.body.provider as AIProviderId) : undefined;
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    const clientIdempotencyKey =
      typeof req.body?.clientIdempotencyKey === 'string'
        ? req.body.clientIdempotencyKey
        : undefined;
    const isPrivateChat = Boolean(req.body?.isPrivateChat);
    const hasAttachments = Boolean(req.body?.hasAttachments);
    const bypassCache = Boolean(req.body?.bypassCache);
    const conversationId =
      typeof req.body?.conversationId === 'string' && req.body.conversationId.trim()
        ? req.body.conversationId.trim().slice(0, 80)
        : undefined;

    const rawPersonality =
      req.body?.personality && typeof req.body.personality === 'object'
        ? (req.body.personality as Partial<PersonalitySettings>)
        : undefined;
    const personality: PersonalitySettings | undefined = rawPersonality
      ? {
          assistantName:
            typeof rawPersonality.assistantName === 'string'
              ? rawPersonality.assistantName.slice(0, 40)
              : 'Bloom',
          stylePreset:
            rawPersonality.stylePreset === 'friendly' ||
            rawPersonality.stylePreset === 'professional' ||
            rawPersonality.stylePreset === 'direct' ||
            rawPersonality.stylePreset === 'concise'
              ? rawPersonality.stylePreset
              : 'friendly',
          responseLength:
            rawPersonality.responseLength === 'short' ||
            rawPersonality.responseLength === 'balanced' ||
            rawPersonality.responseLength === 'detailed'
              ? rawPersonality.responseLength
              : 'balanced',
          language:
            rawPersonality.language === 'auto' ||
            rawPersonality.language === 'en' ||
            rawPersonality.language === 'hi' ||
            rawPersonality.language === 'mr' ||
            rawPersonality.language === 'hinglish'
              ? rawPersonality.language
              : 'auto',
          customInstructions:
            typeof rawPersonality.customInstructions === 'string'
              ? rawPersonality.customInstructions.slice(0, 1_200)
              : '',
        }
      : undefined;

    const rawProject =
      req.body?.projectContext && typeof req.body.projectContext === 'object'
        ? (req.body.projectContext as { projectId?: unknown; name?: unknown; instructions?: unknown })
        : undefined;
    const projectContext =
      rawProject && typeof rawProject.projectId === 'string' && rawProject.projectId.trim()
        ? {
            projectId: rawProject.projectId.trim().slice(0, 80),
            name: typeof rawProject.name === 'string' ? rawProject.name.slice(0, 80) : 'Project',
            instructions:
              typeof rawProject.instructions === 'string'
                ? rawProject.instructions.slice(0, 1_200)
                : '',
          }
        : undefined;

    const validCategories = new Set<MemoryCategory>([
      'preference',
      'fact',
      'goal',
      'instruction',
      'decision',
      'summary',
    ]);
    const memoryContext: MemoryContextSlice[] | undefined =
      !isPrivateChat && Array.isArray(req.body?.memoryContext)
        ? req.body.memoryContext
            .filter(
              (m: unknown): m is MemoryContextSlice =>
                Boolean(m) &&
                typeof m === 'object' &&
                typeof (m as MemoryContextSlice).content === 'string' &&
                validCategories.has((m as MemoryContextSlice).category) &&
                ((m as MemoryContextSlice).scope === 'global' ||
                  (m as MemoryContextSlice).scope === 'project'),
            )
            .slice(0, 6)
            .map((m: MemoryContextSlice) => ({
              category: m.category,
              scope: m.scope,
              content: m.content.slice(0, 240),
            }))
        : undefined;

    // Duplicate-request protection scoped per owner + idempotency key
    let scopedIdempotencyKey: string | null = null;
    try {
      scopedIdempotencyKey = chatIdempotencyGuard.acquire(
        req.bloomOwner?.ownerId || 'owner',
        clientIdempotencyKey,
      );
    } catch (err) {
      if (err instanceof GatewayError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(409).json({
        code: 'DUPLICATE_REQUEST',
        message: 'Duplicate request rejected.',
        retryable: false,
      });
      return;
    }

    // Pre-validate routing, privacy permissions, provider status & ₹0 allowlist before opening SSE stream
    try {
      aiGateway.prevalidateRequest({
        routingMode,
        privacyMode,
        provider,
        model,
        message: rawMessage,
        history,
        isPrivateChat,
        hasAttachments,
      });
    } catch (err) {
      chatIdempotencyGuard.release(scopedIdempotencyKey);
      if (err instanceof GatewayError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(400).json({
        code: 'MODEL_NOT_ALLOWED',
        message: 'Request rejected by zero-cost or privacy policy.',
        retryable: false,
      });
      return;
    }

    const requestId = crypto.randomUUID();

    // SSE response setup
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeEvent = (event: AIStreamEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    let streamCompleted = false;
    try {
      await aiGateway.streamChat({
        routingMode,
        privacyMode,
        provider,
        model,
        message: rawMessage,
        history,
        isPrivateChat,
        hasAttachments,
        personality,
        projectContext,
        memoryContext,
        ownerId: req.bloomOwner?.ownerId || 'owner',
        conversationId,
        workload: 'chat',
        bypassCache,
        signal: abortController.signal,
        requestId,
        onEvent: (event) => {
          if (event.type === 'done') streamCompleted = true;
          writeEvent(event);
        },
      });
    } catch (err) {
      if (!abortController.signal.aborted && !res.writableEnded) {
        const gwErr =
          err instanceof GatewayError
            ? err
            : new GatewayError(
                'Unexpected gateway error while streaming.',
                500,
                'INTERNAL_GATEWAY_ERROR',
                true,
              );
        writeEvent({
          type: 'error',
          code: gwErr.code,
          message: gwErr.message,
          retryable: gwErr.retryable,
        });
      }
    } finally {
      if (streamCompleted && !abortController.signal.aborted) {
        chatIdempotencyGuard.markCompleted(scopedIdempotencyKey);
      } else {
        chatIdempotencyGuard.release(scopedIdempotencyKey);
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    }
  });

  // Protected M09.1–M09.3 specialist agent registry (fail-closed)
  app.get('/api/v1/agents', requireOwnerAuth, (_req, res) => {
    res.json({
      executionMode: 'bounded_delegated',
      agents: listAgentDefinitions(),
    });
  });

  // Protected M09.2 central task planning orchestrator (fail-closed, CSRF, rate-limited, cancellable)
  app.post('/api/v1/agents/plan', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const ownerId = req.bloomOwner?.ownerId || 'owner';
    if (permissionGateway.isEmergencyStopActive(ownerId)) {
      const bodyObj = req.body && typeof req.body === 'object' ? req.body : {};
      permissionGateway.recordBlockedPlanExecution(ownerId, {
        action: 'plan_generate',
        projectId: typeof bodyObj.projectId === 'string' ? bodyObj.projectId.trim().slice(0, 80) : null,
        isPrivate: Boolean(bodyObj.isPrivateChat),
      });
      res.status(423).json({
        code: 'EMERGENCY_STOP_ACTIVE',
        message: 'Emergency Stop is active. Reset Emergency Stop explicitly before generating new task plans.',
        retryable: false,
      });
      return;
    }

    const body = req.body ?? {};
    const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
    if (objective.length < 5 || objective.length > 3_000) {
      res.status(400).json({
        code: 'INVALID_OBJECTIVE',
        message: 'Task objective must be between 5 and 3,000 characters.',
      });
      return;
    }

    const preferredAgentIds: AgentId[] | undefined = Array.isArray(body.preferredAgentIds)
      ? body.preferredAgentIds.filter((id: unknown): id is AgentId => isValidAgentId(id)).slice(0, 8)
      : undefined;

    const routingMode: RoutingMode | undefined =
      body.routingMode === 'auto' || body.routingMode === 'manual' ? body.routingMode : undefined;

    const privacyMode: PrivacyMode | undefined =
      body.privacyMode === 'standard' ||
      body.privacyMode === 'local_only' ||
      body.privacyMode === 'non_sensitive_community'
        ? body.privacyMode
        : undefined;

    const provider: AIProviderId | undefined = isValidProviderId(body.provider)
      ? body.provider
      : undefined;

    const model = typeof body.model === 'string' ? body.model.trim() : undefined;
    const isPrivateChat = Boolean(body.isPrivateChat);
    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim().length > 0
        ? body.projectId.trim().slice(0, 80)
        : null;

    const rawPersonality =
      body.personality && typeof body.personality === 'object' ? body.personality : null;
    const personality: PersonalitySettings | undefined = rawPersonality
      ? {
          assistantName:
            typeof rawPersonality.assistantName === 'string'
              ? rawPersonality.assistantName.slice(0, 40)
              : 'Bloom',
          stylePreset:
            rawPersonality.stylePreset === 'friendly' ||
            rawPersonality.stylePreset === 'professional' ||
            rawPersonality.stylePreset === 'direct' ||
            rawPersonality.stylePreset === 'concise'
              ? rawPersonality.stylePreset
              : 'friendly',
          responseLength:
            rawPersonality.responseLength === 'short' ||
            rawPersonality.responseLength === 'balanced' ||
            rawPersonality.responseLength === 'detailed'
              ? rawPersonality.responseLength
              : 'balanced',
          language:
            rawPersonality.language === 'auto' ||
            rawPersonality.language === 'en' ||
            rawPersonality.language === 'hi' ||
            rawPersonality.language === 'mr' ||
            rawPersonality.language === 'hinglish'
              ? rawPersonality.language
              : 'auto',
          customInstructions:
            typeof rawPersonality.customInstructions === 'string'
              ? rawPersonality.customInstructions.slice(0, 1_000)
              : '',
        }
      : undefined;

    const rawProject =
      body.projectContext && typeof body.projectContext === 'object' ? body.projectContext : null;
    const rawProjectContextId =
      rawProject && typeof rawProject.projectId === 'string' && rawProject.projectId.trim()
        ? rawProject.projectId.trim().slice(0, 80)
        : null;
    if (projectId && rawProjectContextId && rawProjectContextId !== projectId) {
      res.status(403).json({
        code: 'PROJECT_SCOPE_MISMATCH',
        message: 'Project context does not match the selected plan project scope.',
      });
      return;
    }
    const projectContext =
      projectId && rawProject && rawProjectContextId === projectId
        ? {
            projectId: rawProjectContextId,
            name: typeof rawProject.name === 'string' ? rawProject.name.slice(0, 80) : 'Project',
            instructions:
              typeof rawProject.instructions === 'string'
                ? rawProject.instructions.slice(0, 1_200)
                : '',
          }
        : undefined;

    const validCategories = new Set<MemoryCategory>([
      'preference',
      'fact',
      'goal',
      'instruction',
      'decision',
      'summary',
    ]);
    const memoryContext: MemoryContextSlice[] | undefined =
      !isPrivateChat && Array.isArray(body.memoryContext)
        ? body.memoryContext
            .filter(
              (m: unknown): m is MemoryContextSlice =>
                Boolean(m) &&
                typeof m === 'object' &&
                typeof (m as MemoryContextSlice).content === 'string' &&
                validCategories.has((m as MemoryContextSlice).category) &&
                ((m as MemoryContextSlice).scope === 'global' ||
                  (m as MemoryContextSlice).scope === 'project'),
            )
            .slice(0, 6)
            .map((m: MemoryContextSlice) => ({
              category: m.category,
              scope: m.scope,
              content: m.content.slice(0, 240),
            }))
        : undefined;

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const result = await generateTaskPlan(
        aiGateway,
        {
          objective,
          preferredAgentIds,
          projectId,
          isPrivateChat,
          routingMode,
          privacyMode,
          provider,
          model,
          personality,
          projectContext,
          memoryContext,
        },
        {
          signal: abortController.signal,
          requestId: crypto.randomUUID(),
          ownerId: req.bloomOwner?.ownerId || 'owner',
        },
      );
      taskExecutionManager.registerGeneratedPlan(req.bloomOwner?.ownerId || 'owner', result.plan);
      if (!res.writableEnded) {
        res.status(200).json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      if (err instanceof GatewayError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(502).json({
        code: 'PLAN_GENERATION_FAILED',
        message: 'Unable to generate structured task plan right now.',
        retryable: true,
      });
    }
  });

  const PLAN_ID_REGEX = /^[a-zA-Z0-9_-]{4,80}$/;

  // Protected M09.3 explicit plan review transition (enforces server-side ready_for_review -> reviewed)
  app.post('/api/v1/agents/plans/:planId/review', requireOwnerAuth, (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const planId = typeof req.params.planId === 'string' ? req.params.planId.trim() : '';
    if (!PLAN_ID_REGEX.test(planId)) {
      res.status(400).json({ code: 'INVALID_PLAN_ID', message: 'Invalid task plan identifier.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const record = taskExecutionManager.reviewPlan(req.bloomOwner?.ownerId || 'owner', planId, {
        objective: typeof body.objective === 'string' ? body.objective : '',
        summary: typeof body.summary === 'string' ? body.summary : undefined,
        projectId: typeof body.projectId === 'string' ? body.projectId : null,
        isPrivate: Boolean(body.isPrivate),
        steps: Array.isArray(body.steps) ? body.steps : [],
      });
      res.status(200).json({
        planId: record.planId,
        status: record.status,
        reviewedAt: record.reviewedAt,
        steps: record.steps,
        projectId: record.projectId,
        isPrivate: record.isPrivate,
      });
    } catch (err) {
      if (err instanceof GatewayError) {
        if (err.code === 'EMERGENCY_STOP_ACTIVE') {
          permissionGateway.recordBlockedPlanExecution(req.bloomOwner?.ownerId || 'owner', {
            action: 'plan_review',
            planId,
            projectId: typeof body.projectId === 'string' ? body.projectId : null,
            isPrivate: Boolean(body.isPrivate),
          });
        }
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(400).json({ code: 'REVIEW_FAILED', message: 'Unable to mark plan as reviewed.' });
    }
  });

  // Protected M09.3 authoritative plan cancellation (aborts active run, prevents restart & propagates M10.3 revocation)
  app.post('/api/v1/agents/plans/:planId/cancel', requireOwnerAuth, (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const planId = typeof req.params.planId === 'string' ? req.params.planId.trim() : '';
    if (!PLAN_ID_REGEX.test(planId)) {
      res.status(400).json({ code: 'INVALID_PLAN_ID', message: 'Invalid task plan identifier.' });
      return;
    }

    try {
      const ownerId = req.bloomOwner?.ownerId || 'owner';
      const result = taskExecutionManager.cancelPlan(ownerId, planId);
      const revocation = permissionGateway.revokeForPlan(ownerId, planId, 'plan_cancelled');
      res.status(200).json({ ...result, revocation });
    } catch (err) {
      if (err instanceof GatewayError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(400).json({ code: 'CANCEL_FAILED', message: 'Unable to cancel task plan.' });
    }
  });

  // Protected M06A Specialist Step Refresh Revision:
  // Preserves terminal state of executed plans, invalidates target step + dependents,
  // and registers a new ready_for_review revision requiring explicit owner review before execution.
  app.post('/api/v1/agents/plans/:planId/revision', requireOwnerAuth, (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const planId = typeof req.params.planId === 'string' ? req.params.planId.trim() : '';
    if (!PLAN_ID_REGEX.test(planId)) {
      res.status(400).json({ code: 'INVALID_PLAN_ID', message: 'Invalid task plan identifier.' });
      return;
    }

    const refreshStepId =
      typeof req.body?.refreshStepId === 'string' ? req.body.refreshStepId.trim().slice(0, 60) : '';
    if (!refreshStepId) {
      res.status(400).json({
        code: 'INVALID_STEP_ID',
        message: 'refreshStepId is required to create a specialist refresh revision.',
      });
      return;
    }

    try {
      const revision = taskExecutionManager.createRefreshRevision(
        req.bloomOwner?.ownerId || 'owner',
        planId,
        refreshStepId,
        aiGateway.tokenEngine,
      );
      res.status(201).json(revision);
    } catch (err) {
      if (err instanceof GatewayError) {
        if (err.code === 'EMERGENCY_STOP_ACTIVE') {
          permissionGateway.recordBlockedPlanExecution(req.bloomOwner?.ownerId || 'owner', {
            action: 'plan_revision',
            planId,
          });
        }
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(400).json({
        code: 'REVISION_FAILED',
        message: 'Unable to create a refreshed execution revision for this step.',
      });
    }
  });

  // One-shot ephemeral runtime-state reconciliation (zero polling; reports in-memory preview state honestly)
  app.get('/api/v1/agents/plans/runtime-state', requireOwnerAuth, (req, res) => {
    const rawIds = typeof req.query.planIds === 'string' ? req.query.planIds : '';
    const planIds = rawIds
      ? rawIds
          .split(',')
          .map((s) => s.trim())
          .filter((s) => PLAN_ID_REGEX.test(s))
          .slice(0, 50)
      : undefined;
    const states = taskExecutionManager.getOwnerRuntimeStates(
      req.bloomOwner?.ownerId || 'owner',
      planIds,
    );
    res.status(200).json({
      persistenceMode: 'ephemeral_memory',
      states,
    });
  });

  // Protected M09.5 safe step-boundary pause request (idempotent)
  app.post('/api/v1/agents/plans/:planId/pause', requireOwnerAuth, (req, res) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const planId = typeof req.params.planId === 'string' ? req.params.planId.trim() : '';
    if (!PLAN_ID_REGEX.test(planId)) {
      res.status(400).json({ code: 'INVALID_PLAN_ID', message: 'Invalid task plan identifier.' });
      return;
    }

    try {
      const result = taskExecutionManager.requestPause(req.bloomOwner?.ownerId || 'owner', planId);
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof GatewayError) {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      res.status(400).json({ code: 'PAUSE_FAILED', message: 'Unable to request plan pause.' });
    }
  });

  const parseExecutionRequestBody = (rawBody: unknown) => {
    const body = rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
    const routingMode: RoutingMode | undefined =
      body.routingMode === 'auto' || body.routingMode === 'manual' ? body.routingMode : undefined;
    const privacyMode: PrivacyMode | undefined =
      body.privacyMode === 'standard' ||
      body.privacyMode === 'local_only' ||
      body.privacyMode === 'non_sensitive_community'
        ? body.privacyMode
        : undefined;
    const provider: AIProviderId | undefined = isValidProviderId(body.provider)
      ? body.provider
      : undefined;
    const model = typeof body.model === 'string' ? body.model.trim() : undefined;

    const rawPersonality =
      body.personality && typeof body.personality === 'object'
        ? (body.personality as Record<string, unknown>)
        : null;
    const personality: PersonalitySettings | undefined = rawPersonality
      ? {
          assistantName:
            typeof rawPersonality.assistantName === 'string'
              ? rawPersonality.assistantName.slice(0, 40)
              : 'Bloom',
          stylePreset:
            rawPersonality.stylePreset === 'friendly' ||
            rawPersonality.stylePreset === 'professional' ||
            rawPersonality.stylePreset === 'direct' ||
            rawPersonality.stylePreset === 'concise'
              ? rawPersonality.stylePreset
              : 'friendly',
          responseLength:
            rawPersonality.responseLength === 'short' ||
            rawPersonality.responseLength === 'balanced' ||
            rawPersonality.responseLength === 'detailed'
              ? rawPersonality.responseLength
              : 'balanced',
          language:
            rawPersonality.language === 'auto' ||
            rawPersonality.language === 'en' ||
            rawPersonality.language === 'hi' ||
            rawPersonality.language === 'mr' ||
            rawPersonality.language === 'hinglish'
              ? rawPersonality.language
              : 'auto',
          customInstructions:
            typeof rawPersonality.customInstructions === 'string'
              ? rawPersonality.customInstructions.slice(0, 800)
              : '',
        }
      : undefined;

    const rawProject =
      body.projectContext && typeof body.projectContext === 'object'
        ? (body.projectContext as Record<string, unknown>)
        : null;
    const projectContext =
      rawProject && typeof rawProject.projectId === 'string' && rawProject.projectId.trim()
        ? {
            projectId: rawProject.projectId.trim().slice(0, 80),
            name: typeof rawProject.name === 'string' ? rawProject.name.slice(0, 80) : 'Project',
            instructions:
              typeof rawProject.instructions === 'string'
                ? rawProject.instructions.slice(0, 1_200)
                : '',
          }
        : undefined;

    const validCategories = new Set<MemoryCategory>([
      'preference',
      'fact',
      'goal',
      'instruction',
      'decision',
      'summary',
    ]);
    const memoryContext: MemoryContextSlice[] | undefined = Array.isArray(body.memoryContext)
      ? body.memoryContext
          .filter(
            (m: unknown): m is MemoryContextSlice =>
              Boolean(m) &&
              typeof m === 'object' &&
              typeof (m as MemoryContextSlice).content === 'string' &&
              validCategories.has((m as MemoryContextSlice).category) &&
              ((m as MemoryContextSlice).scope === 'global' ||
                (m as MemoryContextSlice).scope === 'project'),
          )
          .slice(0, 4)
          .map((m: MemoryContextSlice) => ({
            category: m.category,
            scope: m.scope,
            content: m.content.slice(0, 180),
          }))
      : undefined;

    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : undefined;
    const stepId =
      typeof body.stepId === 'string' && body.stepId.trim()
        ? body.stepId.trim().slice(0, 60)
        : undefined;

    return {
      routingMode,
      privacyMode,
      provider,
      model,
      personality,
      projectContext,
      memoryContext,
      bypassReuse: Boolean(body.bypassReuse),
      idempotencyKey,
      stepId,
    };
  };

  const handlePlanExecutionStream = async (
    req: express.Request,
    res: express.Response,
    mode: 'execute' | 'resume' | 'retry',
  ) => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }

    const planId = typeof req.params.planId === 'string' ? req.params.planId.trim() : '';
    if (!PLAN_ID_REGEX.test(planId)) {
      res.status(400).json({ code: 'INVALID_PLAN_ID', message: 'Invalid task plan identifier.' });
      return;
    }

    const parsed = parseExecutionRequestBody(req.body);
    const ownerId = req.bloomOwner?.ownerId || 'owner';

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    let sseOpened = false;
    const writeEvent = (event: TaskExecutionStreamEvent) => {
      if (res.writableEnded) return;
      if (!sseOpened) {
        sseOpened = true;
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    const verifySessionActive = async (): Promise<boolean> => {
      const activeOwner = await resolveOwnerFromRequest(req, res);
      return Boolean(activeOwner && activeOwner.ownerId === ownerId);
    };

    try {
      if (mode === 'resume') {
        await taskExecutionManager.resumePlan(aiGateway, ownerId, planId, parsed, {
          signal: abortController.signal,
          onEvent: writeEvent,
          verifySessionActive,
        });
      } else if (mode === 'retry') {
        await taskExecutionManager.retryPlan(aiGateway, ownerId, planId, parsed, {
          signal: abortController.signal,
          onEvent: writeEvent,
          verifySessionActive,
        });
      } else {
        await taskExecutionManager.executePlan(aiGateway, ownerId, planId, parsed, {
          signal: abortController.signal,
          onEvent: writeEvent,
          verifySessionActive,
        });
      }
    } catch (err) {
      if (!sseOpened && !res.writableEnded) {
        if (err instanceof GatewayError) {
          if (err.code === 'EMERGENCY_STOP_ACTIVE') {
            const actionMap = {
              execute: 'plan_execute',
              resume: 'plan_resume',
              retry: 'plan_retry',
            } as const;
            permissionGateway.recordBlockedPlanExecution(ownerId, {
              action: actionMap[mode],
              planId,
              projectId: parsed.projectContext?.projectId ?? null,
            });
          }
          res.status(err.status).json({
            code: err.code,
            message: err.message,
            retryable: err.retryable,
          });
          return;
        }
        res.status(500).json({
          code: 'EXECUTION_FAILED',
          message: 'Unable to start bounded plan execution.',
          retryable: false,
        });
        return;
      }
    } finally {
      if (sseOpened && !res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    }
  };

  // Protected M09.3 bounded sequential specialist execution SSE stream (requires reviewed plan)
  app.post('/api/v1/agents/plans/:planId/execute', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    await handlePlanExecutionStream(req, res, 'execute');
  });

  // Protected M09.5 resume paused plan SSE stream (preserves completed steps)
  app.post('/api/v1/agents/plans/:planId/resume', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    await handlePlanExecutionStream(req, res, 'resume');
  });

  // Protected M09.5 bounded retry of failed/blocked steps SSE stream (preserves completed steps)
  app.post('/api/v1/agents/plans/:planId/retry', requireOwnerAuth, enforceChatRateLimit, async (req, res) => {
    await handlePlanExecutionStream(req, res, 'retry');
  });

  // ---------------------------------------------------------------------------
  // M10.1 — Central Permission Gateway Foundation (Synthetic Actions Only)
  // Server-enforced, deny-by-default, deterministic (0 AI tokens consumed).
  // Privacy, agent identity, plan revision, and request origin are derived
  // exclusively from trusted server context — never client flags.
  // ---------------------------------------------------------------------------

  const buildTrustedPermissionCaller = (
    req: express.Request,
    res: express.Response,
  ): TrustedPermissionCaller | null => {
    const owner = req.bloomOwner;
    const sessionId = owner?.sessionId || owner?.jti || '';
    if (!owner?.ownerId || !sessionId) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Verified owner session is required for permission operations.',
      });
      return null;
    }
    return {
      ownerId: owner.ownerId,
      sessionId,
      // Strictly server-assigned; HTTP clients can never spoof agent_runtime or prompt_derived
      requestOrigin: 'owner_ui',
    };
  };

  const extractPermissionInput = (body: Record<string, unknown> | undefined): PermissionActionInput => ({
    capabilityKey: typeof body?.capabilityKey === 'string' ? body.capabilityKey : '',
    resourceTarget: typeof body?.resourceTarget === 'string' ? body.resourceTarget : '',
    actionParams: body?.actionParams,
    projectId: typeof body?.projectId === 'string' ? body.projectId : null,
    planId: typeof body?.planId === 'string' ? body.planId : null,
    stepId: typeof body?.stepId === 'string' ? body.stepId : null,
    // Monotonic strict-only simulation toggle (can only tighten enforcement, never relax server plan privacy)
    simulatePrivateContext: body?.simulatePrivateContext === true,
    ttlSeconds: typeof body?.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
  });

  const enforcePermissionCsrf = (req: express.Request, res: express.Response): boolean => {
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return false;
    }
    return true;
  };

  app.get('/api/v1/permissions/state', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    res.json(permissionGateway.getSnapshot(caller));
  });

  app.post('/api/v1/permissions/evaluate', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const verdict = permissionGateway.evaluate(caller, extractPermissionInput(req.body));
    res.json({
      verdict,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/grants', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const result = permissionGateway.approveOnce(caller, extractPermissionInput(req.body));
    if (!result.approved) {
      res.status(403).json({
        approved: false,
        code: result.verdict.reasonCode,
        message: result.verdict.reason,
        verdict: result.verdict,
        snapshot: permissionGateway.getSnapshot(caller),
      });
      return;
    }
    res.status(201).json({
      approved: true,
      grant: result.grant,
      verdict: result.verdict,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/execute', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const grantId = typeof req.body?.grantId === 'string' ? req.body.grantId : null;
    const result = await permissionGateway.executeSynthetic(caller, {
      ...extractPermissionInput(req.body),
      grantId,
    });
    res.status(result.executed ? 200 : 403).json({
      result,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/grants/revoke-all', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const revokedCount = permissionGateway.revokeAllForOwner(caller.ownerId, 'owner_revoke_all');
    res.json({
      ok: true,
      revokedCount,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/grants/:grantId/revoke', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const grantId = typeof req.params.grantId === 'string' ? req.params.grantId.trim() : '';
    const outcome = permissionGateway.revokeGrant(caller, grantId, 'owner_manual_revoke');
    res.status(outcome.revoked ? 200 : 404).json({
      revoked: outcome.revoked,
      grant: outcome.grant ?? null,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  // ---------------------------------------------------------------------------
  // M10.2 — Approval Dashboard & Synthetic Waiting Execution Endpoints
  // Owner-only Allow Once / Deny, safe resume, expiry, cancellation, zero tokens.
  // ---------------------------------------------------------------------------
  app.post('/api/v1/permissions/requests', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const base = extractPermissionInput(req.body);
    const outcome = permissionGateway.createApprovalRequest(caller, {
      ...base,
      purpose: typeof req.body?.purpose === 'string' ? req.body.purpose : undefined,
      projectLabel: typeof req.body?.projectLabel === 'string' ? req.body.projectLabel : null,
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : null,
    });
    if (!outcome.created) {
      const status =
        outcome.verdict.reasonCode === 'APPROVAL_REQUEST_DUPLICATE'
          ? 409
          : outcome.verdict.reasonCode === 'APPROVAL_QUEUE_FULL'
            ? 429
            : 403;
      res.status(status).json({
        created: false,
        code: outcome.verdict.reasonCode,
        message: outcome.verdict.reason,
        verdict: outcome.verdict,
        existingRequest: outcome.existingRequest ?? null,
        snapshot: permissionGateway.getSnapshot(caller),
      });
      return;
    }
    res.status(201).json({
      created: true,
      request: outcome.request,
      verdict: outcome.verdict,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/requests/:requestId/decide', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const requestId = typeof req.params.requestId === 'string' ? req.params.requestId.trim() : '';
    const rawDecision = req.body?.decision;
    if (rawDecision !== 'allow_once' && rawDecision !== 'deny') {
      res.status(400).json({
        decided: false,
        code: 'INVALID_DECISION',
        message: 'Decision must be explicitly "allow_once" or "deny".',
      });
      return;
    }

    const outcome = await permissionGateway.decideApprovalRequest(caller, requestId, rawDecision, {
      reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
      autoResume: req.body?.autoResume === true,
      ttlSeconds: typeof req.body?.ttlSeconds === 'number' ? req.body.ttlSeconds : undefined,
    });

    const status = outcome.decided
      ? 200
      : outcome.reasonCode === 'APPROVAL_REQUEST_NOT_FOUND'
        ? 404
        : outcome.reasonCode === 'APPROVAL_ALREADY_DECIDED' ||
            outcome.reasonCode === 'APPROVAL_EXPIRED' ||
            outcome.reasonCode === 'GRANT_STALE_REVISION'
          ? 409
          : 403;

    res.status(status).json({
      ...outcome,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/requests/:requestId/resume', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const requestId = typeof req.params.requestId === 'string' ? req.params.requestId.trim() : '';
    const outcome = await permissionGateway.resumeWaitingExecution(caller, requestId);

    const status = outcome.resumed
      ? 200
      : outcome.reasonCode === 'APPROVAL_REQUEST_NOT_FOUND'
        ? 404
        : outcome.reasonCode === 'EXECUTION_ALREADY_COMPLETED' ||
            outcome.reasonCode === 'GRANT_STALE_REVISION' ||
            outcome.reasonCode === 'APPROVAL_EXPIRED' ||
            outcome.reasonCode === 'GRANT_EXPIRED' ||
            outcome.reasonCode === 'GRANT_REPLAY_DETECTED'
          ? 409
          : 403;

    res.status(status).json({
      ...outcome,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/requests/:requestId/cancel', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const requestId = typeof req.params.requestId === 'string' ? req.params.requestId.trim() : '';
    const outcome = permissionGateway.cancelWaitingExecution(
      caller,
      requestId,
      typeof req.body?.reason === 'string' ? req.body.reason : undefined,
    );

    const status = outcome.cancelled
      ? 200
      : outcome.reasonCode === 'APPROVAL_REQUEST_NOT_FOUND'
        ? 404
        : outcome.reasonCode === 'EXECUTION_ALREADY_COMPLETED'
          ? 409
          : 403;

    res.status(status).json({
      ...outcome,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  // ---------------------------------------------------------------------------
  // M10.3 — Central Audit Logs, Emergency Stop & Central Revocation Endpoints
  // Owner-only, CSRF-verified, deterministic (0 AI tokens), redacted & bounded.
  // ---------------------------------------------------------------------------
  const VALID_AUDIT_EVENT_TYPES = new Set<PermissionAuditEntry['eventType']>([
    'evaluate',
    'approve',
    'execute',
    'revoke',
    'revoke_all',
    'revoke_plan_scope',
    'request_approval',
    'decide_allow_once',
    'decide_deny',
    'resume_waiting',
    'cancel_waiting',
    'emergency_stop',
    'emergency_stop_reset',
    'plan_execution_blocked',
  ]);
  const VALID_AUDIT_DECISIONS = new Set<PermissionAuditEntry['decision']>([
    'allowed',
    'requires_approval',
    'approved',
    'denied',
    'revoked',
  ]);
  const VALID_AUDIT_SEVERITIES = new Set<PermissionAuditSeverity>(['info', 'warning', 'critical']);
  const VALID_RISK_TIERS = new Set<PermissionRiskTier>(['auto_safe', 'approval_required', 'restricted']);
  const VALID_DOMAINS = new Set<PermissionAdapterDomain | 'unknown'>([
    'workspace',
    'filesystem',
    'browser',
    'desktop',
    'mcp',
    'account',
    'unknown',
  ]);

  app.get('/api/v1/permissions/audit', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const q = req.query;
    const filter: PermissionAuditFilter = {};

    if (typeof q.eventType === 'string' && VALID_AUDIT_EVENT_TYPES.has(q.eventType as PermissionAuditEntry['eventType'])) {
      filter.eventType = q.eventType as PermissionAuditEntry['eventType'];
    }
    if (typeof q.decision === 'string' && VALID_AUDIT_DECISIONS.has(q.decision as PermissionAuditEntry['decision'])) {
      filter.decision = q.decision as PermissionAuditEntry['decision'];
    }
    if (typeof q.severity === 'string' && VALID_AUDIT_SEVERITIES.has(q.severity as PermissionAuditSeverity)) {
      filter.severity = q.severity as PermissionAuditSeverity;
    }
    if (typeof q.riskTier === 'string' && VALID_RISK_TIERS.has(q.riskTier as PermissionRiskTier)) {
      filter.riskTier = q.riskTier as PermissionRiskTier;
    }
    if (typeof q.domain === 'string' && VALID_DOMAINS.has(q.domain as PermissionAdapterDomain | 'unknown')) {
      filter.domain = q.domain as PermissionAdapterDomain | 'unknown';
    }
    if (typeof q.projectId === 'string' && q.projectId.trim() && q.projectId !== 'all') {
      filter.projectId = q.projectId.trim().slice(0, 80);
    }
    if (typeof q.agentRole === 'string' && q.agentRole.trim() && q.agentRole !== 'all') {
      const role = q.agentRole.trim();
      if (role === 'owner_tester' || role === 'unknown' || isValidAgentId(role)) {
        filter.agentRole = role;
      }
    }
    if (q.privateOnly === 'true' || q.privateOnly === '1') {
      filter.privateOnly = true;
    }
    if (typeof q.search === 'string' && q.search.trim()) {
      filter.search = q.search.trim().slice(0, 64);
    }
    if (typeof q.limit === 'string' && /^\d+$/.test(q.limit)) {
      filter.limit = Number(q.limit);
    }

    res.json(permissionGateway.queryAuditLog(caller, filter));
  });

  app.post('/api/v1/permissions/emergency-stop', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const outcome = permissionGateway.activateEmergencyStop(caller, reason);
    res.status(outcome.activated ? 200 : 403).json({
      ...outcome,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  app.post('/api/v1/permissions/emergency-stop/reset', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!verifyCsrfBoundary(req)) {
      res.status(403).json({
        code: 'CSRF_CHECK_FAILED',
        message: 'Request origin or client header verification failed.',
      });
      return;
    }
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const confirmation =
      typeof req.body?.confirmation === 'string' ? req.body.confirmation.trim() : undefined;
    const expectedEpoch =
      typeof req.body?.expectedEpoch === 'number' && Number.isFinite(req.body.expectedEpoch)
        ? Math.floor(req.body.expectedEpoch)
        : undefined;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;

    const outcome = permissionGateway.resetEmergencyStop(caller, {
      confirmation,
      expectedEpoch,
      reason,
    });

    const status = outcome.reset
      ? 200
      : outcome.reasonCode === 'EMERGENCY_STOP_CONFIRMATION_REQUIRED'
        ? 400
        : outcome.reasonCode === 'EMERGENCY_STOP_NOT_ACTIVE' ||
            outcome.reasonCode === 'EMERGENCY_STOP_RACE_CONFLICT'
          ? 409
          : 403;

    res.status(status).json({
      ...outcome,
      snapshot: permissionGateway.getSnapshot(caller),
    });
  });

  // ---------------------------------------------------------------------------
  // M11.1 & M11.2 — Deep Research Engine & Multi-Source Intelligence Endpoints
  // Owner-only, CSRF-verified, M10 Permission Gateway gated, M06A budgeted,
  // synthetic preview fixtures only (external web retrieval disabled).
  // ---------------------------------------------------------------------------
  app.get('/api/v1/research/state', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    res.json(researchEngine.getSnapshot(caller.ownerId));
  });

  app.post('/api/v1/research/runs', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const validAdapters = new Set<ResearchSearchAdapterId>([
      'synthetic_preview_fixture',
      'local_knowledge_index',
      'duckduckgo_free_html',
      'searxng_self_hosted',
      'wikipedia_open_api',
      'arxiv_open_api',
    ]);
    let adapterId: ResearchSearchAdapterId = 'synthetic_preview_fixture';
    if (body.adapterId !== undefined && body.adapterId !== null && body.adapterId !== '') {
      if (typeof body.adapterId !== 'string' || !validAdapters.has(body.adapterId as ResearchSearchAdapterId)) {
        res.status(400).json({
          code: 'INVALID_RESEARCH_ADAPTER',
          message: `Unknown research adapter "${String(body.adapterId)}".`,
        });
        return;
      }
      adapterId = body.adapterId as ResearchSearchAdapterId;
    }

    const abortController = new AbortController();
    let sseOpened = false;
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const openSse = () => {
      if (sseOpened) return;
      sseOpened = true;
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, no-transform, private');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
    };

    const writeEvent = (event: ResearchStreamEvent) => {
      if (res.writableEnded) return;
      openSse();
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      await researchEngine.runResearch(
        caller,
        {
          query: typeof body.query === 'string' ? body.query : '',
          projectId: typeof body.projectId === 'string' ? body.projectId : null,
          projectName: typeof body.projectName === 'string' ? body.projectName : null,
          isPrivate: body.isPrivate === true,
          adapterId,
          maxSources: typeof body.maxSources === 'number' ? body.maxSources : undefined,
          maxTokenBudget: typeof body.maxTokenBudget === 'number' ? body.maxTokenBudget : undefined,
          deadlineMs: typeof body.deadlineMs === 'number' ? body.deadlineMs : undefined,
        },
        {
          signal: abortController.signal,
          onEvent: writeEvent,
        },
      );
    } catch (err) {
      if (!sseOpened) {
        if (err instanceof ResearchEngineError) {
          res.status(err.status).json({
            code: err.code,
            message: err.message,
            stopReason: err.stopReason,
          });
          return;
        }
        res.status(500).json({
          code: 'RESEARCH_FAILED',
          message: 'Unable to start Deep Research run.',
        });
        return;
      }
      writeEvent({
        type: 'run_error',
        code: err instanceof ResearchEngineError ? err.code : 'RESEARCH_FAILED',
        message: err instanceof Error ? err.message : 'Research run failed.',
      });
    } finally {
      if (sseOpened && !res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    }
  });

  app.post('/api/v1/research/runs/:runId/cancel', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    const outcome = researchEngine.cancelRun(caller.ownerId, runId, 'cancelled_by_owner');
    res.json({
      ...outcome,
      snapshot: researchEngine.getSnapshot(caller.ownerId),
    });
  });

  app.delete('/api/v1/research/history/:runId', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    try {
      const deleted = researchEngine.deleteHistoryEntry(caller.ownerId, runId);
      res.status(deleted ? 200 : 404).json({
        deleted,
        snapshot: researchEngine.getSnapshot(caller.ownerId),
      });
    } catch (err) {
      if (err instanceof ResearchEngineError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ code: 'RESEARCH_DELETE_FAILED', message: 'Unable to delete research history entry.' });
    }
  });

  // ---------------------------------------------------------------------------
  // M11.3 — Browser Automation Foundation Routes
  // Owner-only, CSRF-verified, HTTPS/SSRF/redirect/domain guarded, M10 gated,
  // M06A budgeted, synthetic browser fixtures only (real browser disabled).
  // ---------------------------------------------------------------------------
  app.get('/api/v1/browser/state', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    res.json(browserEngine.getSnapshot(caller.ownerId));
  });

  app.post('/api/v1/browser/execute', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const formValues: Record<string, string> | undefined =
      body.formValues && typeof body.formValues === 'object' && !Array.isArray(body.formValues)
        ? Object.fromEntries(
            Object.entries(body.formValues as Record<string, unknown>)
              .slice(0, 12)
              .map(([k, v]) => [k, String(v ?? '')]),
          )
        : undefined;

    try {
      const run = await browserEngine.executeAction(caller, {
        action: body.action as BrowserActionKind,
        url: typeof body.url === 'string' ? body.url : '',
        adapterId:
          body.adapterId !== undefined && body.adapterId !== null && body.adapterId !== ''
            ? (body.adapterId as BrowserAdapterId)
            : undefined,
        projectId: typeof body.projectId === 'string' ? body.projectId : null,
        isPrivate: body.isPrivate === true,
        formId: typeof body.formId === 'string' ? body.formId : undefined,
        formValues,
        selector: typeof body.selector === 'string' ? body.selector : undefined,
        purpose: typeof body.purpose === 'string' ? body.purpose : undefined,
        grantId: typeof body.grantId === 'string' ? body.grantId : undefined,
        requestApprovalIfNeeded: body.requestApprovalIfNeeded === true,
        maxTokenBudget: typeof body.maxTokenBudget === 'number' ? body.maxTokenBudget : undefined,
        deadlineMs: typeof body.deadlineMs === 'number' ? body.deadlineMs : undefined,
        triggeredByWebContent: body.triggeredByWebContent === true,
      });

      const statusCode =
        run.status === 'completed' || run.status === 'awaiting_approval'
          ? 200
          : run.blockReasonCode === 'EMERGENCY_STOP_ACTIVE'
            ? 423
            : run.status === 'blocked'
              ? 403
              : 400;

      res.status(statusCode).json({
        run,
        snapshot: browserEngine.getSnapshot(caller.ownerId),
      });
    } catch (err) {
      if (err instanceof BrowserAutomationError) {
        res.status(err.status).json({
          code: err.code,
          blockReasonCode: err.blockReasonCode,
          message: err.message,
          snapshot: browserEngine.getSnapshot(caller.ownerId),
        });
        return;
      }
      res.status(500).json({
        code: 'BROWSER_ACTION_FAILED',
        message: 'Unable to execute synthetic browser action.',
      });
    }
  });

  app.post('/api/v1/browser/runs/:runId/cancel', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    const outcome = browserEngine.cancelRun(caller.ownerId, runId, 'cancelled_by_owner');
    res.json({
      ...outcome,
      snapshot: browserEngine.getSnapshot(caller.ownerId),
    });
  });

  app.delete('/api/v1/browser/history/:runId', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    try {
      const deleted = browserEngine.deleteHistoryEntry(caller.ownerId, runId);
      res.status(deleted ? 200 : 404).json({
        deleted,
        snapshot: browserEngine.getSnapshot(caller.ownerId),
      });
    } catch (err) {
      if (err instanceof BrowserAutomationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ code: 'BROWSER_DELETE_FAILED', message: 'Unable to delete browser history entry.' });
    }
  });

  // ---------------------------------------------------------------------------
  // M12.1 & M12.2 — Local Worker Foundation, Desktop Apps & Filesystem Routes
  // Owner-only, CSRF-verified, signed worker envelope, canonical path/symlink
  // guarded, M10 gated, M06A budgeted, synthetic fixtures only (real OS disabled).
  // ---------------------------------------------------------------------------
  app.get('/api/v1/desktop/state', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    res.json(desktopEngine.getSnapshot(caller.ownerId));
  });

  app.post('/api/v1/desktop/execute', requireOwnerAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const run = await desktopEngine.executeOperation(caller, {
        workerId:
          body.workerId !== undefined && body.workerId !== null && body.workerId !== ''
            ? (body.workerId as LocalWorkerId)
            : undefined,
        operation: body.operation as DesktopOperationKind,
        projectId: typeof body.projectId === 'string' ? body.projectId : null,
        isPrivate: body.isPrivate === true,
        appId: typeof body.appId === 'string' ? body.appId : undefined,
        path: typeof body.path === 'string' ? body.path : undefined,
        destinationPath: typeof body.destinationPath === 'string' ? body.destinationPath : undefined,
        newName: typeof body.newName === 'string' ? body.newName : undefined,
        searchQuery: typeof body.searchQuery === 'string' ? body.searchQuery : undefined,
        screenId: typeof body.screenId === 'string' ? body.screenId : undefined,
        screenScope: typeof body.screenScope === 'string' ? (body.screenScope as 'active_window' | 'editor_pane' | 'full_workspace') : undefined,
        clipboardText: typeof body.clipboardText === 'string' ? body.clipboardText : undefined,
        mouseX: typeof body.mouseX === 'number' ? body.mouseX : undefined,
        mouseY: typeof body.mouseY === 'number' ? body.mouseY : undefined,
        mouseButton: typeof body.mouseButton === 'string' ? (body.mouseButton as 'left' | 'right' | 'scroll') : undefined,
        keyboardText: typeof body.keyboardText === 'string' ? body.keyboardText : undefined,
        keyboardShortcut: typeof body.keyboardShortcut === 'string' ? body.keyboardShortcut : undefined,
        command: typeof body.command === 'string' ? body.command : undefined,
        workingDirectory: typeof body.workingDirectory === 'string' ? body.workingDirectory : undefined,
        proposedPatch: typeof body.proposedPatch === 'string' ? body.proposedPatch : undefined,
        debugSymptom: typeof body.debugSymptom === 'string' ? body.debugSymptom : undefined,
        testSuite: typeof body.testSuite === 'string' ? body.testSuite : undefined,
        purpose: typeof body.purpose === 'string' ? body.purpose : undefined,
        grantId: typeof body.grantId === 'string' ? body.grantId : undefined,
        requestApprovalIfNeeded: body.requestApprovalIfNeeded === true,
        maxTokenBudget: typeof body.maxTokenBudget === 'number' ? body.maxTokenBudget : undefined,
        deadlineMs: typeof body.deadlineMs === 'number' ? body.deadlineMs : undefined,
        envelopeNonce: typeof body.envelopeNonce === 'string' ? body.envelopeNonce : undefined,
      });

      const statusCode =
        run.status === 'completed' || run.status === 'awaiting_approval'
          ? 200
          : run.blockReasonCode === 'EMERGENCY_STOP_ACTIVE'
            ? 423
            : run.status === 'blocked'
              ? 403
              : 400;

      res.status(statusCode).json({
        run,
        snapshot: desktopEngine.getSnapshot(caller.ownerId),
      });
    } catch (err) {
      if (err instanceof DesktopControlError) {
        res.status(err.status).json({
          code: err.code,
          blockReasonCode: err.blockReasonCode,
          message: err.message,
          snapshot: desktopEngine.getSnapshot(caller.ownerId),
        });
        return;
      }
      res.status(500).json({
        code: 'DESKTOP_OPERATION_FAILED',
        message: 'Unable to execute synthetic desktop worker operation.',
      });
    }
  });

  app.post('/api/v1/desktop/runs/:runId/cancel', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    const outcome = desktopEngine.cancelRun(caller.ownerId, runId, 'cancelled_by_owner');
    res.json({
      ...outcome,
      snapshot: desktopEngine.getSnapshot(caller.ownerId),
    });
  });

  app.delete('/api/v1/desktop/history/:runId', requireOwnerAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    if (!enforcePermissionCsrf(req, res)) return;
    const caller = buildTrustedPermissionCaller(req, res);
    if (!caller) return;
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    try {
      const deleted = desktopEngine.deleteHistoryEntry(caller.ownerId, runId);
      res.status(deleted ? 200 : 404).json({
        deleted,
        snapshot: desktopEngine.getSnapshot(caller.ownerId),
      });
    } catch (err) {
      if (err instanceof DesktopControlError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ code: 'DESKTOP_DELETE_FAILED', message: 'Unable to delete desktop history entry.' });
    }
  });

  const httpServer = http.createServer(app);

  // Frontend Vite dev middleware or built production static assets
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[bloom] server listening on http://0.0.0.0:${PORT} (authMode=${getAuthMode()})`,
    );
  });
}

startServer().catch((err) => {
  console.error('[bloom] fatal server startup error:', err);
  process.exit(1);
});
