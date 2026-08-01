"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const required = {
  "utils/passwordPolicy.js": ["Math.max(6", "configuredMinimum"],
  "Public/user-management.html": ['minlength="6"', "at least 6 characters"],
  "Public/user-management.js": ["minimum 6 characters"],
};

const files = {};
let ok = true;
for (const [relative, markers] of Object.entries(required)) {
  const absolute = path.join(root, relative);
  const exists = fs.existsSync(absolute);
  const content = exists ? fs.readFileSync(absolute, "utf8") : "";
  const missingMarkers = markers.filter((marker) => !content.includes(marker));
  files[relative] = { exists, markersOk: missingMarkers.length === 0, missingMarkers };
  if (!exists || missingMarkers.length) ok = false;
}

let policy = null;
try {
  process.env.MIN_PASSWORD_LENGTH = "6";
  const modulePath = path.join(root, "utils", "passwordPolicy.js");
  delete require.cache[require.resolve(modulePath)];
  const { validatePasswordStrength } = require(modulePath);
  const accepted = validatePasswordStrength("Ab1!xy");
  const glory = validatePasswordStrength("Glory@123");
  const tooShort = validatePasswordStrength("A1!xy");
  policy = {
    sixCharacterComplexPasswordAccepted: accepted.ok,
    gloryTemporaryPasswordAccepted: glory.ok,
    fiveCharacterPasswordRejected: !tooShort.ok,
  };
  if (!accepted.ok || !glory.ok || tooShort.ok) ok = false;
} catch (error) {
  policy = { error: error.message };
  ok = false;
}

console.log(JSON.stringify({ ok, minimumPasswordLength: 6, complexityStillRequired: true, files, policy }, null, 2));
if (!ok) process.exitCode = 1;
