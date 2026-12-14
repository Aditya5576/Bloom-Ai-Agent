import React, { useState } from 'react';
import { RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { TokenEngineTelemetrySnapshot, TokenTelemetryBucket } from '../types/bloom';

interface TokenEnginePanelProps {
  isUnlocked: boolean;
  telemetry: TokenEngineTelemetrySnapshot | null;
  loading: boolean;
  error: string | null;
  clearingCache: boolean;
  onRefresh: () => void;
  onClearCache: () => Promise<void>;
}

type BreakdownTab = 'providers' | 'specialists' | 'conversations';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatNumber(n: number): string {
  return n.toLocaleString();
}

function formatActualTokens(bucket: TokenTelemetryBucket): string {
  if (bucket.requestsWithActualUsage === 0) {
    return bucket.requests > 0 && bucket.reusedRequests === bucket.requests ? '0 live' : 'Unknown';
  }
  const suffix = bucket.requestsWithUnknownUsage > 0 ? ' (partial)' : '';
  return `${formatNumber(bucket.actualTotalTokens)}${suffix}`;
}

function formatAvoidedBaseline(bucket: TokenTelemetryBucket): string {
  if (bucket.reusedRequests === 0) return '—';
  if (bucket.historicalBaselineTokensAvoided === 0) {
    return `${bucket.reusedRequests} reuse · Unknown`;
  }
  const partial = bucket.reusedWithUnknownBaseline > 0 ? ' +' : '';
  return `${formatNumber(bucket.historicalBaselineTokensAvoided)}${partial}`;
}

export const TokenEnginePanel: React.FC<TokenEnginePanelProps> = ({
  isUnlocked,
  telemetry,
  loading,
  error,
  clearingCache,
  onRefresh,
  onClearCache,
}) => {
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('providers');

  if (!isUnlocked) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 text-xs text-[var(--text-secondary)]">
        Unlock Bloom to inspect Token Engine session telemetry and manage privacy-isolated cache entries.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header row — Always Active read-only status (no OFF toggle) + Refresh / Clear Cache */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Brutal Intelligent Token Engine
            </h3>
            <span className="text-xs text-[var(--text-muted)]" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              Always Active
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Deterministic context preservation, adaptive budgets, quota-aware free routing, and privacy-isolated reuse. Session-only in-memory statistics.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void onClearCache()}
            disabled={clearingCache || !telemetry || telemetry.cache.entries === 0}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {clearingCache ? 'Clearing…' : 'Clear Cache'}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/5 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {loading && !telemetry ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading Token Engine telemetry">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]"
              />
            ))}
          </div>
          <div className="h-32 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]" />
        </div>
      ) : telemetry ? (
        <>
          {/* Strict 3-way honest separation: Actual Provider Usage | Historical Baseline Avoided | Estimated Pre-Dispatch Context Trim */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Actual Provider Usage
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {telemetry.totals.requestsWithActualUsage > 0
                  ? `${formatNumber(telemetry.totals.actualTotalTokens)} tok`
                  : telemetry.totals.requests === 0
                    ? '0 tok'
                    : 'Unknown'}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {telemetry.totals.requestsWithActualUsage} actual · {telemetry.totals.requestsWithUnknownUsage} unknown
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Historical Baseline Avoided (Reuse)
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {telemetry.totals.reusedRequests === 0
                  ? '0 reuses'
                  : telemetry.totals.historicalBaselineTokensAvoided > 0
                    ? `${formatNumber(telemetry.totals.historicalBaselineTokensAvoided)} tok`
                    : 'Unknown baseline'}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {telemetry.totals.chatCacheHits} chat · {telemetry.totals.specialistStepReuses} specialist
                {telemetry.totals.reusedWithUnknownBaseline > 0
                  ? ` · ${telemetry.totals.reusedWithUnknownBaseline} unknown`
                  : ''}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Estimated Context Trimmed
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                ~{formatNumber(telemetry.totals.estimatedContextTokensTrimmed)} est. tok
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {formatNumber(telemetry.totals.estimatedContextCharsTrimmed)} chars pre-dispatch (estimate only)
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Privacy-Isolated Cache
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                {telemetry.cache.entries} / {telemetry.cache.maxEntries}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {formatBytes(telemetry.cache.approxBytes)} / {formatBytes(telemetry.cache.maxBytes)} · {telemetry.totals.cacheBypassedPrivateOrSensitive} private skipped · {telemetry.totals.cacheBypassedTimeSensitive} time-sensitive
              </div>
            </div>
          </div>

          {/* Honest methodological notice */}
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            {telemetry.statsNotice} Private chats, private plans, sensitive content, attachments, and time-sensitive requests are never cached.
          </p>

          {/* Breakdown Segmented Control */}
          <div className="space-y-3">
            <div
              role="tablist"
              aria-label="Telemetry breakdowns"
              className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-1"
            >
              {(
                [
                  { id: 'providers', label: 'Providers' },
                  { id: 'specialists', label: 'Specialists' },
                  { id: 'conversations', label: 'Conversations' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={breakdownTab === tab.id}
                  onClick={() => setBreakdownTab(tab.id)}
                  className={`min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap truncate ${
                    breakdownTab === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {breakdownTab === 'providers' && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                {telemetry.byProvider.length === 0 ? (
                  <div className="p-4 text-xs text-[var(--text-muted)]">
                    No provider requests recorded in this session yet. Send a chat message or execute a reviewed plan to see actual token usage here.
                  </div>
                ) : (
                  <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[11px] font-medium text-[var(--text-muted)]">
                        <th className="px-3 py-2">Provider</th>
                        <th className="px-3 py-2 text-right">Reqs</th>
                        <th className="px-3 py-2 text-right">Actual Tok</th>
                        <th className="px-3 py-2 text-right">Reuse Avoided</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {telemetry.byProvider.map(({ provider, bucket }) => (
                        <tr key={provider} className="hover:bg-[var(--bg-surface-subtle)]/60">
                          <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                            {provider}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {bucket.requests}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                            {formatActualTokens(bucket)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {formatAvoidedBaseline(bucket)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {breakdownTab === 'specialists' && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                {telemetry.bySpecialist.length === 0 ? (
                  <div className="p-4 text-xs text-[var(--text-muted)]">
                    No specialist executions recorded in this session yet. Approve and run a plan in Agents to see per-specialist telemetry.
                  </div>
                ) : (
                  <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[11px] font-medium text-[var(--text-muted)]">
                        <th className="px-3 py-2">Specialist</th>
                        <th className="px-3 py-2 text-right">Steps</th>
                        <th className="px-3 py-2 text-right">Actual Tok</th>
                        <th className="px-3 py-2 text-right">Reuse Avoided</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {telemetry.bySpecialist.map(({ agentId, bucket }) => (
                        <tr key={agentId} className="hover:bg-[var(--bg-surface-subtle)]/60">
                          <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                            {agentId.replace(/_/g, ' ')}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {bucket.requests}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                            {formatActualTokens(bucket)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {formatAvoidedBaseline(bucket)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {breakdownTab === 'conversations' && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
                {telemetry.byConversation.length === 0 ? (
                  <div className="p-4 text-xs text-[var(--text-muted)]">
                    No conversation-scoped requests recorded in this session yet.
                  </div>
                ) : (
                  <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[11px] font-medium text-[var(--text-muted)]">
                        <th className="px-3 py-2">Conversation ID</th>
                        <th className="px-3 py-2 text-right">Turns</th>
                        <th className="px-3 py-2 text-right">Actual Tok</th>
                        <th className="px-3 py-2 text-right">Reused</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {telemetry.byConversation.slice(0, 15).map(({ conversationId, bucket }) => (
                        <tr key={conversationId} className="hover:bg-[var(--bg-surface-subtle)]/60">
                          <td className="max-w-[160px] truncate px-3 py-2.5 font-mono text-[11px] text-[var(--text-primary)]">
                            {conversationId}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {bucket.requests}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                            {formatActualTokens(bucket)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                            {bucket.reusedRequests}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
};
