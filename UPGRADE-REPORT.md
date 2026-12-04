# Claude Edits Feedback: upgrade report (4 December 2026)

All six phases (0–5) are built, tested and committed. The server runs at **http://localhost:4747**, started by a
login agent. Your existing notes, snapshots, framing companions and CLI commands work as before: all 52 note files are
byte-for-byte the same as the backup.

---

## 1. Start here

### Install the Brave app (once)
1. Open **http://localhost:4747** in Brave.
2. Brave main menu (☰, top right) → **Save and Share** → **Install Claude Edits Feedback…** → **Install**.
3. It opens in its own window with its own Dock icon. Keep it in the Dock.
   The Desktop `Claude Edits Feedback.command` still works too. It starts the server if needed, then opens the installed
   app (or a browser tab if the app isn't installed).

The server starts by itself when you log in. The status line in the top bar shows "Server running · up …", and it turns
red if the server stops. Click the 🔕 bell next to it once to allow desktop alerts for new versions.

### 5-minute tour
1. **Library (left).** Videos, stills (mockups and grade PNGs) and plans are grouped by project. Each project shows its
   stage and a status badge: Waiting on me, Queued, Editing, Rendering or Ready.
2. **Open a preview.** The **project bar** above the player shows the eight stages. Click **Approve <stage> ✓** to move
   the video on, or click a stage chip to set it by hand. **Ready for Claude** queues every open note. Then just type
   **"go"** in Claude Code, which runs `node cli.js next`.
3. **Leave notes faster:**
   - Number keys **1–9** add quick notes: Trim tighter, Cut this, Caption typo, Swap B-roll, Music down, Move caption up,
     Wrong framing. Edit the list in ⚙.
   - **Hold V** and speak for a voice note. It's transcribed locally into the note box, and the recording stays attached.
4. **Second version:**
   - The panel above the notes lists the previous version's notes as a **"Fixed?"** checklist with Claude's replies.
     Click Fixed, or Not fixed (that makes a new note).
   - Press **B** to flip to the previous version at the same frame.
   - When Claude marks a new version Ready, you get a chime and a notification, and it loads by itself.
5. **Right-hand tabs:**
   - **Contact sheet:** click a frame to jump there.
   - **Script:** a word-timed transcript. Click a word to jump. Strike words or lines to cut them, drag lines to
     reorder, ✎ to fix a caption, and pick between alternate takes. Every change becomes a note.
   - **Project:** raw audio download, client feedback and the deliverables grid.
6. **Stills and plans:**
   - **Mockups:** click a mockup PNG to pin it, draw boxes on it and leave notes.
   - **Grade stills:** a grade bar with a before/after slider, a reference still (⧉) and nudges (Warmer, Cooler,
     Brighter, Darker, Less contrast, Skin tone).
   - **PLAN.md:** opens as a table with each row's mockups. Each row has Approve, Comment and b-roll swap, and there are
     option pickers (hook A/B/C, music played under the current cut).
   - **During PREVIEW rounds:** press **P** to see the approved mockup and plan row for the current moment.
7. **Framing (F):**
   - Choose **9:16 / 1:1 / 16:9** to frame each version, with subtitle and graphics guide bands.
   - On A-roll, tick **"Copy to all A-roll shots"**.

---

## 2. What was built

### Phase 0: app shell
- An installable web app: `public/manifest.webmanifest`, icons in `public/icons/`, and a no-op service worker
  (`public/sw.js`). Brave's installability check returns no errors.
- A login agent `com.claude-edits-feedback.server` in `launchd/`, installed in `~/Library/LaunchAgents/`.
  - It restarts the server if it crashes.
  - It never starts a second copy. `run-server.sh` exits quietly if port 4747 is taken, and so does the server.
  - Install or remove it with `launchd/install.sh [--remove]`.
- The `.command` file still works, through `start.sh`.
- A "Server running" status line, from `/api/health` (checked every 5 s).

### Phase 1: workflow tracking
- **Stage tracker:** Rough cut → Grade → Plan → Build/Edit → Audio → Final 9:16 → Client → Versions, with an Approve
  button for each stage. Approvals are stored in `data/projects/<project>.json`.
- **Ready for Claude** button, plus `node cli.js next`, which lists everything waiting across all projects, and
  `node cli.js done`.
- **Status badges:**
  - Set from the CLI: `node cli.js status <project> editing|rendering|ready|waiting|clear [--file] [--note]`.
  - Shown live in the library and the project bar.
- **New version alerts:** a notification and a chime, then the new version loads automatically. It won't interrupt you
  while you're typing a note.
- **fps:** detected with ffprobe, falling back to 25.
- **Carry-forward "Fixed?" checklist** with Claude's replies.
- **A/B toggle (B):** flips to the previous version at the same frame.

### Phase 2: faster notes
- **Hold-V voice notes:**
  - Recorded in the browser and transcribed locally with faster-whisper `small.en`. A warm worker is kept for 10 minutes.
  - The audio is always attached to the note (▶ voice).
- **Quick notes on keys 1–9.** The list is editable in ⚙ Settings. Framing guide positions are in `data/settings/settings.json` (`guides`).
- **Contact sheet tab:** frames are cached in `data/cache/sheets`, and clicking a frame jumps there.

### Phase 3: stills, grade and plan
- **Image review** for PNG/JPG files in Mockups, Plan and Grade folders: pins, boxes, notes and snapshots, the same as
  video. `cli.js show` prints them.
- **Grade review:**
  - A before/after slider, from a `<name>-before.png`, a `before/` folder or a `.grade/<stem>.json` companion.
  - A reference still side by side. The reference choice is remembered per project.
  - Nudge buttons that make Colour notes.
- **Plan view of PLAN.md:**
  - Rows are matched to numbered mockups ("mockup 2", "2-subs.png").
  - Each row has Approve and Comment. Approvals are stored in the plan's feedback file as `rows`.
  - `node cli.js plan <project>` prints them.
- **Option pickers:**
  - List items under a heading containing "option", "choice" or "pick" become choices.
  - Music files in a "Music options" folder play under the current cut. "(from 12s)" in a file name sets the start
    point, and an .mp4 is treated as a premix.
  - Read the picks with `node cli.js picks <project>`.
- **B-roll swap picker:**
  - Built from the `Previews/.broll/` companion, which `node cli.js broll-thumbs` makes.
  - It's offered on plan rows and on any note (⇄). The choice is saved on the note.
- **Mockup vs render (P):** during PREVIEW rounds, shows the approved mockup and plan row for the current timecode.

### Phase 4: script and takes
- **Script tab**, driven by `Previews/.transcript/<stem>.json`:
  - Click a word to jump; the word under the playhead is highlighted.
  - Shift-select words or ✂ a line to cut it, drag lines to reorder, ✎ to type over caption text. Each change becomes a
    note with `transcriptEdit`.
  - Make the companion with `node cli.js transcript <preview> [--captions x.srt]`, which uses `tools/make_transcript.py`.
- **Take picker**, driven by `Previews/.alternates/<stem>.json`:
  - 540p proxies, played in place.
  - "Use this" saves a take note and a pick.
  - Make it with `node cli.js alternates <preview> spec.json`.
- `node cli.js companions <preview>` makes everything for a new preview.

### Phase 5: audio, client feedback, framing and deliverables
- **Raw audio:**
  - A "⬇ Download raw audio" button in the Project tab, also in the project bar at the Audio stage. It picks the newest
    non-enhanced WAV in `Audio/`.
  - If there's no WAV yet, there's an "Ask Claude to export" button instead.
  - Claude records exports with `node cli.js audio-exported`.
- **Audio folder watcher:**
  - It checks every project's Audio folder every 15 s.
  - A new WAV whose size is unchanged over two checks marks the video **Audio ready**. This shows in `next`, as a banner
    in the Project tab and as a badge.
- **Client feedback:**
  - Paste the email into the box and choose the version. It's saved as a CLIENT request (`next`, `cli.js client`).
  - Claude makes timestamped notes with `cli.js client-note … --req N`. These are tagged CLIENT and stay pending.
  - You click **✓ Looks right** on each one, and only then does it show in `next` as ready to action.
- **Framing for 9:16, 1:1 or 16:9:**
  - Subtitle and graphics guide bands; the positions are set in `data/settings/settings.json` (`guides`, 0–1 of the frame height).
  - A "copy this framing to all A-roll shots" option.
  - `cli.js show` prints "TARGET 1:1" and "APPLY TO EVERY A-ROLL TAKE".
- **Deliverables grid** (9:16 / 1:1 / 16:9 × with or without subs):
  - Tick what you need and send one request; it shows in `next`.
  - Existing files in Finals, Exports or Renders show in their cell with **▶ Open** and a **QA sheet** (48-frame
    contact sheet).
  - `node cli.js deliverables <project>` and `node cli.js qa <file>` cover the same from the CLI.

**Workflow docs:**
- `CLAUDE.md` in `/Volumes/Alexify 2/01. Projects/CHF/Edits/Claude code edits/` tells future sessions to:
  - make the companions with every preview;
  - start with `node cli.js next`;
  - set the status badges;
  - handle the audio, client and deliverables steps.
- README, the Desktop overview doc and Claude's memory are updated too.

---

## 3. Decision log

| # | Decision | Why |
|---|---|---|
| 1 | Live `data/` isn't in git (it's in `.gitignore`); it's backed up to `data-backup-2026-12-04/` instead. | Keeps notes out of code commits, so rolling back code never rolls back your notes. |
| 2 | Tests ran on a separate instance: port 4799, `test/config.json`, `test/data`, and a fake `TEST - TESTVID001` project made with ffmpeg. | Never touched real data or client folders. The fixtures are deleted now. |
| 3 | A "project" is the outermost folder whose name has VIDnnn in it. Otherwise it's the parent of Previews, Finals, Plan, Grade, Audio and similar folders. | Matches every existing CHF and GFWA folder layout. |
| 4 | If nothing has been approved yet, the stage is **guessed from the files** (marked "stage guessed") and never saved. | Old projects show a sensible stage without writing anything. Approve, a stage chip or `cli.js stage` makes it real. |
| 5 | Approve sets the badge to Queued (or Waiting on me when the next stage is Client). Ready for Claude sets Queued. `status editing/rendering/ready` from the CLI takes the queued notes. | The badge always says whose turn it is. |
| 6 | A new version auto-loads when Claude sets **Ready** with `--file`, or when a newer preview appears in the open project, but not while you're typing a note. | Doesn't lose a half-typed note. |
| 7 | The fps detected by ffprobe overrides the stored fps. The fps box still works for a manual change. | Fixes 30/50 fps previews showing 25 fps frame numbers. |
| 8 | Voice notes always keep the recording, plus a local faster-whisper transcript (`small.en`, offline). | Works even if transcription fails. Nothing is sent online. |
| 9 | Contact sheets, QA sheets and voice notes are stored in `data/cache` and `data/voice`, not in client folders. | Nothing written next to client footage. |
| 10 | Plan row approvals are stored in the plan's feedback file (`rows`). Row comments are ordinary notes with `row`. | `cli.js show` and `plan` read them the same way as any note. |
| 11 | Mockup matching: numbered mockups ("2-subs.png", "mockup 2"), only from Mockups or Plan folders. Name guessing (e.g. CHF-style `m_hook.png` → "hook" row) only applies when the plan never refers to a mockup number. | Avoided false matches with Grade stills. |
| 12 | Music options: an .mp3 or .wav plays under the cut's own sound, starting at "(from Xs)" in its name. An .mp4 is treated as a premix and replaces the sound. | Matches how music options were delivered before. |
| 13 | The b-roll companion is in `Previews/.broll/` (index.json plus thumbnails), hidden from the library. | Follows the `.framing/` pattern. |
| 14 | `*-before.png` files and `before/` folders are hidden from the library and used only by the grade slider. | Keeps the library clean. |
| 15 | iCloud "Optimise Storage" placeholders on the Desktop are downloaded with `brctl download` before reading. | A launchd-started server can't read them directly; this was crashing the server on GFWAVID009 mockups. |
| 16 | The audio watcher's first look at each project only records what's already there. After that, a WAV must keep the same size for two checks (about 30 s) before it counts. | No false "Audio ready" for old files or half-copied WAVs. |
| 17 | Raw audio download = the newest WAV in Audio/ whose name doesn't look enhanced (esvN, enhanced, adobe, podcast). | Matches the existing `…-Dialogue-vN.wav` / `…-esv2-….wav` naming. |
| 18 | CLIENT notes are pending until you click ✓ Looks right. `next` only lists checked ones, plus a count of unchecked ones. | Your instruction: you check them before they're actioned. |
| 19 | Deliverables are recognised by name: Vertical/9x16, Square/1x1, Landscape/16x9, plus NoSubs, in Finals, Exports or Renders. | Follows your naming convention. |
| 20 | Framing for 1:1 or 16:9 stores `target` on the framing note; the default stays 9:16. "Copy to all A-roll" is a flag on the note (`applyAll`), not an automatic edit. | Claude applies it to framing.txt. Old framing notes are unchanged. |
| 21 | The microphone can't be tested headless on macOS, so voice notes were tested with a simulated mic. Transcription was tested with real speech files. | The first real use will ask Brave for microphone permission. |
| 22 | The new phases are separate files (`routes.js`, `extras.js`, `cli-extras.js`, `public/*.js`); `server.js` keeps the original routes. | Easier to read and roll back. |
| 23 | `CLAUDE.md` went in the CHF "Claude code edits" folder: the working folder for edit sessions. | That's where Claude Code sessions start. |

---

## 4. Skipped or partly done
- **Voice notes with a real microphone:** not tested headless (see decision 21). Everything after the mic (recording,
  upload, transcription, attachment) is tested.
- **The test suite needs fixtures to run again.** As you asked, the test videos and PNGs were deleted. The scripts are
  kept in `test/`, which is git-ignored and never listed by the app. They need a fixture project in `test/root` to run
  again (see `test/README.md`).
- **"Copy framing to all A-roll"** is recorded on the note and printed by the CLI. Claude applies it to `framing.txt`
  by hand in the edit session. There's no automatic re-render.
- **Transcripts and alternates** only exist for previews where Claude runs `cli.js transcript` / `alternates`.
  Existing previews don't have them yet; the Script tab stays hidden until a companion exists.
- **External drive access for the login agent:** Desktop folders are confirmed working. If videos on "Alexify 2" ever
  stop showing after a reboot, allow `node` under System Settings → Privacy & Security → Files and Folders (Removable
  Volumes).
- **Phone preview over wifi:** out of scope as agreed. The server listens on 127.0.0.1 only.

## 5. Anything to install
Nothing is required. Everything uses tools that were already installed (Node, ffmpeg/ffprobe from Homebrew,
faster-whisper in `~/video-editor/.venv` with `small.en` cached).
Optional: `whisper-cli` is installed but has no model. The app doesn't need it. If you ever want it as a backup
transcriber:
```
mkdir -p ~/video-editor/models && curl -L -o ~/video-editor/models/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin
```

## 6. Rolling back
Code is in git in `~/video-editor/claude-edits-feedback`. Each phase is one commit:

| Commit | Name |
|---|---|
| d0fab83 | Baseline before upgrade |
| 53c175f | Phase 0: installable web app, launchd login agent, server status line |
| 354f39c | Phase 1: stage tracker + approvals, Ready for Claude, … |
| c768f9a | Phase 2: hold-V voice notes, quick-note keys, contact sheet tab |
| c7bb7e4 | Phase 3: still review, grade tools, plan view, option pickers, b-roll swap, mockup vs render |
| ca5503d | Robustness: iCloud dataless files … |
| 6a37764 | Phase 4: Script tab, take picker, transcript/alternates companions |
| 018151c | Phase 5: raw audio + watcher, client feedback, framing targets, deliverables |
| (last) | Finish: docs and UPGRADE-REPORT |

To go back to before a phase (example: undo Phase 5):
```
cd ~/video-editor/claude-edits-feedback && git checkout 6a37764 -- . && launchctl kickstart -k gui/$UID/com.claude-edits-feedback.server
```
Back to the original app completely:
```
cd ~/video-editor/claude-edits-feedback && git checkout d0fab83 -- . && launchd/install.sh --remove
```
(The original app is then started with the Desktop `.command` file as before.)

**Data backup:** `~/video-editor/claude-edits-feedback/data-backup-2026-12-04/`. It's a full copy of `data/` from
before any change. The new state files (`data/projects`, `data/settings`, `data/cache`, `data/voice`) are separate and
can simply be deleted; old notes don't depend on them.
