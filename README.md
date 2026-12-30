<div align="center">
  <img src="docs/assets/logo.svg" alt="Media Vid logo" width="128" height="128" />
  <h1>Media Vid</h1>
  <p><strong>A plugin / extension that runs in the <a href="https://arena.ai">agent section of arena.ai</a> — a private, Windows 11-style media vault and AI video studio.</strong></p>
  <p><a href="https://arena.ai"><img src="docs/assets/arena-ai-logo.svg" alt="arena.ai — agent section" width="160" /></a></p>

  [![Runs in the arena.ai agent section](https://img.shields.io/badge/Runs%20in-arena.ai%20agent%20section-2b2523?style=for-the-badge&labelColor=171412)](#built-for-the-arenaai-agent-section)
  [![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](#quick-start)
  [![Zero dependencies](https://img.shields.io/badge/Dependencies-0%20runtime-2563eb?style=for-the-badge)](#quick-start)
  [![Windows 11 Fluent UI](https://img.shields.io/badge/UI-Windows%2011%20Fluent-0ea5e9?style=for-the-badge&logo=windows11&logoColor=white)](#explore-the-interface)
  <br/>
  [![HTTP 206 streaming](https://img.shields.io/badge/Streaming-HTTP%20206-f97316?style=for-the-badge&logo=ffmpeg&logoColor=white)](#explore-the-interface)
  [![Supabase Auth + RLS](https://img.shields.io/badge/Auth-Supabase%20%C2%B7%20RLS-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)](#accounts-security--supabase)
  [![Herk Edit Kit](https://img.shields.io/badge/AI%20Studio-Herk%20Edit%20Kit-7c3aed?style=for-the-badge)](#ai-video-studio-herk-edit-kit)
  [![Chat Memory sync](https://img.shields.io/badge/Chat%20Memory-Supabase%20Sync-ec4899?style=for-the-badge)](#chat-memory-json--webapp--supabase)
  <br/>
  [![License: paid for business use](https://img.shields.io/badge/License-paid%20for%20business%20use-8a5a1f?style=for-the-badge&labelColor=312d2b)](#license)

[Quick start](#quick-start) · [Built for arena.ai](#built-for-the-arenaai-agent-section) · [How it works](#how-it-works) · [Interface](#explore-the-interface) · [AI video studio](#ai-video-studio-herk-edit-kit) · [Chat memory](#chat-memory-json--webapp--supabase) · [Vault safety](#backup--vault-safety) · [License](#license) · [Documentation](#documentation) · [Troubleshooting](#troubleshooting)

</div>

---

## What is Media Vid?

<div align="center">
  <img src="docs/assets/banner.svg" alt="Media Vid — arena.ai agent section plugin, local media vault, Windows 11 Explorer UI, AI video studio" width="100%" />
</div>

Media Vid is a **plugin / extension for the [arena.ai agent section](https://arena.ai)** that gives the agent a **private media hub that looks and feels like Windows 11 File Explorer** — and an AI video studio inside it. Stream 4K video instantly, drag-and-drop whole folders, preview anything, and let an AI agent edit videos using the Herk Edit Kit's installed skills and motion cards. Finished videos land in numbered folders inside the server's storage, and the AI's chat memory syncs to Supabase so your next session can pick up right where you left off.

| | |
| --- | --- |
| **Best for** | Reviewing raw footage, sharing media on your LAN, editing talking-head and motion-graphics videos with AI |
| **Runs on** | Windows, macOS, and Linux with **Node.js 18+** — zero `npm install` packages for the server |
| **Your files** | Stay on disk in `storage/` (or any folder via `--dir`), protected by a Recycle Bin and an optional local backup folder |
| **Cloud** | Only sign-in, preferences, activity log, and synced Chat Memory go to Supabase — each user sees only their own rows |

### Highlights

- **Feels like Windows 11 Explorer** — Fluent-style light/dark UI with address bar, breadcrumbs, folder tree, grid and details views, and a right-hand inspector.
- **Instant playback (`HTTP 206`)** — Seek effortlessly through 1080p/4K `.mp4`, `.webm`, `.mov`, `.mkv`, `.mp3`, `.wav`, `.flac`, `.m4a`, and more.
- **Zero-buffer uploads** — Drag & drop files or entire nested folders of any size with live `MB/s` progress and resumable chunks.
- **Built-in AI video studio** — 15 Herk Edit Kit skills, 406 motion-graphics cards, and 2 full style systems that the AI inspects and builds with *before* creating a video.
- **Chat memory that travels** — The AI saves each session and updates `storage/Chat Memory/chat-history.json` after every task; **Sync Memory** and **Download Memory** move it to and from Supabase in one click.
- **Real accounts and isolation** — Supabase Auth sign-in, email verification, per-user preferences, and row-level security on every table.
- **Crash-safe vault** — Nothing is silently deleted. Deletes go to the Recycle Bin, every file is tracked in a manifest, and a backup folder can restore files after a cloud reset.

---

## Built for the arena.ai agent section

<div align="center">
  <a href="https://arena.ai"><img src="docs/assets/arena-ai-banner.svg" alt="Built for the arena.ai agent section — arena.ai column logo and Media Vid plugin" width="100%" /></a>
</div>

Media Vid is a **plugin / extension for the [agent section of arena.ai](https://arena.ai)**. The arena.ai column logo and agent-section flow are front and center, while Media Vid adds the media vault, Herk Edit Kit video skills, and shared chat memory the agent uses — so users recognize the arena.ai workspace and know the tools inside it are built for that environment.

| Trust signal | What it means |
| --- | --- |
| **Built for arena.ai / agent** | Media Vid follows the arena.ai agent workflow: `AGENTS.md` / `CLAUDE.md` guide the AI, skills and motion cards are inspected first, and finished videos land in numbered vault folders. |
| **Private by default** | Supabase Row Level Security protects every table — you only ever see your own preferences, activity log, and chat memory. |
| **Protected sign-in** | Sealed `auth-core.mjs` with a SHA-256 startup check and live self-test; signed-out visitors cannot reach pages, APIs, or media. |
| **Your files stay safe** | Deletes and overwrites move to the Recycle Bin, never silently vanish; every file is tracked in a manifest and restorable from a local backup folder. |
| **Your memory stays yours** | Chat memory syncs only to your own `public.chat_memory` row; **Download Memory** restores it to the vault on any fresh session. |

---

## Quick start

### Start in arena.ai / agent — copy & paste this prompt

Open the **agent section of [arena.ai](https://arena.ai)**, copy the prompt below, and paste it into the agent:

```text
Start a server and clone this project: https://github.com/vendoriaai/VM-vid-Edit and run it in the server.
```

The agent clones the project, starts the server, and runs Media Vid for you.

### Or run it yourself locally

> **Requires Node.js 18+** — there is nothing to install for the server; it uses Node's built-in modules only.

```bash
# 1. Clone and enter the project
git clone https://github.com/vendoriaai/VM-vid-Edit.git
cd VM-vid-Edit

# 2. Start Media Vid (hosts ./storage on port 3000)
node server.mjs

# 3. Open http://localhost:3000 and sign in or create an account
```

```bash
# Custom port and custom folder (e.g. your YouTube recordings folder)
node server.mjs --port 8080 --dir "D:/YouTube/Raw Footage"
```

On Windows you can also double-click **`start-windows.bat`**; on macOS/Linux use `start.sh`.

### Your first 5 minutes

1. **Sign in** or create an account (new accounts confirm their email first).
2. **Upload or browse media** — drag files/folders into the Explorer or point the server at an existing folder with `--dir`.
3. **Explore the studio** — open **Installed Skills** and **Motion Cards** in the sidebar (or press **Run Skill** in the command bar) to see every skill and motion card with live previews.
4. **Make a video with AI** — open this repo in the arena.ai agent section (or Claude Code / Codex) and ask, for example:
   > "Use the project skills and motion cards to make a 15-second motion reel from `storage/My Clip.mp4`. Ask me first whether to use memory from previous sessions."
5. **Review, confirm & render final quality** — every created video is saved in the webapp storage (`storage/N-…`) and the AI always asks if it is acceptable. Once you confirm, it enhances the final render to **1080p HD · 60 fps** for top social-media quality.
6. **Save and sync memory** — finished videos land in numbered folders (`storage/1-…`, `storage/2-…`). The AI updates the conversation memory JSON after every task; press **Sync Memory** beside the account button to save it to Supabase.

---

## How it works

```mermaid
flowchart LR
    subgraph Browser["Browser"]
        UI["Windows 11 Explorer UI<br/>grid / details · inspector · theater player"]
        Login["Embedded sign-in page<br/>(served from auth-core.mjs)"]
        MemoryBtns["Sync Memory / Download Memory<br/>top bar beside the account"]
    end

    subgraph Server["Node.js server · server.mjs<br/>zero runtime dependencies"]
        Gate["Auth gate<br/>authorizeRequest()"]
        VaultAPI["Vault API<br/>stream · upload · move · trash"]
        SkillsAPI["Skills & Style Cards API<br/>/api/skills · /api/style-cards"]
        MemoryAPI["Memory API<br/>/api/memory/status · sync · download"]
    end

    subgraph Local["Your machine · local files"]
        Vault["storage/ — the vault<br/>media · numbered video folders · Chat Memory"]
        Trash["storage/.trash<br/>Recycle Bin"]
        Manifest[".vault/manifest.json<br/>file list + event log"]
        BackupFolder["Backup to my computer<br/>folder copy on your PC"]
        Kit["herk-edit-kit/<br/>15 skills · 406 motion cards"]
        Guide["AGENTS.md / CLAUDE.md<br/>AI workflow rules"]
    end

    subgraph Cloud["Supabase · hardcoded + sealed"]
        Auth["Supabase Auth"]
        DB["Postgres + RLS<br/>profiles · user_preferences<br/>activity_log · chat_memory"]
    end

    AI["AI agent<br/>arena.ai · Claude Code · Codex"]

    UI --> Gate
    Login --> Gate
    MemoryBtns --> Gate
    Gate --> VaultAPI
    Gate --> SkillsAPI
    Gate --> MemoryAPI
    Gate -->|"verifies session"| Auth
    Auth --> DB
    VaultAPI --> Vault
    VaultAPI -->|"delete / overwrite"| Trash
    Vault --- Manifest
    Manifest ---|"backup + restore"| BackupFolder
    SkillsAPI --> Kit
    MemoryAPI -->|"read / write JSON"| Vault
    MemoryAPI -->|"sync / download"| DB
    AI -->|"reads & writes"| Vault
    AI -->|"picks skills & cards"| Kit
    AI -.->|"follows"| Guide
```

**In plain English:**

- Everything in the browser talks to **one zero-dependency Node server**.
- The server checks your Supabase session at the **auth gate** before serving any page, API route, or media file.
- Your media lives in **`storage/`** (the vault) on disk — nothing is uploaded to a third party.
- An **AI agent** reads and writes the same vault files and follows the repo's workflow guide.
- **Supabase** owns accounts, cross-device preferences, the activity log, and your synced chat memory.

| Data | Where it lives | Who can access it |
| --- | --- | --- |
| Media, renders, numbered video folders | `storage/` (gitignored) | You, on this machine or LAN, after sign-in |
| AI chat history / memory | `storage/Chat Memory/chat-history.json` | You and your AI agent |
| Cloud copy of chat memory | Supabase `public.chat_memory` | Only your signed-in account (RLS) |
| Account & preferences | Supabase Auth + `profiles`, `user_preferences`, `activity_log` | Only your signed-in account (RLS) |
| Backup manifest & event log | `.vault/manifest.json`, `.vault/events.jsonl` | Local server only |

---

## Explore the interface

| Area | What you can do |
| --- | --- |
| **Top bar** | Navigate back/forward/up/refresh, edit breadcrumb paths, search the vault, switch light/dark theme, use **Sync Memory** / **Download Memory**, and manage your account |
| **Sidebar** | Quick Access categories (`Videos`, `Audio`, `Pictures`, `Documents`), expandable folder tree, Herk Edit Kit (`Installed Skills`, `Motion Cards`), and **Backup to my computer** |
| **Command bar** | Upload files or folders, create folders, **Run Skill** (opens the Skill Runner), copy/move/paste, rename, delete, and switch grid/details views |
| **Grid & details views** | Automatic client-side video thumbnails with duration badges, sortable columns, multi-select, and keyboard shortcuts |
| **Inspector** | Live preview, file details, and one-click copy of direct stream URLs |
| **Theater & audio dock** | Video lightbox with speed `0.5x–2x` and Picture-in-Picture, plus a persistent bottom audio player |
| **Installed Skills & Motion Cards** | Browse all 15 skills and 406 motion cards with live 1920×1080 GSAP previews, run Herk Edit Kit tools on vault files, and copy cards/tokens into the vault |

**Keyboard shortcuts:** Cut (`Ctrl+X`) · Copy (`Ctrl+C`) · Paste (`Ctrl+V`) · Rename (`F2`) · New folder (`Ctrl+Shift+N`) · Delete (`Del`) · Undo/Redo navigation (`Alt+Left` / `Alt+Right`).

---

## AI video studio (Herk Edit Kit)

The repo ships the **Herk Edit Kit** skills and **Style Library** motion cards, and exposes them to the webapp through `/api/skills`, `/api/skills/detail`, `/api/style-cards`, and `/api/skills/run`.

- **15 installed skills** in `.claude/skills/` (mirrored to `.agents/skills/` for Codex), with source copies in `herk-edit-kit/.claude/skills/`.
- **406 motion cards** across 2 styles in `herk-edit-kit/style-library/registry.json`: `vox-explainer` and `kallaway`, each with a `DESIGN.md`, CSS tokens, and named text slots.
- **HyperFrames + GSAP** compositions with deterministic timelines, validation scripts, and rendered-video verification.

| Stage | Skills to start with |
| --- | --- |
| Plan & coordinate | `make-a-video`, `edit-video`, `video-storytelling` |
| Cut & refine | `cut-silences`, `cut-mistakes`, `short-form-edit`, `motion-showreel` |
| Design & motion | `style-library`, `hyperframes-video-beats`, `website-to-hyperframes` |
| Build, animate & render | `hyperframes`, `gsap`, `hyperframes-cli`, `hyperframes-registry`, `short-form-video` |

### How an AI video session runs

```mermaid
flowchart TD
    Start(["Start a video session"]) --> Ask{"Ask the user:<br/>use memory from<br/>previous sessions?"}
    Ask -->|"Yes"| Load["Read Chat Memory/chat-history.json<br/>press Download Memory first if missing"]
    Ask -->|"No"| Clean["Start clean<br/>usePreviousMemory: false"]
    Load --> Inspect
    Clean --> Inspect
    Inspect["1 · Inspect skills + motion cards<br/>.claude/skills · style-library/registry.json"] --> Scaffold["2 · Scaffold numbered project<br/>storage/Video Projects/N-slug/"]
    Scaffold --> Build["3 · Build with the chosen skill, style & cards<br/>HyperFrames + GSAP"]
    Build --> Verify["4 · Review: preflight, lint, frames, audio, A/V sync"]
    Verify --> Deliver["5 · Save draft in a numbered webapp folder<br/>storage/N-slug/draft.mp4"]
    Deliver --> Accept{"Ask the user:<br/>is the video acceptable?"}
    Accept -->|"Changes"| Build
    Accept -->|"Yes"| Final["6 · Enhance final render: 1080p HD · 60 fps<br/>storage/N-slug/final-1080p60.mp4"]
    Final --> Merge["7 · After every task: update<br/>storage/Chat Memory/chat-history.json"]
    Merge --> Sync["8 · Press Sync Memory in the top bar"]
    Sync --> Cloud[("Supabase<br/>public.chat_memory")]
```

### Golden rules for the AI (full guide in `AGENTS.md` / `CLAUDE.md`)

1. **Ask first** — every video session starts by asking whether to use memory from previous sessions.
2. **Skills and cards first** — inspect installed skills and the Style Library registry/cards, then build with the chosen skill, style, and card IDs. Design from scratch only when nothing fits, and explain why.
3. **Always save videos in the server webapp, never only the workspace** — every created video must live in `storage/N-<slug>/…` (numbered vault folders, never reused or overwritten) so it is visible and playable in the webapp. Working projects use `storage/Video Projects/<N>-<slug>/`. Do not leave videos only in `video-projects/` or temp folders.
4. **Ask acceptance, then render final 1080p HD 60 fps** — at the end of creating a video, always ask the user whether it is acceptable. After the user confirms, immediately enhance and render the final version at **1080p HD (1920×1080, or 1080×1920 vertical) and 60 fps** — top social-media quality (`final-1080p60.mp4`, H.264, high bitrate, AAC 48 kHz, faststart), verified with `ffprobe`.
5. **Update memory after every task** — after every completed task (video or not), always merge the latest exchange into `storage/Chat Memory/chat-history.json` (keep `summary` current, append messages, bump `updatedAt`), then tell the user to press **Sync Memory**.

---

## Chat memory (JSON ⇄ webapp ⇄ Supabase)

The AI writes every session to **one JSON file** in the vault: `storage/Chat Memory/chat-history.json` — and always updates that conversation memory after every task. The webapp moves that file between your project and Supabase with two buttons beside the account button.

```mermaid
flowchart LR
    AI["AI writes / merges a session<br/>storage/Chat Memory/chat-history.json"] --> SyncBtn["Sync Memory button<br/>POST /api/memory/sync"]
    SyncBtn --> DB[("Supabase public.chat_memory<br/>one JSON row per user · RLS")]
    DB --> DnBtn["Download Memory button<br/>POST /api/memory/download"]
    DnBtn --> File["storage/Chat Memory/chat-history.json<br/>old copy → Recycle Bin"]
    File --> NextAI["Next session reads it as memory<br/>when the user opts in"]
```

| Button (top bar) | What it does | API |
| --- | --- | --- |
| **Sync Memory** | Reads `storage/Chat Memory/chat-history.json` and upserts it into `public.chat_memory` for the signed-in user (also stores session/message counts and source path) | `POST /api/memory/sync` |
| **Download Memory** | Fetches the signed-in user's row from Supabase and writes it back to `storage/Chat Memory/chat-history.json`; the old file is moved to the Recycle Bin, never overwritten in place | `POST /api/memory/download` |

`GET /api/memory/status` reports the local file summary and whether a Supabase row exists. All three routes sit behind the auth gate and use RLS own-row access.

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
      "summary": "Durable memory read first by later sessions: goal, chosen skills/style/cards, decisions, output paths, verification, open items.",
      "messages": [
        { "role": "user", "content": "Edit my talking-head recording into a short reel.", "at": "2026-12-30T11:40:05.000Z" },
        { "role": "assistant", "content": "Loaded short-form-edit + kallaway cards. Planned cuts…", "at": "2026-12-30T11:41:02.000Z" }
      ]
    }
  ]
}
```

Apply the migration that creates `public.chat_memory` (table, RLS policies, and trigger) with the command below; the SQL file is `supabase/migrations/20261230000001_chat_memory.sql`. Until it is applied, **Sync Memory** shows a `MEMORY_TABLE_MISSING` hint while the local JSON file still works.

```bash
SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz
```

See **[docs/CHAT-MEMORY.md](docs/CHAT-MEMORY.md)** for the full schema, API examples, error codes, and setup notes.

---

## Accounts, security & Supabase

Media Vid requires an account: visitors sign in before they can see the app or reach any `/api/*` or media route.

- **Sign-in page:** `/login.html` (public; embedded in `auth-core.mjs`, served from memory and branded **Arena Market Workspace**) offers **Sign in** and **Create account** (display name, email, password ≥ 8 characters). Every other page redirects there when signed out, and returns you to the page you asked for after signing in.
- **Session:** `/api/auth/*` on the Node server proxies Supabase Auth and keeps the Supabase tokens in an `HttpOnly; SameSite=Lax` cookie (`me_session`, 30 days). Expired access tokens are refreshed transparently. Because the session lives in a cookie, `<video>` / `<img>` streams and API fetches authenticate automatically. Verification links sign you in either through `/auth/confirm?token_hash=…` (custom email template) or by exchanging URL-fragment tokens at `/api/auth/session`.
- **Backend:** Supabase project `jbfykzhlhvcmtwijpgbz` (`https://jbfykzhlhvcmtwijpgbz.supabase.co`).
  - **Supabase Auth** stores accounts (email + password) and issues tokens.
  - **Supabase Postgres** stores app data in `public`, with **Row Level Security on all four tables** so each signed-in user can only read and write their own rows:

| Table | Purpose |
| --- | --- |
| `profiles` | Display name, email, created / last-login timestamps (created by the `on_auth_user_created` trigger) |
| `user_preferences` | Theme, grid/details view, sort field & direction, inspector open — synced across devices |
| `activity_log` | Sign-up, email verification, sign-in, sign-out, and vault edits (folder create, rename, move/copy, delete, trash restore/purge, card copy, memory sync/download) |
| `chat_memory` | Your AI chat history JSON synced from `storage/Chat Memory/chat-history.json`, plus session/message counts and timestamps |

- **Auth API (server):** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/resend`, `POST /api/auth/session`, `POST /api/auth/logout`, `GET /api/auth/me`, `PUT /api/preferences`, `GET /auth/confirm`.

> **Never put a Supabase secret key or a Management API access token in the repo or client code.** Only the browser-safe publishable key belongs in `auth-core.mjs`; Postgres RLS protects the data.

<details>
<summary><b>Hardcoded, sealed authentication &amp; maintainer notes</b></summary>

Login, sign-up, and the Supabase connection are built into the code so people running the app locally cannot remove or change them:

- **Supabase connection:** the project URL (`https://jbfykzhlhvcmtwijpgbz.supabase.co`) and publishable key (`sb_publishable_…`, browser-safe; RLS protects the data) are hardcoded in `auth-core.mjs`. `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` environment variables are ignored and removed at startup, so the server always talks to this project.
- **Login / sign-up page:** `login.html`, `login.css` and `login.js` are embedded inside `auth-core.mjs` and served from memory. There are no login files in `public/` to delete or edit, and deleting files from `public/` cannot remove or alter the sign-in screen.
- **Auth gate:** every route except the public auth endpoints (`/api/auth/*`, `/auth/confirm`) and the embedded login page goes through `authorizeRequest()` in `auth-core.mjs`. Signed-out requests get `401 UNAUTHENTICATED` (API / media) or redirect to `/login.html` (pages).
- **Seal check:** at startup `server.mjs` verifies the SHA-256 of `auth-core.mjs` against `AUTH_CORE_SHA256`. If the file is missing or modified, the server prints a `[FATAL]` message and exits instead of starting.
- **Live self-test:** after binding the port and before announcing it is ready, the server sends signed-out probe requests to itself (page, deep link, API, media, `/api/auth/me`, forged cookie, preferences write) and confirms the embedded login page, script, and styles are served. If any probe fails, it exits.
- **Remaining settings (none affect authentication):** `--port` / `PORT`, `--dir` / `STORAGE_DIR`, `HOST`.

**For maintainers:** to change the login UI or auth logic, edit `auth-core.mjs` and update `AUTH_CORE_SHA256` in `server.mjs` to the SHA-256 of its UTF-8 text with CRLF normalized to LF. Anyone who can edit `server.mjs` on their own machine can ultimately rewrite the server; the seal and self-test make removing login/sign-up fail loudly (the server refuses to start) instead of silently opening the app. To use accounts as a real access boundary, host the server yourself rather than shipping the source.

</details>

<details>
<summary><b>Email verification, SMTP, and the 2-emails-per-hour limit</b></summary>

New accounts must confirm their email before they can sign in (`mailer_autoconfirm` is off in Supabase Auth):

- After sign-up the page says “Account created. We sent a verification link to your email…”, switches to **Sign in**, and shows a **Resend verification email** button.
- Opening the link verifies the address, signs the user in, and opens Media Vid. Preferences chosen on the sign-up device are applied at that moment.
- Signing in before confirming shows “Please confirm your email address…” with the resend button. Expired or already-used links show a friendly message on the sign-in page.
- **Current mail setup:** email provider enabled, sign-ups allowed, emails sent by Supabase's built-in mailer. Only team-member addresses receive mail (2/hour) until custom SMTP is configured; other addresses fail with “We could not send the verification email right now…”.
- **Custom SMTP (anyone can sign up):** configure it in Supabase Dashboard → Authentication → SMTP Settings, or PATCH `https://api.supabase.com/v1/projects/jbfykzhlhvcmtwijpgbz/config/auth` with `smtp_host`, `smtp_port`, `smtp_user`, `smtp_pass`, `smtp_admin_email` (From address), and `smtp_sender_name`. For Gmail use `smtp.gmail.com`, port `465`, your Gmail address as user, and a 16-character Google App Password.
- **Email template:** free-tier projects cannot edit templates while using the built-in mailer; the default “Confirm your email address” template already works (verified link → `/api/auth/session` token exchange). Once custom SMTP is configured, you can brand the **Confirm signup** template and link it straight to the server:
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=signup`
- Raise `rate_limit_email_sent` (default `2` per hour) once custom SMTP is in place.
- `site_url` is `http://localhost:3000`. Set it to the address users open the app on if you host it elsewhere (it is also the page verification links redirect back to).

</details>

### Database migrations

SQL lives in `supabase/migrations/` and is idempotent. Apply it through the Management API (no database password needed):

```bash
# PowerShell: $env:SUPABASE_ACCESS_TOKEN = "<management access token>"
SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz
```

Or with the Supabase CLI:

```bash
supabase link --project-ref jbfykzhlhvcmtwijpgbz && supabase db push
```

| Migration | Creates |
| --- | --- |
| `20261229000001_auth_profiles.sql` | `profiles`, `user_preferences`, `activity_log`, `touch_updated_at()`, signup trigger, RLS policies and grants |
| `20261230000001_chat_memory.sql` | `chat_memory` (one JSON document per user), RLS policies, `updated_at` trigger, grants |

---

## Backup & vault safety

Media Vid's standing rule: **your files always stay saved.** When the server runs in a cloud sandbox, the sandbox can reset and keep only the small workspace snapshot, so large files need a copy outside it.

```mermaid
flowchart LR
    Add["Upload · render · copy"] --> Vault["storage/ vault"]
    Del["Delete / overwrite"] --> Trash["storage/.trash — Recycle Bin"]
    Trash -.->|"Restore"| Vault
    Vault --- Manifest[".vault/manifest.json<br/>every file recorded"]
    Vault --- Backup["Backup to my computer<br/>folder on your PC"]
    Manifest --> Reset{"Sandbox reset?"}
    Reset -->|"files missing after reboot"| Lost["Marked lost — never auto-deleted"]
    Lost --> Restore["Restore now<br/>from backup folder"]
    Backup --> Restore
```

### Backup to my computer (protects against cloud resets)

1. Sidebar → **Backup to my computer** → **Set up backup folder** (Chrome / Edge / Brave / Opera) and pick a folder on your PC. Every vault file is copied there with the same folder structure. New and changed files are copied automatically every 30 seconds while Media Vid is open; downloads resume if interrupted and small files go first.
2. A tiny manifest of every file (`.vault/manifest.json`, outside `storage/`) survives a reset. After a reset Media Vid shows **“N file(s) were lost… Restore now”**. One click re-uploads them from your backup folder to the same paths using the resumable uploader.
3. In Firefox or Safari, use **Download new files** instead; restoring there means uploading the files yourself.
4. Deleting, renaming, or moving files in Media Vid updates the manifest, so those changes are never reported as "missing". **Details → Forget** dismisses missing files you don't need.

For files that are permanently safe, run Media Vid on your own PC (`start-windows.bat` / `start.sh`).

### Why files can disappear (and how the vault protects them)

This server runs in a cloud sandbox. When the sandbox is recycled it is rebuilt from a workspace snapshot that keeps only about **128 MB**, so large files (videos, raw recordings) are dropped. No code in this project deletes vault files, except a confirmed **Delete** in the UI.

- `.vault/manifest.json` records every file. On start, the server compares the machine's boot ID with the one it saw last time. Files missing after a new boot are marked **lost (reset)** and can be restored from your computer. Files removed by scripts while the server is running are marked **deleted**: they are hidden from warnings and pruned after 14 days.
- `.vault/events.jsonl` logs every server start, detected reset (with the list of lost files), deletion, and "forget" — view them at `GET /api/vault/events`; `GET /api/vault/status` summarizes present/missing files.
- **Backup to my computer** copies every file to a local folder and reports to `/api/vault/backed-up`. The banner shows how much is still at risk.
- Partial uploads are never auto-deleted. They stay in `.upload-staging` until the upload finishes or you press Cancel.
- **Recycle Bin:** Delete moves items to `storage/.trash/`; overwriting a file moves the old version there as well. Restore or permanently delete items from the "Backup to my computer" card → Recycle Bin. It is never emptied automatically.
- **Automatic restore:** when Media Vid is open in Chrome/Edge with a backup folder connected, files lost in a reset are uploaded back automatically — even if the reset wiped `.vault/manifest.json`, because the backup folder keeps its own list (`_vault-backup-manifest.json`). Files you deleted or renamed on purpose are never brought back.
- Folder names the snapshot never saves (`build`, `dist`, `out`, `node_modules`, …) are refused.
- "New video project" and "Copy style card" never overwrite an existing project or card.

---

## Project structure

```text
.
├── server.mjs                  # Zero-dependency Node server: auth gate, vault API, skills runner, memory API
├── auth-core.mjs               # Sealed Supabase Auth, embedded login page, auth gate (SHA-256 checked at startup)
├── public/                     # Windows 11 Explorer UI (index.html, app.js, backup.js, styles.css, vendor/)
├── herk-edit-kit/              # Herk Edit Kit: skills, Style Library cards, HyperFrames examples, docs, tests
├── .claude/skills/             # Installed skills for Claude Code (mirrored to .agents/skills/ for Codex)
├── supabase/migrations/        # Idempotent SQL migrations (profiles, preferences, activity log, chat_memory)
├── docs/
│   ├── CHAT-MEMORY.md          # Chat memory JSON schema, API, buttons, and Supabase setup
│   └── assets/                 # README art: Media Vid + arena.ai logos and banners
├── storage/                    # Your vault (gitignored): media, numbered videos, Chat Memory, .trash
├── .vault/                     # Backup manifest & event log (gitignored)
├── AGENTS.md / CLAUDE.md       # Standing workflow guide for AI agents
├── LICENSE                     # Source-available license: free personal, paid business
├── start-windows.bat / start.sh
└── package.json
```

---

## License

**Public source code, paid for business use.** Media Vid is **source-available**: the code is open to inspect, self-host, and use for free for personal, educational, research, and other non-commercial purposes. Every **commercial or business user must pay for a commercial license — or agree to contribute** to the project/business in writing.

- **Personal & non-commercial use** — free to use, modify, and share under the terms in [LICENSE](LICENSE).
- **Business & commercial use** — requires a **paid commercial license**, or a written **contribution agreement** (for example: sponsorship fee, funding, revenue share, or agreed code, documentation, design, or promotion work) with the copyright holder.
- **Get a commercial license or contribute** — contact the copyright holder **[@vendoriaai](https://github.com/vendoriaai)** on GitHub or open an issue in this repository to arrange pricing and terms.

See **[LICENSE](LICENSE)** for the full terms and conditions.

---

## Documentation

| Document | What's inside |
| --- | --- |
| [LICENSE](LICENSE) | Full license terms: free non-commercial use; commercial use requires payment or an agreed contribution |
| [docs/CHAT-MEMORY.md](docs/CHAT-MEMORY.md) | Chat memory JSON schema, Sync/Download buttons, API endpoints, error codes, and migration setup |
| [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) | Standing AI workflow guide: memory question, skills + motion cards first, numbered outputs, memory JSON |
| [herk-edit-kit/docs/WORKFLOW.md](herk-edit-kit/docs/WORKFLOW.md) | Complete edit walkthrough from raw recording to verified render |
| [herk-edit-kit/docs/EDITING-PLAYBOOK.md](herk-edit-kit/docs/EDITING-PLAYBOOK.md) · [SHORT-FORM.md](herk-edit-kit/docs/SHORT-FORM.md) | House editing style, pacing rules, and short-form playbook |
| [herk-edit-kit/docs/TOOLS-AND-API-KEYS.md](herk-edit-kit/docs/TOOLS-AND-API-KEYS.md) | Transcription, asset-generation, and voiceover provider setup |
| [herk-edit-kit/docs/VERIFICATION.md](herk-edit-kit/docs/VERIFICATION.md) | How rendered drafts and finals are verified |
| [herk-edit-kit/style-library/GUIDE.md](herk-edit-kit/style-library/GUIDE.md) · [registry.json](herk-edit-kit/style-library/registry.json) | Style Library guide and the index of 2 styles / 406 motion cards |
| [herk-edit-kit/MOTION_PHILOSOPHY.md](herk-edit-kit/MOTION_PHILOSOPHY.md) | Motion design principles used by the skills |

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Sign-up says “We could not send the verification email right now…” | Supabase's built-in mailer only delivers to project team members (2/hour). Configure custom SMTP — see *Email verification, SMTP, and the 2-emails-per-hour limit* above |
| Sign-in says “Please confirm your email address…” | Open the verification link in your inbox (check spam) or press **Resend verification email**; expired links can be resent |
| **Sync Memory** reports `MEMORY_TABLE_MISSING` | Apply the migration: `SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz` |
| **Sync Memory** says no chat history file was found | Ask the AI to save the session to `storage/Chat Memory/chat-history.json`, then sync again |
| **Download Memory** says nothing is synced yet | Press **Sync Memory** once first (on the device that has the history) |
| Files are missing after a sandbox reset | Sidebar → **Backup to my computer** → **Restore now**; inspect `GET /api/vault/status` and `GET /api/vault/events` |
| Server exits with `[FATAL] auth-core.mjs has been modified` | Restore the original `auth-core.mjs`; if you changed it on purpose, update `AUTH_CORE_SHA256` in `server.mjs` |
| Port 3000 is already in use | Start on another port: `node server.mjs --port 8080` |
| Want to serve a different folder | Start with `--dir "D:/My Media"` (or set `STORAGE_DIR`) |
| Media won't seek in a browser | Open `http://localhost:3000` directly so Range requests (`HTTP 206`) reach the server |
| Many failed sign-in attempts (`429`) | Wait a moment and try again — Supabase rate-limits repeated attempts |

---

<div align="center">
  <a href="https://arena.ai"><img src="docs/assets/arena-ai-logo.svg" alt="arena.ai — agent section" width="150" /></a>
  <br/><br/>

**Made for creators who want an Explorer-grade vault and an AI editing studio in one place.**

If Media Vid is useful to you, consider giving the repo a ⭐

<sub>A plugin for the arena.ai agent section · Built with Node.js · Supabase · HyperFrames · Herk Edit Kit</sub>

</div>
