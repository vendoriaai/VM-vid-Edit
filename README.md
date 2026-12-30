# Media Vid

Arena.ai/agent plugin: A zero-dependency Node.js local file & media hosting server styled after **Windows 11 File Explorer**.

## Features
- **Accounts (Supabase Auth + Postgres)**: Sign up / sign in, per-user Media Vid preferences synced across devices, and an activity log of auth events and vault changes.
- **Chat Memory (Supabase sync)**: AI chat history is stored in `storage/Chat Memory/chat-history.json`; the **Sync Memory** / **Download Memory** buttons beside the account button move it to and from the signed-in user's Supabase row (`public.chat_memory`). See [docs/CHAT-MEMORY.md](docs/CHAT-MEMORY.md) and the AI rules in `AGENTS.md` / `CLAUDE.md`.
- **Video & Audio Streaming (`HTTP 206 Partial Content`)**: Instant seeking for 1080p/4K `.mp4`, `.webm`, `.mov`, `.mkv`, `.mp3`, `.wav`, `.flac`, `.m4a`, and more.
- **Zero-Buffer Streaming Uploads**: Drag & drop multiple files or entire nested folders of any size directly into the browser with real-time `MB/s` progress.
- **Windows 11 Explorer Interface**:
  - Address bar with clickable breadcrumbs & editable path bar
  - Left Quick Access (`Videos`, `Audio`, `Pictures`, `Documents`) + expandable folder tree
  - Grid view with automatic client-side video frame thumbnails & duration badges + sortable Details table view
  - Right-hand Live Preview / Details inspector pane with direct stream URL copy
  - Theater Video Lightbox (speed `0.5x–2x` + Picture-in-Picture) & persistent bottom Audio Player dock
  - Cut (`Ctrl+X`), Copy (`Ctrl+C`), Paste (`Ctrl+V`), Rename (`F2`), New Folder (`Ctrl+Shift+N`), Delete (`Del`), and Light/Dark themes

## Run Locally on Your PC
Requires **Node.js 18+** (zero `npm install` packages required).

```bash
# Default (hosts ./storage on port 3000)
node server.mjs

# Custom port and custom folder (e.g. your YouTube recordings folder)
node server.mjs --port 8080 --dir "D:/YouTube/Raw Footage"
```

On Windows, you can also double-click `start-windows.bat`.

## Accounts & Sign-in (Supabase)

Media Vid requires an account: visitors sign in before they can see the app or reach any `/api/*` or media route.

- **Sign-in page:** `/login.html` (public; embedded in `auth-core.mjs`, served from memory and branded **Arena Market Workspace**) offers **Sign in** and **Create account** (display name, email, password ≥ 8 characters). Every other page redirects there when you are signed out, and returns you to the page you asked for after signing in.
- **Email verification:** new accounts must confirm their email before they can sign in (`mailer_autoconfirm` is off in Supabase Auth).
  - After sign-up the page says “Account created. We sent a verification link to your email…”, switches to **Sign in**, and shows a **Resend verification email** button.
  - Opening the link verifies the address, signs the user in, and opens Media Vid. Preferences chosen on the sign-up device are applied at that moment.
  - Signing in before confirming shows “Please confirm your email address…” with the resend button. Expired or already-used links show a friendly message on the sign-in page.
  - **Delivery limit:** Supabase's built-in mailer (free tier, no custom SMTP) only delivers to email addresses of the Supabase project's team members and is limited to 2 emails/hour. Sign-ups from other addresses fail with “We could not send the verification email right now…”. Configure custom SMTP to let anyone sign up (see below).
- **Backend:** Supabase project `jbfykzhlhvcmtwijpgbz` (`https://jbfykzhlhvcmtwijpgbz.supabase.co`).
  - **Supabase Auth** stores accounts (email + password) and issues the tokens.
  - **Supabase Postgres** stores app data in `public`:
    - `profiles` — display name, email, created / last-login timestamps (created by the `on_auth_user_created` trigger)
    - `user_preferences` — theme, grid/details view, sort field & direction, inspector open; synced across devices
    - `activity_log` — sign-up, email verification, sign-in, sign-out and vault edits (folder create, rename, move/copy, delete, trash restore/purge, card copy)
    - `chat_memory` — the user's AI chat history JSON (synced from `storage/Chat Memory/chat-history.json`), session/message counts and timestamps
  - Row Level Security is enabled on all four tables: each signed-in user can only read and write their own rows.
- **Session:** `/api/auth/*` on the Node server proxies Supabase Auth and keeps the Supabase tokens in an `HttpOnly; SameSite=Lax` cookie (`me_session`, 30 days). Expired access tokens are refreshed transparently. Because the session lives in a cookie, `<video>` / `<img>` streams and API fetches authenticate automatically. Verification links sign the user in either through `/auth/confirm?token_hash=…` (custom email template) or by exchanging the URL-fragment tokens at `/api/auth/session` (Supabase's default template).
- **Auth API (server):** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/resend`, `POST /api/auth/session`, `POST /api/auth/logout`, `GET /api/auth/me`, `PUT /api/preferences`, `GET /auth/confirm`.

### Hardcoded, sealed authentication
Login, sign-up and the Supabase connection are built into the code so people running the app locally cannot remove or change them:

- **Supabase connection:** the project URL (`https://jbfykzhlhvcmtwijpgbz.supabase.co`) and publishable key (`sb_publishable_…`, browser-safe; RLS protects the data) are hardcoded in `auth-core.mjs`. `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` environment variables are ignored and removed at startup, so the server always talks to this project.
- **Login / sign-up page:** `login.html`, `login.css` and `login.js` are embedded inside `auth-core.mjs` and served from memory. There are no login files in `public/` to delete or edit, and deleting files from `public/` cannot remove or alter the sign-in screen.
- **Auth gate:** every route except the public auth endpoints (`/api/auth/*`, `/auth/confirm`) and the embedded login page goes through `authorizeRequest()` in `auth-core.mjs`. Signed-out requests get `401 UNAUTHENTICATED` (API / media) or redirect to `/login.html` (pages).
- **Seal check:** at startup `server.mjs` verifies the SHA-256 of `auth-core.mjs` against `AUTH_CORE_SHA256`. If the file is missing or modified, the server prints a `[FATAL]` message and exits instead of starting.
- **Live self-test:** after binding the port and before announcing it is ready, the server sends signed-out probe requests to itself (page, deep link, API, media, `/api/auth/me`, forged cookie, preferences write) and confirms the embedded login page, script and styles are served. If any probe fails, it exits.
- **Remaining settings (none affect authentication):** `--port` / `PORT`, `--dir` / `STORAGE_DIR`, `HOST`.

For maintainers: to change the login UI or auth logic, edit `auth-core.mjs` and update `AUTH_CORE_SHA256` in `server.mjs` to the SHA-256 of its UTF-8 text with CRLF normalized to LF. Note that anyone who can edit `server.mjs` on their own machine can ultimately rewrite the server; the seal and self-test make removing login/sign-up fail loudly (the server refuses to start) instead of silently opening the app. To use accounts as a real access boundary, host the server yourself rather than shipping the source.

Never put a Supabase **secret** key or a Management API **access token** in the repo or client code.

### Email verification & SMTP
- **Current setup:** email provider enabled, sign-ups allowed, **auto-confirm off** (`mailer_autoconfirm: false`), emails sent by Supabase's built-in mailer. Only team-member addresses receive mail (2/hour) until custom SMTP is configured.
- **Custom SMTP (anyone can sign up):** configure it in Supabase Dashboard → Authentication → SMTP Settings, or PATCH `https://api.supabase.com/v1/projects/jbfykzhlhvcmtwijpgbz/config/auth` with `smtp_host`, `smtp_port`, `smtp_user`, `smtp_pass`, `smtp_admin_email` (From address) and `smtp_sender_name`. For Gmail use `smtp.gmail.com`, port `465`, your Gmail address as user, and a 16-character Google App Password.
- **Email template:** free-tier projects cannot edit templates while using the built-in mailer; the default “Confirm your email address” template already works (verified link → `/api/auth/session` token exchange). Once custom SMTP is configured, you can brand the **Confirm signup** template and link it straight to the server:
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=signup`
- You can raise `rate_limit_email_sent` (default `2` per hour) once custom SMTP is in place.
- `site_url` is `http://localhost:3000`. Set it to the address users open the app on if you host it elsewhere (it is also the page verification links redirect back to).

### Database migrations
SQL lives in `supabase/migrations/` and is idempotent. Apply it through the Management API (no database password needed):

```bash
# PowerShell: $env:SUPABASE_ACCESS_TOKEN = "<management access token>"
SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz
```

Or with the Supabase CLI: `supabase link --project-ref jbfykzhlhvcmtwijpgbz && supabase db push`.

## Chat Memory (project JSON ⇄ webapp ⇄ Supabase)

The AI in arena.ai / Claude Code saves each video session's chat history to one JSON file inside the
vault: `storage/Chat Memory/chat-history.json` (vault-relative `Chat Memory/chat-history.json`). The
schema, AI instructions and examples are in [docs/CHAT-MEMORY.md](docs/CHAT-MEMORY.md) and
`AGENTS.md` / `CLAUDE.md`.

- **Sync Memory** (top bar, beside the account button) uploads that JSON to the signed-in user's row in
  `public.chat_memory` (`POST /api/memory/sync`). It also stores session/message counts and source path.
- **Download Memory** fetches the user's Supabase row and writes it back to
  `Chat Memory/chat-history.json` (`POST /api/memory/download`); the previous file is moved to the
  Recycle Bin, never overwritten in place. Use it on a fresh sandbox or another machine so the AI can
  load the memory again.
- `GET /api/memory/status` reports the local file summary and whether a Supabase row exists. All three
  routes sit behind the auth gate and use RLS own-row access.

Apply the migration that creates `public.chat_memory` (and its RLS policies/trigger) with the command
above; the SQL file is `supabase/migrations/20261230000001_chat_memory.sql`. Until it is applied, the
buttons show a `MEMORY_TABLE_MISSING` hint while the local JSON file still works.

### AI video workflow rules (also in `AGENTS.md` / `CLAUDE.md`)

- At the start of every video session, ask the user whether to use memory from previous sessions; if
  yes, read `storage/Chat Memory/chat-history.json` (press **Download Memory** first if it is missing).
- Before creating a video, inspect the installed skills (`.claude/skills/`, `.agents/skills/`,
  `herk-edit-kit/.claude/skills/`) and the Style Library motion cards
  (`herk-edit-kit/style-library/registry.json` + card files), and build with them.
- Save finished videos inside the running webapp's server storage in numbered folders
  (`storage/1-<slug>/final.mp4`, `storage/2-<slug>/…`), never reusing a number or overwriting.
- After every session, merge the session into `storage/Chat Memory/chat-history.json` and tell the user
  to press **Sync Memory** so Supabase stays up to date.

## Backup to my computer (protects against cloud resets)

When this server runs in a cloud sandbox, the sandbox can be reset and **large files do not survive a reset**.
Media Vid protects you automatically:

1. Sidebar → **Backup to my computer** → **Set up backup folder** (Chrome / Edge / Brave / Opera) and pick a folder
   on your PC. Every vault file is copied there, keeping the same folder structure. New and changed files are copied
   automatically every 30 seconds while Media Vid is open. Downloads resume if they're interrupted, and small
   files go first.
2. A tiny manifest of every file (`.vault/manifest.json`, outside `storage/`) always survives a reset. After a reset
   Media Vid shows **"N file(s) were lost… Restore now"**. One click re-uploads them from your backup folder to the
   same paths, using the resumable uploader.
3. In Firefox or Safari, use **Download new files** instead; restoring there means uploading the files yourself.
4. Deleting, renaming or moving files in Media Vid updates the manifest, so those changes are never reported as
   "missing". **Details → Forget** dismisses missing files you don't need.

For files that are permanently safe, run Media Vid on your own PC (`start-windows.bat` / `start.sh`).

## Why files can disappear (and how the vault protects them)
This server runs in a cloud sandbox. When the sandbox is recycled it is rebuilt from a workspace
snapshot that keeps only about **128 MB**, so large files (videos, raw recordings) are dropped.
No code in this project deletes vault files, except a confirmed **Delete** in the UI.

- `.vault/manifest.json` records every file. On start, the server compares the machine's boot ID with
  the one it saw last time. Files missing after a new boot are marked **lost (reset)**, and you can
  restore them from your computer. Files removed by scripts while the server is running are marked
  **deleted**: they are hidden from the warnings and pruned after 14 days.
- `.vault/events.jsonl` logs every server start, detected reset (with the list of lost files),
  deletion and "forget" (view it at `GET /api/vault/events`).
- **Backup to my computer** (Chrome/Edge) copies every file to a local folder and reports to
  `/api/vault/backed-up`. The banner shows how much is still at risk.
- Partial uploads are never auto-deleted. They are kept until the upload completes or you press Cancel.
- **Recycle Bin:** Delete moves items to `storage/.trash/`. Overwriting a file moves the old version there
  as well. Restore or permanently delete items from the "Backup to my computer" card → 🗑 Recycle Bin.
  It is never emptied automatically.
- **Automatic restore:** when Media Vid is open in Chrome/Edge with a backup folder connected, files
  lost in a reset are uploaded back automatically. This works even if the reset also wiped
  `.vault/manifest.json`, because the backup folder keeps its own list (`_vault-backup-manifest.json`).
  Files you deleted or renamed on purpose are never brought back.
- Folder names the snapshot never saves (`build`, `dist`, `out`, `node_modules`, …) are refused.
- "New video project" and "Copy style card" never overwrite an existing project or card.
