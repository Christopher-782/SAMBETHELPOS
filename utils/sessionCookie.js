"use strict";

const COOKIE_NAME = "accessToken";

function isProduction() {
  return process.env.NODE_ENV === "production";
}

function sessionDurationMs(rememberMe = false) {
  const hours = rememberMe
    ? Number(process.env.REMEMBER_SESSION_HOURS) || 168
    : Number(process.env.SESSION_HOURS) || 8;
  return Math.max(1, Math.min(hours, rememberMe ? 720 : 24)) * 60 * 60 * 1000;
}

function cookieOptions(rememberMe = false) {
  return {
    httpOnly: true,
    secure: isProduction(),
    sameSite: isProduction() ? "strict" : "lax",
    maxAge: sessionDurationMs(rememberMe),
    path: "/",
  };
}

function setSessionCookie(res, token, rememberMe = false) {
  res.cookie(COOKIE_NAME, token, cookieOptions(rememberMe));
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: isProduction() ? "strict" : "lax",
    path: "/",
  });
}

module.exports = {
  COOKIE_NAME,
  sessionDurationMs,
  cookieOptions,
  setSessionCookie,
  clearSessionCookie,
};
