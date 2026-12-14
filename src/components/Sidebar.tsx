import React, { useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  EyeOff,
  FolderInput,
  FolderKanban,
  Home,
  KeyRound,
  Lock,
  MessageSquarePlus,
  Mic,
  Monitor,
  MoreHorizontal,
  Pencil,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  Conversation,
  ProjectWorkspace,
  WorkspaceView,
} from '../types/bloom';
import { BloomMascot } from './BloomMascot';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  conversations: Conversation[];
  projects: ProjectWorkspace[];
  memoryCount: number;
  taskPlanCount: number;
  researchCount?: number;
  activeConversationId: string | null;
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, nextTitle: string) => void;
  onDeleteConversation: (id: string) => void;
  onMoveConversationToProject: (conversationId: string, projectId: string | null) => void;
  onOpenAppearance: () => void;
  onOpenAuthGate: () => void;
  authStatus: AuthStatusResponse | null;
}

const PLANNED_MODULES = [
  { label: 'Skills', icon: Wrench },
  { label: 'Automation', icon: Workflow },
  { label: 'Activity', icon: Activity },
] as const;

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  conversations,
  projects,
  memoryCount,
  taskPlanCount,
  researchCount = 0,
  activeConversationId,
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onMoveConversationToProject,
  onOpenAppearance,
  onOpenAuthGate,
  authStatus,
}) => {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [plannedOpen, setPlannedOpen] = useState(false);

  const isUnlocked = Boolean(authStatus?.authenticated);
  const isSupabaseMode = authStatus?.authMode === 'supabase_jwt';
  const isMisconfigured = authStatus?.authMode === 'supabase_misconfigured';

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) map.set(p.id, p.name);
    return map;
  }, [projects]);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const visibleConversations = useMemo(() => {
    if (!isUnlocked) return [];
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [conversations, isUnlocked, query]);

  const startRename = (conv: Conversation) => {
    setOpenMenuId(null);
    setConfirmDeleteId(null);
    setMovingId(null);
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const commitRename = () => {
    if (editingId) {
      const cleaned = draftTitle.trim();
      if (cleaned) {
        onRenameConversation(editingId, cleaned);
      }
      setEditingId(null);
    }
  };

  const accessLabel = isMisconfigured
    ? 'Auth Config Incomplete'
    : isSupabaseMode
      ? isUnlocked
        ? 'Owner Authenticated'
        : 'Owner Sign In Required'
      : isUnlocked
        ? 'Preview Unlocked'
        : 'Preview Locked';

  const accessActionLabel = isMisconfigured
    ? 'Details'
    : isUnlocked
      ? 'Manage'
      : isSupabaseMode
        ? 'Sign In'
        : 'Unlock';

  const navItemClass = (active: boolean) =>
    `flex min-h-[44px] sm:min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13.5px] sm:text-[13px] font-medium transition-colors ${
      active
        ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
    }`;

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)] text-[var(--text-primary)] pt-safe pb-safe">
      {/* Brand Row */}
      <div className="flex items-center justify-between gap-2 px-4 py-3.5">
        <button
          type="button"
          onClick={() => {
            onSelectView('chat');
            onCloseMobile();
          }}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <BloomMascot mood="idle" size="xs" decorative />
          <span className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
            Bloom
          </span>
        </button>
        <div className="flex items-center gap-1">
          {isUnlocked && (
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onSelectView('chat');
                onCloseMobile();
              }}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              aria-label="Start new conversation"
              title="New conversation"
            >
              <MessageSquarePlus className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCloseMobile}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Primary Action + Workspace Navigation */}
      <div className="space-y-2 px-3 pb-2.5">
        {isUnlocked ? (
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onSelectView('chat');
              onCloseMobile();
            }}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>New Chat</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenAuthGate();
              onCloseMobile();
            }}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-[var(--accent-on)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
          >
            <Lock className="h-4 w-4" />
            <span>
              {isMisconfigured
                ? 'Auth Setup Required'
                : isSupabaseMode
                  ? 'Sign In as Owner'
                  : 'Unlock Preview'}
            </span>
          </button>
        )}

        {/* Active Workspace Navigation */}
        <nav aria-label="Workspace sections" className="space-y-0.5 pt-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectView('chat');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'chat')}
          >
            <span className="inline-flex items-center gap-2.5">
              <Home className="h-4 w-4 shrink-0" />
              <span>Home</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('projects');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'projects')}
          >
            <span className="inline-flex items-center gap-2.5">
              <FolderKanban className="h-4 w-4 shrink-0" />
              <span>Projects</span>
            </span>
            {isUnlocked && activeProjects.length > 0 && (
              <span className="font-mono-tabular text-[11px] opacity-75">{activeProjects.length}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('memory');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'memory')}
          >
            <span className="inline-flex items-center gap-2.5">
              <Brain className="h-4 w-4 shrink-0" />
              <span>Memory</span>
            </span>
            {isUnlocked && memoryCount > 0 && (
              <span className="font-mono-tabular text-[11px] opacity-75">{memoryCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('agents');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'agents')}
          >
            <span className="inline-flex items-center gap-2.5">
              <Bot className="h-4 w-4 shrink-0" />
              <span>Agents</span>
            </span>
            {isUnlocked && taskPlanCount > 0 && (
              <span className="font-mono-tabular text-[11px] opacity-75">{taskPlanCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('research');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'research')}
          >
            <span className="inline-flex items-center gap-2.5">
              <Compass className="h-4 w-4 shrink-0" />
              <span>Research</span>
            </span>
            {isUnlocked && researchCount > 0 && (
              <span className="font-mono-tabular text-[11px] opacity-75">{researchCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('desktop');
              onCloseMobile();
            }}
            className={navItemClass(activeView === 'desktop')}
          >
            <span className="inline-flex items-center gap-2.5">
              <Monitor className="h-4 w-4 shrink-0" />
              <span>Desktop</span>
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => {
                onSelectView('notch_preview');
                onCloseMobile();
              }}
              className={`flex min-h-[40px] sm:min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-2 py-1 text-xs sm:text-[11.5px] font-medium transition-colors ${
                activeView === 'notch_preview'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="M08A Browser Component Preview"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Notch</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectView('voice_preview');
                onCloseMobile();
              }}
              className={`flex min-h-[40px] sm:min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-2 py-1 text-xs sm:text-[11.5px] font-medium transition-colors ${
                activeView === 'voice_preview'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="M08B Early Browser Voice Preview"
            >
              <Mic className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Voice</span>
            </button>
          </div>
        </nav>

        {isUnlocked && (
          <div className="relative pt-1">
            <Search
              className="pointer-events-none absolute top-[55%] left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-9 pl-8 text-[16px] sm:text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute top-[55%] right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Conversations + Quiet Planned Roadmap Section */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {!isUnlocked ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-4 text-xs leading-relaxed text-[var(--text-secondary)]">
            <p className="font-medium text-[var(--text-primary)]">
              Conversations hidden while locked
            </p>
            <p className="mt-1 text-[var(--text-muted)]">
              {isMisconfigured
                ? 'Supabase authentication configuration is incomplete. Complete server secrets to sign in.'
                : isSupabaseMode
                  ? 'Sign in with your owner email and password to view conversations.'
                  : 'Unlock temporary preview access with your preview passcode to view or create preview threads.'}
            </p>
          </div>
        ) : (
          <>
            <div className="px-2 pb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              Conversations · {visibleConversations.length}
            </div>

            {visibleConversations.length === 0 ? (
              <div className="px-2.5 py-4 text-xs leading-relaxed text-[var(--text-muted)]">
                {query
                  ? 'No conversations match your search.'
                  : 'Your conversations will appear here as you talk with Bloom.'}
              </div>
            ) : (
              <ul className="space-y-1" role="list">
                {visibleConversations.map((conv) => {
                  const isActive = activeView === 'chat' && conv.id === activeConversationId;
                  const isEditing = editingId === conv.id;
                  const isDeleting = confirmDeleteId === conv.id;
                  const isMoving = movingId === conv.id;
                  const isMenuOpen = openMenuId === conv.id;
                  const projName = conv.projectId ? projectNameById.get(conv.projectId) : null;

                  return (
                    <li key={conv.id}>
                      <div
                        className={`group flex min-h-[44px] flex-col rounded-xl px-2.5 py-1.5 transition-colors ${
                          isActive
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {isEditing ? (
                          <div className="flex flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              onBlur={commitRename}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename();
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              autoFocus
                              aria-label="Rename conversation"
                              className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-[var(--accent)] bg-[var(--bg-surface)] px-2.5 text-[16px] sm:text-xs text-[var(--text-primary)] focus:outline-none"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={commitRename}
                              className="flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-[var(--accent)] hover:bg-[var(--bg-surface)]"
                              aria-label="Save conversation name"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                          </div>
                        ) : isDeleting ? (
                          <div className="flex flex-1 flex-wrap items-center justify-between gap-2 py-0.5 text-xs">
                            <span className="truncate font-medium text-[var(--semantic-danger)]">
                              Delete thread?
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteConversation(conv.id);
                                  setConfirmDeleteId(null);
                                  setOpenMenuId(null);
                                }}
                                className="min-h-[38px] sm:min-h-[30px] rounded-lg bg-[var(--semantic-danger)] px-3 py-1 text-xs sm:text-[11px] font-medium text-white"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[38px] sm:min-h-[30px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-xs sm:text-[11px] text-[var(--text-secondary)]"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  onSelectConversation(conv.id);
                                  onSelectView('chat');
                                  onCloseMobile();
                                }}
                                className="flex min-w-0 flex-1 flex-col py-0.5 text-left"
                              >
                                <span className="truncate text-[13.5px] sm:text-[13px] font-medium leading-snug">
                                  {conv.title}
                                </span>
                                <span className="font-mono-tabular mt-0.5 flex items-center gap-1 truncate text-[11px] sm:text-[10.5px] opacity-80">
                                  <span>{formatRelativeDate(conv.updatedAt)}</span>
                                  {projName && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate">{projName}</span>
                                    </>
                                  )}
                                  {conv.isPrivate && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <EyeOff className="inline h-3 w-3 shrink-0" />
                                    </>
                                  )}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setMovingId(null);
                                  setOpenMenuId((prev) => (prev === conv.id ? null : conv.id));
                                }}
                                aria-label={`Actions for ${conv.title}`}
                                aria-expanded={isMenuOpen}
                                title="Conversation actions"
                                className={`flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                                  isMenuOpen ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]' : ''
                                }`}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            </div>

                            {isMenuOpen && (
                              <div
                                role="group"
                                aria-label={`Manage ${conv.title}`}
                                className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-1.5"
                              >
                                {activeProjects.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setMovingId((prev) => (prev === conv.id ? null : conv.id));
                                    }}
                                    className="inline-flex min-h-[38px] sm:min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs sm:text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    <FolderInput className="h-3.5 w-3.5 shrink-0" />
                                    <span>Move</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => startRename(conv)}
                                  className="inline-flex min-h-[38px] sm:min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs sm:text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                >
                                  <Pencil className="h-3.5 w-3.5 shrink-0" />
                                  <span>Rename</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setConfirmDeleteId(conv.id);
                                  }}
                                  className="inline-flex min-h-[38px] sm:min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs sm:text-[11px] font-medium text-[var(--semantic-danger)] hover:bg-[var(--bg-surface-hover)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            )}

                            {isMoving && (
                              <div className="mt-1.5 flex items-center gap-1.5 border-t border-[var(--border-hairline)] pt-1.5">
                                <select
                                  value={conv.projectId ?? ''}
                                  onChange={(e) => {
                                    onMoveConversationToProject(
                                      conv.id,
                                      e.target.value ? e.target.value : null,
                                    );
                                    setMovingId(null);
                                  }}
                                  aria-label="Assign conversation to project"
                                  className="min-h-[40px] sm:min-h-[30px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[11px] text-[var(--text-primary)]"
                                >
                                  <option value="">General (no project)</option>
                                  {activeProjects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => setMovingId(null)}
                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  aria-label="Cancel move"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {/* Quiet Collapsible Future Roadmap Modules (Honest, Clearly Labelled Planned) */}
        <div className="mt-4 border-t border-[var(--border-hairline)] pt-2.5">
          <button
            type="button"
            onClick={() => setPlannedOpen((prev) => !prev)}
            className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            aria-expanded={plannedOpen}
          >
            <span>Planned modules</span>
            {plannedOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
          {plannedOpen && (
            <ul className="mt-1 space-y-0.5 px-1" role="list">
              {PLANNED_MODULES.map((mod) => {
                const Icon = mod.icon;
                return (
                  <li
                    key={mod.label}
                    className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-[var(--text-muted)]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 opacity-70" />
                      <span>{mod.label}</span>
                    </span>
                    <span className="text-[10px] opacity-75">Planned</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Bottom Controls: Access Status, Settings & PWA Install */}
      <div className="space-y-2 border-t border-[var(--border-hairline)] p-3">
        <button
          type="button"
          onClick={() => {
            onOpenAuthGate();
            onCloseMobile();
          }}
          className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
        >
          <span className="inline-flex min-w-0 items-center gap-2.5">
            {isUnlocked ? (
              isSupabaseMode ? (
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--semantic-success)]" />
              ) : (
                <KeyRound className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              )
            ) : (
              <Lock className="h-4 w-4 shrink-0 text-[var(--semantic-warning)]" />
            )}
            <span className="truncate">{accessLabel}</span>
          </span>
          <span className="shrink-0 text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
            {accessActionLabel}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenAppearance();
            onCloseMobile();
          }}
          className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
        >
          <span className="inline-flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-[var(--accent)]" />
            <span>Settings &amp; AI Brain</span>
          </span>
        </button>

        <PWAInstallButton />
      </div>
    </div>
  );

  return (
    <>
      <aside
        aria-label="Conversation navigation"
        className={`hidden shrink-0 overflow-hidden border-r border-[var(--border-hairline)] transition-[width] duration-200 ease-out md:block ${
          desktopOpen ? 'w-[268px]' : 'w-0 border-r-0'
        }`}
      >
        <div className="h-full w-[268px]">{sidebarContent}</div>
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation drawer"
        >
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[min(86vw,312px)] border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};
