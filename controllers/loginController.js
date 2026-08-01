"use strict";

const { createSupabaseAuthClient } = require("../config/supabase");
const {
  getAppUserByLogin,
  recordLoginFailure,
  recordLoginSuccess,
  incrementSessionVersion,
} = require("../services/supabaseUserService");
const { createAccessToken } = require("../utils/jwt");
const { setSessionCookie, clearSessionCookie } = require("../utils/sessionCookie");
const { defaultRouteForRole } = require("../constants/permissions");
const { writeAuditLog, clientIp } = require("../services/auditService");

const LOGIN_FAILURE_MESSAGE = "Invalid username or password.";

function safeUserResponse(user) {
  return {
    id: user.id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    hasAllLocationAccess: user.hasAllLocationAccess,
    locationAccess: user.locationAccess,
  };
}

function lockedSeconds(user) {
  const until = Date.parse(user?.lockedUntil || "");
  if (!Number.isFinite(until)) return 0;
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

async function login(req, res) {
  const loginValue = String(req.body.username || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const rememberMe = Boolean(req.body.rememberMe);
  const ip = clientIp(req);

  try {
    if (!loginValue || !password) {
      return res.status(400).json({ success: false, message: "Username and password are required." });
    }

    const user = await getAppUserByLogin(loginValue);
    if (!user?.authUserId) {
      await writeAuditLog({ req, action: "auth.login_failed", entityType: "authentication", metadata: { login: loginValue, reason: "unknown_user" } });
      return res.status(401).json({ success: false, message: LOGIN_FAILURE_MESSAGE });
    }

    if (!user.isActive) {
      await writeAuditLog({ req, user, action: "auth.login_blocked", entityType: "authentication", metadata: { reason: "inactive" } });
      return res.status(403).json({ success: false, message: "Your account is inactive. Contact an administrator." });
    }

    const waitSeconds = lockedSeconds(user);
    if (waitSeconds > 0) {
      res.setHeader("Retry-After", String(waitSeconds));
      return res.status(429).json({
        success: false,
        code: "ACCOUNT_LOCKED",
        message: `This account is temporarily locked. Try again in ${Math.ceil(waitSeconds / 60)} minute(s).`,
      });
    }

    const authClient = createSupabaseAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({ email: user.email, password });

    if (error || !data?.user || String(data.user.id) !== String(user.authUserId)) {
      const failure = await recordLoginFailure(user.id, ip);
      await writeAuditLog({ req, user, action: "auth.login_failed", entityType: "authentication", metadata: { attempts: failure.failedAttempts || null } });
      if (failure.lockedUntil) {
        return res.status(429).json({
          success: false,
          code: "ACCOUNT_LOCKED",
          message: "Too many failed attempts. This account has been locked temporarily.",
        });
      }
      return res.status(401).json({ success: false, message: LOGIN_FAILURE_MESSAGE });
    }

    const refreshed = { ...user, ...(await recordLoginSuccess(user.id, ip)) };
    const token = createAccessToken(refreshed, rememberMe);
    setSessionCookie(res, token, rememberMe);
    await writeAuditLog({ req, user: refreshed, action: "auth.login_success", entityType: "authentication", metadata: { rememberMe } });

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      redirectUrl: defaultRouteForRole(refreshed.role),
      user: safeUserResponse(refreshed),
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ success: false, message: "Unable to sign in. Please try again." });
  }
}

async function logout(req, res) {
  clearSessionCookie(res);
  await writeAuditLog({ req, action: "auth.logout", entityType: "authentication" });
  return res.status(200).json({ success: true, message: "Signed out successfully." });
}

async function logoutAll(req, res, next) {
  try {
    await incrementSessionVersion(req.user.id);
    clearSessionCookie(res);
    await writeAuditLog({ req, action: "auth.logout_all", entityType: "authentication" });
    return res.json({ success: true, message: "All sessions have been signed out." });
  } catch (error) {
    return next(error);
  }
}

module.exports = { login, logout, logoutAll };
