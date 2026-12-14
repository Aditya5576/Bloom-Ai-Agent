import React, { useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type { AuthStatusResponse } from '../types/bloom';
import { BloomMascot } from './BloomMascot';

interface OwnerAuthGateProps {
  open: boolean;
  onClose: () => void;
  authStatus: AuthStatusResponse | null;
  onUnlockPreview: (passcode: string) => Promise<void>;
  onLoginSupabase: (email: string, password: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

function formatExpiry(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export const OwnerAuthGate: React.FC<OwnerAuthGateProps> = ({
  open,
  onClose,
  authStatus,
  onUnlockPreview,
  onLoginSupabase,
  onLogout,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !authStatus) return null;

  const isSupabaseMode = authStatus.authMode === 'supabase_jwt';
  const isMisconfigured = authStatus.authMode === 'supabase_misconfigured';
  const previewPasscodeUnconfigured =
    authStatus.authMode === 'isolated_owner_gate' && !authStatus.ownerClaimed;

  const handleClose = () => {
    setPassword('');
    setPasscode('');
    setShowPassword(false);
    setError(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isMisconfigured || previewPasscodeUnconfigured) return;

    setError(null);
    setSubmitting(true);
    try {
      if (isSupabaseMode) {
        const cleanedEmail = email.trim();
        const submittedPassword = password;
        setPassword('');
        setShowPassword(false);

        if (!cleanedEmail || !submittedPassword) {
          setError('Enter your owner email address and password.');
          return;
        }
        await onLoginSupabase(cleanedEmail, submittedPassword);
        setEmail('');
      } else {
        const submittedPasscode = passcode.trim();
        setPasscode('');
        if (submittedPasscode.length < 8) {
          setError('Passcode must be at least 8 characters.');
          return;
        }
        await onUnlockPreview(submittedPasscode);
      }
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const titleText = isMisconfigured
    ? 'Authentication Config Incomplete'
    : previewPasscodeUnconfigured
      ? 'Preview Passcode Required'
      : authStatus.authenticated
        ? isSupabaseMode
          ? 'Owner Authenticated'
          : 'Preview Unlocked'
        : isSupabaseMode
          ? 'Owner Sign In'
          : 'Unlock Preview Access';

  const subtitleText = isMisconfigured
    ? 'Fail-closed protection active · Preview fallback disabled'
    : previewPasscodeUnconfigured
      ? 'Owner claim disabled · Configure BLOOM_PREVIEW_PASSCODE in Secrets'
      : isSupabaseMode
        ? 'Supabase Auth · ES256 JWKS & single-owner verification'
        : 'Secure preview passcode mode · Synthetic preview data only';

  const expiryLabel = formatExpiry(authStatus.sessionExpiresAt);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-auth-title"
      onClick={handleClose}
    >
      <div
        className="flex h-[var(--bloom-vvh,100dvh)] max-h-[var(--bloom-vvh,100dvh)] w-full flex-col bg-[var(--bg-surface)] sm:h-auto sm:max-h-[90dvh] sm:max-w-md sm:rounded-2xl sm:border sm:border-[var(--border-hairline)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 pb-3.5 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pt-5">
          <div className="flex min-w-0 items-center gap-3">
            <BloomMascot
              mood={isMisconfigured || previewPasscodeUnconfigured ? 'error' : authStatus.authenticated ? 'idle' : 'listening'}
              size="sm"
              decorative
            />
            <div className="min-w-0">
              <h2 id="owner-auth-title" className="font-display text-lg font-semibold leading-snug text-[var(--text-primary)]">
                {titleText}
              </h2>
              <p className="mt-0.5 text-xs leading-snug text-[var(--text-muted)]">
                {subtitleText}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close access dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
        {isMisconfigured ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-[var(--semantic-danger)]/40 bg-[var(--bg-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]"
            >
              <div className="flex items-center gap-2 font-medium text-[var(--semantic-danger)]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Sign-in blocked until configuration is complete</span>
              </div>
              <p className="mt-2">
                Authentication configuration is incomplete or invalid, so Bloom has failed closed with no automatic fallback. Conversations and live AI inference remain blocked.
              </p>
              {authStatus.missingConfig && authStatus.missingConfig.length > 0 && (
                <div className="mt-3">
                  <p className="font-medium text-[var(--text-primary)]">
                    Missing or invalid server variables:
                  </p>
                  <ul className="font-mono-tabular mt-1.5 list-disc space-y-0.5 pl-4 text-[11.5px] text-[var(--text-muted)]">
                    {authStatus.missingConfig.map((varName) => (
                      <li key={varName}>{varName}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
            >
              Close
            </button>
          </div>
        ) : previewPasscodeUnconfigured ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-[var(--semantic-danger)]/40 bg-[var(--bg-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]"
            >
              <div className="flex items-center gap-2 font-medium text-[var(--semantic-danger)]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Server preview passcode not configured</span>
              </div>
              <p className="mt-2">
                Self-service owner claim is disabled for security. Set{' '}
                <code className="font-mono-tabular break-all font-medium text-[var(--text-primary)]">
                  BLOOM_PREVIEW_PASSCODE
                </code>{' '}
                (minimum 8 characters) in server Secrets to unlock preview mode.
              </p>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
            >
              Close
            </button>
          </div>
        ) : authStatus.authenticated ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
              <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                {isSupabaseMode ? (
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--semantic-success)]" />
                ) : (
                  <KeyRound className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                )}
                <span>
                  {isSupabaseMode ? 'Real Owner Session (Supabase ES256)' : 'Preview Unlocked (Isolated Dev Mode)'}
                </span>
              </div>
              <p className="mt-1.5">
                {isSupabaseMode
                  ? 'Authenticated via Supabase Auth, verified against your ECC P-256 public JWKS and immutable owner UUID. Tokens stay strictly server-side.'
                  : 'Preview session unlocked via server-verified passcode with rate limiting and client binding. Synthetic data only.'}
              </p>
              <div className="font-mono-tabular mt-2 space-y-0.5 break-words text-[11.5px] text-[var(--text-muted)]">
                <div>
                  Provider: {authStatus.activeProvider} · Model: {authStatus.activeModel}
                </div>
                {isSupabaseMode && expiryLabel && (
                  <div>Auto-refreshing token window · Next check before {expiryLabel}</div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={async () => {
                await onLogout();
                handleClose();
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm font-medium text-[var(--semantic-danger)] transition-colors hover:bg-[var(--bg-surface-hover)]"
            >
              <Lock className="h-4 w-4 shrink-0" />
              <span>{isSupabaseMode ? 'Sign Out & Lock' : 'Lock Preview & Hide Conversations'}</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {isSupabaseMode
                ? 'Sign in with your provisioned owner email and password. Public registration is disabled.'
                : 'Enter your server-configured preview passcode to unlock temporary preview conversations and live AI chat.'}
            </p>

            {isSupabaseMode ? (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="bloom-owner-email"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Owner Email
                  </label>
                  <input
                    id="bloom-owner-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="bloom-owner-password"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="bloom-owner-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] pr-11 pl-3.5 py-2 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute top-1/2 right-1 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="bloom-owner-passcode"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Preview passcode
                </label>
                <input
                  id="bloom-owner-passcode"
                  type="password"
                  autoComplete="current-password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter preview passcode"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-[var(--semantic-danger)]">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Unlock className="h-4 w-4" />
                <span>
                  {submitting
                    ? isSupabaseMode
                      ? 'Signing in…'
                      : 'Verifying…'
                    : isSupabaseMode
                      ? 'Sign In'
                      : 'Unlock Preview'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                Stay locked (conversations & AI hidden)
              </button>
            </div>
          </form>
        )}
        </div>
      </div>
    </div>
  );
};
