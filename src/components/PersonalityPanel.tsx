import React from 'react';
import { RotateCcw, Shield, Sparkles } from 'lucide-react';
import { DEFAULT_PERSONALITY } from '../services/storage';
import type {
  CommunicationStyle,
  LanguagePreference,
  PersonalitySettings,
  ResponseLength,
} from '../types/bloom';

interface PersonalityPanelProps {
  personality: PersonalitySettings;
  onUpdate: (patch: Partial<PersonalitySettings>) => void;
  onReset: () => void;
}

const STYLE_OPTIONS: Array<{ value: CommunicationStyle; label: string; desc: string }> = [
  { value: 'friendly', label: 'Friendly', desc: 'Warm, calm personal companion' },
  { value: 'professional', label: 'Professional', desc: 'Clear, structured, composed' },
  { value: 'direct', label: 'Direct', desc: 'Candid, zero-fluff guidance' },
  { value: 'concise', label: 'Concise', desc: 'Crisp, brief answers' },
];

const LENGTH_OPTIONS: Array<{ value: ResponseLength; label: string }> = [
  { value: 'short', label: 'Short' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'detailed', label: 'Detailed' },
];

const LANGUAGE_OPTIONS: Array<{ value: LanguagePreference; label: string }> = [
  { value: 'auto', label: 'Auto (Match me)' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi (हिन्दी)' },
  { value: 'mr', label: 'Marathi (मराठी)' },
  { value: 'hinglish', label: 'Hinglish' },
];

export const PersonalityPanel: React.FC<PersonalityPanelProps> = ({
  personality,
  onUpdate,
  onReset,
}) => {
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
          <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>Instruction precedence &amp; safety</span>
        </div>
        <p className="mt-1">
          Precedence: <strong className="text-[var(--text-primary)]">System Security &amp; Privacy Rules</strong> &gt;{' '}
          <strong className="text-[var(--text-primary)]">Project Instructions</strong> &gt;{' '}
          <strong className="text-[var(--text-primary)]">Global Custom Instructions</strong> &gt; Style Preset.
          Custom instructions never override authentication, zero-cost caps, or privacy boundaries.
        </p>
      </div>

      {/* Assistant Name */}
      <section>
        <label htmlFor="bloom-assistant-name" className="text-xs font-medium text-[var(--text-secondary)]">
          Assistant name
        </label>
        <input
          id="bloom-assistant-name"
          type="text"
          maxLength={40}
          value={personality.assistantName}
          onChange={(e) => onUpdate({ assistantName: e.target.value })}
          placeholder="Bloom"
          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:min-h-[42px] sm:text-sm"
        />
      </section>

      {/* Communication Style */}
      <section>
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">Communication style</h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {STYLE_OPTIONS.map((opt) => {
            const active = personality.stylePreset === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdate({ stylePreset: opt.value })}
                className={`flex min-h-[52px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <span className="text-xs font-semibold">{opt.label}</span>
                <span className="text-[11px] opacity-80">{opt.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Response Length */}
      <section>
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">Response length</h3>
        <div className="mt-2 grid grid-cols-3 gap-1.5 sm:gap-2">
          {LENGTH_OPTIONS.map((opt) => {
            const active = personality.responseLength === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdate({ responseLength: opt.value })}
                className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs font-medium transition-colors sm:min-h-[42px] sm:px-3 ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Preferred Language */}
      <section>
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">
          Preferred language &amp; multilingual behavior
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3">
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = personality.language === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdate({ language: opt.value })}
                className={`min-h-[44px] rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors sm:min-h-[40px] ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Global Custom Instructions */}
      <section>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="bloom-custom-instructions" className="text-xs font-medium text-[var(--text-secondary)]">
            Global custom instructions
          </label>
          <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {personality.customInstructions.length}/1200
          </span>
        </div>
        <textarea
          id="bloom-custom-instructions"
          rows={4}
          maxLength={1200}
          value={personality.customInstructions}
          onChange={(e) => onUpdate({ customInstructions: e.target.value })}
          placeholder="e.g. Explain technical concepts with concrete examples first, then formulas. Prefer TypeScript over JavaScript."
          className="mt-1.5 min-h-[104px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
        />
      </section>

      <div className="flex flex-col gap-2.5 border-t border-[var(--border-hairline)] pt-3 sm:flex-row sm:items-center sm:justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>Saved in non-secret browser preferences</span>
        </span>
        <button
          type="button"
          onClick={onReset}
          disabled={
            personality.assistantName === DEFAULT_PERSONALITY.assistantName &&
            personality.stylePreset === DEFAULT_PERSONALITY.stylePreset &&
            personality.responseLength === DEFAULT_PERSONALITY.responseLength &&
            personality.language === DEFAULT_PERSONALITY.language &&
            personality.customInstructions === DEFAULT_PERSONALITY.customInstructions
          }
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:min-h-[38px] sm:w-auto"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset to defaults</span>
        </button>
      </div>
    </div>
  );
};
