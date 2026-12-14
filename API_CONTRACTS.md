# API_CONTRACTS.md — Portable Bloom HTTP & SSE Specifications

All frontend requests target `/api/v1/*`. In AI Studio, `server.ts` (Express) implements these endpoints as a temporary compatibility adapter. The permanent Python FastAPI backend implements the exact same routes, headers, status codes, and SSE event schemas so frontend code requires zero rewrites.

## Global Rules
- **Auth Transport**:
  - **Supabase Owner Mode (`supabase_jwt`)**: Server-managed opaque `HttpOnly` session cookie (`bloom_owner_sid`, `Secure; SameSite=None; Partitioned` on HTTPS; `SameSite=Lax` on local HTTP) plus `X-Requested-With: bloom-client` and `Origin` verification on mutating requests. Access tokens and refresh tokens never enter browser JS or JSON responses. Direct `Authorization: Bearer <es256-jwt>` is also supported for future native/mobile/FastAPI clients.
  - **Isolated Preview Mode (`isolated_owner_gate`, zero Supabase vars set)**: Short-lived in-memory `Authorization: Bearer <jwt>`. Disabled (`403 PREVIEW_AUTH_DISABLED`) whenever any Supabase variable is set.
- **Caching Header**: Every `/api/*` response returns `Cache-Control: no-store, no-cache, must-revalidate, private`.
- **Fail-Closed Policy**: Missing, expired, invalid, revoked, or non-owner sessions return `401`/`403`; partial/invalid Supabase config returns `503 AUTH_CONFIG_INCOMPLETE`.

---

## 1. `GET /api/v1/health`
Public liveness check (no secrets or user data).
- **200 OK**: `{ "ok": true, "service": "bloom-api-adapter" }`

## 2. `GET /api/v1/auth/status`
Inspects current authentication posture and automatically restores/refreshes an active `HttpOnly` Supabase owner session cookie (never returns tokens).
- **200 OK**:
```json
{
  "authMode": "supabase_jwt | supabase_misconfigured | isolated_owner_gate",
  "configured": true,
  "ownerClaimed": true,
  "authenticated": false,
  "ownerId": null,
  "sessionExpiresAt": null,
  "missingConfig": ["SUPABASE_PUBLISHABLE_KEY"],
  "liveInferenceAllowed": false,
  "activeProvider": "gemini",
  "activeModel": "gemini-3.5-flash-lite",
  "runtimeAdapter": "express_compatibility_adapter | fastapi",
  "storageMode": "isolated_browser_preview | supabase_postgres"
}
```

## 3. `POST /api/v1/auth/login` *(Supabase Owner Mode — Public Registration Disabled)*
Authenticates the provisioned single owner via server-side Supabase Auth (`signInWithPassword`), verifies the issued JWT via `SUPABASE_JWKS_URL` (`ES256`, `iss`, `aud: 'authenticated'`, `exp`) and `BLOOM_OWNER_USER_ID`, sets the `HttpOnly` session cookie, and returns non-sensitive session metadata only.
- **Headers**: `X-Requested-With: bloom-client`
- **Request**: `{ "email": "<owner email>", "password": "<owner password>" }`
- **200 OK**: `{ "authenticated": true, "ownerId": "<uuid>", "expiresAt": "<iso>" }`
- **Errors**: `400 INVALID_INPUT`, `401 INVALID_CREDENTIALS`, `403 NON_OWNER_REJECTED` (also revokes upstream session), `403 CSRF_CHECK_FAILED`, `429 RATE_LIMITED`, `502 AUTH_UPSTREAM_UNAVAILABLE`, `503 AUTH_CONFIG_INCOMPLETE`.

## 4. `POST /api/v1/auth/refresh` *(Supabase Owner Mode)*
Proactively rotates the server-held Supabase refresh token, re-verifies the new `ES256` access token against `SUPABASE_JWKS_URL` and `BLOOM_OWNER_USER_ID`, and clears the cookie fail-closed if refresh fails.
- **Headers**: `X-Requested-With: bloom-client`
- **200 OK**: `{ "authenticated": true, "ownerId": "<uuid>", "expiresAt": "<iso>" }`
- **Errors**: `401 UNAUTHORIZED` / `401 SESSION_EXPIRED`, `403 CSRF_CHECK_FAILED`.

## 5. `POST /api/v1/auth/logout` *(CSRF-Protected, Idempotent)*
Revokes the active Supabase session upstream (`/auth/v1/logout`), deletes server session state / preview `jti`, and clears `bloom_owner_sid`.
- **Headers**: `X-Requested-With: bloom-client`
- **200 OK**: `{ "ok": true }`

## 6. `POST /api/v1/auth/claim` & `POST /api/v1/auth/unlock` *(Explicit `BLOOM_AUTH_MODE=preview` Only)*
- `POST /api/v1/auth/claim` is permanently disabled (`403 CLAIM_DISABLED`) to prevent self-service owner-claim bypasses.
- `POST /api/v1/auth/unlock` is active only when `BLOOM_AUTH_MODE=preview` (or zero Supabase vars set) AND `BLOOM_PREVIEW_PASSCODE` (>= 8 chars) is configured on the server; otherwise returns `403 PREVIEW_AUTH_DISABLED` or `503 PREVIEW_PASSCODE_UNCONFIGURED`.

## 7. `GET /api/v1/models`
Returns server-verified, authorized free-tier models for currently enabled providers (never paid, unknown-price, or deprecated models; zero secrets).
- **200 OK**: `{ "provider": "gemini", "defaultModel": "gemini-3.5-flash-lite", "routingMode": "manual | auto", "models": [{ "id": "...", "label": "...", "provider": "gemini", "tier": "free", "pricingTier": "recurring_free", "privacyTier": "cloud_standard", "capabilities": ["chat","fast"], "inputTokenLimit": 1048576, "outputTokenLimit": 65536, "isDefault": true }] }`

## 8. `POST /api/v1/chat/stream` *(Protected — Fail-Closed)*
Requires verified owner session (`HttpOnly` cookie + `X-Requested-With: bloom-client`, or valid Bearer token). Streams SSE (`text/event-stream`).
- **Request**:
```json
{
  "conversationId": "uuid",
  "message": "string (1..12000 chars)",
  "history": [{ "role": "user | assistant", "content": "string" }],
  "routingMode": "auto | manual",
  "privacyMode": "standard | local_only | non_sensitive_community",
  "provider": "gemini",
  "model": "gemini-3.5-flash-lite",
  "isPrivateChat": false,
  "hasAttachments": false,
  "personality": { "assistantName": "Bloom", "stylePreset": "friendly", "responseLength": "balanced", "language": "auto", "customInstructions": "" },
  "projectContext": { "projectId": "uuid", "name": "string", "instructions": "string" },
  "memoryContext": [{ "id": "uuid", "scope": "global | project", "category": "fact", "content": "string" }],
  "clientIdempotencyKey": "uuid"
}
```
- **SSE Frames (`data: <json>\n\n`)**:
  - `{"type":"meta","provider":"groq","model":"openai/gpt-oss-120b","requestId":"uuid","routingMode":"auto","taskProfile":"coding","fallback":{"fromProvider":"gemini","fromModel":"gemini-3.5-flash-lite","toProvider":"groq","toModel":"openai/gpt-oss-120b","reason":"QUOTA_EXHAUSTED"}}`
  - `{"type":"delta","text":"..."}`
  - `{"type":"done","usage":{"promptTokens":10,"completionTokens":20,"totalTokens":30,"source":"actual"},"latencyMs":420,"finishReason":"stop"}`
  - `{"type":"error","code":"QUOTA_EXHAUSTED | CREDITS_EXHAUSTED | UPSTREAM_UNAVAILABLE | TIMEOUT | PARTIAL_STREAM_FAILURE | LOCAL_PROVIDER_UNAVAILABLE | PRIVACY_POLICY_BLOCKED | UPSTREAM_ERROR","message":"...","retryable":true}`
  - Terminal sentinel: `data: [DONE]\n\n`
- **Errors (pre-stream)**: `401 Unauthorized`, `403 CSRF_CHECK_FAILED | PRIVACY_POLICY_BLOCKED`, `409 DUPLICATE_REQUEST`, `503 AUTH_CONFIG_INCOMPLETE | LOCAL_PROVIDER_UNAVAILABLE | NO_AVAILABLE_PROVIDER`, `400 Bad Request` (`INVALID_MESSAGE | MODEL_NOT_ALLOWED | UNKNOWN_PROVIDER`), `501 PROVIDER_NOT_ENABLED | PROVIDER_NOT_CONFIGURED`, `429 Too Many Requests` (`RATE_LIMITED`).

## 9. `GET /api/v1/providers` *(Protected — Owner Auth Required)*
Returns sanitized status for all 9 providers, active routing/privacy config, actual usage counters, and sanitized routing activity (never exposes API keys or prompt text).
- **200 OK**: `{ "config": { ... }, "providers": [ ... ], "activity": [ ... ] }`

## 10. `POST / PATCH /api/v1/providers/config` *(Protected — Owner Auth + CSRF)*
Updates `routingMode`, `privacyMode`, `allowCommunityNonSensitive`, `enabledProviders`, and `authorizedFallbackProviders`. Unconfigured providers and non-opted-in community providers cannot be enabled. Both `POST` (proxy-safe) and `PATCH` (REST contract) are supported.
- **200 OK**: `{ "config": { ... }, "providers": [ ... ], "authorizedModels": [ ... ] }`

## 11. `POST /api/v1/providers/:providerId/test` *(Protected — Owner Auth + CSRF + Rate Limit)*
Runs a live connection health check (and `/api/tags` local model discovery for Ollama) using strictly allowlisted endpoints and redacted diagnostics.
- **200 OK**: `{ "provider": "gemini", "ok": true, "status": "connected", "latencyMs": 240, "message": "...", "discoveredModels": [], "verifiedLive": true }`

## 12. `GET /api/v1/providers/activity` *(Protected — Owner Auth Required)*
Returns the bounded sanitized routing activity ring buffer (max 30 entries; zero prompts, zero secrets).

## 13. `GET /api/v1/agents` *(Protected — Owner Auth Required)*
Returns the modular M09.1 specialist agent registry (`research`, `planning`, `software_dev`, `qa_testing`, `documentation`, `productivity`, `data_analysis`, `security_review`).
- **200 OK**: `{ "executionMode": "planning_only", "agents": [ ... ] }`
- **Errors**: `401 Unauthorized`.

## 14. `POST /api/v1/agents/plan` *(Protected — Owner Auth + CSRF + Rate Limit)*
Runs Bloom's M09.2 central task planning orchestrator through the existing Universal AI Gateway (`<= 8` steps, `22s` timeout, `6,500`-char raw cap, strict JSON + acyclic DAG validation, `AbortSignal` cancellation, standard privacy & memory omission for private plans). Planning only — no delegated execution.
- **Request**: `{ "objective": "...", "preferredAgentIds?": ["..."], "projectId?": "...", "isPrivateChat?": false, "routingMode?": "auto", "privacyMode?": "standard", "provider?": "...", "model?": "...", "personality?": {...}, "projectContext?": {...}, "memoryContext?": [...] }`
- **200 OK**: `{ "plan": { "id": "...", "objective": "...", "summary": "...", "steps": [...], "status": "ready_for_review", "executionNotice": "planning_only_m09_2", ... }, "selectedAgents": [ ... ] }`
- **Errors**: `400 INVALID_OBJECTIVE`, `401 Unauthorized`, `403 CSRF_CHECK_FAILED | PRIVACY_POLICY_BLOCKED`, `422 INVALID_PLAN_OUTPUT`, `429 RATE_LIMITED`, `499 PLAN_CANCELLED`, `502 PLAN_GENERATION_FAILED`.

## 15. Agent Execution & M09.5 Safe Controls *(Protected — Owner Auth + CSRF on mutations + Rate Limit on SSE)*
- `POST /api/v1/agents/plans/:planId/review`: Explicitly transitions a plan to `reviewed` server-side before execution (`409` on terminal/running/paused plans).
- `POST /api/v1/agents/plans/:planId/execute` *(SSE)*: Runs a `reviewed` plan sequentially in DAG order through the free Universal AI Gateway + always-active M06A Token Engine. Supports `idempotencyKey` (`409 DUPLICATE_IDEMPOTENCY_KEY`).
- `POST /api/v1/agents/plans/:planId/pause`: Idempotently requests a safe step-boundary pause (`200 { planId, status: "executing" | "paused", pauseRequested: true, alreadyPaused: boolean, message }`).
- `POST /api/v1/agents/plans/:planId/resume` *(SSE)*: Resumes a `paused` plan from the next uncompleted step while preserving all completed step outputs (`409 PLAN_INTERRUPTED_NO_DURABLE_RECOVERY | PLAN_CANCELLED_TERMINAL`).
- `POST /api/v1/agents/plans/:planId/retry` *(SSE)*: Bounded retry of failed/blocked steps (optional `stepId`) preserving completed steps, enforcing dependency completion, `MAX_RETRIES_PER_STEP = 2`, `MAX_PLAN_RETRY_CYCLES = 2`, live-step cap (`16`), and actual token budget (`24,000`).
- `POST /api/v1/agents/plans/:planId/cancel`: Terminal idempotent cancellation (`cancelled` plans cannot be reviewed, resumed, or retried).
- `POST /api/v1/agents/plans/:planId/revision`: Creates a new `ready_for_review` revision invalidating cached specialist output for `stepId` and downstream dependents.
- `GET /api/v1/agents/plans/runtime-state` *(Owner Auth)*: One-shot ephemeral in-memory status snapshot (`persistenceMode: "ephemeral_memory"`) used on unlock to reconcile stale preview runs honestly as `interrupted`.

## Temporary Compatibility Notes (FastAPI Migration)
1. In FastAPI, remove `/api/v1/auth/claim` and `/api/v1/auth/unlock`; keep `/api/v1/auth/*`, `/api/v1/models`, `/api/v1/providers*`, `/api/v1/agents*`, `/api/v1/health`, and `/api/v1/chat/stream` identical.
2. FastAPI verifies Supabase ECC P-256 (`ES256`) JWTs exclusively against `SUPABASE_JWKS_URL` (validating signature, `alg: ES256`, `iss`, `aud`, `exp`, and immutable `BLOOM_OWNER_USER_ID`) via `Depends(require_owner)`. No legacy `SUPABASE_JWT_SECRET` is required.

