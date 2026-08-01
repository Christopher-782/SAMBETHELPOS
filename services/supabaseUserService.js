"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { ROLES, normalizeRole } = require("../constants/roles");

const USER_CACHE_TTL_MS = Math.min(
  Math.max(Number(process.env.SUPABASE_USER_CACHE_TTL_MS) || 10_000, 0),
  60_000,
);

const userCache = new Map();

const APP_USER_COLUMNS = [
  "id",
  "auth_user_id",
  "username",
  "first_name",
  "last_name",
  "email",
  "role",
  "is_active",
  "has_all_location_access",
  "last_login_at",
  "password_changed_at",
  "failed_login_attempts",
  "last_failed_login_at",
  "locked_until",
  "session_version",
  "must_change_password",
  "last_login_ip",
  "created_at",
  "updated_at",
].join(",");

const LOCATION_COLUMNS = [
  "id", "name", "code", "type", "address", "region", "is_active", "created_at", "updated_at",
].join(",");

function mapLocation(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    code: row.code,
    type: row.type,
    address: row.address,
    region: row.region,
    isActive: row.is_active === true,
    is_active: row.is_active === true,
    status: row.is_active === false ? "Inactive" : "Active",
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapUser(row, locations = []) {
  if (!row) return null;
  const role = normalizeRole(row.role);
  const locationAccess = (locations || []).map(mapLocation).filter(Boolean);
  return {
    _id: row.id,
    id: row.id,
    authUserId: row.auth_user_id,
    auth_user_id: row.auth_user_id,
    username: row.username,
    firstName: row.first_name,
    first_name: row.first_name,
    lastName: row.last_name,
    last_name: row.last_name,
    email: row.email,
    role,
    isActive: row.is_active === true,
    is_active: row.is_active === true,
    hasAllLocationAccess: role === ROLES.DIRECTOR,
    has_all_location_access: role === ROLES.DIRECTOR,
    lastLoginAt: row.last_login_at || null,
    last_login_at: row.last_login_at || null,
    passwordChangedAt: row.password_changed_at || null,
    password_changed_at: row.password_changed_at || null,
    failedLoginAttempts: Number(row.failed_login_attempts) || 0,
    lastFailedLoginAt: row.last_failed_login_at || null,
    lockedUntil: row.locked_until || null,
    sessionVersion: Number(row.session_version) || 0,
    mustChangePassword: row.must_change_password === true,
    lastLoginIp: row.last_login_ip || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    locationAccess,
  };
}

function cacheGet(userId) {
  if (!USER_CACHE_TTL_MS) return null;
  const entry = userCache.get(String(userId));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    userCache.delete(String(userId));
    return null;
  }
  return entry.value;
}

function cacheSet(user) {
  if (!USER_CACHE_TTL_MS || !user?.id) return;
  userCache.set(String(user.id), { value: user, expiresAt: Date.now() + USER_CACHE_TTL_MS });
}

function invalidateUserCache(userId) {
  if (userId) userCache.delete(String(userId));
}

function clearUserCache() {
  userCache.clear();
}

async function loadAccessibleLocationRows(profile) {
  const supabase = getSupabaseAdmin();
  const role = normalizeRole(profile.role);
  if (role === ROLES.DIRECTOR) {
    const { data, error } = await supabase
      .from("locations")
      .select(LOCATION_COLUMNS)
      .eq("is_active", true)
      .order("type")
      .order("name");
    throwIfSupabaseError(error, "Load accessible locations");
    return data || [];
  }

  const { data: accessRows, error: accessError } = await supabase
    .from("user_location_access")
    .select("location_id")
    .eq("user_id", profile.id)
    .limit(2);
  throwIfSupabaseError(accessError, "Load user location access");
  const locationIds = [...new Set((accessRows || []).map((row) => row.location_id))];
  if (!locationIds.length) return [];

  const { data, error } = await supabase
    .from("locations")
    .select(LOCATION_COLUMNS)
    .in("id", locationIds)
    .eq("is_active", true)
    .order("name");
  throwIfSupabaseError(error, "Load assigned location");
  return data || [];
}

async function hydrateUser(profile, { useCache = true } = {}) {
  if (!profile) return null;
  if (useCache) {
    const cached = cacheGet(profile.id);
    if (cached) return cached;
  }
  const locations = await loadAccessibleLocationRows(profile);
  const user = mapUser(profile, locations);
  cacheSet(user);
  return user;
}

async function getAppUserById(userId, options = {}) {
  if (!userId) return null;
  if (options.useCache !== false) {
    const cached = cacheGet(userId);
    if (cached) return cached;
  }
  const { data, error } = await getSupabaseAdmin()
    .from("app_users")
    .select(APP_USER_COLUMNS)
    .eq("id", userId)
    .maybeSingle();
  throwIfSupabaseError(error, "Load application user");
  return hydrateUser(data, { useCache: false });
}

async function getAppUserByAuthUserId(authUserId, options = {}) {
  if (!authUserId) return null;
  const { data, error } = await getSupabaseAdmin()
    .from("app_users")
    .select(APP_USER_COLUMNS)
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  throwIfSupabaseError(error, "Load Auth user profile");
  return hydrateUser(data, options);
}

async function getAppUserByLogin(loginValue) {
  const login = String(loginValue || "").trim().toLowerCase();
  if (!login) return null;
  let query = getSupabaseAdmin().from("app_users").select(APP_USER_COLUMNS);
  query = login.includes("@") ? query.eq("email", login) : query.eq("username", login);
  const { data, error } = await query.maybeSingle();
  throwIfSupabaseError(error, "Find application user");
  return hydrateUser(data, { useCache: false });
}

async function recordLoginFailure(userId, ipAddress) {
  const { data, error } = await getSupabaseAdmin().rpc("record_login_failure", {
    p_user_id: userId,
    p_ip_address: String(ipAddress || "").slice(0, 100) || null,
    p_max_attempts: Math.max(3, Number(process.env.ACCOUNT_LOCK_ATTEMPTS) || 5),
    p_lock_minutes: Math.max(5, Number(process.env.ACCOUNT_LOCK_MINUTES) || 15),
  });
  throwIfSupabaseError(error, "Record login failure");
  invalidateUserCache(userId);
  return data || {};
}

async function recordLoginSuccess(userId, ipAddress) {
  const { data, error } = await getSupabaseAdmin().rpc("record_login_success", {
    p_user_id: userId,
    p_ip_address: String(ipAddress || "").slice(0, 100) || null,
  });
  throwIfSupabaseError(error, "Record login success");
  invalidateUserCache(userId);
  return data || {};
}

async function incrementSessionVersion(userId) {
  const { data, error } = await getSupabaseAdmin().rpc("increment_session_version", {
    p_user_id: userId,
  });
  throwIfSupabaseError(error, "Invalidate user sessions");
  invalidateUserCache(userId);
  return Number(data) || 0;
}

module.exports = {
  APP_USER_COLUMNS,
  LOCATION_COLUMNS,
  mapLocation,
  mapUser,
  getAppUserById,
  getAppUserByAuthUserId,
  getAppUserByLogin,
  loadAccessibleLocationRows,
  recordLoginFailure,
  recordLoginSuccess,
  incrementSessionVersion,
  invalidateUserCache,
  clearUserCache,
};
