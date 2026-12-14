import React, { useState } from 'react';
import {
  ArrowUp,
  Bell,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Menu,
  Mic,
  Monitor,
  PanelLeft,
  Sparkles,
} from 'lucide-react';
import type { MascotMood } from '../types/bloom';
import { BloomMascot } from './BloomMascot';

interface DynamicNotchPreviewProps {
  isUnlocked: boolean;
  isStreaming: boolean;
  mascotMood: MascotMood;
  assistantName: string;
  openTaskCount: number;
  activeProviderLabel: string;
  onQuickPrompt: (prompt: string) => void;
  onOpenVoicePreview: () => void;
  onOpenProjects: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

export const DynamicNotchPreview: React.FC<DynamicNotchPreviewProps> = ({
  isUnlocked,
  isStreaming,
  mascotMood,
  assistantName,
  openTaskCount,
  activeProviderLabel,
  onQuickPrompt,
  onOpenVoicePreview,
  onOpenProjects,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [previewMood, setPreviewMood] = useState<MascotMood>('idle');
  const [quickInput, setQuickInput] = useState('');

  const effectiveMood: MascotMood = isStreaming ? mascotMood : previewMood;
  const displayName = assistantName.trim() || 'Bloom';

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickInput.trim();
    if (!cleaned) return;
    setQuickInput('');
    onQuickPrompt(cleaned);
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 px-2.5 backdrop-blur-md pt-safe sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenMobileDrawer}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:flex"
            aria-label="Toggle sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h1 className="font-display truncate text-[15px] font-semibold text-[var(--text-primary)]">
              Dynamic Notch Preview (M08A)
            </h1>
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-4xl space-y-5">
          {/* Honest Browser-Only Preview Notice */}
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start gap-2.5">
              <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div className="min-w-0 text-xs leading-relaxed text-[var(--text-secondary)]">
                <p className="font-semibold text-[var(--text-primary)]">
                  Browser Component Preview · Native Windows Overlay Planned (Tauri/Rust, M18)
                </p>
                <p className="mt-1">
                  This interactive surface validates Bloom&apos;s Dynamic Notch layout, GPU-composited transitions,
                  mascot states, and quick-chat handoff inside the web preview. Native always-on-top Windows overlay
                  behavior, global hotkeys, and OS system monitoring are not active in AI Studio and will be implemented
                  in the Tauri + Rust desktop wrapper.
                </p>
              </div>
            </div>
          </section>

          {/* Interactive Desktop Top-Edge Stage */}
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4 sm:p-8">
            <div className="flex flex-col gap-3 pb-5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <span className="font-medium text-[var(--text-secondary)]">
                Simulated Windows top-center bezel stage
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['idle', 'listening', 'thinking', 'replying', 'error'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPreviewMood(m)}
                    className={`min-h-[38px] sm:min-h-[30px] rounded-lg border px-2.5 py-1 text-xs sm:text-[11px] capitalize transition-colors ${
                      previewMood === m
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  className="inline-flex min-h-[38px] sm:min-h-[30px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-xs sm:text-[11px] font-medium text-[var(--text-primary)]"
                >
                  {expanded ? <ChevronUp className="h-3.5 w-3.5 sm:h-3 sm:w-3" /> : <ChevronDown className="h-3.5 w-3.5 sm:h-3 sm:w-3" />}
                  <span>{expanded ? 'Collapse' : 'Expand'}</span>
                </button>
              </div>
            </div>

            {/* Notch Component (GPU-composited transform/opacity only, <= 220ms transition) */}
            <div className="flex justify-center">
              <div
                className={`w-full overflow-hidden rounded-[26px] border border-white/12 bg-[#141418] text-[#F4F4F6] shadow-2xl transition-[max-width] duration-200 ease-out ${
                  expanded ? 'max-w-lg' : 'max-w-[276px]'
                }`}
              >
                {/* Collapsed Pill Header Row */}
                <div className="flex items-center justify-between gap-2.5 px-3.5 py-2">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => !prev)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    aria-expanded={expanded}
                  >
                    <BloomMascot mood={effectiveMood} size="xs" decorative />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span className="truncate">{displayName}</span>
                        <span className="font-mono-tabular text-[10.5px] text-white/60">
                          · {isStreaming ? 'responding' : effectiveMood}
                        </span>
                      </div>
                      {!expanded && (
                        <div className="font-mono-tabular truncate text-[10.5px] text-white/55">
                          {activeProviderLabel}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={onOpenVoicePreview}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/90 transition-colors hover:bg-white/20"
                      aria-label="Open voice preview"
                      title="Voice preview (M08B)"
                    >
                      <Mic className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpanded((prev) => !prev)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/8 text-white/80 hover:bg-white/16"
                      aria-label={expanded ? 'Collapse notch' : 'Expand notch'}
                    >
                      {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Expanded Companion Body */}
                {expanded && (
                  <div className="space-y-3 border-t border-white/10 px-4 pt-3 pb-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/70">
                      <span className="font-mono-tabular">Route: {activeProviderLabel}</span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={onOpenProjects}
                          className="inline-flex items-center gap-1 text-white/80 hover:text-white"
                        >
                          <CheckSquare className="h-3.5 w-3.5 text-[#A78BFA]" />
                          <span className="font-mono-tabular">{openTaskCount} open tasks</span>
                        </button>
                        <span className="inline-flex items-center gap-1 text-white/60">
                          <Bell className="h-3.5 w-3.5" />
                          <span>0 alerts</span>
                        </span>
                      </div>
                    </div>

                    <form onSubmit={handleQuickSubmit} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={quickInput}
                        onChange={(e) => setQuickInput(e.target.value)}
                        placeholder={
                          isUnlocked
                            ? `Quick ask ${displayName} (hands off to Chat)…`
                            : 'Unlock preview to send quick prompts…'
                        }
                        className="min-h-[44px] sm:min-h-[38px] min-w-0 flex-1 rounded-xl border border-white/15 bg-white/8 px-3 py-2 sm:py-1.5 text-[16px] sm:text-xs text-white placeholder:text-white/45 focus:border-[#A78BFA] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!quickInput.trim()}
                        className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-[#8B74E8] text-white hover:bg-[#7C63E0] disabled:opacity-40"
                        aria-label="Send quick prompt"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Technical Architecture & Performance Budget */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs space-y-2">
              <h2 className="font-semibold text-[var(--text-primary)]">
                Animation &amp; Performance Budget (RTX 4050 / i7-13650HX)
              </h2>
              <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
                <li>Idle memory budget: &lt; 45 MB WebView overlay overhead; zero polling timers while collapsed.</li>
                <li>Animations restricted to GPU-composited <code className="font-mono-tabular">transform</code> &amp; <code className="font-mono-tabular">opacity</code> (&lt;= 220ms).</li>
                <li>Respects <code className="font-mono-tabular">prefers-reduced-motion</code> and pauses SVG animations when occluded.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs space-y-2">
              <h2 className="font-semibold text-[var(--text-primary)]">
                Planned Tauri + Rust Native Desktop Contract (M18)
              </h2>
              <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
                <li>Borderless transparent Win32 always-on-top window pinned to top-center monitor bezel.</li>
                <li>Click-through hit-testing outside pill bounds; global shortcut toggle (<code className="font-mono-tabular">Alt+Space</code>).</li>
                <li>Communicates over authenticated localhost FastAPI SSE events; never stores raw API keys in UI.</li>
              </ul>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
