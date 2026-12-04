// Companion files, stills, plans, audio watcher, deliverables (phases 2-5). Filled in phase by phase.
"use strict";
const fs = require("fs");
const path = require("path");
const S = require("./store");

const DELIV = { "9x16-subs": "9:16 with subs", "9x16-nosubs": "9:16 no subs", "1x1-subs": "1:1 with subs", "1x1-nosubs": "1:1 no subs", "16x9-subs": "16:9 with subs", "16x9-nosubs": "16:9 no subs" };
const delivLabel = (k) => DELIV[k] || k;

function projectExtras(dir, st) {
  return {};
}
async function handle(req, res, url, ctx) { return false; }
function startWatchers() {}

module.exports = { projectExtras, handle, startWatchers, delivLabel, DELIV };
