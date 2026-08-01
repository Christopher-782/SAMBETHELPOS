"use strict";

const { writeAuditLog } = require("../services/auditService");

const SENSITIVE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function inferEntityType(pathname) {
  const path = String(pathname || "").replace(/^\//, "");
  return path.split("/").filter(Boolean)[0] || "request";
}

function inferLocationId(req) {
  const candidates = [
    req.body?.locationId,
    req.body?.location_id,
    req.body?.location,
    req.body?.sourceLocationId,
    req.query?.locationId,
    req.params?.locationId,
    req.assignedLocationId,
  ];
  return candidates.map((value) => String(value || "").trim()).find(Boolean) || null;
}

function auditAuthenticatedMutations(req, res, next) {
  if (!SENSITIVE_METHODS.has(req.method)) return next();
  const startedAt = Date.now();
  res.on("finish", () => {
    if (!req.user) return;
    writeAuditLog({
      req,
      action: `${req.method.toLowerCase()}.${inferEntityType(req.baseUrl || req.path)}`,
      entityType: inferEntityType(req.baseUrl || req.path),
      locationId: inferLocationId(req),
      metadata: {
        method: req.method,
        path: req.originalUrl?.split("?")[0],
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      },
    });
  });
  return next();
}

module.exports = { auditAuthenticatedMutations };
