"use strict";

const fs = require("fs");
const path = require("path");

const target = process.argv[2];
if (!target) {
  console.error("Usage: node merge-package-scripts.js <target-project>");
  process.exit(1);
}

const packagePath = path.join(path.resolve(target), "package.json");
if (!fs.existsSync(packagePath)) {
  console.error(`package.json not found: ${packagePath}`);
  process.exit(1);
}

let pkg;
try {
  pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
} catch (error) {
  console.error(`Cannot parse package.json: ${error.message}`);
  process.exit(1);
}

pkg.scripts = pkg.scripts || {};
pkg.scripts["supabase:phase1:validate"] = "node scripts/validatePhase1Security.js";
pkg.scripts["supabase:phase2-reliability:validate"] = "node scripts/validatePhase2Reliability.js";
pkg.scripts["worker:imports"] = "node workers/productImportWorker.js";

const backupPath = `${packagePath}.before-phase-command-repair`;
if (!fs.existsSync(backupPath)) {
  fs.copyFileSync(packagePath, backupPath);
}
fs.writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");

console.log(JSON.stringify({
  ok: true,
  packagePath,
  backupPath,
  scripts: {
    "supabase:phase1:validate": pkg.scripts["supabase:phase1:validate"],
    "supabase:phase2-reliability:validate": pkg.scripts["supabase:phase2-reliability:validate"],
    "worker:imports": pkg.scripts["worker:imports"]
  }
}, null, 2));
