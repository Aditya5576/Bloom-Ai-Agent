import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Globe,
  Lock,
  RefreshCw,
  Shield,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type {
  AIProviderId,
  AuthorizedModelInfo,
  GatewayConfigState,
  OwnerPreferences,
  PricingTier,
  PrivacyMode,
  ProviderHealthStatus,
  ProviderStatusSummary,
  ProviderTestResult,
  ProvidersDashboardResponse,
  RoutingMode,
} from '../types/bloom';

interface AIProvidersPanelProps {
  isUnlocked: boolean;
  dashboard: ProvidersDashboardResponse | null;
  loading: boolean;
  error: string | null;
  preferences: OwnerPreferences;
  authorizedModels: AuthorizedModelInfo[];
  onRefresh: () => void;
  onUpdateConfig: (
    patch: Partial<{
      routingMode: RoutingMode;
      privacyMode: PrivacyMode;
      allowCommunityNonSensitive: boolean;
      enabledProviders: Partial<Record<AIProviderId, boolean>>;
      authorizedFallbackProviders: Partial<Record<AIProviderId, boolean>>;
    }>,
  ) => Promise<void>;
  onTestProvider: (providerId: AIProviderId) => Promise<ProviderTestResult | null>;
  onSelectManualModel: (provider: AIProviderId, modelId: string) => void;
}

function pricingLabel(tier: PricingTier): string {
  switch (tier) {
    case 'recurring_free':
      return 'Recurring Free';
    case 'local_free':
      return 'Local Free (₹0)';
    case 'limited_dev_access':
      return 'Limited Dev Access';
    case 'temporary_credits':
      return 'Temporary Credits';
    case 'community_free':
      return 'Community Free';
    default:
      return 'Blocked';
  }
}

function statusMeta(status: ProviderHealthStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'connected':
      return { label: 'Connected', colorClass: 'text-[var(--semantic-success)]' };
    case 'configured':
      return { label: 'Configured', colorClass: 'text-[var(--accent-ink)]' };
    case 'quota_exhausted':
      return { label: 'Quota Reached', colorClass: 'text-[var(--semantic-warning)]' };
    case 'cooldown':
      return { label: 'Cooldown', colorClass: 'text-[var(--semantic-warning)]' };
    case 'unavailable':
      return { label: 'Unavailable', colorClass: 'text-[var(--semantic-danger)]' };
    case 'disabled':
      return { label: 'Disabled', colorClass: 'text-[var(--text-muted)]' };
    default:
      return { label: 'Not Configured', colorClass: 'text-[var(--text-muted)]' };
  }
}

export const AIProvidersPanel: React.FC<AIProvidersPanelProps> = ({
  isUnlocked,
  dashboard,
  loading,
  error,
  preferences,
  authorizedModels,
  onRefresh,
  onUpdateConfig,
  onTestProvider,
  onSelectManualModel,
}) => {
  const [testingId, setTestingId] = useState<AIProviderId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<AIProviderId, ProviderTestResult>>>({});
  const [expandedSetup, setExpandedSetup] = useState<Partial<Record<AIProviderId, boolean>>>({});
  const [saving, setSaving] = useState(false);

  if (!isUnlocked) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
        <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
          <Lock className="h-4 w-4 text-[var(--semantic-warning)]" />
          <span>Unlock session to manage AI providers</span>
        </div>
        <p className="mt-1.5 text-[var(--text-muted)]">
          Provider health status, routing controls, and connection tests are protected behind owner authentication. API keys always remain strictly server-side.
        </p>
      </div>
    );
  }

  const config: GatewayConfigState = dashboard?.config ?? {
    routingMode: preferences.routingMode,
    privacyMode: preferences.privacyMode,
    allowCommunityNonSensitive: false,
    enabledProviders: {
      gemini: true,
      groq: false,
      openrouter: false,
      cloudflare_ai: false,
      ollama: false,
      nvidia_nim: false,
      huggingface: false,
      ai_horde: false,
      pollinations: false,
    },
    authorizedFallbackProviders: {
      gemini: true,
      groq: false,
      openrouter: false,
      cloudflare_ai: false,
      ollama: false,
      nvidia_nim: false,
      huggingface: false,
      ai_horde: false,
      pollinations: false,
    },
  };

  const providers: ProviderStatusSummary[] = dashboard?.providers ?? [];
  const activity = dashboard?.activity ?? [];

  const handlePatch = async (
    patch: Parameters<AIProvidersPanelProps['onUpdateConfig']>[0],
  ) => {
    setSaving(true);
    try {
      await onUpdateConfig(patch);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: AIProviderId) => {
    setTestingId(id);
    try {
      const result = await onTestProvider(id);
      if (result) {
        setTestResults((prev) => ({ ...prev, [id]: result }));
      }
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--semantic-danger)]/35 bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--semantic-danger)]"
        >
          {error}
        </div>
      )}

      {/* Routing Mode: Auto vs Manual */}
      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-[var(--text-secondary)]">AI routing mode</h3>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs sm:text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 sm:h-3 sm:w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handlePatch({ routingMode: 'auto' })}
            className={`flex min-h-[52px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
              config.routingMode === 'auto'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
              <Sparkles className="h-3.5 w-3.5" />
              Automatic (Smart Free)
            </span>
            <span className="mt-0.5 text-[11px] opacity-80">
              Selects best free model by task, privacy &amp; health
            </span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handlePatch({ routingMode: 'manual' })}
            className={`flex min-h-[52px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
              config.routingMode === 'manual'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
              <Cpu className="h-3.5 w-3.5" />
              Manual Selection
            </span>
            <span className="mt-0.5 text-[11px] opacity-80">
              Pin a specific free provider &amp; model
            </span>
          </button>
        </div>
      </section>

      {/* Privacy & Data Transfer Permissions */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>Privacy &amp; zero-cost guardrails (₹0 mandatory spend)</span>
        </div>

        <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          {(
            [
              { value: 'standard', label: 'Standard', desc: 'Authorized cloud + local' },
              { value: 'local_only', label: 'Local Only', desc: 'Ollama only; fails safe' },
              {
                value: 'non_sensitive_community',
                label: 'Non-Sensitive',
                desc: 'Allows opt-in community',
              },
            ] as const
          ).map((opt) => {
            const active = config.privacyMode === opt.value;
            const disabled =
              saving ||
              (opt.value === 'non_sensitive_community' && !config.allowCommunityNonSensitive);
            return (
              <button
                key={opt.value}
                type="button"
                disabled={disabled}
                onClick={() => void handlePatch({ privacyMode: opt.value })}
                className={`rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-45 ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <div className="text-[11.5px] font-semibold">{opt.label}</div>
                <div className="text-[10.5px] opacity-80">{opt.desc}</div>
              </button>
            );
          })}
        </div>

        <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={config.allowCommunityNonSensitive}
            disabled={saving}
            onChange={(e) =>
              void handlePatch({
                allowCommunityNonSensitive: e.target.checked,
                privacyMode: !e.target.checked && config.privacyMode === 'non_sensitive_community'
                  ? 'standard'
                  : undefined,
              })
            }
            className="mt-0.5 h-4 w-4 rounded accent-[var(--accent)]"
          />
          <span className="leading-relaxed">
            <strong className="font-medium text-[var(--text-primary)]">
              Opt in to community providers (AI Horde / Pollinations)
            </strong>{' '}
            for explicitly non-sensitive prompts only. Private chats never silently route to volunteer nodes.
          </span>
        </label>
      </section>

      {/* Active Verified Free Models Quick Picker */}
      {config.routingMode === 'manual' && authorizedModels.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-[var(--text-secondary)]">
              Active manual model (verified free only)
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">Paid models blocked</span>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {authorizedModels.map((m) => {
              const active =
                preferences.defaultProvider === m.provider && preferences.defaultModel === m.id;
              return (
                <button
                  key={`${m.provider}:${m.id}`}
                  type="button"
                  onClick={() => onSelectManualModel(m.provider, m.id)}
                  className={`flex min-h-[50px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="text-xs font-medium">{m.label}</span>
                  <span className="text-[11px] opacity-80">{m.description}</span>
                </button>
              );
            })}
          </div>
          {authorizedModels.some((m) => m.provider === 'ai_horde' || m.provider === 'pollinations') &&
            config.privacyMode !== 'non_sensitive_community' && (
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--semantic-warning)]">
                Community models require selecting the <strong>Non-Sensitive</strong> privacy mode above before sending prompts.
              </p>
            )}
        </section>
      )}

      {/* 9-Provider Registry & Health Cards */}
      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-[var(--text-secondary)]">
            AI providers ({providers.filter((p) => p.configured).length}/{providers.length} configured)
          </h3>
          <span className="text-[11px] text-[var(--text-muted)]">Keys stay server-side</span>
        </div>

        <div className="mt-2 space-y-2.5">
          {providers.map((p) => {
            const st = statusMeta(p.status);
            const testRes = testResults[p.id];
            const setupOpen = Boolean(expandedSetup[p.id]);
            const canEnable =
              p.configured && (!p.requiresCommunityOptIn || config.allowCommunityNonSensitive);

            return (
              <div
                key={p.id}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {p.name}
                      </span>
                      <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                        {pricingLabel(p.pricingTier)}
                      </span>
                      <span className={`text-[11px] font-medium ${st.colorClass}`}>
                        · {st.label}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {p.statusDetail}
                    </p>
                    {p.configured && p.requiresCommunityOptIn && !config.allowCommunityNonSensitive && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--semantic-warning)]">
                        Check &ldquo;Opt in to community providers&rdquo; above to enable or allow fallback.
                      </p>
                    )}
                  </div>

                  {/* Enable / Disable Toggle */}
                  <label
                    className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${
                      canEnable
                        ? 'cursor-pointer text-[var(--text-secondary)]'
                        : 'cursor-not-allowed text-[var(--text-muted)] opacity-60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      disabled={saving || !canEnable}
                      onChange={(e) =>
                        void handlePatch({
                          enabledProviders: { [p.id]: e.target.checked },
                        })
                      }
                      className="h-4 w-4 rounded accent-[var(--accent)]"
                    />
                    <span>{p.enabled ? 'Enabled' : 'Off'}</span>
                  </label>
                </div>

                {/* Usage, Privacy & Controls Row */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)]">
                  <div className="font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{p.usage.requestCount} req</span>
                    <span>·</span>
                    <span>
                      {p.usage.actualTotalTokens > 0
                        ? `${p.usage.actualTotalTokens} actual tok`
                        : '0 tok (quota unknown)'}
                    </span>
                    {p.avgLatencyMs !== null && (
                      <>
                        <span>·</span>
                        <span>{p.avgLatencyMs}ms</span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {p.configured && (
                      <label className="inline-flex min-h-[40px] sm:min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs sm:text-[10.5px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={p.authorizedForFallback}
                          disabled={
                            saving ||
                            (p.requiresCommunityOptIn && !config.allowCommunityNonSensitive)
                          }
                          onChange={(e) =>
                            void handlePatch({
                              authorizedFallbackProviders: { [p.id]: e.target.checked },
                            })
                          }
                          className="h-4 w-4 sm:h-3.5 sm:w-3.5 rounded accent-[var(--accent)]"
                        />
                        <span>Allow fallback</span>
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => void handleTest(p.id)}
                      className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-xs sm:text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                    >
                      {testingId === p.id ? (
                        <RefreshCw className="h-3.5 w-3.5 sm:h-3 sm:w-3 animate-spin" />
                      ) : p.id === 'ollama' ? (
                        <WifiOff className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      ) : (
                        <Globe className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      )}
                      <span>Test</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSetup((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                      }
                      className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs sm:text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <span>Details</span>
                      {setupOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Live Connection Test Result */}
                {testRes && (
                  <div
                    className={`mt-2 flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] ${
                      testRes.ok
                        ? 'border-[var(--semantic-success)]/35 bg-[var(--bg-surface)] text-[var(--semantic-success)]'
                        : 'border-[var(--semantic-warning)]/35 bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {testRes.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--semantic-warning)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <span>{testRes.message}</span>
                      {testRes.latencyMs !== null && testRes.latencyMs > 0 && (
                        <span className="font-mono-tabular ml-1.5 opacity-80">
                          ({testRes.latencyMs}ms)
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Expandable Secure Setup Instructions & Privacy/Pricing Details */}
                {setupOpen && (
                  <div className="mt-2.5 space-y-1.5 break-words rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    <p>
                      <strong className="text-[var(--text-primary)]">Pricing:</strong> {p.pricingNote}
                    </p>
                    <p>
                      <strong className="text-[var(--text-primary)]">Privacy:</strong> {p.privacyNote}
                    </p>
                    <p>
                      <strong className="text-[var(--text-primary)]">Server Env Vars:</strong>{' '}
                      <code className="font-mono-tabular break-all text-[var(--text-primary)]">
                        {p.requiredEnvVars.join(', ')}
                      </code>
                    </p>
                    <p>{p.setupInstructions}</p>
                    {p.recommendedLocalModels && p.recommendedLocalModels.length > 0 && (
                      <p>
                        <strong className="text-[var(--text-primary)]">
                          RTX 4050 6GB Recommended Models (benchmark locally):
                        </strong>{' '}
                        <code className="font-mono-tabular break-all">
                          {p.recommendedLocalModels.join(', ')}
                        </code>
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Sanitized Routing Activity Feed */}
      <section>
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
          <Activity className="h-3.5 w-3.5 shrink-0" />
          <span>Sanitized routing activity (no prompts or keys)</span>
        </div>
        {activity.length === 0 ? (
          <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
            No routing events recorded in this session yet.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {activity.slice(0, 8).map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-mono-tabular break-all font-medium text-[var(--text-primary)]">
                    {entry.selectedProvider}/{entry.selectedModel}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[var(--text-muted)]">
                    {entry.outcome}
                    {entry.latencyMs !== null ? ` · ${entry.latencyMs}ms` : ''}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-[var(--text-muted)]">
                  [{entry.routingMode} · {entry.taskProfile}] {entry.reason}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
