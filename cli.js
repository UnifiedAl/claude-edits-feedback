#!/usr/bin/env node
// Claude's side of Claude Edits Feedback (works with or without the server running).
//   node cli.js list                         videos that have notes (open / total)
//   node cli.js show <match> [--all]         open notes for the newest video whose path contains <match>
//   node cli.js reply <match> <id> "text" [--resolve]
//   node cli.js resolve <match> <id...>
"use strict";
const fs = require("fs"), path = require("path");
const DATA = process.env.CEF_DATA ? path.resolve(process.env.CEF_DATA) : path.join(__dirname, "data");
const { tc, where, rangeText, toMarkdown, framingText } = require("./lib");
const files = () => fs.readdirSync(DATA).filter((f) => f.endsWith(".json")).map((f) => path.join(DATA, f));
const load = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const fps = (fb) => fb.fps || 25;
function find(match) {
  const hits = files().map((f) => ({ f, fb: load(f) })).filter((x) => x.fb.video.toLowerCase().includes(match.toLowerCase()));
  if (!hits.length) { console.error(`No feedback file matches "${match}"`); process.exit(1); }
  hits.sort((a, b) => (b.fb.updated || "").localeCompare(a.fb.updated || ""));
  return hits[0];
}
function save(f, fb) {
  fb.updated = new Date().toISOString();
  fs.writeFileSync(f + ".tmp", JSON.stringify(fb, null, 2)); fs.renameSync(f + ".tmp", f);
  fs.writeFileSync(f.replace(/\.json$/, ".md"), toMarkdown(fb, path.join(DATA, "snapshots")));
}
const [cmd, ...a] = process.argv.slice(2);
if (cmd === "list") {
  for (const f of files()) { const fb = load(f); const open = fb.notes.filter((n) => n.status !== "resolved").length; console.log(`${open} open / ${fb.notes.length}  ${fb.video}`); }
} else if (cmd === "show") {
  const { fb } = find(a[0]); const all = a.includes("--all"); const r = fps(fb);
  console.log(`# ${fb.video}  (${fb.notes.filter((n) => n.status !== "resolved").length} open)\n`);
  for (const n of fb.notes) {
    if (!all && n.status === "resolved") continue;
    const rg = rangeText(n, r);
    const pin = n.pin ? ` [${where(n.pin)}]` : "";
    console.log(`#${n.id} ${n.status === "resolved" ? "(resolved) " : ""}${rg.tc} (${rg.frames}) · ${n.category}${pin}\n   ${n.text.replace(/\n/g, "\n   ")}${n.framing ? `\n   ${framingText(n.framing)}` : ""}${n.snapshot ? `\n   snapshot: ${path.join(DATA, "snapshots", n.snapshot)}` : ""}${n.reply ? `\n   Claude: ${n.reply}` : ""}\n`);
  }
} else if (cmd === "reply" || cmd === "resolve") {
  const { f, fb } = find(a[0]);
  if (cmd === "reply") {
    const n = fb.notes.find((x) => x.id === Number(a[1])); if (!n) { console.error("no such note"); process.exit(1); }
    n.reply = a[2]; if (a.includes("--resolve")) n.status = "resolved"; n.updated = new Date().toISOString();
  } else for (const id of a.slice(1).map(Number)) { const n = fb.notes.find((x) => x.id === id); if (n) { n.status = "resolved"; n.updated = new Date().toISOString(); } }
  save(f, fb); console.log("saved");
} else {
  console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 7).join("\n"));
}
