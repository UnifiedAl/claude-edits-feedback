#!/usr/bin/env node
// Claude's side of Claude Edits Feedback (works with or without the server running).
//   node cli.js list                         videos that have notes (open / total)
//   node cli.js show <match> [--all]         open notes for the newest video whose path contains <match>
//   node cli.js reply <match> <id> "text" [--resolve]
//   node cli.js resolve <match> <id...>
// Workflow (2026-12 upgrade):
//   node cli.js next [--all]                 EVERYTHING waiting on Claude: ready notes, approvals, picks, audio, client, deliverables
//   node cli.js done <project> <item...|all> mark inbox items from `next` as handled
//   node cli.js status <project> <waiting|queued|editing|rendering|ready|clear> [--file <preview>] [--note "…"]
//   node cli.js stage <project> [<stage>]    show / set the stage (rough grade plan build audio final client versions done)
//   node cli.js projects                     every project with its stage and status badge
//   node cli.js help                         full list (companions, client notes, deliverables …)
"use strict";
const fs = require("fs"), path = require("path");
const S = require("./store");
const DATA = S.DATA;
const { tc, where, rangeText, toMarkdown, framingText } = require("./lib");
const files = () => S.feedbackFiles();
const load = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const fps = (fb) => fb.fps || 25;
const flag = (a, name) => { const i = a.indexOf(name); if (i < 0) return null; const v = a[i + 1]; a.splice(i, 2); return v; };
function find(match) {
  const hits = files().map((f) => ({ f, fb: load(f) })).filter((x) => x.fb.video && x.fb.video.toLowerCase().includes(match.toLowerCase()));
  if (!hits.length) { console.error(`No feedback file matches "${match}"`); process.exit(1); }
  hits.sort((a, b) => (b.fb.updated || "").localeCompare(a.fb.updated || ""));
  return hits[0];
}
function save(f, fb) {
  fb.updated = new Date().toISOString();
  fs.writeFileSync(f + ".tmp", JSON.stringify(fb, null, 2)); fs.renameSync(f + ".tmp", f);
  fs.writeFileSync(f.replace(/\.json$/, ".md"), toMarkdown(fb, path.join(DATA, "snapshots")));
}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
// find a project by part of its folder name, or by part of a file name inside it
function projects() {
  const lib = S.library(true);
  const dirs = new Set(lib.projects.map((p) => p.dir));
  for (const f of S.projectFiles()) { try { dirs.add(load(f).dir); } catch {} }
  return { lib, dirs: [...dirs].filter(Boolean) };
}
function findProject(match, { quiet } = {}) {
  const { lib, dirs } = projects(), m = norm(match);
  if (fs.existsSync(match)) { const d = S.projectDirOf(path.resolve(match)) || (dirs.includes(path.resolve(match)) ? path.resolve(match) : null); if (d) return d; }
  let hits = dirs.filter((d) => norm(path.basename(d)).includes(m));
  if (!hits.length) hits = dirs.filter((d) => norm(d).includes(m));
  if (!hits.length) {
    const f = lib.videos.concat(lib.stills, lib.plans).find((v) => norm(v.name).includes(m) || norm(v.path).includes(m));
    if (f && f.project) hits = [f.project];
  }
  if (hits.length > 1) {
    const exact = hits.filter((d) => norm(path.basename(d)) === m);
    if (exact.length === 1) hits = exact;
  }
  if (!hits.length) { if (quiet) return null; console.error(`No project matches "${match}". Try: node cli.js projects`); process.exit(1); }
  if (hits.length > 1) { console.error(`"${match}" matches ${hits.length} projects, be more specific:\n  ` + hits.join("\n  ")); process.exit(1); }
  return hits[0];
}
const stageLabel = (k) => (S.STAGES.find((s) => s[0] === k) || [k, k === "done" ? "Done" : k])[1];
const statusLabel = (st) => (st && st.state ? S.STATUS[st.state] || st.state : "—");
const ago = (iso) => { const s = (Date.now() - Date.parse(iso)) / 1000; return s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

function printNote(n, r, kind) {
  const rg = rangeText(n, r);
  const pin = n.pin ? ` [${where(n.pin)}]` : "";
  const when = kind === "image" ? "still" : kind === "plan" ? (n.row != null ? `plan row ${n.row + 1}` : "plan") : `${rg.tc} (${rg.frames})`;
  const bits = [];
  if (n.tag) bits.push(n.tag + (n.pending ? " (NOT CHECKED YET: wait for the reviewer)" : ""));
  if (n.quick) bits.push("quick");
  if (n.check) bits.push(`checked on newer version: ${n.check.state}`);
  console.log(`#${n.id} ${n.status === "resolved" ? "(resolved) " : ""}${when} · ${n.category}${pin}${bits.length ? " · " + bits.join(" · ") : ""}\n   ${(n.text || "").replace(/\n/g, "\n   ")}` +
    (n.framing ? `\n   ${framingText(n.framing)}` : "") +
    (n.transcriptEdit ? `\n   TRANSCRIPT ${n.transcriptEdit.op}: ${JSON.stringify(n.transcriptEdit)}` : "") +
    (n.broll ? `\n   B-ROLL PICK: ${n.broll.clip}${n.broll.src ? `  (${n.broll.src}${n.broll.t != null ? ` @ ${n.broll.t}s` : ""})` : ""}` : "") +
    (n.take ? `\n   TAKE PICK: line "${n.take.line}" -> take ${n.take.take}${n.take.src ? ` (${n.take.src} ${n.take.in}-${n.take.out}s)` : ""}` : "") +
    (n.voice ? `\n   voice note: ${path.join(S.VOICE, n.voice)}` : "") +
    (n.from ? `\n   carried from ${n.from.file} #${n.from.note}` : "") +
    (n.snapshot ? `\n   snapshot: ${path.join(DATA, "snapshots", n.snapshot)}` : "") +
    (n.reply ? `\n   Claude: ${n.reply}` : "") + "\n");
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "list") {
  for (const f of files()) { const fb = load(f); if (!fb.video) continue; const open = fb.notes.filter((n) => n.status !== "resolved").length; console.log(`${open} open / ${fb.notes.length}  ${fb.video}`); }
} else if (cmd === "show") {
  const { fb } = find(a[0]); const all = a.includes("--all"); const r = fps(fb), kind = S.kindOf(fb.video);
  console.log(`# ${fb.video}  (${fb.notes.filter((n) => n.status !== "resolved").length} open)\n`);
  if (fb.rows && Object.keys(fb.rows).length) console.log("Plan rows approved: " + Object.entries(fb.rows).filter(([, v]) => v.approved).map(([k]) => k).join(", ") + "\n");
  for (const n of fb.notes) { if (!all && n.status === "resolved") continue; printNote(n, r, kind); }
} else if (cmd === "reply" || cmd === "resolve") {
  const { f, fb } = find(a[0]);
  if (cmd === "reply") {
    const n = fb.notes.find((x) => x.id === Number(a[1])); if (!n) { console.error("no such note"); process.exit(1); }
    n.reply = a[2]; if (a.includes("--resolve")) n.status = "resolved"; n.updated = new Date().toISOString();
  } else for (const id of a.slice(1).map(Number)) { const n = fb.notes.find((x) => x.id === id); if (n) { n.status = "resolved"; n.updated = new Date().toISOString(); } }
  save(f, fb); console.log("saved");
} else if (cmd === "projects") {
  const { lib } = projects();
  for (const p of lib.projects) console.log(`${stageLabel(p.stage).padEnd(11)} ${statusLabel(p.status).padEnd(14)} ${p.inboxOpen ? `[${p.inboxOpen} for Claude] ` : ""}${p.folder}`);
} else if (cmd === "stage") {
  const dir = findProject(a[0]), st = S.readProject(dir);
  if (a[1]) {
    if (!S.STAGE_KEYS.includes(a[1]) && a[1] !== "done") { console.error("stages: " + S.STAGE_KEYS.join(" ") + " done"); process.exit(1); }
    st.stage = a[1]; delete st.inferred; S.writeProject(dir, st); console.log(`${path.basename(dir)}: stage → ${stageLabel(a[1])}`);
  } else {
    console.log(path.basename(dir));
    for (const [k, l] of S.STAGES) console.log(`  ${k === st.stage ? "▶" : st.stages[k] ? "✓" : " "} ${l}${st.stages[k] ? `  (approved ${st.stages[k].approved.slice(0, 16).replace("T", " ")} by ${st.stages[k].by})` : ""}`);
    if (st.inferred) console.log("  (stage guessed from the files; nothing approved in the app yet)");
  }
} else if (cmd === "status") {
  const note = flag(a, "--note"), fileArg = flag(a, "--file");
  const dir = findProject(a[0]), state = a[1];
  if (!state || !(state in S.STATUS || state === "clear")) { console.error("status: " + Object.keys(S.STATUS).join(" | ") + " | clear"); process.exit(1); }
  const st = S.readProject(dir), now = new Date().toISOString();
  let file = null;
  if (fileArg) {
    file = fs.existsSync(fileArg) ? path.resolve(fileArg) : (S.library(true).videos.find((v) => v.project === dir && v.name.includes(fileArg)) || {}).path;
    if (!file) { console.error(`No video in ${path.basename(dir)} matches "${fileArg}"`); process.exit(1); }
  } else if (state === "ready") {
    const vids = S.library(true).videos.filter((v) => v.project === dir);
    file = (vids.find((v) => /preview|roughcut/i.test(v.name)) || vids[0] || {}).path || null;
  }
  st.status = state === "clear" ? { state: "", note: "", at: now } : { state, note: note || "", at: now, ...(file ? { file } : {}) };
  if (["editing", "rendering", "ready"].includes(state) && st.ready && !st.ready.taken) st.ready.taken = now;
  S.writeProject(dir, st);
  console.log(`${path.basename(dir)}: ${state === "clear" ? "status cleared" : S.STATUS[state]}${file ? ` · ${path.basename(file)} (the app will open it)` : ""}`);
} else if (cmd === "done") {
  const dir = findProject(a[0]), st = S.readProject(dir);
  const ids = a.slice(1);
  if (!ids.length) { console.error("done <project> <item ids from `next` | all>"); process.exit(1); }
  let n = 0;
  for (const it of st.inbox) if (!it.done && (ids.includes("all") || ids.map(Number).includes(it.id))) {
    it.done = new Date().toISOString(); n++;
    if (it.type === "notes" && st.ready) st.ready.taken = st.ready.taken || it.done;
    if (it.type === "client" && it.data) { const r = st.client.find((c) => c.id === it.data.request); if (r) r.status = "converted"; }
    if (it.type === "deliverables" && st.deliverables.request) st.deliverables.request.status = "done";
    if (it.type === "audio-ready" && st.audio.ready) st.audio.ready.used = it.done;
    if (it.type === "audio-export") st.audio.requested = null;
  }
  S.writeProject(dir, st); console.log(`${path.basename(dir)}: ${n} item${n === 1 ? "" : "s"} marked done`);
} else if (cmd === "next") {
  const all = a.includes("--all");
  const { lib, dirs } = projects();
  let any = false;
  for (const dir of dirs.sort()) {
    const st = S.readProject(dir);
    const items = st.inbox.filter((x) => all || !x.done);
    if (!items.length) continue;
    const pendingClient = lib.videos.concat(lib.stills).filter((v) => v.project === dir).flatMap((v) => S.readFeedback(v.path).notes.filter((n) => n.tag === "CLIENT" && n.pending && n.status !== "resolved"));
    any = true;
    console.log(`\n■ ${path.relative(S.CONFIG.roots.find((r) => dir.startsWith(r)) || "/", dir)}   [stage: ${stageLabel(st.stage)} · status: ${statusLabel(st.status)}]`);
    for (const it of items) {
      console.log(`  [${it.id}]${it.done ? " (done)" : ""} ${it.type.toUpperCase().replace("-", " ")} · ${ago(it.at)}\n      ${it.text}`);
      const d = it.data || {};
      if (it.type === "notes") {
        for (const f of d.files || []) {
          let open = 0; try { open = S.readFeedback(f.path).notes.filter((n) => n.status !== "resolved").length; } catch {}
          console.log(`      ${open} open now · ${path.relative(dir, f.path)}\n        → node cli.js show "${path.basename(f.path, path.extname(f.path))}"`);
        }
      } else if (it.type === "approval" && d.next) {
        console.log("      → " + ({ audio: "export the raw dialogue WAV to Audio/ for Adobe Podcast, then: node cli.js audio-exported <project> <wav>",
          client: "it's with the client now: nothing to do until the reviewer pastes their feedback",
          versions: "client approved: wait for the Deliverables request (or ask which ratios are needed)", done: "all stages done" }[d.next] || `do the ${stageLabel(d.next)} stage`));
      } else if (it.type === "pick" && st.picks[d.key]) {
        const pk = st.picks[d.key]; console.log(`      → ${pk.group}: ${pk.label}${pk.data ? "  " + JSON.stringify(pk.data) : ""}`);
      } else if (it.type === "pick") {
        console.log(`      → nothing picked for this now${d.unpicked ? ` (the reviewer took back "${d.unpicked}")` : ""}`);
      } else if (it.type === "client" && d.request) {
        const r = st.client.find((c) => c.id === d.request);
        if (r) console.log(`      ┌ pasted ${r.at.slice(0, 16).replace("T", " ")}${r.file ? ` on ${path.basename(r.file)}` : ""}\n      │ ${r.text.replace(/\n/g, "\n      │ ")}\n      └ → node cli.js client-note "<final file>" <seconds|mm:ss:ff> "note" --req ${r.id} [--end t] [--category X]   (the reviewer checks them in the app)`);
      } else if (it.type === "deliverables") {
        console.log(`      → render each as CODE-Square|Landscape|Vertical[-NoSubs]-vN.mp4 into Finals/ (they show in the app's Deliverables grid with a QA sheet)`);
      } else if (it.type === "audio-ready" && st.audio.ready) {
        console.log(`      → ${st.audio.ready.file}\n        add it to the edit and render the final 9:16`);
      } else if (it.type === "client-notes" && d.file) {
        console.log(`      → node cli.js show "${path.basename(d.file, path.extname(d.file))}"`);
      }
    }
    if (pendingClient.length) console.log(`  (${pendingClient.length} CLIENT note${pendingClient.length === 1 ? "" : "s"} still waiting for the reviewer to check them)`);
    console.log(`  when handled: node cli.js done "${path.basename(dir)}" ${items.filter((x) => !x.done).map((x) => x.id).join(" ") || "all"}`);
  }
  if (!any) console.log("Nothing waiting on Claude. (node cli.js projects shows every project's stage and status)");
  else console.log(`\nSet badges as you work: node cli.js status <project> editing | rendering | ready --file <new preview>`);
} else if (cmd && require("./cli-extras").run(cmd, a, { findProject, find, save, printNote, flag, norm, projects })) {
  // handled by cli-extras.js (companions, client notes, deliverables, picks …)
} else {
  const txt = fs.readFileSync(__filename, "utf8").split("\n");
  console.log(txt.slice(1, 13).join("\n").replace(/^\/\/ ?/gm, ""));
  if (cmd === "help") require("./cli-extras").help();
}
