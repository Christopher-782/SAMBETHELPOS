"use strict";

const { getAppUserById } = require("../services/supabaseUserService");
const { createAccessToken, verifyAccessToken } = require("../utils/jwt");
const { COOKIE_NAME, setSessionCookie, clearSessionCookie } = require("../utils/sessionCookie");

function passwordChangedAfter(user, jwtIssuedAt) {
  if (!user?.passwordChangedAt || !jwtIssuedAt) return false;
  const changedAt = new Date(user.passwordChangedAt).getTime();
  return Number.isFinite(changedAt) && jwtIssuedAt < Math.floor(changedAt / 1000);
}

function shouldRenew(payload) {
  const remaining = Number(payload?.exp || 0) - Math.floor(Date.now() / 1000);
  return remaining > 0 && remaining < Math.max(300, Number(process.env.SESSION_RENEW_BEFORE_SECONDS) || 1800);
}

async function resolveAuth(req, res) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return null;
  const payload = verifyAccessToken(token);
  const user = await getAppUserById(payload.sub);
  const valid = user && user.isActive && user.authUserId &&
    (!payload.auth || String(payload.auth) === String(user.authUserId)) &&
    Number(payload.sv || 0) === Number(user.sessionVersion || 0) &&
    !passwordChangedAfter(user, payload.iat);
  if (!valid) return null;
  if (shouldRenew(payload)) {
    setSessionCookie(res, createAccessToken(user, Boolean(payload.remember)), Boolean(payload.remember));
  }
  return { payload, user };
}

function authenticationFailure(req, res, code, message) {
  const isPageNavigation = req.method === "GET" && String(req.get("sec-fetch-dest") || "") === "document";
  if (isPageNavigation) return res.redirect(303, "/");
  return res.status(401).json({ success: false, code, message });
}

async function requireAuth(req, res, next) {
  try {
    const auth = await resolveAuth(req, res);
    if (!auth) {
      clearSessionCookie(res);
      return authenticationFailure(req, res, "AUTH_REQUIRED", "Authentication is required.");
    }
    req.auth = auth.payload;
    req.user = auth.user;
    return next();
  } catch {
    clearSessionCookie(res);
    return authenticationFailure(req, res, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  }
}

async function optionalAuth(req, res, next) {
  try {
    const auth = await resolveAuth(req, res);
    if (auth) {
      req.auth = auth.payload;
      req.user = auth.user;
    }
  } catch {
    clearSessionCookie(res);
  }
  return next();
}

module.exports = { requireAuth, optionalAuth };
