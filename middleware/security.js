"use strict";

const crypto = require("node:crypto");

function requestId(req, res, next) {
  const incoming = String(req.get("x-request-id") || "").trim();
  const id = /^[A-Za-z0-9._:-]{8,100}$/.test(incoming)
    ? incoming
    : crypto.randomUUID();
  req.id = id;
  res.setHeader("X-Request-ID", id);
  next();
}

function securityHeaders(req, res, next) {
  const production = process.env.NODE_ENV === "production";
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self' https://cdn.jsdelivr.net https://cdn.tailwindcss.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    ...(production ? ["upgrade-insecure-requests"] : []),
  ];

  res.setHeader("Content-Security-Policy", directives.join("; "));
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (production) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

function expectedOrigins(req) {
  const configured = String(process.env.APP_ORIGIN || "")
    .split(",")
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const protocol = req.secure || req.get("x-forwarded-proto") === "https" ? "https" : "http";
  configured.push(`${protocol}://${req.get("host")}`);
  return new Set(configured);
}

function verifyRequestOrigin(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = String(req.get("origin") || "").trim().replace(/\/$/, "");
  if (!origin) return next();
  if (!expectedOrigins(req).has(origin)) {
    return res.status(403).json({
      success: false,
      code: "ORIGIN_FORBIDDEN",
      message: "The request origin is not permitted.",
    });
  }
  return next();
}

function createRateLimiter({ windowMs, max, keyPrefix = "rate", message }) {
  const buckets = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(30_000, Math.min(windowMs, 300_000)));
  cleanup.unref?.();

  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const key = `${keyPrefix}:${ip}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message: message || "Too many requests. Please try again later.",
      });
    }
    return next();
  };
}

const loginRateLimit = createRateLimiter({
  windowMs: Number(process.env.LOGIN_RATE_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.LOGIN_RATE_MAX) || 30,
  keyPrefix: "login",
  message: "Too many sign-in attempts from this device. Please wait and try again.",
});

const apiRateLimit = createRateLimiter({
  windowMs: Number(process.env.API_RATE_WINDOW_MS) || 60 * 1000,
  max: Number(process.env.API_RATE_MAX) || 600,
  keyPrefix: "api",
});

function productionEnvironmentCheck() {
  const issues = [];
  const warnings = [];
  const production = process.env.NODE_ENV === "production";
  const jwtSecret = String(process.env.JWT_SECRET || "");
  const origin = String(process.env.APP_ORIGIN || "");

  if (production && jwtSecret.length < 64) issues.push("JWT_SECRET must contain at least 64 characters in production.");
  if (production && !/^https:\/\//i.test(origin)) issues.push("APP_ORIGIN must be an HTTPS URL in production.");
  if (!process.env.SUPABASE_URL) issues.push("SUPABASE_URL is missing.");
  if (!process.env.SUPABASE_SECRET_KEY) issues.push("SUPABASE_SECRET_KEY is missing.");
  if (!process.env.SUPABASE_PUBLISHABLE_KEY) issues.push("SUPABASE_PUBLISHABLE_KEY is missing.");
  if (!production) warnings.push("NODE_ENV is not production; secure cookies and HSTS are disabled.");
  if (!process.env.APP_ORIGIN) warnings.push("APP_ORIGIN is not configured; same-host origin checks will be used.");

  return { ok: issues.length === 0, issues, warnings };
}

module.exports = {
  requestId,
  securityHeaders,
  verifyRequestOrigin,
  createRateLimiter,
  loginRateLimit,
  apiRateLimit,
  productionEnvironmentCheck,
};
