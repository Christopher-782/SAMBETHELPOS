"use strict";

const dns = require("node:dns");
const { createClient } = require("@supabase/supabase-js");

const requestedDnsOrder = String(
  process.env.DNS_RESULT_ORDER || "ipv4first",
).trim();

if (["ipv4first", "verbatim", "ipv6first"].includes(requestedDnsOrder)) {
  dns.setDefaultResultOrder(requestedDnsOrder);
}

function normalizeProjectUrl(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  return raw.replace(/\/rest\/v1$/i, "");
}

function validateProjectUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("SUPABASE_URL must be a valid HTTPS URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SUPABASE_URL must use HTTPS.");
  }
}

function getPublicConfiguration() {
  const url = normalizeProjectUrl(process.env.SUPABASE_URL);
  const publishableKey = String(
    process.env.SUPABASE_PUBLISHABLE_KEY || "",
  ).trim();

  if (!url) {
    throw new Error(
      "SUPABASE_URL is missing. Use the project base URL without /rest/v1/.",
    );
  }
  validateProjectUrl(url);

  if (!publishableKey) {
    throw new Error("SUPABASE_PUBLISHABLE_KEY is missing from the environment variables.");
  }

  return { url, publishableKey };
}

function createSupabaseClient(key, label) {
  const { url } = getPublicConfiguration();
  const apiKey = String(key || "").trim();

  if (!apiKey) {
    throw new Error(`${label} is missing from the environment variables.`);
  }

  return createClient(url, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: { schema: "public" },
    global: {
      headers: { "x-application-name": "sambethelpos" },
    },
  });
}

let adminClient;
let healthClient;

function createSupabaseAuthClient() {
  return createSupabaseClient(
    process.env.SUPABASE_PUBLISHABLE_KEY,
    "SUPABASE_PUBLISHABLE_KEY",
  );
}

function getSupabasePublic() {
  if (!healthClient) {
    healthClient = createSupabaseAuthClient();
  }
  return healthClient;
}

function getSupabaseAdmin() {
  if (!adminClient) {
    adminClient = createSupabaseClient(
      process.env.SUPABASE_SECRET_KEY,
      "SUPABASE_SECRET_KEY",
    );
  }
  return adminClient;
}

function normalizeSupabaseError(error, context = "Supabase operation") {
  const message =
    error?.message || error?.error_description || error?.msg || "Unknown error";
  const wrapped = new Error(`${context} failed: ${message}`);
  wrapped.name = error?.name || "SupabaseError";
  wrapped.code = error?.code || error?.cause?.code || null;
  wrapped.details = error?.details || null;
  wrapped.hint = error?.hint || null;
  wrapped.status = Number(error?.status) || 500;
  wrapped.originalError = error;
  wrapped.cause = error?.cause || null;
  return wrapped;
}

function throwIfSupabaseError(error, context = "Supabase operation") {
  if (error) throw normalizeSupabaseError(error, context);
}

function describeError(error) {
  const seen = new Set();
  const parts = [];
  let current = error;

  while (current && !seen.has(current)) {
    seen.add(current);
    const fields = [
      current.name,
      current.message,
      current.code ? `code=${current.code}` : null,
      current.errno ? `errno=${current.errno}` : null,
      current.syscall ? `syscall=${current.syscall}` : null,
      current.hostname ? `host=${current.hostname}` : null,
      current.address ? `address=${current.address}` : null,
      current.port ? `port=${current.port}` : null,
    ].filter(Boolean);
    if (fields.length) parts.push(fields.join(" | "));
    current = current.cause;
  }

  return parts.join(" <- ") || "Unknown Supabase network error";
}

function isNetworkFailure(error) {
  const codes = new Set([
    "ABORT_ERR",
    "ECONNABORTED",
    "ECONNREFUSED",
    "ECONNRESET",
    "ENETDOWN",
    "ENETUNREACH",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ETIMEDOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_SOCKET",
  ]);

  let current = error;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    if (codes.has(current.code)) return true;
    if (["AbortError", "TimeoutError", "TypeError"].includes(current.name)) {
      if (/fetch|network|timeout|aborted/i.test(String(current.message || ""))) {
        return true;
      }
    }
    current = current.cause;
  }
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchSupabaseHealth({ timeoutMs = 10000 } = {}) {
  const { url, publishableKey } = getPublicConfiguration();
  const endpoint = `${url}/rest/v1/rpc/app_health`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        authorization: `Bearer ${publishableKey}`,
        "content-type": "application/json",
        "x-application-name": "sambethelpos",
      },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const wrapped = new Error(`Supabase health request failed: ${describeError(error)}`);
    wrapped.name = error?.name || "SupabaseNetworkError";
    wrapped.code = error?.code || error?.cause?.code || null;
    wrapped.status = 503;
    wrapped.cause = error;
    throw wrapped;
  }

  const raw = await response.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = raw;
    }
  }

  if (!response.ok) {
    const message =
      payload?.message || payload?.error || payload?.hint || response.statusText;
    const error = new Error(
      `Supabase health endpoint returned HTTP ${response.status}: ${message}`,
    );
    error.name = "SupabaseHealthHttpError";
    error.status = response.status;
    error.code = payload?.code || null;
    error.details = payload?.details || null;
    error.hint = payload?.hint || null;
    throw error;
  }

  return payload;
}

async function checkSupabaseHealth(options = {}) {
  const retries = Math.max(1, Number(options.retries) || 1);
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 10000);
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fetchSupabaseHealth({ timeoutMs });
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !isNetworkFailure(error)) break;
      const delayMs = Math.min(4000, 500 * 2 ** (attempt - 1));
      console.warn(
        `[supabase-health] attempt ${attempt}/${retries} failed: ${describeError(error)}; retrying in ${delayMs}ms`,
      );
      await sleep(delayMs);
    }
  }

  throw lastError;
}

module.exports = {
  normalizeProjectUrl,
  createSupabaseAuthClient,
  getSupabasePublic,
  getSupabaseAdmin,
  normalizeSupabaseError,
  throwIfSupabaseError,
  describeError,
  isNetworkFailure,
  fetchSupabaseHealth,
  checkSupabaseHealth,
};
