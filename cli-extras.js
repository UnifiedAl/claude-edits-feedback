// More CLI commands (companions, client notes, deliverables, picks). run() returns true when it handled cmd.
"use strict";
const fs = require("fs"), path = require("path");
const S = require("./store");

const HELP = [
  ["picks <project>", "the reviewer's picks (hook options, music, takes, b-roll)"],
];
function help() { console.log("\nMore commands:"); for (const [c, d] of HELP) console.log(`  node cli.js ${c.padEnd(44)} ${d}`); }

function run(cmd, a, h) {
  if (cmd === "picks") {
    const dir = h.findProject(a[0]), st = S.readProject(dir);
    const ks = Object.keys(st.picks);
    if (!ks.length) console.log("No picks yet.");
    for (const k of ks) { const p = st.picks[k]; console.log(`${p.group}: ${p.label}  (${p.kind}, ${p.at.slice(0, 16).replace("T", " ")}${p.data ? ", " + JSON.stringify(p.data) : ""})`); }
    return true;
  }
  return false;
}
module.exports = { run, help, HELP };
