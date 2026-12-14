import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  Download,
  Lock,
  Menu,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  MemoryCategory,
  MemoryItem,
  MemoryScope,
  MemorySettings,
  ProjectWorkspace,
} from '../types/bloom';

interface MemoryWorkspaceProps {
  isUnlocked: boolean;
  memories: MemoryItem[];
  projects: ProjectWorkspace[];
  settings: MemorySettings;
  onUpdateSettings: (patch: Partial<MemorySettings>) => void;
  onAddMemory: (input: {
    content: string;
    category: MemoryCategory;
    scope: MemoryScope;
    projectId?: string | null;
  }) => { ok: boolean; message: string };
  onUpdateMemory: (
    id: string,
    patch: { content?: string; category?: MemoryCategory; resolveConflicts?: boolean },
  ) => { ok: boolean; message: string };
  onDeleteMemory: (id: string) => void;
  onExportMemories: () => string;
  onImportMemories: (rawJson: string) => { ok: boolean; message: string };
  onOpenAuthGate: () => void;
  onOpenMobileDrawer: () => void;
  onToggleDesktopSidebar: () => void;
}

const CATEGORIES: Array<{ value: MemoryCategory; label: string }> = [
  { value: 'preference', label: 'Preference' },
  { value: 'fact', label: 'Fact' },
  { value: 'goal', label: 'Goal' },
  { value: 'instruction', label: 'Instruction' },
  { value: 'decision', label: 'Decision' },
  { value: 'summary', label: 'Summary' },
];

export const MemoryWorkspace: React.FC<MemoryWorkspaceProps> = ({
  isUnlocked,
  memories,
  projects,
  settings,
  onUpdateSettings,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onExportMemories,
  onImportMemories,
  onOpenAuthGate,
  onOpenMobileDrawer,
  onToggleDesktopSidebar,
}) => {
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'project' | 'conflicts'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');

  // Add form
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference');
  const [newScope, setNewScope] = useState<MemoryScope>('global');
  const [newProjectId, setNewProjectId] = useState<string>('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Edit & Delete
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('fact');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const projectMap = useMemo(() => {
    const map = new Map<string, ProjectWorkspace>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const conflictCount = useMemo(
    () => memories.filter((m) => m.conflictWithIds && m.conflictWithIds.length > 0).length,
    [memories],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (scopeFilter === 'global' && m.scope !== 'global') return false;
      if (scopeFilter === 'project' && m.scope !== 'project') return false;
      if (scopeFilter === 'conflicts' && (!m.conflictWithIds || m.conflictWithIds.length === 0)) {
        return false;
      }
      if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
      if (projectFilter !== 'all' && m.projectId !== projectFilter) return false;
      if (q && !m.content.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [memories, scopeFilter, categoryFilter, projectFilter, search]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onAddMemory({
      content: newContent,
      category: newCategory,
      scope: newScope,
      projectId: newScope === 'project' ? newProjectId || projects[0]?.id || null : null,
    });
    setFeedback({ ok: res.ok, text: res.message });
    if (res.ok) {
      setNewContent('');
    }
  };

  const handleDownloadExport = () => {
    const json = onExportMemories();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bloom-preview-memories-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ ok: true, text: 'Exported synthetic preview memories as JSON.' });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      setFeedback({ ok: false, text: 'Import file too large (max 512KB).' });
      return;
    }
    const text = await file.text();
    const res = onImportMemories(text);
    setFeedback({ ok: res.ok, text: res.message });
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
            <Brain className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h1 className="font-display truncate text-[15px] font-semibold text-[var(--text-primary)]">
              Memory
            </h1>
            {isUnlocked && (
              <span className="font-mono-tabular hidden text-xs text-[var(--text-muted)] sm:inline">
                · {memories.length} saved
              </span>
            )}
          </div>
        </div>

        {isUnlocked && (
          <div className="hidden sm:flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadExport}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import</span>
            </button>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => void handleImportFile(e)}
        />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-4xl space-y-5">
          {!isUnlocked ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center">
              <Lock className="mx-auto h-7 w-7 text-[var(--semantic-warning)]" />
              <h2 className="font-display mt-3 text-base font-semibold text-[var(--text-primary)]">
                Memory hidden while locked
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                Unlock your preview session to view, manage, or export synthetic preview memories.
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
              {/* Mobile stacked action row inside workspace body */}
              <div className="grid grid-cols-2 gap-2 sm:hidden">
                <button
                  type="button"
                  onClick={handleDownloadExport}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                >
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>Import JSON</span>
                </button>
              </div>

              {/* Transparency & Controls Banner */}
              <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                      Synthetic Preview Memory · Local Lexical Retrieval
                    </h2>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      Stored in isolated browser preview storage only (not permanent encrypted cloud storage).
                      Retrieved memories are capped at 6 items / 1,200 chars, isolated per project, and fenced as untrusted context.
                      Semantic vector embeddings remain pending until an approved free embedding pipeline &amp; Step F PostgreSQL storage are active.
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center gap-4 border-t border-[var(--border-hairline)] pt-3 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={settings.enabled}
                      onChange={(e) => onUpdateSettings({ enabled: e.target.checked })}
                      className="h-4 w-4 rounded accent-[var(--accent)]"
                    />
                    <span>Use memory in non-private chats</span>
                  </label>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={settings.autoExtract}
                      disabled={!settings.enabled}
                      onChange={(e) => onUpdateSettings({ autoExtract: e.target.checked })}
                      className="h-4 w-4 rounded accent-[var(--accent)] disabled:opacity-45"
                    />
                    <span>Auto-extract explicit statements (&ldquo;Remember that…&rdquo;, &ldquo;I prefer…&rdquo;)</span>
                  </label>
                </div>
              </section>

              {feedback && (
                <div
                  role="status"
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    feedback.ok
                      ? 'border-[var(--semantic-success)]/35 bg-[var(--bg-surface)] text-[var(--semantic-success)]'
                      : 'border-[var(--semantic-danger)]/35 bg-[var(--bg-surface)] text-[var(--semantic-danger)]'
                  }`}
                >
                  <span>{feedback.text}</span>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    className="p-1 opacity-75 hover:opacity-100"
                    aria-label="Dismiss notice"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Explicit Remember Form */}
              <form
                onSubmit={handleAdd}
                className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-sm sm:text-xs font-semibold text-[var(--text-primary)]">
                    Remember something explicitly
                  </h2>
                  <span className="inline-flex items-center gap-1.5 text-xs sm:text-[11px] text-[var(--text-muted)]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>Secrets &amp; prompt-injection blocked</span>
                  </span>
                </div>

                <div className="mt-3.5 space-y-3">
                  <textarea
                    rows={3}
                    maxLength={320}
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    placeholder="e.g. I prefer structured bullet summaries with clear action items (never paste passwords or API keys)"
                    aria-label="New memory content"
                    className="min-h-[96px] w-full resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-[16px] sm:text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />

                  <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                      <select
                        value={newCategory}
                        onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                        aria-label="Memory category"
                        className="min-h-[44px] sm:min-h-[38px] w-full sm:w-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 sm:py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={newScope}
                        onChange={(e) => setNewScope(e.target.value as MemoryScope)}
                        aria-label="Memory scope"
                        className="min-h-[44px] sm:min-h-[38px] w-full sm:w-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 sm:py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        <option value="global">Global memory</option>
                        <option value="project" disabled={projects.length === 0}>
                          Project-specific {projects.length === 0 ? '(create project first)' : ''}
                        </option>
                      </select>

                      {newScope === 'project' && projects.length > 0 && (
                        <select
                          value={newProjectId || projects[0].id}
                          onChange={(e) => setNewProjectId(e.target.value)}
                          aria-label="Target project"
                          className="min-h-[44px] sm:min-h-[38px] w-full sm:w-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 sm:py-1.5 text-[16px] sm:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        >
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={newContent.trim().length < 3}
                      className="inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-45 whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      <span>Remember</span>
                    </button>
                  </div>
                </div>
              </form>

              {/* Search & Filter Row */}
              <div className="space-y-2.5">
                <div className="relative w-full">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search memories…"
                    aria-label="Search memories"
                    className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-[16px] sm:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { key: 'all', label: `All (${memories.length})` },
                      { key: 'global', label: 'Global' },
                      { key: 'project', label: 'Project' },
                      { key: 'conflicts', label: `Conflicts (${conflictCount})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setScopeFilter(tab.key)}
                      className={`min-h-[40px] sm:min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        scopeFilter === tab.key
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}

                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value as 'all' | MemoryCategory)}
                    aria-label="Filter by category"
                    className="min-h-[44px] sm:min-h-[36px] w-full sm:w-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[16px] sm:text-xs text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="all">All categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>

                  {projects.length > 0 && (
                    <select
                      value={projectFilter}
                      onChange={(e) => setProjectFilter(e.target.value)}
                      aria-label="Filter by project"
                      className="min-h-[44px] sm:min-h-[36px] w-full sm:w-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[16px] sm:text-xs text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="all">All projects</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Memory List */}
              {filtered.length === 0 ? (
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    {memories.length === 0 ? 'No preview memories saved yet' : 'No memories match your filters'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Add a preference, fact, goal, instruction, or decision above—or click &ldquo;Remember&rdquo; on any non-private chat message.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2.5" role="list">
                  {filtered.map((mem) => {
                    const isEditing = editingId === mem.id;
                    const isDeleting = confirmDeleteId === mem.id;
                    const hasConflict = Boolean(mem.conflictWithIds && mem.conflictWithIds.length > 0);
                    const projName = mem.projectId ? projectMap.get(mem.projectId)?.name : null;

                    return (
                      <li
                        key={mem.id}
                        className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                      >
                        {isEditing ? (
                          <div className="space-y-3">
                            <textarea
                              rows={3}
                              maxLength={320}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              className="min-h-[88px] w-full resize-y rounded-xl border border-[var(--accent)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[16px] sm:text-sm text-[var(--text-primary)] focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <select
                                value={editCategory}
                                onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                                className="min-h-[44px] sm:min-h-[36px] rounded-xl sm:rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-[16px] sm:text-xs text-[var(--text-primary)]"
                              >
                                {CATEGORIES.map((c) => (
                                  <option key={c.value} value={c.value}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] px-3 py-1 text-xs text-[var(--text-secondary)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = onUpdateMemory(mem.id, {
                                      content: editDraft,
                                      category: editCategory,
                                      resolveConflicts: true,
                                    });
                                    setFeedback({ ok: res.ok, text: res.message });
                                    if (res.ok) setEditingId(null);
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-[var(--accent-on)]"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>Save</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-3">
                              <p className="text-sm leading-relaxed text-[var(--text-primary)]">
                                {mem.content}
                              </p>
                              <div className="flex shrink-0 items-center gap-1">
                                {isDeleting ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onDeleteMemory(mem.id);
                                        setConfirmDeleteId(null);
                                      }}
                                      className="min-h-[32px] rounded-lg bg-[var(--semantic-danger)] px-2.5 py-1 text-xs font-medium text-white"
                                    >
                                      Forget
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="min-h-[32px] rounded-lg border border-[var(--border-hairline)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingId(mem.id);
                                        setEditDraft(mem.content);
                                        setEditCategory(mem.category);
                                      }}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                      aria-label="Edit memory"
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(mem.id)}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--semantic-danger)]"
                                      aria-label="Forget memory"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {hasConflict && (
                              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--semantic-warning)]/40 bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--semantic-warning)]">
                                <span className="inline-flex items-center gap-1.5">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                  <span>Potential conflict detected with another saved memory. Edit or delete the outdated note.</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = onUpdateMemory(mem.id, { resolveConflicts: true });
                                    setFeedback({ ok: res.ok, text: res.message });
                                  }}
                                  className="font-medium underline"
                                >
                                  Mark resolved
                                </button>
                              </div>
                            )}

                            {/* Quiet Unboxed Metadata */}
                            <div className="font-mono-tabular mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                              <span className="capitalize text-[var(--text-secondary)]">{mem.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {mem.scope === 'project'
                                  ? `Project: ${projName || 'Unknown'}`
                                  : 'Global'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{mem.source.replace('_', ' ')}</span>
                              {mem.sourceConversationTitle && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[200px]">
                                    From: {mem.sourceConversationTitle}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{new Date(mem.updatedAt).toLocaleDateString()}</span>
                            </div>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
