-- ============================================================
-- Media Vid — Chat Memory (one JSON document per user)
-- The project saves chat history in storage/Chat Memory/chat-history.json.
-- The webapp's "Sync Memory" button uploads that JSON into this table, and
-- "Download Memory" fetches it back (and refreshes the project's JSON file)
-- so the AI in arena.ai / Claude Code can use it as memory.
-- ============================================================

create table if not exists public.chat_memory (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  memory jsonb not null default '{"version":1,"updatedAt":null,"sessions":[]}'::jsonb,
  session_count integer not null default 0,
  message_count integer not null default 0,
  source_path text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.chat_memory is 'Per-user chat memory synced from the project JSON file (storage/Chat Memory/chat-history.json).';
comment on column public.chat_memory.memory is 'Normalized chat-history.json document: { version, updatedAt, sessions: [{ id, title, project, startedAt, updatedAt, summary, messages: [{ role, content, at }] }] }.';
comment on column public.chat_memory.source_path is 'Vault-relative path of the JSON file that was synced (usually Chat Memory/chat-history.json).';

alter table public.chat_memory enable row level security;

drop policy if exists "chat_memory_select_own" on public.chat_memory;
create policy "chat_memory_select_own" on public.chat_memory
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "chat_memory_insert_own" on public.chat_memory;
create policy "chat_memory_insert_own" on public.chat_memory
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "chat_memory_update_own" on public.chat_memory;
create policy "chat_memory_update_own" on public.chat_memory
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "chat_memory_delete_own" on public.chat_memory;
create policy "chat_memory_delete_own" on public.chat_memory
  for delete to authenticated
  using ((select auth.uid()) = user_id);

drop trigger if exists chat_memory_touch_updated_at on public.chat_memory;
create trigger chat_memory_touch_updated_at
  before update on public.chat_memory
  for each row execute function public.touch_updated_at();

-- Grants: authenticated users get exactly what RLS allows; anon gets nothing
revoke all on public.chat_memory from anon;
revoke all on public.chat_memory from authenticated;

grant select, insert, update, delete on public.chat_memory to authenticated;
