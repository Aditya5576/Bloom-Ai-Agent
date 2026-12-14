import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import {
  SignJWT,
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose';
import type { AuthMode } from '../src/types/bloom.js';

export interface VerifiedOwnerContext {
  ownerId: string;
  authMode: AuthMode;
  jti?: string;
  sessionId?: string;
  expiresAt?: string;
}

declare global {
  namespace Express {
    interface Request {
      bloomOwner?: VerifiedOwnerContext;
    }
  }
}

export const SESSION_COOKIE_NAME = 'bloom_owner_sid';

const ISOLATED_ISSUER = 'bloom-isolated-preview';
const ISOLATED_AUDIENCE = 'bloom-owner';
const ISOLATED_OWNER_ID = 'isolated-dev-owner';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2h isolated preview absolute lifetime
const SESSION_IDLE_MS = 30 * 60 * 1000; // 30m idle timeout
const SUPABASE_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days (refresh session lifetime)
const ACCESS_TOKEN_REFRESH_SKEW_MS = 90 * 1000; // proactively refresh 90s before expiry
const MAX_ACTIVE_SESSIONS = 3;

const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const AUTH_MAX_FAILED_ATTEMPTS = 5;
const CHAT_RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const CHAT_MAX_REQUESTS_PER_WINDOW = 25;

// Ephemeral per-process signing key for isolated preview session tokens only
const isolatedSigningKey = crypto.randomBytes(32);

interface StoredPasscodeHash {
  salt: string;
  hashHex: string;
}

interface ActivePreviewSession {
  jti: string;
  ownerId: string;
  uaHash: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export interface ServerSupabaseSession {
  sid: string;
  ownerId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAtMs: number;
  uaHash: string;
  createdAt: number;
  lastSeenAt: number;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export class AuthOperationError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'AuthOperationError';
    this.status = status;
    this.code = code;
  }
}

const activePreviewSessions = new Map<string, ActivePreviewSession>();
const activeSupabaseSessions = new Map<string, ServerSupabaseSession>();
const revokedJtis = new Set<string>();
const failedAuthAttempts = new Map<string, RateBucket>();
const chatRateBuckets = new Map<string, RateBucket>();

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedJwksUrl = '';

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface SupabaseConfigState {
  url: string;
  publishableKey: string;
  jwksUrl: string;
  ownerId: string;
  anySet: boolean;
  configured: boolean;
  missingOrInvalid: string[];
}

export function getSupabaseConfigState(): SupabaseConfigState {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const publishableKey = (process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const jwksUrl = (process.env.SUPABASE_JWKS_URL || '').trim();
  const ownerId = (process.env.BLOOM_OWNER_USER_ID || '').trim();

  const anySet = Boolean(url || publishableKey || jwksUrl || ownerId);
  const missingOrInvalid: string[] = [];

  if (!url || !isSafeHttpsUrl(url)) missingOrInvalid.push('SUPABASE_URL');
  if (!publishableKey) missingOrInvalid.push('SUPABASE_PUBLISHABLE_KEY');
  if (!jwksUrl || !isSafeHttpsUrl(jwksUrl)) missingOrInvalid.push('SUPABASE_JWKS_URL');
  if (!ownerId) missingOrInvalid.push('BLOOM_OWNER_USER_ID');

  const configured = anySet && missingOrInvalid.length === 0;
  return { url, publishableKey, jwksUrl, ownerId, anySet, configured, missingOrInvalid };
}

export function getExplicitAuthMode(): '' | 'preview' | 'supabase' | 'invalid' {
  const raw = (process.env.BLOOM_AUTH_MODE || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'preview' || raw === 'supabase') return raw;
  return 'invalid';
}

export function getAuthConfigDiagnostics(): string[] {
  const explicit = getExplicitAuthMode();
  if (explicit === 'invalid') return ['BLOOM_AUTH_MODE'];
  const cfg = getSupabaseConfigState();
  return cfg.missingOrInvalid;
}

function getEnvPreviewPasscode(): string {
  return (process.env.BLOOM_PREVIEW_PASSCODE || '').trim();
}

export function getAuthMode(): AuthMode {
  const explicit = getExplicitAuthMode();
  if (explicit === 'preview') {
    return 'isolated_owner_gate';
  }
  if (explicit === 'invalid') {
    return 'supabase_misconfigured';
  }

  const cfg = getSupabaseConfigState();
  if (explicit === 'supabase') {
    return cfg.configured ? 'supabase_jwt' : 'supabase_misconfigured';
  }

  // No automatic fallback to preview when any Supabase config is present
  if (cfg.configured) return 'supabase_jwt';
  if (cfg.anySet) return 'supabase_misconfigured';
  return 'isolated_owner_gate';
}

export function isOwnerClaimed(): boolean {
  const mode = getAuthMode();
  if (mode === 'supabase_jwt') return true;
  if (mode === 'supabase_misconfigured') return false;
  // Self-service owner-claim bypass is disabled: require explicit server-side BLOOM_PREVIEW_PASSCODE (>= 8 chars)
  return getEnvPreviewPasscode().length >= 8;
}

function createServerSupabaseClient(url: string, publishableKey: string) {
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function hashUserAgent(userAgent?: string): string {
  return crypto
    .createHash('sha256')
    .update((userAgent || 'unknown').slice(0, 256))
    .digest('hex');
}

function verifyPasscodeMatch(candidate: string): boolean {
  const envPasscode = getEnvPreviewPasscode();
  if (envPasscode.length < 8) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

function isAuthRateLimited(ipKey: string): boolean {
  const now = Date.now();
  const record = failedAuthAttempts.get(ipKey);
  if (!record || now > record.resetAt) return false;
  return record.count >= AUTH_MAX_FAILED_ATTEMPTS;
}

function recordAuthFailure(ipKey: string): void {
  const now = Date.now();
  const record = failedAuthAttempts.get(ipKey);
  if (!record || now > record.resetAt) {
    failedAuthAttempts.set(ipKey, { count: 1, resetAt: now + AUTH_RATE_WINDOW_MS });
  } else {
    record.count += 1;
  }
}

function clearAuthFailures(ipKey: string): void {
  failedAuthAttempts.delete(ipKey);
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || forwardedProto === 'https';
}

export function setOwnerSessionCookie(req: Request, res: Response, sid: string): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sid)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SUPABASE_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearOwnerSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifyCsrfBoundary(req: Request): boolean {
  // Require custom X-Requested-With header for browser cookie-authenticated mutations
  if (req.headers['x-requested-with'] !== 'bloom-client') {
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const expectedHost = String(
        req.headers['x-forwarded-host'] || req.headers.host || '',
      )
        .split(',')[0]
        .trim();
      if (expectedHost && originHost !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Verifies a Supabase ECC P-256 (ES256) JWT using a public-key JWKS resolver.
 * Strictly validates: algorithm === ES256, cryptographic signature, issuer,
 * audience ('authenticated'), expiry, and immutable BLOOM_OWNER_USER_ID match.
 */
export async function verifySupabaseEs256Jwt(
  token: string,
  keyResolver: JWTVerifyGetKey | CryptoKey,
  supabaseUrl: string,
  expectedOwnerId: string,
): Promise<VerifiedOwnerContext | null> {
  const normalizedUrl = supabaseUrl.trim().replace(/\/+$/, '');
  if (!normalizedUrl || !expectedOwnerId) return null;

  const expectedIssuer = `${normalizedUrl}/auth/v1`;
  try {
    const { payload } = await jwtVerify(token, keyResolver as JWTVerifyGetKey, {
      algorithms: ['ES256'],
      issuer: expectedIssuer,
      audience: 'authenticated',
    });

    if (!payload.sub || payload.sub !== expectedOwnerId) {
      return null;
    }

    return {
      ownerId: payload.sub,
      authMode: 'supabase_jwt',
      jti: typeof payload.jti === 'string' ? payload.jti : undefined,
      expiresAt:
        typeof payload.exp === 'number'
          ? new Date(payload.exp * 1000).toISOString()
          : undefined,
    };
  } catch {
    return null;
  }
}

function getRemoteSupabaseJwks(jwksUrl: string): ReturnType<typeof createRemoteJWKSet> {
  if (!cachedJwks || cachedJwksUrl !== jwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }
  return cachedJwks;
}

function enforceSupabaseSessionCap(): void {
  const now = Date.now();
  for (const [sid, s] of activeSupabaseSessions.entries()) {
    if (now - s.lastSeenAt > SUPABASE_COOKIE_MAX_AGE_SECONDS * 1000) {
      activeSupabaseSessions.delete(sid);
    }
  }
  if (activeSupabaseSessions.size < MAX_ACTIVE_SESSIONS) return;
  const oldest = [...activeSupabaseSessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
  if (oldest) activeSupabaseSessions.delete(oldest.sid);
}

async function bestEffortUpstreamSignOut(
  url: string,
  publishableKey: string,
  accessToken: string,
): Promise<void> {
  try {
    await fetch(`${url}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });
  } catch {
    // Best-effort upstream revocation; server session is always deleted locally
  }
}

/**
 * Supabase Email/Password Login (Single-Owner, Fail-Closed)
 * - Uses official @supabase/supabase-js with SUPABASE_PUBLISHABLE_KEY.
 * - Immediately verifies returned JWT with ES256 JWKS + BLOOM_OWNER_USER_ID.
 * - Never returns or logs password, access_token, or refresh_token.
 */
export async function loginSupabaseOwner(params: {
  email: string;
  password: string;
  ipKey: string;
  userAgent?: string;
}): Promise<{ sid: string; ownerId: string; expiresAt: string }> {
  const mode = getAuthMode();
  if (mode === 'supabase_misconfigured') {
    throw new AuthOperationError(
      'Authentication configuration is incomplete. Verify Supabase environment variables.',
      503,
      'AUTH_CONFIG_INCOMPLETE',
    );
  }
  if (mode !== 'supabase_jwt') {
    throw new AuthOperationError(
      'Supabase owner authentication is not configured in this preview.',
      400,
      'SUPABASE_AUTH_NOT_ACTIVE',
    );
  }

  if (isAuthRateLimited(params.ipKey)) {
    throw new AuthOperationError(
      'Too many failed sign-in attempts. Please wait before trying again.',
      429,
      'RATE_LIMITED',
    );
  }

  const email = params.email.trim().toLowerCase();
  const password = params.password;
  if (!email || !email.includes('@') || !password) {
    recordAuthFailure(params.ipKey);
    throw new AuthOperationError('Valid email and password are required.', 400, 'INVALID_INPUT');
  }

  const cfg = getSupabaseConfigState();
  const supabase = createServerSupabaseClient(cfg.url, cfg.publishableKey);

  let data: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['data'];
  let error: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['error'];
  try {
    const response = await supabase.auth.signInWithPassword({ email, password });
    data = response.data;
    error = response.error;
  } catch {
    throw new AuthOperationError(
      'Unable to reach Supabase authentication service.',
      502,
      'AUTH_UPSTREAM_UNAVAILABLE',
    );
  }

  if (error || !data.session?.access_token || !data.session?.refresh_token) {
    recordAuthFailure(params.ipKey);
    throw new AuthOperationError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const jwks = getRemoteSupabaseJwks(cfg.jwksUrl);
  const verified = await verifySupabaseEs256Jwt(
    data.session.access_token,
    jwks,
    cfg.url,
    cfg.ownerId,
  );

  if (!verified) {
    recordAuthFailure(params.ipKey);
    await bestEffortUpstreamSignOut(cfg.url, cfg.publishableKey, data.session.access_token);
    throw new AuthOperationError(
      'This account is not authorized as the Bloom owner.',
      403,
      'NON_OWNER_REJECTED',
    );
  }

  clearAuthFailures(params.ipKey);
  enforceSupabaseSessionCap();

  const sid = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const accessExpiresAtMs = verified.expiresAt
    ? new Date(verified.expiresAt).getTime()
    : data.session.expires_at
      ? data.session.expires_at * 1000
      : now + 55 * 60 * 1000;

  activeSupabaseSessions.set(sid, {
    sid,
    ownerId: verified.ownerId,
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    accessExpiresAtMs,
    uaHash: hashUserAgent(params.userAgent),
    createdAt: now,
    lastSeenAt: now,
  });

  return {
    sid,
    ownerId: verified.ownerId,
    expiresAt: new Date(accessExpiresAtMs).toISOString(),
  };
}

/**
 * Refreshes an active server-side Supabase session using the stored refresh_token
 * and re-validates the newly rotated ES256 access token against SUPABASE_JWKS_URL
 * and BLOOM_OWNER_USER_ID.
 */
export async function refreshSupabaseOwnerSession(
  sid: string,
  userAgent?: string,
): Promise<VerifiedOwnerContext | null> {
  const cfg = getSupabaseConfigState();
  if (!cfg.configured) return null;

  const session = activeSupabaseSessions.get(sid);
  if (!session) return null;

  if (session.uaHash !== hashUserAgent(userAgent)) {
    return null;
  }

  const supabase = createServerSupabaseClient(cfg.url, cfg.publishableKey);
  let data: Awaited<ReturnType<typeof supabase.auth.refreshSession>>['data'];
  let error: Awaited<ReturnType<typeof supabase.auth.refreshSession>>['error'];
  try {
    const response = await supabase.auth.refreshSession({
      refresh_token: session.refreshToken,
    });
    data = response.data;
    error = response.error;
  } catch {
    return null;
  }

  if (error || !data.session?.access_token || !data.session?.refresh_token) {
    activeSupabaseSessions.delete(sid);
    return null;
  }

  const jwks = getRemoteSupabaseJwks(cfg.jwksUrl);
  const verified = await verifySupabaseEs256Jwt(
    data.session.access_token,
    jwks,
    cfg.url,
    cfg.ownerId,
  );

  if (!verified) {
    activeSupabaseSessions.delete(sid);
    await bestEffortUpstreamSignOut(cfg.url, cfg.publishableKey, data.session.access_token);
    return null;
  }

  const now = Date.now();
  const nextExpMs = verified.expiresAt
    ? new Date(verified.expiresAt).getTime()
    : data.session.expires_at
      ? data.session.expires_at * 1000
      : now + 55 * 60 * 1000;

  session.accessToken = data.session.access_token;
  session.refreshToken = data.session.refresh_token;
  session.accessExpiresAtMs = nextExpMs;
  session.lastSeenAt = now;

  return {
    ...verified,
    sessionId: sid,
    expiresAt: new Date(nextExpMs).toISOString(),
  };
}

export async function logoutSupabaseOwnerSession(sid: string): Promise<void> {
  const session = activeSupabaseSessions.get(sid);
  activeSupabaseSessions.delete(sid);
  if (!session) return;

  const cfg = getSupabaseConfigState();
  if (cfg.configured) {
    await bestEffortUpstreamSignOut(cfg.url, cfg.publishableKey, session.accessToken);
  }
}

/* ---------------------------------------------------------------------------
   Isolated Preview Passcode Gate (Active ONLY when zero Supabase vars are set)
   --------------------------------------------------------------------------- */

function pruneExpiredPreviewSessions(now = Date.now()): void {
  for (const [jti, session] of activePreviewSessions.entries()) {
    if (now > session.expiresAt || now - session.lastSeenAt > SESSION_IDLE_MS) {
      activePreviewSessions.delete(jti);
      revokedJtis.add(jti);
    }
  }
}

function enforcePreviewSessionCap(): void {
  pruneExpiredPreviewSessions();
  if (activePreviewSessions.size < MAX_ACTIVE_SESSIONS) return;
  const oldest = [...activePreviewSessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
  if (oldest) {
    activePreviewSessions.delete(oldest.jti);
    revokedJtis.add(oldest.jti);
  }
}

export async function mintIsolatedOwnerToken(userAgent?: string): Promise<{
  accessToken: string;
  expiresAt: string;
  ownerId: string;
}> {
  enforcePreviewSessionCap();

  const now = Date.now();
  const expiresAtMs = now + SESSION_TTL_MS;
  const expSeconds = Math.floor(expiresAtMs / 1000);
  const jti = crypto.randomUUID();

  activePreviewSessions.set(jti, {
    jti,
    ownerId: ISOLATED_OWNER_ID,
    uaHash: hashUserAgent(userAgent),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: expiresAtMs,
  });

  const accessToken = await new SignJWT({ scope: 'bloom:owner:preview' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISOLATED_ISSUER)
    .setAudience(ISOLATED_AUDIENCE)
    .setSubject(ISOLATED_OWNER_ID)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(expSeconds)
    .sign(isolatedSigningKey);

  return {
    accessToken,
    expiresAt: new Date(expiresAtMs).toISOString(),
    ownerId: ISOLATED_OWNER_ID,
  };
}

export async function claimIsolatedOwner(
  _passcode: string,
  _ipKey: string,
  _userAgent?: string,
): Promise<{ accessToken: string; expiresAt: string; ownerId: string }> {
  // Permanently disabled to prevent unauthenticated owner-claim bypasses
  throw new AuthOperationError(
    'Self-service owner claim is disabled. Configure BLOOM_PREVIEW_PASSCODE in server Secrets.',
    403,
    'CLAIM_DISABLED',
  );
}

export async function unlockIsolatedOwner(
  passcode: string,
  ipKey: string,
  userAgent?: string,
): Promise<{ accessToken: string; expiresAt: string; ownerId: string }> {
  if (getAuthMode() !== 'isolated_owner_gate') {
    throw new AuthOperationError(
      'Preview passcode authentication is disabled unless BLOOM_AUTH_MODE=preview is explicitly active.',
      403,
      'PREVIEW_AUTH_DISABLED',
    );
  }
  if (isAuthRateLimited(ipKey)) {
    throw new AuthOperationError('Too many failed attempts. Try again later.', 429, 'RATE_LIMITED');
  }
  if (!isOwnerClaimed()) {
    recordAuthFailure(ipKey);
    throw new AuthOperationError(
      'Preview passcode is not configured on the server. Set BLOOM_PREVIEW_PASSCODE (minimum 8 characters) in Secrets.',
      503,
      'PREVIEW_PASSCODE_UNCONFIGURED',
    );
  }
  if (!verifyPasscodeMatch(passcode)) {
    recordAuthFailure(ipKey);
    throw new AuthOperationError('Invalid preview passcode.', 401, 'INVALID_PASSCODE');
  }
  clearAuthFailures(ipKey);
  return mintIsolatedOwnerToken(userAgent);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function extractSessionCookieId(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  return sid && sid.length >= 16 ? sid : null;
}

/**
 * Resolves and strictly verifies the active owner session from either:
 * 1) Server-side HttpOnly Supabase session cookie (with automatic ES256 refresh), OR
 * 2) Direct Authorization: Bearer JWT (ES256 in Supabase mode; server session in isolated preview).
 * Always fails closed if config is incomplete or verification fails.
 */
export async function resolveOwnerFromRequest(
  req: Request,
  res?: Response,
): Promise<VerifiedOwnerContext | null> {
  const mode = getAuthMode();
  if (mode === 'supabase_misconfigured') {
    return null;
  }

  const userAgent = req.headers['user-agent'];

  if (mode === 'supabase_jwt') {
    const cfg = getSupabaseConfigState();
    const jwks = getRemoteSupabaseJwks(cfg.jwksUrl);

    // 1. Check server-side HttpOnly session cookie (email/password flow)
    const sid = extractSessionCookieId(req);
    if (sid) {
      const session = activeSupabaseSessions.get(sid);
      if (!session) {
        if (res) clearOwnerSessionCookie(req, res);
        return null;
      }
      if (session.uaHash !== hashUserAgent(userAgent)) {
        return null;
      }

      const now = Date.now();
      const needsRefresh = now + ACCESS_TOKEN_REFRESH_SKEW_MS >= session.accessExpiresAtMs;
      if (!needsRefresh) {
        const verified = await verifySupabaseEs256Jwt(
          session.accessToken,
          jwks,
          cfg.url,
          cfg.ownerId,
        );
        if (verified) {
          session.lastSeenAt = now;
          return {
            ...verified,
            sessionId: sid,
            expiresAt: new Date(session.accessExpiresAtMs).toISOString(),
          };
        }
      }

      // Expired or near expiry: perform server-side refresh & strict ES256 re-verification
      const refreshed = await refreshSupabaseOwnerSession(sid, userAgent);
      if (refreshed) {
        return refreshed;
      }
      if (res) clearOwnerSessionCookie(req, res);
      return null;
    }

    // 2. Direct API Bearer ES256 JWT support (portable for FastAPI / mobile clients)
    const bearer = extractBearerToken(req);
    if (!bearer) return null;
    return verifySupabaseEs256Jwt(bearer, jwks, cfg.url, cfg.ownerId);
  }

  // Isolated preview passcode mode
  const bearer = extractBearerToken(req);
  return verifyBearerToken(bearer, userAgent);
}

/**
 * Direct Bearer JWT verification helper (isolated preview + unit-testable boundary).
 */
export async function verifyBearerToken(
  token: string | null,
  userAgent?: string,
): Promise<VerifiedOwnerContext | null> {
  if (!token) return null;

  const mode = getAuthMode();
  if (mode === 'supabase_misconfigured') {
    return null;
  }

  if (mode === 'supabase_jwt') {
    const cfg = getSupabaseConfigState();
    const jwks = getRemoteSupabaseJwks(cfg.jwksUrl);
    return verifySupabaseEs256Jwt(token, jwks, cfg.url, cfg.ownerId);
  }

  if (!isOwnerClaimed()) {
    return null;
  }

  pruneExpiredPreviewSessions();

  try {
    const { payload } = await jwtVerify(token, isolatedSigningKey, {
      algorithms: ['HS256'],
      issuer: ISOLATED_ISSUER,
      audience: ISOLATED_AUDIENCE,
    });

    if (
      payload.sub !== ISOLATED_OWNER_ID ||
      typeof payload.jti !== 'string' ||
      revokedJtis.has(payload.jti)
    ) {
      return null;
    }

    const session = activePreviewSessions.get(payload.jti);
    if (!session) return null;

    const now = Date.now();
    if (now > session.expiresAt || now - session.lastSeenAt > SESSION_IDLE_MS) {
      activePreviewSessions.delete(payload.jti);
      revokedJtis.add(payload.jti);
      return null;
    }

    if (session.uaHash !== hashUserAgent(userAgent)) {
      return null;
    }

    session.lastSeenAt = now;

    return {
      ownerId: payload.sub,
      authMode: 'isolated_owner_gate',
      jti: payload.jti,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  } catch {
    return null;
  }
}

export function revokeSessionJti(jti?: string): void {
  if (jti) {
    activePreviewSessions.delete(jti);
    revokedJtis.add(jti);
  }
}

export function checkChatRateLimit(rateKey: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const bucket = chatRateBuckets.get(rateKey);
  if (!bucket || now > bucket.resetAt) {
    chatRateBuckets.set(rateKey, { count: 1, resetAt: now + CHAT_RATE_WINDOW_MS });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (bucket.count >= CHAT_MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function requireOwnerAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const mode = getAuthMode();
  if (mode === 'supabase_misconfigured') {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    res.status(503).json({
      code: 'AUTH_CONFIG_INCOMPLETE',
      message: 'Authentication configuration is incomplete. Access is blocked.',
      retryable: false,
    });
    return;
  }

  // Enforce CSRF boundary when authenticating mutating requests via HttpOnly cookie
  const usingCookie = Boolean(extractSessionCookieId(req)) && !extractBearerToken(req);
  if (usingCookie && req.method !== 'GET' && !verifyCsrfBoundary(req)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    res.status(403).json({
      code: 'CSRF_CHECK_FAILED',
      message: 'Request origin or client header verification failed.',
      retryable: false,
    });
    return;
  }

  const verified = await resolveOwnerFromRequest(req, res);
  if (!verified) {
    res.setHeader('Cache-Control', 'no-store, no-cache, private');
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message:
        mode === 'supabase_jwt'
          ? 'Owner sign-in required.'
          : 'Preview passcode required. Live AI inference is blocked while locked.',
      retryable: false,
    });
    return;
  }

  req.bloomOwner = verified;
  next();
}

export function enforceChatRateLimit(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const key = `${req.bloomOwner?.ownerId || 'anon'}:${req.ip || 'unknown'}`;
  const result = checkChatRateLimit(key);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      code: 'RATE_LIMITED',
      message: `Too many chat requests. Please wait ${result.retryAfterSeconds}s before retrying.`,
      retryable: true,
    });
    return;
  }
  next();
}
