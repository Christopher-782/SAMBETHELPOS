"use strict";

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function phaseUnavailable(featureName) {
  return function requireConvertedFeature(req, res, next) {
    if (String(process.env.DB_PROVIDER || "").toLowerCase() !== "supabase") {
      return next();
    }

    const message = `${featureName} is not yet connected to the Supabase backend. Authentication, locations and the dashboard are active in Phase 2.`;

    if (req.accepts(["html", "json"]) === "html") {
      return res.status(503).send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(featureName)} — Supabase rebuild</title>
<style>body{margin:0;font-family:Arial,sans-serif;background:#f4f7f5;color:#173326;display:grid;min-height:100vh;place-items:center;padding:24px}.card{width:min(680px,100%);background:#fff;border:1px solid #dce7e0;border-radius:22px;padding:32px;box-shadow:0 20px 55px rgba(20,62,41,.12)}h1{margin:0 0 12px;font-size:30px}p{font-size:17px;line-height:1.65;color:#52645b}.badge{display:inline-block;padding:7px 11px;border-radius:999px;background:#e9f8ef;color:#08783a;font-weight:700;font-size:13px;margin-bottom:18px}a{display:inline-flex;margin-top:12px;padding:12px 18px;border-radius:12px;background:#0b8a42;color:#fff;text-decoration:none;font-weight:700}</style></head>
<body><main class="card"><span class="badge">Supabase Phase 2</span><h1>${escapeHtml(featureName)}</h1><p>${escapeHtml(message)}</p><a href="/dashboard">Return to dashboard</a></main></body></html>`);
    }

    return res.status(503).json({
      success: false,
      code: "SUPABASE_MODULE_PENDING",
      feature: featureName,
      message,
    });
  };
}

module.exports = { phaseUnavailable };
