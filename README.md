# Claude Edits Feedback

Local review tool for video previews: watch, step frame by frame, pin a spot or draw a box on the picture, and leave timestamped notes for Claude.

- Start: double-click `~/Desktop/Claude Code Video Editor/Claude Edits Feedback.command` (or `./start.sh`), then open http://localhost:4747
- Watched folders: `config.json` → `roots` (any .mp4/.mov/.m4v/.webm inside shows up in the left list).
- Notes: `data/<video>__<hash>.json` (source of truth), `data/<video>__<hash>.md` (readable summary), `data/snapshots/*.png` (the frame with your pin drawn on it).
- Claude reads/answers with `node cli.js show <part of filename>` and `node cli.js reply <match> <id> "text" --resolve`. Replies appear in the app within 5 s.

Shortcuts: Space play/pause · ←/→ one frame · Shift+←/→ one second · I/O note start/end · N write a note · ⌘↵ save · Esc clear pin · M mute.

## Framing view (added 2026-12-04, any camera shape + b-roll)
Press **▭ Framing** (or `F`) to see each shot WHOLE in its true shape (16:9, open gate, vertical) with the 9:16 crop
as a box; everything outside it is greyed out. Works on A-roll and b-roll (b-roll push-ins move the box with them).
Drag inside the box to move it, drag a corner to resize it (it stays 9:16 and inside the picture), or click to centre it.
Saving the note stores the wanted box; `node cli.js show` prints it with the values to paste:
A-roll -> framing.txt (centre x, fy); b-roll -> the shots file's optional "cx fy zoom" columns (push-in taken out).

Make a companion for every preview or rough cut (from the A-roll job dir):

    ~/video-editor/.venv/bin/python ~/video-editor/tools/framing/export_framing.py --edl build/edl_vN.tsv \
        --preview "<Previews>/<name>.mp4" [--finish finish]

It writes `<Previews>/.framing/<name>.mp4` (same timeline and audio) and `<name>.json`. It reads the crop boxes the
renders actually used: render_cut's EDL columns 9-14, render_broll's assets/broll/<id>.json, and build.py's
src/timeline.json (b-roll placements). Shared crop maths for any shape: tools/framing/crop.py.
