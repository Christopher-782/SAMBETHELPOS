"use strict";

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const required = [
  [
    "Public/purchase-invoices.html",
    ["invoice-workspace", "invoice-submit-overlay", "invoice-draft-banner"],
  ],
  [
    "Public/purchase-invoices.js",
    ["LOCAL_DRAFT_KEY", "updateDynamicSummary", "showSubmitProgress"],
  ],
  [
    "Public/accounting.css",
    [
      "Dynamic purchase invoice workspace",
      ".invoice-summary-panel",
      ".invoice-submit-overlay",
    ],
  ],
];

const result = { ok: true, files: {} };
for (const [relative, markers] of required) {
  const target = path.join(root, relative);
  const exists = fs.existsSync(target);
  const content = exists ? fs.readFileSync(target, "utf8") : "";
  const missingMarkers = markers.filter((marker) => !content.includes(marker));
  result.files[relative] = {
    exists,
    markersOk: missingMarkers.length === 0,
    missingMarkers,
  };
  if (!exists || missingMarkers.length) result.ok = false;
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 1;
