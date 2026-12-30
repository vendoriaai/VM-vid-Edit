# Chat Memory (project JSON ↔ webapp ↔ Supabase)

Media Vid keeps the AI chat history in **one JSON file** inside the project's vault
(`storage/Chat Memory/chat-history.json`). **The AI always updates this conversation memory after
every task — video or not — before replying.** The webapp exposes two buttons beside the account
button to move that JSON to and from Supabase:

| Button (top bar) | What it does | API |
| --- | --- | --- |
| **Sync Memory** | Reads `storage/Chat Memory/chat-history.json` and upserts it into `public.chat_memory` for the signed-in user | `POST /api/memory/sync` |
| **Download Memory** | Reads the signed-in user's `public.chat_memory` row and writes it back to `storage/Chat Memory/chat-history.json` (the old file goes to the Recycle Bin) | `POST /api/memory/download` |

Status (local file summary + whether a Supabase row exists): `GET /api/memory/status`.

All three endpoints are behind the auth gate (signed-in Supabase user; RLS own-row).
The AI in arena.ai / Claude Code, the webapp Explorer, and Supabase therefore all see the
same history:

- **Project**: `storage/Chat Memory/chat-history.json` (vault-relative `Chat Memory/chat-history.json`) —
  read/written directly by the AI, visible in the webapp Explorer, protected by the vault backup.
- **Webapp**: the **Sync Memory** / **Download Memory** buttons beside the account button.
- **Supabase**: table `public.chat_memory` (migration `supabase/migrations/20261230000001_chat_memory.sql`).

## JSON schema (`chat-history.json`)

```json
{
  "version": 1,
  "updatedAt": "2026-12-30T12:00:00.000Z",
  "sessions": [
    {
      "id": "2026-12-30-talking-head-edit",
      "title": "Talking-head edit",
      "project": "Video Projects/1-talking-head-edit",
      "startedAt": "2026-12-30T11:40:00.000Z",
      "updatedAt": "2026-12-30T12:00:00.000Z",
      "usePreviousMemory": true,
      "summary": "Durable memory read first by later sessions: goal, chosen skills/style/cards, decisions, output paths, verification results, open items.",
      "messages": [
        { "role": "user", "content": "Edit my talking-head recording into a short reel.", "at": "2026-12-30T11:40:05.000Z" },
        { "role": "assistant", "content": "Loaded short-form-edit + kallaway cards. Planned cuts…", "at": "2026-12-30T11:41:02.000Z" }
      ]
    }
  ]
}
```

Field rules:

- `version`: always `1`.
- `updatedAt`: ISO timestamp of the whole document (the server keeps the newest session timestamp if older).
- `sessions[]`: one entry per chat session. Merge by `id`; never delete other sessions.
  - `id` (string, required): stable unique id, e.g. `2026-12-30-talking-head-edit`.
  - `title` (string): short human label.
  - `project` (string): vault-relative project folder (e.g. `Video Projects/1-talking-head-edit`) or `""`.
  - `startedAt` / `updatedAt` (ISO timestamps).
  - `usePreviousMemory` (boolean): whether this session used memory from earlier sessions
    (chosen by the user at session start). Defaults to `true` when omitted.
  - `summary` (string): AI-maintained durable memory — what future sessions should read first.
  - `messages[]`: `{ role: "user" | "assistant" | "system", content: string, at: ISO timestamp }`.
- Never store passwords, API keys, tokens, or other secrets in this file.

## Instructions for the AI (summary)

1. **Ask first at the start of every video session** whether to use memory from previous
   sessions. If yes, read `storage/Chat Memory/chat-history.json` (ask the user to press
   **Download Memory** if the file is missing). If no, ignore earlier memory and record
   `"usePreviousMemory": false`.
2. **Keep the video in the server webapp** — every created video is saved in the numbered
   `storage/N-<slug>/` folder, the AI asks at the end whether the result is acceptable, and
   after the user confirms it renders the final enhanced **1080p HD · 60 fps** version there.
   Record the acceptance status and final output path in the session `summary`.
3. **Write the session JSON** to `storage/Chat Memory/chat-history.json`, merging with the
   existing document. **After every completed task** (and after each meaningful exchange), always
   append the messages, keep `summary` current, and bump `updatedAt`.
4. **Tell the user to press Sync Memory** in the webapp (top bar beside the account button) so
   the JSON is saved to Supabase. The AI cannot click it without the user's browser session;
   if a signed-in session is available it can call the endpoints with `curl` instead.
5. In a fresh sandbox or on another machine, **Download Memory** restores the Supabase copy
   into `storage/Chat Memory/chat-history.json`.

## API examples

All endpoints need the signed-in webapp session (cookie `me_session` or `_st`/Bearer token).

```bash
# Local file + Supabase row metadata
curl -s http://127.0.0.1:3000/api/memory/status

# Upload storage/Chat Memory/chat-history.json -> Supabase public.chat_memory
curl -s -X POST http://127.0.0.1:3000/api/memory/sync

# Supabase public.chat_memory -> storage/Chat Memory/chat-history.json
curl -s -X POST http://127.0.0.1:3000/api/memory/download
```

`POST /api/memory/sync` also accepts `{"document": { ...chat-history JSON... }}` to upload
memory without writing the file first; the webapp button sends an empty body and the server
reads the file.

Success responses include `sessionCount`, `messageCount`, `updatedAt`, and `syncedAt`
(`path: "Chat Memory/chat-history.json"`). Errors return `{ "error": "...", "code": "..." }`:

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `MEMORY_FILE_MISSING` | No `Chat Memory/chat-history.json` yet — ask the AI to save the session first |
| 400 | `MEMORY_FILE_INVALID` | The JSON file is not valid or has no `sessions` array |
| 404 | `MEMORY_NOT_SYNCED` | Download was pressed before anything was synced for this account |
| 503 | `MEMORY_TABLE_MISSING` | Migration not applied yet (see below) |
| 502 | `MEMORY_BACKEND_ERROR` / `MEMORY_UNAUTHORIZED` | Supabase unreachable or rejected the token — sign in again |

## One-time Supabase setup

The table is created by the idempotent migration `supabase/migrations/20261230000001_chat_memory.sql`:

```sql
create table public.chat_memory (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  memory jsonb not null default '{"version":1,"updatedAt":null,"sessions":[]}'::jsonb,
  session_count integer not null default 0,
  message_count integer not null default 0,
  source_path text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

It enables RLS (each user reads/inserts/updates/deletes only their own row), adds the
`touch_updated_at` trigger, and grants only `authenticated` (never `anon`). Apply it with:

```bash
SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz
# or
supabase link --project-ref jbfykzhlhvcmtwijpgbz && supabase db push
```

Until the migration is applied, Sync/Download show the `MEMORY_TABLE_MISSING` message; the
local JSON file still works normally.

## Storage safety

- The JSON file lives in the vault, so the webapp's "Backup to my computer" feature and
  `.vault/manifest.json` track it. Writing it from the server updates the manifest scan.
- **Download Memory** never overwrites the old file in place: the previous
  `chat-history.json` is moved to `storage/.trash` (Recycle Bin) and the downloaded copy
  takes its place.
- `Chat Memory` is not a forbidden snapshot folder name.
