# Herk Edit Kit: workspace guide

Turn a talking-head recording into an intentional edit using local HyperFrames
rendering, transcript-driven cuts, and reusable motion graphics.

## Runtime routing

`AGENTS.md` and `CLAUDE.md` contain the same standing guide. Keep them synchronized.
Claude Code uses `.claude/skills/`. Codex uses the generated `.agents/skills/`.
Edit canonical skills in `.claude/skills/`, then run `npm run sync:skills`.
Use `$edit-video` in Codex, `/edit-video` in Claude Code, or natural language.
Model and permission choices belong to the user; `.codex/config.toml` only adds
document loading defaults. Work locally unless the user requests subagents.

## Start and route

Read `README.md` for installation and `docs/WORKFLOW.md` for a complete edit.
Use `edit-video` to coordinate transcription, cuts, design, and verification.
For one stage, load the matching local skill:

| Need | Skill |
| --- | --- |
| Reels, Shorts, and short advertisements | `short-form-edit` |
| Motion-design showreels and brand reels cut to music | `motion-showreel` |
| Existing May Shorts example maintenance | `short-form-video` |
| New motion-graphics video from a brief | `make-a-video` |
| Website-inspired compositions | `website-to-hyperframes` |
| Full raw-video edit | `edit-video` |
| Silence removal | `cut-silences` |
| Retakes, false starts, or stutters | `cut-mistakes` |
| Narrative arc, persistent world, and visual callbacks | `video-storytelling` |
| Overlay beats, paper takeovers, and glass cards | `hyperframes-video-beats` |
| Select or extend styles and templates | `style-library` |
| HTML compositions and media timing | `hyperframes` |
| Preview, lint, and rendering | `hyperframes-cli` |
| Timeline animation | `gsap` |
| Install HyperFrames catalog blocks | `hyperframes-registry` |

Before a creative session read `MOTION_PHILOSOPHY.md` and the project's DESIGN.md.
The philosophy's fast sizzle pacing is a style reference. Give educational speech
room to breathe. The project brief controls pacing, palette, and typography.
Framework skill contracts override historical code recipes in the style guide.

## Workspace

Create a project with `npm run new-video -- my-video`. Keep source media, EDLs,
transcripts, compositions, and renders together under `video-projects/<slug>/`.
Run HyperFrames from that project's directory. The root `scripts/` utilities
accept paths from the working directory. `style-library/registry.json` indexes
cards; each style has a DESIGN.md, CSS tokens, and named text slots.
See `style-templates/README.md` for whole-scene templates.

**Media Vid webapp override:** every video created in this project must always be
saved in the running webapp's server storage (`storage/`) — never only in the workspace
(`video-projects/`, temp folders, or any path outside `storage/`). When a skill says
`video-projects/<slug>/`, use `storage/Video Projects/<N>-<slug>/` instead. See
"Media Vid webapp" below for the full rule.

Preserve raw files. Use a new output filename for each editing stage. Archive
obsolete work. Video projects, personal footage, transcripts, credentials, and
renders are gitignored. The 12 already-published projects are retained as teaching examples; new private
projects stay ignored. Do not treat existing public examples as permission to add
new personal footage. Never print secrets or copy private media into library examples.

## Editing and timing

Before choosing a transcription, asset-generation, or voiceover service, read
`docs/TOOLS-AND-API-KEYS.md` and check the user's provider choice and local setup.
ElevenLabs Scribe is Nate's default; honor requests for OpenAI Whisper, local
Whisper, or another provider. Normalize verified word timestamps for the cutting
tools. The included transcription script is ElevenLabs-only. Kie.ai is optional
and needs a configured integration and credits. Reuse existing transcripts and
assets; make any unapproved uploads or paid calls concrete before asking.

Cut silences first; use its edited video AND retimed transcript for cut-mistakes.
Review each mistake in context. Intentional repetition is not a mistake. Record
the reviewed decisions before applying them. If no cuts are needed, preserve the
input or use an empty cuts list. Never mix original timestamps with edited footage.

Load the relevant skills before changing HTML. Root compositions use a visible
div with id, data-composition-id, data-start, duration, width, and height. Timed
elements carry data-start, data-duration, and data-track-index; same-track clips
must not overlap. Visible timed divs use class="clip"; videos do not.
Mute videos and use sibling audio for the mix. Animate a non-timed video wrapper.
Register one synchronous paused GSAP timeline per composition in window.__timelines
using its exact composition ID. Keep finite timelines and explicit durations.
HyperFrames owns media playback. Use deterministic animation and local assets.

## Verification and approvals

Run `node scripts/preflight.mjs <project>` and HyperFrames lint. For anchored
sub-compositions, run `node scripts/validate-beat-sync.mjs <project>`; each beat
needs data-anchor with an exact transcript phrase. Enter between 0.2 seconds after
and 1.8 seconds before that word. Inline timelines require manual timing review.

Review Studio before draft rendering. Review the encoded draft, extract and
inspect hero frames and transition boundaries, and listen to the audio joins.
Check cropped faces, overflow, black flashes, readable labels, clipping, and A/V
sync. Resolve problems before the final render. Save evidence in VERIFY.md.
Use a Range-capable preview server for MP4 scrubbing (for example `npx serve`).

Honor approvals already provided. When review approval is missing, prepare the
concrete preview or cut proposal first. Never claim a lint result proves visual
quality. Only publish or upload a finished video when the user authorizes it.
Automated browser checks must be headless, with Pointer Lock and cursor capture
disabled; synthetic input must remain inside the virtual browser.

For short-form edits, read `docs/SHORT-FORM.md` and `docs/EDITING-PLAYBOOK.md`
(Nate's measured house style and lessons), and use the plan and footage
validators. Structural checks supplement rendered video and audio review.

## Vault file safety (Media Explorer, `media-explorer/storage/`)

The user's standing rule: **files in the vault must always stay saved.** This cloud sandbox can be
reset, and a reset keeps only about 128 MB of the workspace, so large files are lost unless the user's
"Backup to my computer" folder has them. Follow these rules in every session:

1. **Start of session:** `curl -s http://127.0.0.1:3000/api/vault/status` (start the server first if needed:
   `cd media-explorer && HOST=0.0.0.0 PORT=3000 node server.mjs`). If `missingCount > 0`, tell the user
   which files were lost in the reset and ask them to open the Explorer in Chrome/Edge. Restore happens
   automatically from their backup folder.
2. **Never `rm` user files in `storage/`.** To remove a user file use `POST /api/delete {paths}`, which moves
   it to the Recycle Bin (`storage/.trash`). Only delete your **own** temporary build artifacts, and keep
   them inside project folders (they are logged as `deleted`, not as losses).
3. **Never call `/api/vault/forget` in bulk or from scripts.** Forgetting a lost file gives up on
   restoring it; only the user decides that (Missing-files dialog). Never `rm -rf storage/.trash`.
4. **Never overwrite** a user's file in place. Write a new filename (`name-v2.mp4`) or upload with
   `conflict=rename`; overwrite mode moves the old version to the Recycle Bin.
5. Do not name vault folders `build`, `dist`, `out`, `target`, `coverage`, `node_modules`, `__pycache__`,
   `.cache`, `.venv`, … The workspace snapshot never saves those names (the server blocks them).
6. Diagnose losses with `GET /api/vault/events` (`.vault/events.jsonl`): server starts, detected resets
   with the lost-file list, deletions, restores, and every forget/purge.

## Media Vid webapp: AI video, numbered outputs, and chat memory

This repo's webapp (`server.mjs` + `public/`) serves the vault at `http://127.0.0.1:3000`
(start with `node server.mjs`; vault root is `storage/` unless `--dir` / `STORAGE_DIR` overrides it).
It ships the Herk Edit Kit skills and Style Library motion cards, and it stores AI chat memory in
the project JSON file synced with Supabase. Chat memory is updated after every task (section 5).
Full memory reference: `docs/CHAT-MEMORY.md`.

### 1. Every session starts with the memory question

Before doing any work in a video session, ask the user:
**"Do you want me to use the memory from previous sessions?"** (Unless they already said.)

- **Yes:** read `storage/Chat Memory/chat-history.json` (vault-relative `Chat Memory/chat-history.json`).
  If it is missing and the webapp is running, ask the user to press **Download Memory** in the top bar
  (or call `POST /api/memory/download` with their signed-in session), then read it. Start from each
  session's `summary` and pull in only what is relevant to the current request (style, decisions,
  file paths, rejected ideas, outputs).
- **No:** ignore all previous sessions and start clean. Record `"usePreviousMemory": false` in the
  new session entry; never mix earlier memory into the work.
- Record the user's choice as `usePreviousMemory` in the session JSON.

### 2. Before creating a video: inspect skills and motion cards first

Never start from a blank composition. First inspect the project's installed skills and cards:

1. **Skills:** list `.claude/skills/*/SKILL.md` (canonical; Codex uses `.agents/skills/`).
   `herk-edit-kit/.claude/skills/` holds the kit source copies. Load every skill matching the task
   (`make-a-video`, `edit-video`, `short-form-edit`, `motion-showreel`, `style-library`,
   `hyperframes`, `hyperframes-cli`, `gsap`, `video-storytelling`, …) and follow its contract.
2. **Motion cards:** read `herk-edit-kit/style-library/registry.json`, `GUIDE.md`, `tokens.css`, the
   style's `DESIGN.md`, and the actual card HTML files in `herk-edit-kit/style-library/<style-folder>/`.
   The registry lists each style (`vox-explainer`, `kallaway`, …) and every card's `id`, `tier`, and
   `purpose`. Choose the style and specific card IDs that fit the brief, then build the video with
   them (copy the cards/tokens into the project's `assets/`, reuse their slots, classes, and timing).
   Design from scratch only when no card fits, and explain why.
3. Write the chosen skill(s), style, and card IDs into the project's `DESIGN.md`/`VERIFY.md` and into
   the chat-memory session `summary`.
4. The webapp exposes the same catalog: `GET /api/skills`, `GET /api/skills/detail`,
   `GET /api/style-cards`, and `POST /api/skills/run { "action": "new-video", "slug": "..." }` which
   scaffolds a numbered project under `storage/Video Projects/`.

### 3. Every video is always saved in the webapp server storage, never the workspace

**Every video that is created must always be saved in the running webapp's server storage
(`storage/`), never only in the agent workspace** (`video-projects/`, temp folders, or any path
outside `storage/`). The user must always be able to see, play, and download it in the webapp.

- Create numbered delivery folders at the vault root: `1-<slug>/`, `2-<slug>/`, `3-<slug>/`, …
  Example: `storage/1-talking-head-edit/draft.mp4`, then after user acceptance
  `storage/1-talking-head-edit/final-1080p60.mp4` plus optional `poster.jpg`, `captions.srt`,
  `VERIFY.md`.
- Choose `N` as one more than the highest existing `^(\d+)-` entry in the vault root; scan right
  before writing. Never reuse a number, never overwrite, and never `rm` an existing output. A revised
  cut gets the next number (`2-<slug>-v2/`).
- Working projects scaffolded by the webapp's `new-video` action live under
  `storage/Video Projects/<N>-<slug>/`. Build, render, and verify there, then copy the delivery
  files into the next numbered vault-root folder so the user sees the result in the webapp.
- The workspace `video-projects/` folder is only for the upstream Herk Edit Kit examples. Ignore
  skill examples that use `video-projects/<slug>/` — for Media Vid, the webapp `storage/` path
  always wins. Never leave a new video or final render only in the workspace.
- The vault is backed up by "Backup to my computer" and tracked in `.vault/manifest.json`; follow
  the vault file-safety rules above.

### 4. Ask the user to accept the video, then render the final 1080p HD 60 fps version

At the end of creating any video:

1. **Always ask the user whether the result is acceptable** — save the preview/draft in the numbered
   webapp folder first, share its path/link and a short summary, and ask the user to review it.
   Never skip this acceptance question, even when the checks passed.
2. **If the user wants changes**, revise the draft, save it as a new file, and ask for acceptance
   again.
3. **If the user confirms it is acceptable, immediately start the final enhancement render** at
   **1080p HD (1920×1080, or 1080×1920 for vertical social formats) and 60 fps** — top social-media
   quality: H.264 MP4, `yuv420p`, high bitrate/quality CRF, AAC audio 48 kHz, `+faststart`. When the
   approved draft is not already 1080p60, upscale and interpolate to 60 fps with FFmpeg
   (`scale=1920:1080` / `1080:1920`, `fps=60` with `minterpolate` or equivalent).
4. Verify the enhanced final with `ffprobe` (1920×1080 or 1080×1920, 60 fps, video + audio streams
   present), save it in the same numbered vault-root folder under a new filename (for example
   `final-1080p60.mp4`) — never overwrite the draft — and record the final path and specs in
   `VERIFY.md` and the chat-memory session `summary`.

### 5. Chat history / memory JSON: update after every task, save every session, sync it to Supabase

Every session must record its chat history in **one JSON file** in the project/vault:

`storage/Chat Memory/chat-history.json` (vault-relative `Chat Memory/chat-history.json`)

**Standing rule: after every task — every completed task, video or not — always update the
conversation memory in `storage/Chat Memory/chat-history.json` before replying.** Never finish a
task without writing the latest exchange and summary to memory.

**How to save it correctly (required every session):**

1. Read the existing file (if any), merge your session by `id`, and write the whole document back
   pretty-printed as UTF-8. Never delete other sessions. Create `storage/Chat Memory/` if missing.
   Do not commit it (the vault is gitignored). Never put API keys, passwords, or tokens in it.
2. Use this exact schema (full example in `docs/CHAT-MEMORY.md`):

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
           { "role": "user", "content": "…", "at": "2026-12-30T11:40:05.000Z" },
           { "role": "assistant", "content": "…", "at": "2026-12-30T11:41:02.000Z" }
         ]
       }
     ]
   }
   ```

3. **Always update this file after every task** (and after each meaningful exchange during it):
   append `user` / `assistant` / `system` messages, keep `summary` current (what was done, chosen
   skills/style/cards, decisions, acceptance status, final 1080p60 output path, and open items),
   and bump `updatedAt`. Updating conversation memory is part of finishing every task.
4. **Save it to Supabase:** use the two buttons beside the account button in the webapp top bar:
   - **Sync Memory** (`POST /api/memory/sync`) — reads `storage/Chat Memory/chat-history.json` and
     upserts it into `public.chat_memory` for the signed-in user (RLS own-row; records session and
     message counts and source path).
   - **Download Memory** (`POST /api/memory/download`) — fetches the signed-in user's Supabase row and
     writes it back to `storage/Chat Memory/chat-history.json`; the previous file is moved to the
     Recycle Bin. Use it on a fresh sandbox/machine or when the file is missing.
   After saving the JSON file, tell the user to press **Sync Memory** (the buttons need their signed-in
   browser session). If you have a signed-in session (cookie `me_session` or session token), you can
   call `GET /api/memory/status`, `POST /api/memory/sync`, and `POST /api/memory/download` directly.
5. `public.chat_memory` is created by `supabase/migrations/20261230000001_chat_memory.sql`. If Sync
   Memory returns `MEMORY_TABLE_MISSING`, apply it once (see `docs/CHAT-MEMORY.md`):

   ```bash
   SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz
   ```
