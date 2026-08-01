"use strict";

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const TOKEN_ISSUER = "sambethel-superstore";
const TOKEN_AUDIENCE = "sambethel-production";

function requireJwtSecret() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  const minimum = process.env.NODE_ENV === "production" ? 64 : 32;
  if (secret.length < minimum) {
    throw new Error(`JWT_SECRET must contain at least ${minimum} characters.`);
  }
  return secret;
}

function tokenLifetime(rememberMe) {
  return rememberMe
    ? process.env.JWT_REMEMBER_EXPIRES_IN || "7d"
    : process.env.JWT_EXPIRES_IN || "8h";
}

function createAccessToken(user, rememberMe = false) {
  const userId = String(user?.id || user?._id || "").trim();
  if (!userId) throw new Error("Cannot create a session without a user ID.");

  return jwt.sign(
    {
      sub: userId,
      auth: user.authUserId || user.auth_user_id || null,
      role: user.role,
      sv: Number(user.sessionVersion ?? user.session_version ?? 0),
      remember: Boolean(rememberMe),
      provider: "supabase",
    },
    requireJwtSecret(),
    {
      expiresIn: tokenLifetime(rememberMe),
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      jwtid: crypto.randomUUID(),
    },
  );
}

function verifyAccessToken(token) {
  return jwt.verify(token, requireJwtSecret(), {
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
  });
}

module.exports = {
  TOKEN_ISSUER,
  TOKEN_AUDIENCE,
  createAccessToken,
  verifyAccessToken,
};
