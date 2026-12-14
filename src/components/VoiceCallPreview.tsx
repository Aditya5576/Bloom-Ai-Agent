import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Menu,
  Mic,
  MicOff,
  PanelLeft,
  PhoneOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MascotMood } from '../types/bloom';
import { BloomMascot } from './BloomMascot';

interface VoiceCallPreviewProps {
  isUnlocked: boolean;
  isStreaming: boolean;
  assistantName: string;
  latestAssistantReply: string | null;
  onSendVoicePrompt: (transcript: string) => void;
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

type VoiceLangOption = 'en-IN' | 'hi-IN' | 'mr-IN' | 'hinglish';
type VoiceStage = 'idle' | 'listening' | 'thinking' | 'speaking';

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: {
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

const VOICE_LANGS: Array<{ id: VoiceLangOption; label: string; bcp47: string }> = [
  { id: 'en-IN', label: 'English (India)', bcp47: 'en-IN' },
  { id: 'hi-IN', label: 'Hindi (हिन्दी)', bcp47: 'hi-IN' },
  { id: 'mr-IN', label: 'Marathi (मराठी)', bcp47: 'mr-IN' },
  { id: 'hinglish', label: 'Hinglish (en-IN)', bcp47: 'en-IN' },
];

export const VoiceCallPreview: React.FC<VoiceCallPreviewProps> = ({
  isUnlocked,
  isStreaming,
  assistantName,
  latestAssistantReply,
  onSendVoicePrompt,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
}) => {
  const [selectedLang, setSelectedLang] = useState<VoiceLangOption>('en-IN');
  const [stage, setStage] = useState<VoiceStage>('idle');
  const [mutedTts, setMutedTts] = useState(false);
  const [micPermissionState, setMicPermissionState] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [transcriptLog, setTranscriptLog] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const lastSpokenReplyRef = useRef<string | null>(latestAssistantReply);
  const awaitingReplyRef = useRef(false);

  const sttSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const ttsSupported = useMemo(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window,
    [],
  );

  const displayName = assistantName.trim() || 'Bloom';

  // Load real browser TTS voices when supported
  useEffect(() => {
    if (!ttsSupported) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  const activeBcp47 = VOICE_LANGS.find((l) => l.id === selectedLang)?.bcp47 ?? 'en-IN';

  // Prefer natural female / locale-matching browser voice
  const matchingVoices = useMemo(() => {
    const langPrefix = activeBcp47.split('-')[0].toLowerCase();
    const filtered = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
    return filtered.length > 0 ? filtered : voices.slice(0, 12);
  }, [voices, activeBcp47]);

  const preferredVoice = useMemo(() => {
    if (selectedVoiceUri) {
      const exact = voices.find((v) => v.voiceURI === selectedVoiceUri);
      if (exact) return exact;
    }
    const femaleHint = matchingVoices.find((v) =>
      /female|zira|aria|neerja|swara|samantha|heera|kalpana|google.*(female|hindi|indian)/i.test(
        v.name,
      ),
    );
    return femaleHint || matchingVoices[0] || null;
  }, [matchingVoices, selectedVoiceUri, voices]);

  // Speak actual completed AI reply if user initiated a real voice turn
  useEffect(() => {
    if (isStreaming && awaitingReplyRef.current) {
      setStage('thinking');
      return;
    }
    if (
      !isStreaming &&
      awaitingReplyRef.current &&
      latestAssistantReply &&
      latestAssistantReply !== lastSpokenReplyRef.current
    ) {
      awaitingReplyRef.current = false;
      lastSpokenReplyRef.current = latestAssistantReply;
      setTranscriptLog((prev) => [...prev, { role: 'assistant', text: latestAssistantReply }]);

      if (ttsSupported && !mutedTts) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(
            latestAssistantReply.replace(/[#*`$]/g, '').slice(0, 800),
          );
          utterance.lang = activeBcp47;
          if (preferredVoice) utterance.voice = preferredVoice;
          utterance.rate = 1.0;
          utterance.onstart = () => setStage('speaking');
          utterance.onend = () => setStage('idle');
          utterance.onerror = () => setStage('idle');
          window.speechSynthesis.speak(utterance);
        } catch {
          setStage('idle');
        }
      } else {
        setStage('idle');
      }
    }
  }, [activeBcp47, isStreaming, latestAssistantReply, mutedTts, preferredVoice, ttsSupported]);

  const stopEverything = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    if (ttsSupported) {
      window.speechSynthesis.cancel();
    }
    awaitingReplyRef.current = false;
    setInterimTranscript('');
    setStage('idle');
  };

  useEffect(() => () => stopEverything(), []);

  const handleStartListening = async () => {
    setStatusError(null);
    if (!isUnlocked) {
      onOpenAuthGate();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatusError(
        'Browser Web Speech Recognition is not supported in this browser. Real voice calls require Chrome/Edge Web Speech API or the planned M17 local Whisper/Kokoro engine.',
      );
      return;
    }

    // Request genuine microphone permission before activating STT
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        setMicPermissionState('granted');
      } catch {
        setMicPermissionState('denied');
        setStatusError('Microphone permission was denied. Enable microphone access in browser settings.');
        return;
      }
    }

    if (ttsSupported) window.speechSynthesis.cancel();

    const recognition = new Ctor();
    recognition.lang = activeBcp47;
    recognition.continuous = false;
    recognition.interimResults = true;

    let finalSpoken = '';
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = 0; i < event.results.length; i++) {
        const chunk = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalSpoken += chunk;
        } else {
          interim += chunk;
        }
      }
      setInterimTranscript((finalSpoken + ' ' + interim).trim());
    };

    recognition.onerror = (ev) => {
      setStage('idle');
      setStatusError(`Speech recognition error: ${ev.error}.`);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      const cleaned = finalSpoken.trim();
      setInterimTranscript('');
      if (cleaned) {
        setTranscriptLog((prev) => [...prev, { role: 'user', text: cleaned }]);
        awaitingReplyRef.current = true;
        setStage('thinking');
        onSendVoicePrompt(cleaned);
      } else {
        setStage('idle');
      }
    };

    recognitionRef.current = recognition;
    setStage('listening');
    recognition.start();
  };

  const mascotMood: MascotMood =
    stage === 'listening'
      ? 'listening'
      : stage === 'thinking'
        ? 'thinking'
        : stage === 'speaking'
          ? 'replying'
          : 'idle';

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
            <Mic className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h1 className="font-display truncate text-[15px] font-semibold text-[var(--text-primary)]">
              Voice Preview (M08B)
            </h1>
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-4xl space-y-5">
          {/* Honest Zero-Cost Browser Speech Disclosure */}
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
            <p className="font-semibold text-[var(--text-primary)]">
              Early Browser Voice Preparation · ₹0 Web Speech API Only (No Paid Realtime APIs)
            </p>
            <p className="mt-1">
              Uses native browser <code className="font-mono-tabular">SpeechRecognition</code> (STT) and{' '}
              <code className="font-mono-tabular">SpeechSynthesis</code> (TTS) only when genuinely supported by your browser,
              routed through Bloom&apos;s verified free AI gateway. Full duplex barge-in interruption, emotion modulation,
              wake-word detection, and offline local Whisper/Kokoro voice engines remain planned for M17.
            </p>
            <div className="font-mono-tabular mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              <span>STT: {sttSupported ? 'Supported' : 'Unsupported in this browser'}</span>
              <span>·</span>
              <span>TTS: {ttsSupported ? `Supported (${voices.length} voices)` : 'Unsupported'}</span>
              <span>·</span>
              <span>Mic permission: {micPermissionState}</span>
            </div>
          </section>

          {/* Interactive Voice Companion Stage */}
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
            <div className="flex flex-col items-center text-center">
              <BloomMascot mood={mascotMood} size="hero" className="h-[124px] w-[124px]" />

              <div className="mt-3 font-display text-base font-semibold text-[var(--text-primary)]">
                {stage === 'listening'
                  ? 'Listening… speak naturally'
                  : stage === 'thinking'
                    ? `${displayName} is thinking…`
                    : stage === 'speaking'
                      ? `${displayName} is speaking…`
                      : `Ready to talk with ${displayName}`}
              </div>

              {/* Lightweight Waveform Indicator */}
              <div className="mt-3 flex h-7 items-center justify-center gap-1" aria-hidden="true">
                {[0.4, 0.85, 0.6, 1, 0.7, 0.9, 0.45].map((scale, idx) => (
                  <span
                    key={idx}
                    className={`w-1 rounded-full bg-[var(--accent)] transition-all duration-200 ${
                      stage === 'listening' || stage === 'speaking'
                        ? 'animate-pulse opacity-90'
                        : 'opacity-25'
                    }`}
                    style={{
                      height:
                        stage === 'listening' || stage === 'speaking'
                          ? `${Math.round(scale * 24)}px`
                          : '6px',
                      animationDelay: `${idx * 90}ms`,
                    }}
                  />
                ))}
              </div>

              {interimTranscript && (
                <p className="mt-3 max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2 text-xs text-[var(--text-primary)]">
                  &ldquo;{interimTranscript}&rdquo;
                </p>
              )}

              {statusError && (
                <div
                  role="alert"
                  className="mt-3 flex max-w-lg items-start gap-2 rounded-xl border border-[var(--semantic-warning)]/40 bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-left text-xs text-[var(--text-secondary)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--semantic-warning)]" />
                  <span>{statusError}</span>
                </div>
              )}

              {/* Language & Voice Picker */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {VOICE_LANGS.map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => setSelectedLang(lang.id)}
                    className={`min-h-[42px] sm:min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                      selectedLang === lang.id
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>

              {ttsSupported && matchingVoices.length > 0 && (
                <div className="mt-3.5 flex w-full max-w-xs flex-col items-stretch gap-1.5 text-xs sm:w-auto sm:max-w-none sm:flex-row sm:items-center sm:gap-2">
                  <label htmlFor="bloom-voice-select" className="text-left text-[var(--text-muted)] sm:text-center">
                    Voice:
                  </label>
                  <select
                    id="bloom-voice-select"
                    value={preferredVoice?.voiceURI || ''}
                    onChange={(e) => setSelectedVoiceUri(e.target.value)}
                    className="min-h-[44px] sm:min-h-[36px] w-full sm:max-w-[260px] truncate rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 sm:px-2.5 sm:py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)]"
                  >
                    {matchingVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Primary Call Controls */}
              <div className="mt-5 flex w-full flex-col items-stretch justify-center gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                {stage === 'listening' ? (
                  <button
                    type="button"
                    onClick={stopEverything}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[var(--semantic-danger)] px-5 py-2.5 text-xs font-medium text-white"
                  >
                    <MicOff className="h-4 w-4 shrink-0" />
                    <span>Stop Listening</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!sttSupported || stage === 'thinking'}
                    onClick={() => void handleStartListening()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 py-2.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                  >
                    <Mic className="h-4 w-4 shrink-0" />
                    <span>{sttSupported ? 'Speak to Bloom' : 'STT Unsupported'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMutedTts((prev) => !prev);
                    if (ttsSupported) window.speechSynthesis.cancel();
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  {mutedTts ? <VolumeX className="h-4 w-4 shrink-0" /> : <Volume2 className="h-4 w-4 shrink-0" />}
                  <span>{mutedTts ? 'Unmute Speech' : 'Mute Speech'}</span>
                </button>

                {stage !== 'idle' && (
                  <button
                    type="button"
                    onClick={stopEverything}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-[var(--semantic-danger)]/40 bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--semantic-danger)]"
                  >
                    <PhoneOff className="h-4 w-4 shrink-0" />
                    <span>End Call</span>
                  </button>
                )}
              </div>
            </div>

            {/* Live Transcript Area */}
            {transcriptLog.length > 0 && (
              <div className="mt-6 space-y-2 border-t border-[var(--border-hairline)] pt-4">
                <h2 className="text-xs font-semibold text-[var(--text-secondary)]">
                  Session transcript
                </h2>
                <div className="max-h-56 space-y-2 overflow-y-auto">
                  {transcriptLog.map((entry, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-[var(--text-primary)]">
                        {entry.role === 'user' ? 'You' : displayName}:{' '}
                      </span>
                      <span className="text-[var(--text-secondary)]">{entry.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Zero-Cost STT / TTS Browser Evaluation Matrix */}
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <h2 className="text-xs font-semibold text-[var(--text-primary)]">
              Zero-Cost Browser Voice Evaluation Matrix (M08B)
            </h2>
            <div className="mt-2.5 w-full overflow-x-auto">
              <table className="w-full min-w-[500px] border-collapse text-left text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Platform / Browser</th>
                    <th className="py-2 pr-3 font-medium">Web Speech STT</th>
                    <th className="py-2 pr-3 font-medium">Web Speech TTS</th>
                    <th className="py-2 font-medium">Notes &amp; M17 Path</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">Windows Chrome / Edge</td>
                    <td className="py-2 pr-3">Supported (cloud)</td>
                    <td className="py-2 pr-3">Supported (Edge Natural voices)</td>
                    <td className="py-2">Best ₹0 preview experience for en-IN / hi-IN / mr-IN</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">iPhone Safari (iOS)</td>
                    <td className="py-2 pr-3">Partial / gesture-gated</td>
                    <td className="py-2 pr-3">Supported (user-gesture required)</td>
                    <td className="py-2">Requires tap before audio playback; push-to-talk preferred</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">Local Desktop (M17)</td>
                    <td className="py-2 pr-3">Planned: faster-whisper</td>
                    <td className="py-2 pr-3">Planned: Kokoro / Piper</td>
                    <td className="py-2">Offline ₹0 on RTX 4050; adds barge-in &amp; wake word</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
