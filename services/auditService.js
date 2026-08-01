"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { normalizeRole } = require("../constants/roles");

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "").slice(0, 100) || null;
}

async function writeAuditLog({ req, user, action, entityType, entityId = null, locationId = null, metadata = {} }) {
  try {
    const supabase = getSupabaseAdmin();
    const actor = user || req?.user || null;
    const { error } = await supabase.from("audit_logs").insert({
      actor_user_id: actor?.id || actor?._id || null,
      actor_role: normalizeRole(actor?.role) || null,
      location_id: locationId || null,
      action: String(action || "unknown").slice(0, 160),
      entity_type: String(entityType || "request").slice(0, 100),
      entity_id: entityId || null,
      request_id: req?.id || null,
      ip_address: clientIp(req),
      user_agent: String(req?.get?.("user-agent") || "").slice(0, 500) || null,
      metadata: metadata && typeof metadata === "object" ? metadata : {},
    });
    throwIfSupabaseError(error, "Write audit log");
  } catch (error) {
    console.warn("Audit log warning:", error.message);
  }
}

module.exports = { writeAuditLog, clientIp };
