import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  BookmarkPlus,
  Check,
  Copy,
  EyeOff,
  FolderKanban,
  Lock,
  Menu,
  MessageSquarePlus,
  PanelLeft,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type {
  AIProviderId,
  AuthStatusResponse,
  AuthorizedModelInfo,
  Conversation,
  LayoutDensity,
  MascotMood,
  ProjectWorkspace,
  RoutingMode,
} from '../types/bloom';
import { BloomMascot } from './BloomMascot';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatWorkspaceProps {
  conversation: Conversation | null;
  activeProject: ProjectWorkspace | null;
  pendingPrivateChat: boolean;
  onTogglePendingPrivateChat: () => void;
  assistantName: string;
  mascotMood: MascotMood;
  isStreaming: boolean;
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onRetryMessage: (messageId: string) => void;
  onRefreshReusedMessage: (messageId: string) => void;
  onEditAndResend: (userMessageId: string, nextContent: string) => void;
  onRegenerateLatest: () => void;
  onQuickRemember: (content: string) => { ok: boolean; message: string };
  onOpenProjectWorkspace: (projectId: string) => void;
  onToggleDesktopSidebar: () => void;
  onOpenMobileDrawer: () => void;
  onNewChat: () => void;
  onOpenAppearance: () => void;
  onOpenAuthGate: () => void;
  authStatus: AuthStatusResponse | null;
  layoutDensity: LayoutDensity;
  authorizedModels: AuthorizedModelInfo[];
  routingMode: RoutingMode;
  activeProvider: AIProviderId;
  activeModel: string;
  onSelectRoutingOrModel: (selection: {
    routingMode: RoutingMode;
    provider?: AIProviderId;
    modelId?: string;
  }) => void;
}

const COMPANION_STARTERS = [
  {
    label: 'Plan a calm, focused day',
    prompt: 'Help me structure a calm, focused plan for today with three priorities and short recharge breaks.',
  },
  {
    label: 'Think through a decision',
    prompt: 'Help me weigh trade-offs and spot blind spots on a decision I am working through.',
  },
  {
    label: 'Draft or refine a message',
    prompt: 'Help me write a clear, warm message that gets to the point without sounding stiff.',
  },
];

const MAX_TEXTAREA_HEIGHT = 144;

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatLatency(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  conversation,
  activeProject,
  pendingPrivateChat,
  onTogglePendingPrivateChat,
  assistantName,
  mascotMood,
  isStreaming,
  draft,
  onDraftChange,
  onSend,
  onStop,
  onRetryMessage,
  onRefreshReusedMessage,
  onEditAndResend,
  onRegenerateLatest,
  onQuickRemember,
  onOpenProjectWorkspace,
  onToggleDesktopSidebar,
  onOpenMobileDrawer,
  onNewChat,
  onOpenAppearance,
  onOpenAuthGate,
  authStatus,
  layoutDensity,
  authorizedModels,
  routingMode,
  activeProvider,
  activeModel,
  onSelectRoutingOrModel,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rememberNotice, setRememberNotice] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [textareaOverflow, setTextareaOverflow] = useState(false);
  const [mascotGreetingSmile, setMascotGreetingSmile] = useState(false);

  const isUnlocked = Boolean(authStatus?.authenticated);
  const isSupabaseMode = authStatus?.authMode === 'supabase_jwt';
  const isMisconfigured = authStatus?.authMode === 'supabase_misconfigured';
  const isPrivateChat = conversation ? Boolean(conversation.isPrivate) : pendingPrivateChat;
  const displayName = assistantName.trim() || 'Bloom';

  // Auto-scroll when messages arrive or viewport shrinks for mobile keyboard
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: isStreaming ? 'auto' : 'smooth' });
  }, [conversation?.messages, isStreaming]);

  // Smooth, non-clipping textarea auto-sizing without unnecessary internal scrollbars
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const nextHeight = Math.min(Math.max(ta.scrollHeight, 44), MAX_TEXTAREA_HEIGHT);
    ta.style.height = `${nextHeight}px`;
    setTextareaOverflow(ta.scrollHeight > MAX_TEXTAREA_HEIGHT);
  }, [draft]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  const handleRememberClick = (id: string, text: string) => {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 260);
    const res = onQuickRemember(snippet);
    setRememberNotice({ id, text: res.message, ok: res.ok });
    window.setTimeout(() => {
      setRememberNotice((prev) => (prev?.id === id ? null : prev));
    }, 2800);
  };

  const handleStartEdit = (id: string, content: string) => {
    setEditingMsgId(id);
    setEditDraft(content);
  };

  const handleCommitEdit = (id: string) => {
    const cleaned = editDraft.trim();
    if (!cleaned || isStreaming) return;
    setEditingMsgId(null);
    setEditDraft('');
    onEditAndResend(id, cleaned);
  };

  const handleMascotTap = () => {
    if (isStreaming) return;
    setMascotGreetingSmile(true);
    window.setTimeout(() => setMascotGreetingSmile(false), 1200);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isUnlocked) {
      onOpenAuthGate();
      return;
    }
    const cleaned = draft.trim();
    if (!cleaned || isStreaming) return;
    onSend(cleaned);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Strictly hide conversation messages when gate is locked
  const messages = isUnlocked ? (conversation?.messages ?? []) : [];
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const maxWidthClass = layoutDensity === 'compact' ? 'max-w-xl' : 'max-w-3xl';
  const welcomeMood: MascotMood = mascotGreetingSmile ? 'replying' : mascotMood;

  const headerTitle = isUnlocked && conversation ? conversation.title : displayName;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* Simplified Non-Overlapping Single-Row Header (safe down to 320px) */}
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 px-2.5 backdrop-blur-md pt-safe sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenMobileDrawer}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
            aria-label="Toggle sidebar"
            title="Toggle sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h1 className="font-display min-w-0 truncate text-[15px] font-semibold text-[var(--text-primary)]">
              {headerTitle}
            </h1>
            {isUnlocked && activeProject && (
              <button
                type="button"
                onClick={() => onOpenProjectWorkspace(activeProject.id)}
                className="hidden items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--accent-ink)] sm:inline-flex whitespace-nowrap shrink-0"
                title={`Active project workspace: ${activeProject.name}`}
              >
                <span aria-hidden="true">·</span>
                <FolderKanban className="h-3.5 w-3.5" />
                <span className="max-w-[140px] truncate">{activeProject.name}</span>
              </button>
            )}
            {isUnlocked && isPrivateChat && (
              <span className="hidden items-center gap-1 text-xs font-medium text-[var(--semantic-warning)] sm:inline-flex whitespace-nowrap shrink-0">
                <span aria-hidden="true">·</span>
                <EyeOff className="h-3.5 w-3.5" />
                <span>Private</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {authStatus && !isUnlocked ? (
            <button
              type="button"
              onClick={onOpenAuthGate}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
            >
              <Lock className="h-3.5 w-3.5 text-[var(--semantic-warning)]" />
              <span>{isMisconfigured ? 'Config' : isSupabaseMode ? 'Sign In' : 'Unlock'}</span>
            </button>
          ) : (
            <>
              {!conversation && (
                <button
                  type="button"
                  onClick={onTogglePendingPrivateChat}
                  aria-pressed={pendingPrivateChat}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    pendingPrivateChat
                      ? 'border-[var(--semantic-warning)]/60 bg-[var(--bg-surface-subtle)] text-[var(--semantic-warning)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Private chats neither retrieve nor create memories and never use community providers"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{pendingPrivateChat ? 'Private On' : 'Private'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onNewChat}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:h-10 sm:w-10"
                aria-label="New conversation"
                title="New conversation"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </button>
            </>
          )}

          {/* Desktop-only Settings quick trigger */}
          <button
            type="button"
            onClick={onOpenAppearance}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:flex"
            aria-label="Settings and AI brain"
            title="Settings & AI Brain"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Quiet Context Notice Strip for Private Chat or Active Project */}
      {isUnlocked && (isPrivateChat || activeProject) && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] sm:px-6">
          <div className={`mx-auto flex w-full ${maxWidthClass} flex-wrap items-center justify-between gap-x-3 gap-y-1`}>
            {isPrivateChat ? (
              <span className="inline-flex items-center gap-1.5 text-[var(--semantic-warning)]">
                <EyeOff className="h-3.5 w-3.5 shrink-0" />
                <span>Private chat · Memory retrieval &amp; creation disabled · Community AI blocked</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span>
                  Project workspace: <strong className="font-medium text-[var(--text-primary)]">{activeProject?.name}</strong>
                  {' · '}Isolated project memories &amp; instructions active
                </span>
              </span>
            )}
            {activeProject && (
              <button
                type="button"
                onClick={() => onOpenProjectWorkspace(activeProject.id)}
                className="text-[var(--accent-ink)] hover:underline whitespace-nowrap"
              >
                Open workspace
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable Viewport */}
      <main
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-6 sm:py-8"
      >
        <div className={`mx-auto flex w-full flex-1 flex-col ${maxWidthClass}`}>
          {messages.length === 0 ? (
            /* Companion Welcome Experience — naturally centered without forcing empty-state overflow */
            <div className="my-auto flex w-full flex-col items-center justify-center py-2 text-center sm:py-6">
              <button
                type="button"
                onClick={handleMascotTap}
                className="group relative rounded-full p-1 transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                aria-label={`Say hello to ${displayName}`}
              >
                <BloomMascot
                  mood={welcomeMood}
                  size="hero"
                  className="h-[104px] w-[104px] sm:h-[144px] sm:w-[144px]"
                />
              </button>

              <h2 className="font-display mt-3 max-w-[20ch] text-[1.375rem] font-semibold leading-[1.22] tracking-tight text-[var(--text-primary)] text-balance sm:mt-4 sm:max-w-lg sm:text-[2rem]">
                Hi, I&apos;m {displayName}. How can I help you today?
              </h2>

              <p className="mt-2 max-w-sm text-[14px] leading-relaxed text-[var(--text-secondary)] sm:mt-2.5 sm:text-[15.5px]">
                Your personal AI. Growing with you.
              </p>

              {authStatus && !isUnlocked ? (
                <div className="mt-5 flex w-full max-w-xs flex-col items-center gap-2.5 sm:mt-7">
                  <button
                    type="button"
                    onClick={onOpenAuthGate}
                    className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                  >
                    <Lock className="h-4 w-4" />
                    <span>
                      {isMisconfigured
                        ? 'Check Auth Configuration'
                        : isSupabaseMode
                          ? 'Sign In as Owner'
                          : authStatus.ownerClaimed
                            ? 'Unlock Preview'
                            : 'Preview Passcode Required'}
                    </span>
                  </button>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    {isMisconfigured
                      ? 'Supabase authentication is partially configured. Access is locked fail-closed until all required server secrets are set.'
                      : isSupabaseMode
                        ? 'Conversations and live AI stay hidden until owner sign-in.'
                        : 'Preview access is locked. Conversations and live AI stay hidden until unlocked.'}
                  </p>
                </div>
              ) : (
                <div className="mt-5 flex w-full max-w-md flex-col gap-2 text-left sm:mt-7">
                  {COMPANION_STARTERS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => onSend(item.prompt)}
                      className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-4 py-2.5 text-left text-[13.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] sm:min-h-[48px] sm:py-3"
                    >
                      <span className="truncate">{item.label}</span>
                      <ArrowUp className="h-3.5 w-3.5 shrink-0 rotate-45 text-[var(--text-muted)]" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Conversation Stream */
            <div className="space-y-6 pb-4" aria-live="polite">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isLatestAssistant = msg.id === lastAssistantId;
                const activeAssistantMood: MascotMood =
                  msg.status === 'error'
                    ? 'error'
                    : msg.status === 'streaming'
                      ? msg.content.length > 0
                        ? 'replying'
                        : 'thinking'
                      : 'idle';

                if (isUser) {
                  const isEditingThis = editingMsgId === msg.id;
                  return (
                    <div key={msg.id} className="group flex flex-col items-end">
                      {isEditingThis ? (
                        <div className="w-full max-w-[92%] rounded-2xl border border-[var(--accent)] bg-[var(--bg-surface)] p-3 sm:max-w-[80%]">
                          <textarea
                            rows={3}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            aria-label="Edit message"
                            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--text-primary)] focus:outline-none"
                          />
                          <div className="mt-2 flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditDraft('');
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>Cancel</span>
                            </button>
                            <button
                              type="button"
                              disabled={!editDraft.trim() || isStreaming}
                              onClick={() => handleCommitEdit(msg.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                              <span>Save &amp; Resend</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="max-w-[90%] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-[15px] leading-[1.6] text-[var(--text-primary)] sm:max-w-[78%]">
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        </div>
                      )}
                      <div className="font-mono-tabular mt-1.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-1 text-[11.5px] text-[var(--text-muted)]">
                        <span>You</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(msg.createdAt)}</span>
                        {!isStreaming && !isEditingThis && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => handleStartEdit(msg.id, msg.content)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                              aria-label="Edit and resend message"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                          </>
                        )}
                        {!isPrivateChat && !isEditingThis && (
                          <button
                            type="button"
                            onClick={() => handleRememberClick(msg.id, msg.content)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                            aria-label="Remember this message"
                          >
                            <BookmarkPlus className="h-3 w-3" />
                            <span>Remember</span>
                          </button>
                        )}
                      </div>
                      {rememberNotice?.id === msg.id && (
                        <p
                          className={`mt-1 px-1 text-[11px] ${
                            rememberNotice.ok ? 'text-[var(--semantic-success)]' : 'text-[var(--semantic-warning)]'
                          }`}
                        >
                          {rememberNotice.text}
                        </p>
                      )}
                    </div>
                  );
                }

                const latencyLabel = formatLatency(msg.latencyMs);
                const hasActualTokens =
                  msg.tokenUsage &&
                  msg.tokenUsage.source !== 'unknown' &&
                  (typeof msg.tokenUsage.totalTokens === 'number' ||
                    typeof msg.tokenUsage.promptTokens === 'number');
                const isHordeQueue =
                  msg.status === 'streaming' &&
                  msg.content.length === 0 &&
                  routingMode === 'manual' &&
                  activeProvider === 'ai_horde';

                return (
                  <article key={msg.id} className="flex items-start gap-2.5 sm:gap-3.5">
                    <div className="pt-0.5">
                      <BloomMascot mood={activeAssistantMood} size="sm" />
                    </div>

                    <div className="min-w-0 flex-1">
                      {msg.status === 'streaming' && msg.content.length === 0 ? (
                        <div className="py-1.5 text-sm text-[var(--text-secondary)]">
                          {isHordeQueue
                            ? 'Queued on AI Horde volunteer worker… (you can stop anytime)'
                            : `${displayName} is thinking…`}
                        </div>
                      ) : msg.status === 'error' ? (
                        <div className="rounded-xl border border-[var(--semantic-danger)]/35 bg-[var(--bg-surface)] p-4 text-sm text-[var(--text-primary)]">
                          <p className="font-medium text-[var(--semantic-danger)]">
                            {msg.errorCode === 'QUOTA_EXHAUSTED'
                              ? 'Free-tier quota reached'
                              : msg.errorCode === 'CREDITS_EXHAUSTED'
                                ? 'Free credit limit reached (blocked at ₹0)'
                                : msg.errorCode === 'PRIVACY_POLICY_BLOCKED'
                                  ? 'Blocked by privacy protection'
                                  : msg.errorCode === 'UPSTREAM_UNAVAILABLE'
                                    ? 'Model temporarily busy'
                                    : msg.errorCode === 'TIMEOUT'
                                      ? 'Response timed out'
                                      : msg.errorCode === 'PARTIAL_STREAM_FAILURE'
                                        ? 'Stream interrupted mid-reply'
                                        : msg.errorCode === 'DUPLICATE_REQUEST'
                                          ? 'Duplicate request blocked'
                                          : 'Could not complete response'}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {msg.errorMessage || 'The AI gateway returned an error.'}
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onRetryMessage(msg.id)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Retry</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-0.5">
                          {msg.fallback && (
                            <div className="mb-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)]">
                              Auto-fallback: switched from{' '}
                              <span className="font-mono-tabular">
                                {msg.fallback.fromProvider}/{msg.fallback.fromModel}
                              </span>{' '}
                              →{' '}
                              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                                {msg.fallback.toProvider}/{msg.fallback.toModel}
                              </span>{' '}
                              ({msg.fallback.reason})
                            </div>
                          )}
                          <MarkdownRenderer content={msg.content} />
                          {msg.status === 'streaming' && msg.content.length > 0 && (
                            <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                              Responding…
                            </p>
                          )}
                          {msg.status === 'cancelled' && (
                            <p className="mt-2 text-xs text-[var(--text-muted)]">
                              Response stopped.
                            </p>
                          )}
                        </div>
                      )}

                      {/* Quiet Unboxed Metadata & Message Actions */}
                      {msg.status !== 'streaming' && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[var(--text-muted)]">
                          <span className="font-medium text-[var(--text-secondary)]">{displayName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{formatTime(msg.createdAt)}</span>
                          {(msg.provider || msg.modelId) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {msg.routingMode === 'auto' ? 'Auto · ' : ''}
                                {msg.provider ? `${msg.provider}/` : ''}
                                {msg.modelId ?? ''}
                              </span>
                            </>
                          )}
                          {latencyLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">{latencyLabel}</span>
                            </>
                          )}
                          {msg.status === 'complete' && (
                            <>
                              <span aria-hidden="true">·</span>
                              {msg.tokenEngine?.reused ? (
                                <>
                                  <span
                                    className="font-mono-tabular font-medium text-[var(--accent-ink)]"
                                    title={
                                      msg.tokenEngine.historicalBaselineKnown &&
                                      typeof msg.tokenEngine.historicalBaselineTokensAvoided === 'number'
                                        ? `Reused verified non-private reply (avoided ~${msg.tokenEngine.historicalBaselineTokensAvoided} historical baseline tokens)`
                                        : 'Reused verified non-private reply (historical baseline usage unknown)'
                                    }
                                  >
                                    Reused
                                    {msg.tokenEngine.historicalBaselineKnown &&
                                    typeof msg.tokenEngine.historicalBaselineTokensAvoided === 'number'
                                      ? ` · ${msg.tokenEngine.historicalBaselineTokensAvoided} baseline tok`
                                      : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onRefreshReusedMessage(msg.id)}
                                    disabled={isStreaming}
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-45 whitespace-nowrap shrink-0"
                                    aria-label="Run fresh without cache reuse"
                                    title="Bypass cache once and generate a fresh reply"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    <span>Refresh</span>
                                  </button>
                                </>
                              ) : hasActualTokens ? (
                                <span
                                  className="font-mono-tabular"
                                  title={[
                                    typeof msg.tokenUsage?.promptTokens === 'number'
                                      ? `Input: ${msg.tokenUsage.promptTokens}`
                                      : null,
                                    typeof msg.tokenUsage?.completionTokens === 'number'
                                      ? `Output: ${msg.tokenUsage.completionTokens}`
                                      : null,
                                    typeof msg.tokenUsage?.totalTokens === 'number'
                                      ? `Total: ${msg.tokenUsage.totalTokens}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                >
                                  {typeof msg.tokenUsage?.totalTokens === 'number'
                                    ? `${msg.tokenUsage.totalTokens} tok`
                                    : `${msg.tokenUsage?.promptTokens ?? 0} in`}
                                </span>
                              ) : (
                                <span className="font-mono-tabular">Usage unknown</span>
                              )}
                            </>
                          )}
                          {msg.content && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(msg.id, msg.content)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                aria-label="Copy message"
                              >
                                {copiedId === msg.id ? (
                                  <Check className="h-3.5 w-3.5 text-[var(--semantic-success)]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                              </button>
                              {!isPrivateChat && (
                                <button
                                  type="button"
                                  onClick={() => handleRememberClick(msg.id, msg.content)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                  aria-label="Save note to memory"
                                >
                                  <BookmarkPlus className="h-3.5 w-3.5" />
                                  <span>Remember</span>
                                </button>
                              )}
                            </>
                          )}
                          {isLatestAssistant && !isStreaming && (
                            <button
                              type="button"
                              onClick={onRegenerateLatest}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                              aria-label="Regenerate response"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Regenerate</span>
                            </button>
                          )}
                        </div>
                      )}
                      {rememberNotice?.id === msg.id && (
                        <p
                          className={`mt-1 text-[11px] ${
                            rememberNotice.ok ? 'text-[var(--semantic-success)]' : 'text-[var(--semantic-warning)]'
                          }`}
                        >
                          {rememberNotice.text}
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Mobile Keyboard-Aware Composer */}
      <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:px-6 sm:pt-3 sm:pb-4">
        <form
          onSubmit={handleSubmit}
          className={`mx-auto flex w-full ${maxWidthClass} items-end gap-1.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 transition-colors focus-within:border-[var(--accent)] sm:gap-2 sm:p-2`}
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              if (!isUnlocked) return;
              window.setTimeout(() => {
                scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
              }, 120);
            }}
            readOnly={!isUnlocked}
            onClick={() => {
              if (!isUnlocked) onOpenAuthGate();
            }}
            placeholder={
              isUnlocked
                ? isPrivateChat
                  ? `Private message to ${displayName} (no memory saved)…`
                  : `Ask ${displayName} anything…`
                : isMisconfigured
                  ? 'Authentication configuration incomplete…'
                  : isSupabaseMode
                    ? 'Sign in as owner to chat…'
                    : 'Unlock preview to chat…'
            }
            aria-label={`Message ${displayName}`}
            className={`block min-h-[44px] w-full min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2.5 text-[16px] leading-[1.45] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-[15px] ${
              textareaOverflow ? 'overflow-y-auto' : 'overflow-hidden'
            }`}
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--text-primary)] text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
              aria-label="Stop generating"
              title="Stop generating"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={isUnlocked && !draft.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40"
              aria-label={
                isUnlocked
                  ? 'Send message'
                  : isMisconfigured
                    ? 'View authentication configuration status'
                    : isSupabaseMode
                      ? 'Sign in as owner'
                      : 'Unlock preview'
              }
              title={
                isUnlocked
                  ? 'Send message'
                  : isMisconfigured
                    ? 'Authentication configuration incomplete'
                    : isSupabaseMode
                      ? 'Sign in as owner'
                      : 'Unlock preview'
              }
            >
              {isUnlocked ? <ArrowUp className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
            </button>
          )}
        </form>

        <div
          className={`mx-auto mt-2 flex w-full ${maxWidthClass} flex-wrap items-center justify-between gap-2 px-1 text-[11.5px] text-[var(--text-muted)]`}
        >
          {isUnlocked && authorizedModels.length > 0 ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
              <label htmlFor="bloom-composer-model" className="sr-only">
                Active free AI routing or model
              </label>
              <select
                id="bloom-composer-model"
                value={routingMode === 'auto' ? '__auto__' : `${activeProvider}:${activeModel}`}
                disabled={isStreaming}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__auto__') {
                    onSelectRoutingOrModel({ routingMode: 'auto' });
                    return;
                  }
                  const sep = val.indexOf(':');
                  if (sep > 0) {
                    const provider = val.slice(0, sep) as AIProviderId;
                    const modelId = val.slice(sep + 1);
                    onSelectRoutingOrModel({ routingMode: 'manual', provider, modelId });
                  }
                }}
                className="font-mono-tabular min-h-[40px] w-full max-w-full truncate rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[16px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 sm:min-h-[30px] sm:w-auto sm:max-w-[230px] sm:px-2 sm:text-[11.5px]"
              >
                <option value="__auto__">Auto (Smart Free)</option>
                {authorizedModels.map((m) => (
                  <option key={`${m.provider}:${m.id}`} value={`${m.provider}:${m.id}`}>
                    {m.label} (Free)
                  </option>
                ))}
              </select>
              <span className="hidden truncate sm:inline">
                {isSupabaseMode ? 'Owner authenticated' : 'Preview · Synthetic storage'}
              </span>
            </div>
          ) : (
            <span className="truncate">
              {isMisconfigured
                ? 'Auth config incomplete · Fail-closed'
                : isSupabaseMode
                  ? 'Owner sign-in required'
                  : 'Preview locked · Live AI blocked'}
            </span>
          )}
          <span className="hidden shrink-0 sm:inline">Enter to send · Shift+Enter for newline</span>
        </div>
      </div>
    </div>
  );
};
