import React, { useEffect, useState } from 'react';
import { ChevronRight, Cpu, Gauge, Monitor, Moon, Shield, SlidersHorizontal, Sparkles, Sun, Trash2, X } from 'lucide-react';
import { DEFAULT_PERSONALITY } from '../services/storage';
import type {
  AIProviderId,
  AccentKey,
  AuthorizedModelInfo,
  LayoutDensity,
  OwnerPreferences,
  PersonalitySettings,
  PrivacyMode,
  ProviderTestResult,
  ProvidersDashboardResponse,
  RoutingMode,
  StorageDescriptor,
  TaskPlan,
  ThemeMode,
  TokenEngineTelemetrySnapshot,
} from '../types/bloom';
import { AIProvidersPanel } from './AIProvidersPanel';
import { PWAInstallButton } from './PWAInstallButton';
import { PermissionGatewayPanel } from './PermissionGatewayPanel';
import { PersonalityPanel } from './PersonalityPanel';
import { TokenEnginePanel } from './TokenEnginePanel';

interface AppearanceSheetProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'appearance' | 'providers' | 'personality' | 'token_engine' | 'permissions';
  isUnlocked: boolean;
  authToken: string | null;
  taskPlans: TaskPlan[];
  onSessionExpired?: () => void;
  preferences: OwnerPreferences;
  onUpdatePreferences: (partial: Partial<OwnerPreferences>) => void;
  authorizedModels: AuthorizedModelInfo[];
  storageDescriptor: StorageDescriptor;
  onClearSyntheticData: () => void;
  providersDashboard: ProvidersDashboardResponse | null;
  providersLoading: boolean;
  providersError: string | null;
  onRefreshProviders: () => void;
  onUpdateProvidersConfig: (
    patch: Partial<{
      routingMode: RoutingMode;
      privacyMode: PrivacyMode;
      allowCommunityNonSensitive: boolean;
      enabledProviders: Partial<Record<AIProviderId, boolean>>;
      authorizedFallbackProviders: Partial<Record<AIProviderId, boolean>>;
    }>,
  ) => Promise<void>;
  onTestProvider: (providerId: AIProviderId) => Promise<ProviderTestResult | null>;
  tokenTelemetry: TokenEngineTelemetrySnapshot | null;
  tokenTelemetryLoading: boolean;
  tokenTelemetryError: string | null;
  tokenCacheClearing: boolean;
  onRefreshTokenTelemetry: () => void;
  onClearTokenCache: () => Promise<void>;
}

const THEME_OPTIONS: { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { value: 'light', label: 'Alabaster', icon: <Sun className="h-4 w-4" /> },
  { value: 'dark', label: 'Obsidian', icon: <Moon className="h-4 w-4" /> },
  { value: 'system', label: 'System', icon: <Monitor className="h-4 w-4" /> },
];

const ACCENT_OPTIONS: { key: AccentKey; label: string; swatch: string }[] = [
  { key: 'lavender', label: 'Soft Lavender', swatch: '#8B74E8' },
  { key: 'sage', label: 'Botanical Sage', swatch: '#3D9968' },
  { key: 'iris', label: 'Slate Iris', swatch: '#4C6FE0' },
  { key: 'rose', label: 'Rose Quartz', swatch: '#CF5689' },
  { key: 'amber', label: 'Warm Amber', swatch: '#C87B1E' },
];

const DENSITY_OPTIONS: { value: LayoutDensity; label: string }[] = [
  { value: 'standard', label: 'Standard Workspace' },
  { value: 'compact', label: 'Compact Companion' },
];

export const AppearanceSheet: React.FC<AppearanceSheetProps> = ({
  open,
  onClose,
  initialTab = 'appearance',
  isUnlocked,
  authToken,
  taskPlans,
  onSessionExpired,
  preferences,
  onUpdatePreferences,
  authorizedModels,
  storageDescriptor,
  onClearSyntheticData,
  providersDashboard,
  providersLoading,
  providersError,
  onRefreshProviders,
  onUpdateProvidersConfig,
  onTestProvider,
  tokenTelemetry,
  tokenTelemetryLoading,
  tokenTelemetryError,
  tokenCacheClearing,
  onRefreshTokenTelemetry,
  onClearTokenCache,
}) => {
  const [activeTab, setActiveTab] = useState<'appearance' | 'providers' | 'personality' | 'token_engine' | 'permissions'>(initialTab);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (open && activeTab === 'providers' && isUnlocked) {
      onRefreshProviders();
    } else if (open && activeTab === 'token_engine' && isUnlocked) {
      onRefreshTokenTelemetry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab, isUnlocked]);

  if (!open) return null;

  const personality: PersonalitySettings = preferences.personality ?? DEFAULT_PERSONALITY;

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="appearance-sheet-title"
      onClick={onClose}
    >
      <div
        className="flex h-[var(--bloom-vvh,100dvh)] max-h-[var(--bloom-vvh,100dvh)] w-full flex-col bg-[var(--bg-surface)] sm:h-auto sm:max-h-[90dvh] sm:max-w-xl sm:rounded-2xl sm:border sm:border-[var(--border-hairline)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 pb-3.5 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pb-4 sm:pt-5">
          <div className="min-w-0">
            <h2 id="appearance-sheet-title" className="font-display text-lg font-semibold text-[var(--text-primary)]">
              Settings &amp; AI Brain
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Personalize Bloom, adjust AI personality, and manage zero-cost providers.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
          {/* Stacked vertical section list on mobile (<640px), responsive 5-tab bar on sm+ */}
          <nav
            aria-label="Settings sections"
            className="flex flex-col gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-1.5 sm:grid sm:grid-cols-5 sm:gap-1 sm:p-1"
          >
            <button
              type="button"
              onClick={() => setActiveTab('appearance')}
              aria-current={activeTab === 'appearance' ? 'page' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors sm:min-h-[38px] sm:justify-center sm:gap-1 sm:px-1.5 sm:py-1.5 sm:text-center ${
                activeTab === 'appearance'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 sm:gap-1">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Appearance</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60 sm:hidden" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('personality')}
              aria-current={activeTab === 'personality' ? 'page' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors sm:min-h-[38px] sm:justify-center sm:gap-1 sm:px-1.5 sm:py-1.5 sm:text-center ${
                activeTab === 'personality'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 sm:gap-1">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Personality</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60 sm:hidden" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('providers');
                if (isUnlocked && !providersDashboard && !providersLoading) {
                  onRefreshProviders();
                }
              }}
              aria-current={activeTab === 'providers' ? 'page' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors sm:min-h-[38px] sm:justify-center sm:gap-1 sm:px-1.5 sm:py-1.5 sm:text-center ${
                activeTab === 'providers'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 sm:gap-1">
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Providers</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60 sm:hidden" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('token_engine');
                if (isUnlocked && !tokenTelemetryLoading) {
                  onRefreshTokenTelemetry();
                }
              }}
              aria-current={activeTab === 'token_engine' ? 'page' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors sm:min-h-[38px] sm:justify-center sm:gap-1 sm:px-1.5 sm:py-1.5 sm:text-center ${
                activeTab === 'token_engine'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 sm:gap-1">
                <Gauge className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Tokens</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60 sm:hidden" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('permissions')}
              aria-current={activeTab === 'permissions' ? 'page' : undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors sm:min-h-[38px] sm:justify-center sm:gap-1 sm:px-1.5 sm:py-1.5 sm:text-center ${
                activeTab === 'permissions'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 sm:gap-1">
                <Shield className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Permissions</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60 sm:hidden" />
            </button>
          </nav>

          {activeTab === 'providers' ? (
            <div className="mt-5">
              <AIProvidersPanel
                isUnlocked={isUnlocked}
                dashboard={providersDashboard}
                loading={providersLoading}
                error={providersError}
                preferences={preferences}
                authorizedModels={authorizedModels}
                onRefresh={onRefreshProviders}
                onUpdateConfig={onUpdateProvidersConfig}
                onTestProvider={onTestProvider}
                onSelectManualModel={(provider, modelId) => {
                  onUpdatePreferences({
                    routingMode: 'manual',
                    defaultProvider: provider,
                    defaultModel: modelId,
                  });
                  void onUpdateProvidersConfig({ routingMode: 'manual' });
                }}
              />
            </div>
          ) : activeTab === 'token_engine' ? (
            <div className="mt-5">
              <TokenEnginePanel
                isUnlocked={isUnlocked}
                telemetry={tokenTelemetry}
                loading={tokenTelemetryLoading}
                error={tokenTelemetryError}
                clearingCache={tokenCacheClearing}
                onRefresh={onRefreshTokenTelemetry}
                onClearCache={onClearTokenCache}
              />
            </div>
          ) : activeTab === 'permissions' ? (
            <div className="mt-5">
              <PermissionGatewayPanel
                isUnlocked={isUnlocked}
                authToken={authToken}
                taskPlans={taskPlans}
                onSessionExpired={onSessionExpired}
              />
            </div>
          ) : activeTab === 'personality' ? (
            <div className="mt-5">
              <PersonalityPanel
                personality={personality}
                onUpdate={(patch) =>
                  onUpdatePreferences({
                    personality: { ...personality, ...patch },
                  })
                }
                onReset={() => onUpdatePreferences({ personality: DEFAULT_PERSONALITY })}
              />
            </div>
          ) : (
            <div className="mt-5 space-y-6">
              {/* Theme Mode */}
              <section>
                <h3 className="text-xs font-medium text-[var(--text-secondary)]">Theme</h3>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {THEME_OPTIONS.map((opt) => {
                    const active = preferences.themeMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onUpdatePreferences({ themeMode: opt.value })}
                        className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Customizable Accent Color */}
              <section>
                <h3 className="text-xs font-medium text-[var(--text-secondary)]">Accent color</h3>
                <div className="mt-2 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 sm:grid-cols-3">
                  {ACCENT_OPTIONS.map((acc) => {
                    const active = preferences.accentKey === acc.key;
                    return (
                      <button
                        key={acc.key}
                        type="button"
                        onClick={() => onUpdatePreferences({ accentKey: acc.key })}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full"
                          style={{ backgroundColor: acc.swatch }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{acc.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Layout Density */}
              <section>
                <h3 className="text-xs font-medium text-[var(--text-secondary)]">Layout ergonomics</h3>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {DENSITY_OPTIONS.map((opt) => {
                    const active = preferences.layoutDensity === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onUpdatePreferences({ layoutDensity: opt.value })}
                        className={`flex min-h-[44px] items-center justify-center rounded-xl border px-3 py-2 text-center text-xs font-medium transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Quick Verified Free-Tier Model Selector */}
              <section>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                    AI model (verified free tier only)
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('providers');
                      if (isUnlocked && !providersDashboard) onRefreshProviders();
                    }}
                    className="min-h-[32px] text-[11px] font-medium text-[var(--accent-ink)] hover:underline"
                  >
                    Manage 9 providers →
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {authorizedModels.map((m) => {
                    const active =
                      preferences.routingMode === 'manual' &&
                      preferences.defaultProvider === m.provider &&
                      preferences.defaultModel === m.id;
                    return (
                      <button
                        key={`${m.provider}:${m.id}`}
                        type="button"
                        onClick={() => {
                          onUpdatePreferences({
                            routingMode: 'manual',
                            defaultProvider: m.provider,
                            defaultModel: m.id,
                          });
                          if (isUnlocked) {
                            void onUpdateProvidersConfig({ routingMode: 'manual' });
                          }
                        }}
                        className={`flex min-h-[52px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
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
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  Switching models preserves conversation context. Token counts reflect actual provider usage only; remaining free quota is never fabricated.
                </p>
              </section>

              {/* PWA Install */}
              <section>
                <h3 className="text-xs font-medium text-[var(--text-secondary)]">Install on device</h3>
                <div className="mt-2">
                  <PWAInstallButton />
                </div>
              </section>

              {/* Storage Architecture Transparency */}
              <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    {storageDescriptor.label}
                  </h3>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Target: Supabase PostgreSQL
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {storageDescriptor.notice}
                </p>
                <button
                  type="button"
                  onClick={onClearSyntheticData}
                  className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--semantic-danger)] transition-colors hover:bg-[var(--bg-surface-hover)] sm:min-h-[40px] sm:w-auto"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Reset temporary preview data</span>
                </button>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
