import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Brain,
  Check,
  CheckSquare,
  FileText,
  FolderKanban,
  Lock,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  PanelLeft,
  Plus,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  Conversation,
  MemoryItem,
  ProjectTaskStatus,
  ProjectWorkspace,
} from '../types/bloom';

interface ProjectsWorkspaceProps {
  isUnlocked: boolean;
  projects: ProjectWorkspace[];
  selectedProjectId: string | null;
  conversations: Conversation[];
  memories: MemoryItem[];
  onSelectProject: (id: string | null) => void;
  onCreateProject: (input: { name: string; description: string; customInstructions: string }) => void;
  onUpdateProject: (id: string, patch: Partial<ProjectWorkspace>) => void;
  onDeleteProject: (id: string) => void;
  onStartProjectChat: (projectId: string) => void;
  onOpenConversation: (conversationId: string) => void;
  onMoveConversationToProject: (conversationId: string, projectId: string | null) => void;
  onAddProjectMemory: (projectId: string, content: string) => { ok: boolean; message: string };
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

function generateLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const ProjectsWorkspace: React.FC<ProjectsWorkspaceProps> = ({
  isUnlocked,
  projects,
  selectedProjectId,
  conversations,
  memories,
  onSelectProject,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onStartProjectChat,
  onOpenConversation,
  onMoveConversationToProject,
  onAddProjectMemory,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
}) => {
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newInstr, setNewInstr] = useState('');

  // Active project sub-forms
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [memInput, setMemInput] = useState('');
  const [memFeedback, setMemFeedback] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [moveConvId, setMoveConvId] = useState<string>('');

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (!showArchived && p.archived) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [projects, search, showArchived]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? filteredProjects[0] ?? null,
    [projects, selectedProjectId, filteredProjects],
  );

  const projectConversations = useMemo(
    () =>
      activeProject
        ? conversations.filter((c) => c.projectId === activeProject.id)
        : [],
    [conversations, activeProject],
  );

  const movableConversations = useMemo(
    () =>
      activeProject
        ? conversations.filter((c) => c.projectId !== activeProject.id)
        : [],
    [conversations, activeProject],
  );

  const projectMemories = useMemo(
    () =>
      activeProject
        ? memories.filter((m) => m.scope === 'project' && m.projectId === activeProject.id)
        : [],
    [memories, activeProject],
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateProject({
      name: newName.trim(),
      description: newDesc.trim(),
      customInstructions: newInstr.trim(),
    });
    setNewName('');
    setNewDesc('');
    setNewInstr('');
    setCreateOpen(false);
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !noteTitle.trim()) return;
    const now = new Date().toISOString();
    onUpdateProject(activeProject.id, {
      notes: [
        {
          id: generateLocalId('note'),
          title: noteTitle.trim(),
          content: noteContent.trim(),
          createdAt: now,
          updatedAt: now,
        },
        ...activeProject.notes,
      ],
    });
    setNoteTitle('');
    setNoteContent('');
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !taskTitle.trim()) return;
    const now = new Date().toISOString();
    onUpdateProject(activeProject.id, {
      tasks: [
        {
          id: generateLocalId('task'),
          title: taskTitle.trim(),
          status: 'todo',
          createdAt: now,
          updatedAt: now,
        },
        ...activeProject.tasks,
      ],
    });
    setTaskTitle('');
  };

  const cycleTaskStatus = (taskId: string) => {
    if (!activeProject) return;
    const order: ProjectTaskStatus[] = ['todo', 'in_progress', 'done'];
    const now = new Date().toISOString();
    onUpdateProject(activeProject.id, {
      tasks: activeProject.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const next = order[(order.indexOf(t.status) + 1) % order.length];
        return { ...t, status: next, updatedAt: now };
      }),
    });
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* Top Bar */}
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
            <FolderKanban className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h1 className="font-display truncate text-[15px] font-semibold text-[var(--text-primary)]">
              Projects
            </h1>
            {isUnlocked && (
              <span className="font-mono-tabular hidden text-xs text-[var(--text-muted)] sm:inline">
                · {projects.filter((p) => !p.archived).length} active
              </span>
            )}
          </div>
        </div>

        {isUnlocked && (
          <button
            type="button"
            onClick={() => setCreateOpen((prev) => !prev)}
            className="hidden sm:inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Project</span>
          </button>
        )}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-5xl space-y-5">
          {!isUnlocked ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
              <Lock className="mx-auto h-7 w-7 text-[var(--semantic-warning)]" />
              <h2 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
                Projects hidden while locked
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                Unlock your preview session to create or manage isolated project workspaces.
              </p>
              <button
                type="button"
                onClick={onOpenAuthGate}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Unlock Preview</span>
              </button>
            </div>
          ) : (
            <>
              {/* Mobile stacked workspace action row (keeps top header uncluttered) */}
              <div className="flex items-center justify-between gap-2 sm:hidden">
                <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                  {projects.filter((p) => !p.archived).length} active workspaces
                </span>
                <button
                  type="button"
                  onClick={() => setCreateOpen((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>New Project</span>
                </button>
              </div>

              {/* Create Project Drawer */}
              {createOpen && (
                <form
                  onSubmit={handleCreate}
                  className="rounded-2xl border border-[var(--accent)]/50 bg-[var(--bg-surface)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                      Create isolated project workspace (synthetic preview storage)
                    </h2>
                    <button
                      type="button"
                      onClick={() => setCreateOpen(false)}
                      className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      maxLength={80}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Project name (e.g. Semester Physics Notes)"
                      required
                      className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={400}
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <textarea
                    rows={3}
                    maxLength={1200}
                    value={newInstr}
                    onChange={(e) => setNewInstr(e.target.value)}
                    placeholder="Project-specific instructions (takes precedence over global preferences inside this project; never overrides security/privacy)"
                    className="min-h-[88px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-[16px] sm:text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!newName.trim()}
                      className="inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Create Project</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left Column: Project Selector */}
                <section className="min-w-0 space-y-3 lg:col-span-4">
                  <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search projects…"
                        aria-label="Search projects"
                        className="min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowArchived((prev) => !prev)}
                      className={`min-h-[44px] sm:min-h-[38px] shrink-0 rounded-xl border px-3 text-xs sm:text-[11px] font-medium whitespace-nowrap ${
                        showArchived
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Archived
                    </button>
                  </div>

                  {filteredProjects.length === 0 ? (
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-center text-xs text-[var(--text-muted)]">
                      No projects yet. Click <strong>New Project</strong> to isolate project chats, memories, notes, and tasks.
                    </div>
                  ) : (
                    <ul className="space-y-1.5" role="list">
                      {filteredProjects.map((proj) => {
                        const active = activeProject?.id === proj.id;
                        const threadCount = conversations.filter((c) => c.projectId === proj.id).length;
                        const memCount = memories.filter(
                          (m) => m.scope === 'project' && m.projectId === proj.id,
                        ).length;
                        return (
                          <li key={proj.id}>
                            <button
                              type="button"
                              onClick={() => onSelectProject(proj.id)}
                              className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                                active
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-semibold">{proj.name}</span>
                                {proj.archived && (
                                  <span className="text-[10.5px] opacity-75">Archived</span>
                                )}
                              </div>
                              {proj.description && (
                                <p className="mt-0.5 line-clamp-1 text-[11px] opacity-80">
                                  {proj.description}
                                </p>
                              )}
                              <div className="font-mono-tabular mt-1 text-[10.5px] opacity-75">
                                {threadCount} chats · {memCount} memories · {proj.tasks.length} tasks
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* Right Column: Project Overview */}
                <section className="min-w-0 space-y-4 lg:col-span-8">
                  {!activeProject ? (
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
                      <FolderKanban className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
                      <h2 className="font-display mt-3 text-sm font-semibold text-[var(--text-primary)]">
                        Select or create a project workspace
                      </h2>
                      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
                        Project workspaces keep conversations, project memories, custom instructions, notes, and local tasks cleanly isolated from General chats and other projects.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Header & Settings Card — stacked cleanly on mobile so action buttons never obscure project title */}
                      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <input
                              type="text"
                              value={activeProject.name}
                              onChange={(e) =>
                                onUpdateProject(activeProject.id, { name: e.target.value })
                              }
                              aria-label="Project name"
                              className="font-display min-h-[40px] sm:min-h-[32px] w-full rounded-lg bg-transparent px-1 -mx-1 text-[16px] sm:text-base font-semibold text-[var(--text-primary)] focus:bg-[var(--bg-surface-subtle)] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={activeProject.description}
                              onChange={(e) =>
                                onUpdateProject(activeProject.id, { description: e.target.value })
                              }
                              placeholder="Add a short project description…"
                              aria-label="Project description"
                              className="min-h-[38px] sm:min-h-[28px] w-full rounded-lg bg-transparent px-1 -mx-1 text-[16px] sm:text-xs text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] focus:bg-[var(--bg-surface-subtle)] focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => onStartProjectChat(activeProject.id)}
                              className="inline-flex min-h-[44px] sm:min-h-[36px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] whitespace-nowrap"
                            >
                              <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
                              <span>New Project Chat</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateProject(activeProject.id, {
                                  archived: !activeProject.archived,
                                })
                              }
                              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 sm:py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
                              title={activeProject.archived ? 'Unarchive project' : 'Archive project'}
                            >
                              {activeProject.archived ? (
                                <ArchiveRestore className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <Archive className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>{activeProject.archived ? 'Restore' : 'Archive'}</span>
                            </button>
                            {confirmDeleteId === activeProject.id ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteProject(activeProject.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-[var(--semantic-danger)] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-[var(--border-hairline)] px-3 py-1.5 text-xs text-[var(--text-secondary)] whitespace-nowrap"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(activeProject.id)}
                                className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--semantic-danger)]"
                                aria-label="Delete project"
                              >
                                <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="border-t border-[var(--border-hairline)] pt-3.5">
                          <label className="block text-xs sm:text-[11.5px] font-medium leading-snug text-[var(--text-secondary)]">
                            Project-specific instructions (overrides global style; never overrides security/privacy)
                          </label>
                          <textarea
                            rows={3}
                            maxLength={1200}
                            value={activeProject.customInstructions}
                            onChange={(e) =>
                              onUpdateProject(activeProject.id, {
                                customInstructions: e.target.value,
                              })
                            }
                            placeholder="Define project goals, conventions, or output format…"
                            className="mt-2 min-h-[88px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2.5 text-[16px] sm:text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Project Conversations + Explicit Move */}
                      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
                        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            <span>Project conversations ({projectConversations.length})</span>
                          </h3>
                          {movableConversations.length > 0 && (
                            <div className="flex w-full sm:w-auto items-center gap-2">
                              <select
                                value={moveConvId}
                                onChange={(e) => setMoveConvId(e.target.value)}
                                aria-label="Move existing conversation into project"
                                className="min-h-[44px] sm:min-h-[34px] min-w-0 flex-1 sm:max-w-[200px] rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[16px] sm:text-[11px] text-[var(--text-secondary)]"
                              >
                                <option value="">Move existing chat here…</option>
                                {movableConversations.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.title}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!moveConvId}
                                onClick={() => {
                                  if (!moveConvId) return;
                                  onMoveConversationToProject(moveConvId, activeProject.id);
                                  setMoveConvId('');
                                }}
                                className="min-h-[44px] sm:min-h-[34px] shrink-0 rounded-xl sm:rounded-lg border border-[var(--border-hairline)] px-3.5 sm:px-2.5 py-1.5 text-xs sm:text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                              >
                                Move
                              </button>
                            </div>
                          )}
                        </div>

                        {projectConversations.length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">
                            No conversations assigned to this project yet.
                          </p>
                        ) : (
                          <ul className="space-y-1.5" role="list">
                            {projectConversations.map((c) => (
                              <li
                                key={c.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2"
                              >
                                <button
                                  type="button"
                                  onClick={() => onOpenConversation(c.id)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                                    {c.title}
                                  </div>
                                  <div className="font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                                    {c.messages.length} msgs · {new Date(c.updatedAt).toLocaleDateString()}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onMoveConversationToProject(c.id, null)}
                                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap"
                                >
                                  Move to General
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Isolated Project Memories */}
                      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
                        <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                          <Brain className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>Isolated project memories ({projectMemories.length})</span>
                        </h3>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const res = onAddProjectMemory(activeProject.id, memInput);
                            setMemFeedback(res.message);
                            if (res.ok) setMemInput('');
                          }}
                          className="flex flex-col gap-2 sm:flex-row"
                        >
                          <input
                            type="text"
                            maxLength={320}
                            value={memInput}
                            onChange={(e) => setMemInput(e.target.value)}
                            placeholder="Add a project-only fact, decision, or constraint…"
                            className="min-h-[44px] sm:min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={memInput.trim().length < 3}
                            className="min-h-[44px] sm:min-h-[38px] shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] disabled:opacity-45"
                          >
                            Add
                          </button>
                        </form>
                        {memFeedback && (
                          <p className="text-[11px] text-[var(--text-secondary)]">{memFeedback}</p>
                        )}
                        {projectMemories.length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">
                            Project memories stay strictly inside this workspace and never leak to other projects.
                          </p>
                        ) : (
                          <ul className="space-y-1.5" role="list">
                            {projectMemories.map((m) => (
                              <li
                                key={m.id}
                                className="break-words rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
                              >
                                {m.content}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Notes & Basic Synthetic Tasks Grid */}
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {/* Notes */}
                        <div className="min-w-0 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
                          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                            <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                            <span>Notes ({activeProject.notes.length})</span>
                          </h3>
                          <form onSubmit={handleAddNote} className="space-y-2.5">
                            <input
                              type="text"
                              value={noteTitle}
                              onChange={(e) => setNoteTitle(e.target.value)}
                              placeholder="Note title…"
                              className="min-h-[44px] sm:min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            <textarea
                              rows={3}
                              value={noteContent}
                              onChange={(e) => setNoteContent(e.target.value)}
                              placeholder="Short note details…"
                              className="min-h-[80px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={!noteTitle.trim()}
                              className="min-h-[44px] sm:min-h-[36px] w-full sm:w-auto rounded-xl sm:rounded-lg border border-[var(--border-hairline)] px-4 sm:px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                            >
                              Add Note
                            </button>
                          </form>
                          {activeProject.notes.length > 0 && (
                            <ul className="space-y-2" role="list">
                              {activeProject.notes.map((n) => (
                                <li
                                  key={n.id}
                                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="min-w-0 break-words font-medium text-[var(--text-primary)]">
                                      {n.title}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateProject(activeProject.id, {
                                          notes: activeProject.notes.filter((x) => x.id !== n.id),
                                        })
                                      }
                                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--semantic-danger)]"
                                      aria-label="Delete note"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                  {n.content && (
                                    <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] text-[var(--text-secondary)]">
                                      {n.content}
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        {/* Basic Synthetic Tasks */}
                        <div className="min-w-0 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                              <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                              <span>Tasks ({activeProject.tasks.length})</span>
                            </h3>
                            <span className="text-[10.5px] text-[var(--text-muted)]">
                              Local preview checklist
                            </span>
                          </div>
                          <form onSubmit={handleAddTask} className="flex flex-col gap-2 sm:flex-row">
                            <input
                              type="text"
                              value={taskTitle}
                              onChange={(e) => setTaskTitle(e.target.value)}
                              placeholder="Add task record…"
                              className="min-h-[44px] sm:min-h-[36px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={!taskTitle.trim()}
                              className="min-h-[44px] sm:min-h-[36px] shrink-0 rounded-xl border border-[var(--border-hairline)] px-4 sm:px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                            >
                              Add
                            </button>
                          </form>
                          {activeProject.tasks.length > 0 && (
                            <ul className="space-y-1.5" role="list">
                              {activeProject.tasks.map((t) => (
                                <li
                                  key={t.id}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-2 text-xs"
                                >
                                  <button
                                    type="button"
                                    onClick={() => cycleTaskStatus(t.id)}
                                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                  >
                                    {t.status === 'done' ? (
                                      <CheckSquare className="h-4 w-4 shrink-0 text-[var(--semantic-success)]" />
                                    ) : (
                                      <Square className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                                    )}
                                    <span
                                      className={`truncate ${
                                        t.status === 'done'
                                          ? 'line-through text-[var(--text-muted)]'
                                          : 'text-[var(--text-primary)]'
                                      }`}
                                    >
                                      {t.title}
                                    </span>
                                  </button>
                                  <span className="font-mono-tabular shrink-0 text-[10.5px] text-[var(--text-muted)]">
                                    {t.status.replace('_', ' ')}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateProject(activeProject.id, {
                                        tasks: activeProject.tasks.filter((x) => x.id !== t.id),
                                      })
                                    }
                                    className="text-[var(--text-muted)] hover:text-[var(--semantic-danger)]"
                                    aria-label="Delete task"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
