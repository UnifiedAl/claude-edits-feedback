// More CLI commands (companions, client notes, deliverables, picks). run() returns true when it handled cmd.
"use strict";
const fs = require("fs"), path = require("path");
const S = require("./store");

const { spawnSync } = require("child_process");
const HELP = [
  ["picks <project>", "the reviewer's picks (hook options, music, takes, b-roll)"],
  ["plan <project> [--file PLAN_v3.md]", "plan rows approved / commented, plus picks"],
  ["broll-thumbs <project> --footage <dir> [--per 3]", "make the b-roll thumbnails companion (<Previews>/.broll/)"],
  ["grade-pair <still> --before <img> [--reference <img>]", "before/after (+ reference) for the grade slider (.grade/)"],
  ["transcript <preview> [--model small.en] [--captions x.srt]", "word-timed transcript companion (<Previews>/.transcript/)"],
  ["alternates <preview> <spec.json>", "alternate takes companion + small proxies (<Previews>/.alternates/)"],
  ["companions <preview> [--alternates spec.json]", "everything for a new preview: transcript (+ alternates). Framing: tools/framing/export_framing.py"],
];
const VENV_PY = S.CONFIG.python || path.join(require("os").homedir(), "video-editor/.venv/bin/python");
function previewPath(arg) {
  if (arg && fs.existsSync(arg)) return path.resolve(arg);
  const v = S.library(true).videos.find((x) => x.name.includes(arg) || x.path.includes(arg));
  if (!v) { console.error(`No preview matches "${arg}"`); process.exit(1); }
  return v.path;
}
function makeTranscript(prev, a) {
  const args = [path.join(S.ROOT, "tools", "make_transcript.py"), prev];
  const model = a.model, caps = a.captions;
  if (model) args.push("--model", model); if (caps) args.push("--captions", caps);
  const r = spawnSync(VENV_PY, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HF_HUB_OFFLINE: "1" } });
  process.stdout.write(String(r.stdout));
  if (r.status !== 0) { console.error(String(r.stderr).split("\n").filter((l) => !/ctranslate2/.test(l)).join("\n")); return false; }
  return true;
}
// spec: { "lines": [ { "line": "L3", "text": "…", "t0": 4.2, "t1": 7.9, "current": "T2",
//   "takes": [ { "id": "T1", "label": "Take 1 · C0012", "src": "/abs/source.mp4", "in": 62.1, "out": 65.4, "text": "…" } ] } ] }
function makeAlternates(prev, specFile) {
  const spec = JSON.parse(fs.readFileSync(specFile, "utf8"));
  const stem = path.basename(prev, path.extname(prev));
  const dir = path.join(path.dirname(prev), ".alternates"), clipDir = path.join(dir, stem);
  fs.mkdirSync(clipDir, { recursive: true });
  let n = 0;
  for (const ln of spec.lines || []) for (const t of ln.takes || []) {
    if (!t.src || !fs.existsSync(t.src)) { console.error(`  missing source for ${ln.line}/${t.id}: ${t.src}`); continue; }
    const clip = `${String(ln.line || "line").replace(/[^\w-]+/g, "_")}_${String(t.id).replace(/[^\w-]+/g, "_")}.mp4`;
    const pad = Number(spec.pad ?? 0.3), ss = Math.max(0, Number(t.in) - pad), dur = Number(t.out) - Number(t.in) + 2 * pad;
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", String(ss), "-i", t.src, "-t", String(dur), "-vf", "scale=-2:540", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", path.join(clipDir, clip)]);
    if (r.status === 0) { t.clip = path.join(stem, clip); t.pad = ss === 0 ? Number(t.in) : pad; n++; } else console.error(`  ffmpeg failed for ${clip}: ${r.stderr}`);
  }
  spec.video = path.basename(prev); spec.made = new Date().toISOString();
  fs.writeFileSync(path.join(dir, stem + ".json"), JSON.stringify(spec, null, 1));
  console.log(`alternates companion: ${path.join(dir, stem + ".json")} (${(spec.lines || []).length} lines, ${n} take proxies)`);
}
const ffprobeDur = (f) => { const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]); return Number(String(r.stdout).trim()) || 0; };
const VEXT = /\.(mp4|mov|m4v|mxf|mts|avi)$/i;
function help() { console.log("\nMore commands:"); for (const [c, d] of HELP) console.log(`  node cli.js ${c.padEnd(44)} ${d}`); }

function run(cmd, a, h) {
  if (cmd === "picks") {
    const dir = h.findProject(a[0]), st = S.readProject(dir);
    const ks = Object.keys(st.picks);
    if (!ks.length) console.log("No picks yet.");
    for (const k of ks) { const p = st.picks[k]; console.log(`${p.group}: ${p.label}  (${p.kind}, ${p.at.slice(0, 16).replace("T", " ")}${p.data ? ", " + JSON.stringify(p.data) : ""})`); }
    return true;
  }
  if (cmd === "plan") {
    const fileArg = h.flag(a, "--file");
    const dir = h.findProject(a[0]);
    const plans = S.library(true).plans.filter((v) => v.project === dir && (!fileArg || v.name.includes(fileArg) || v.path.includes(fileArg)));
    if (!plans.length) { console.log("No PLAN*.md in " + path.basename(dir)); return true; }
    const plan = plans[0], fb = S.readFeedback(plan.path), st = S.readProject(dir);
    console.log(`# ${plan.path}\n`);
    const rows = Object.entries(fb.rows || {});
    console.log(rows.length ? "Rows approved:\n" + rows.map(([k, v]) => `  ✓ ${v.label || k}  (${v.approved.slice(0, 16).replace("T", " ")} by ${v.by})`).join("\n") : "No rows approved yet.");
    const open = fb.notes.filter((n) => n.status !== "resolved");
    if (open.length) { console.log("\nComments:"); for (const n of open) h.printNote(n, 25, "plan"); }
    const ks = Object.keys(st.picks);
    if (ks.length) { console.log("\nPicks:"); for (const k of ks) console.log(`  ${st.picks[k].group}: ${st.picks[k].label}`); }
    return true;
  }
  if (cmd === "broll-thumbs") {
    const footage = h.flag(a, "--footage"), per = Number(h.flag(a, "--per") || 3), outArg = h.flag(a, "--out");
    const dir = h.findProject(a[0]);
    if (!footage || !fs.existsSync(footage)) { console.error("--footage <folder of b-roll clips> is required"); process.exit(1); }
    const prevDir = outArg || S.findSub(dir, ["Previews"])[0] || path.join(dir, "Previews");
    const out = path.join(prevDir, ".broll");
    fs.mkdirSync(out, { recursive: true });
    const clips = [];
    const walk = (d, depth) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory() && depth > 0) walk(p, depth - 1); else if (VEXT.test(e.name)) clips.push(p); } };
    walk(path.resolve(footage), 2);
    clips.sort();
    const index = { footage: path.resolve(footage), made: new Date().toISOString(), clips: [] };
    for (const src of clips) {
      const dur = ffprobeDur(src), stem = path.basename(src, path.extname(src)).replace(/[^A-Za-z0-9._-]+/g, "_");
      const thumbs = [];
      for (let i = 0; i < per; i++) {
        const t = dur ? +(dur * (per === 1 ? 0.5 : 0.12 + (0.76 * i) / (per - 1))).toFixed(2) : 0;
        const file = `${stem}_${i + 1}.jpg`;
        const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", String(t), "-i", src, "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "5", path.join(out, file)]);
        if (r.status === 0) thumbs.push({ t, file });
      }
      index.clips.push({ name: path.basename(src), src, duration: dur, thumbs });
      process.stdout.write(`  ${path.basename(src)} (${thumbs.length} thumbs)\n`);
    }
    fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(index, null, 1));
    console.log(`b-roll thumbnails companion: ${path.join(out, "index.json")} (${index.clips.length} clips)`);
    return true;
  }
  if (cmd === "transcript") {
    const model = h.flag(a, "--model"), captions = h.flag(a, "--captions");
    makeTranscript(previewPath(a[0]), { model, captions });
    return true;
  }
  if (cmd === "alternates") {
    if (!a[1] || !fs.existsSync(a[1])) { console.error("alternates <preview> <spec.json>   (spec format: see cli-extras.js)"); process.exit(1); }
    makeAlternates(previewPath(a[0]), a[1]);
    return true;
  }
  if (cmd === "companions") {
    const alt = h.flag(a, "--alternates"), model = h.flag(a, "--model"), captions = h.flag(a, "--captions");
    const prev = previewPath(a[0]);
    makeTranscript(prev, { model, captions });
    if (alt) makeAlternates(prev, alt);
    console.log("Also make the framing companion for A-roll previews: ~/video-editor/tools/framing/export_framing.py (see README)");
    return true;
  }
  if (cmd === "grade-pair") {
    const before = h.flag(a, "--before"), ref = h.flag(a, "--reference"), label = h.flag(a, "--label");
    const still = a[0] && path.resolve(a[0]);
    if (!still || !fs.existsSync(still) || !before) { console.error("grade-pair <still> --before <img> [--reference <img>] [--label text]"); process.exit(1); }
    const d = path.join(path.dirname(still), ".grade"); fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, path.basename(still, path.extname(still)) + ".json");
    fs.writeFileSync(f, JSON.stringify({ before: path.resolve(before), reference: ref ? path.resolve(ref) : null, label: label || null }, null, 1));
    console.log("grade companion: " + f);
    return true;
  }
  return false;
}
module.exports = { run, help, HELP };
