"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { accessSnapshot, assignedLocationIds, isDirector } = require("../middleware/authorization");
const { normalizeRole, ROLES } = require("../constants/roles");
const { paginate, paginationPayload } = require("../utils/supabaseData");

function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: normalizeRole(user.role),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword === true,
    hasAllLocationAccess: isDirector(user),
    locationAccess: user.locationAccess || [],
  };
}

async function getSession(req, res) {
  const access = accessSnapshot(req.user);
  return res.json({
    success: true,
    data: {
      user: safeUser(req.user),
      permissions: access.permissions,
      defaultRoute: access.defaultRoute,
      locationIds: access.locationIds,
      hasAllLocationAccess: access.hasAllLocationAccess,
    },
  });
}

async function listAuditLogs(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const paging = paginate(req.query, 50, 200);
    let query = supabase.from("audit_logs").select("*", { count: "exact" });
    const role = normalizeRole(req.user.role);
    const locationIds = assignedLocationIds(req.user);

    if (role === ROLES.MANAGER) {
      if (!locationIds.length) return res.json({ success: true, data: { logs: [], pagination: paginationPayload(paging, 0) } });
      query = query.in("location_id", locationIds);
    } else if (role === ROLES.SUPERVISOR) {
      query = query.eq("actor_user_id", req.user.id);
    } else if (role !== ROLES.DIRECTOR) {
      return res.status(403).json({ success: false, message: "Audit logs are unavailable for this role." });
    }

    if (req.query.action) query = query.eq("action", String(req.query.action));
    if (req.query.userId && role === ROLES.DIRECTOR) query = query.eq("actor_user_id", String(req.query.userId));
    if (req.query.locationId && role === ROLES.DIRECTOR) query = query.eq("location_id", String(req.query.locationId));

    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load audit logs");
    return res.json({ success: true, data: { logs: data || [], pagination: paginationPayload(paging, count || 0) } });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getSession, listAuditLogs };
