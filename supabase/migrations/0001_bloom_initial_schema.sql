-- Bloom Personal AI Operating System
-- Migration: 0001_bloom_initial_schema.sql
-- Status: PREPARED FOR OWNER REVIEW ONLY (Step F gated — NOT executed automatically)
-- Target: Supabase PostgreSQL 15+ with pgvector extension
-- Security: Single-owner Row-Level Security (RLS) bound to immutable auth.uid()

-- Enable required extensions
create extension if not exists pgcrypto;
create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- 1. Owner Preferences & Appearance (synced across devices)
-- ---------------------------------------------------------------------------
create table if not exists public.owner_preferences (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  theme_mode text not null default 'system' check (theme_mode in ('light', 'dark', 'system')),
  accent_key text not null default 'lavender' check (accent_key in ('lavender', 'sage', 'iris', 'rose', 'amber')),
  default_provider text not null default 'gemini',
  default_model text not null default 'gemini-4-hydrogen',
  voice_locale text not null default 'en-IN',
  reduced_motion boolean not null default false,
  updated_at timestamptz not null default now(),
  revision integer not null default 1
);

-- ---------------------------------------------------------------------------
-- 2. Personality Profiles & Custom Instructions
-- ---------------------------------------------------------------------------
create table if not exists public.personality_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  system_instructions text not null,
  tone text not null default 'calm_warm',
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Project Workspaces
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  custom_instructions text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. Conversations & Messages (idempotent client UUIDs + revision counters)
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  title text not null default 'New conversation',
  archived boolean not null default false,
  pinned boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_conversations_owner_updated
  on public.conversations (owner_id, updated_at desc);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  provider text,
  model_id text,
  status text not null default 'complete' check (status in ('complete', 'streaming', 'cancelled', 'error')),
  token_usage jsonb,
  client_idempotency_key text,
  created_at timestamptz not null default now(),
  unique (owner_id, client_idempotency_key)
);

create index if not exists idx_messages_conversation_created
  on public.messages (conversation_id, created_at asc);

-- ---------------------------------------------------------------------------
-- 5. Permanent Intelligent Memory (pgvector semantic retrieval — M07)
-- ---------------------------------------------------------------------------
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  category text not null default 'fact',
  content text not null,
  embedding vector(768),
  confidence numeric(3, 2) not null default 0.80,
  source_conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_memories_owner_category
  on public.memories (owner_id, category);

-- ---------------------------------------------------------------------------
-- 6. Tasks & Reminders (M09 / M12)
-- ---------------------------------------------------------------------------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  title text not null,
  notes text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'done', 'cancelled')),
  due_at timestamptz,
  remind_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. Central Permission Policies & Audit Activity Log (M10)
-- ---------------------------------------------------------------------------
create table if not exists public.permission_policies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  capability_key text not null,
  risk_tier text not null check (risk_tier in ('auto_safe', 'approval_required', 'restricted')),
  enabled boolean not null default false,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (owner_id, capability_key)
);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  actor text not null,
  action text not null,
  risk_tier text not null check (risk_tier in ('auto_safe', 'approval_required', 'restricted')),
  decision text not null check (decision in ('allowed', 'approved', 'denied', 'cancelled', 'emergency_stopped')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 8. Integration Metadata (no raw OAuth secrets stored in plaintext)
-- ---------------------------------------------------------------------------
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider_key text not null,
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'revoked')),
  scopes text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (owner_id, provider_key)
);

-- ---------------------------------------------------------------------------
-- 9. Strict Single-Owner Row-Level Security (RLS)
-- Note: Replace or bind with immutable BLOOM_OWNER_USER_ID in Supabase policy
-- deployment if additional static UUID pinning is desired.
-- ---------------------------------------------------------------------------
alter table public.owner_preferences enable row level security;
alter table public.personality_profiles enable row level security;
alter table public.projects enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.memories enable row level security;
alter table public.tasks enable row level security;
alter table public.permission_policies enable row level security;
alter table public.activity_logs enable row level security;
alter table public.integrations enable row level security;

create policy "owner_preferences_owner_only"
  on public.owner_preferences for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "personality_profiles_owner_only"
  on public.personality_profiles for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "projects_owner_only"
  on public.projects for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "conversations_owner_only"
  on public.conversations for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "messages_owner_only"
  on public.messages for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "memories_owner_only"
  on public.memories for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "tasks_owner_only"
  on public.tasks for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "permission_policies_owner_only"
  on public.permission_policies for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "activity_logs_owner_only"
  on public.activity_logs for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "integrations_owner_only"
  on public.integrations for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);
