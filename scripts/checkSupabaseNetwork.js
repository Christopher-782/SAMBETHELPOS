"use strict";

require("dotenv").config();
const dns = require("node:dns").promises;
const {
  normalizeProjectUrl,
  checkSupabaseHealth,
  describeError,
} = require("../config/supabase");

async function main() {
  const url = normalizeProjectUrl(process.env.SUPABASE_URL);
  if (!url) throw new Error("SUPABASE_URL is missing.");

  const hostname = new URL(url).hostname;
  console.log(JSON.stringify({
    step: "runtime",
    node: process.version,
    platform: process.platform,
    hostname,
    dnsResultOrder: process.env.DNS_RESULT_ORDER || "ipv4first",
  }, null, 2));

  try {
    const addresses = await dns.lookup(hostname, { all: true });
    console.log(JSON.stringify({ step: "dns", ok: true, addresses }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({
      step: "dns",
      ok: false,
      diagnostic: describeError(error),
    }, null, 2));
  }

  try {
    const response = await fetch(`${url}/auth/v1/health`, {
      signal: AbortSignal.timeout(10000),
    });
    console.log(JSON.stringify({
      step: "https",
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({
      step: "https",
      ok: false,
      diagnostic: describeError(error),
    }, null, 2));
  }

  try {
    const data = await checkSupabaseHealth({ retries: 2, timeoutMs: 10000 });
    console.log(JSON.stringify({ step: "rpc", ok: true, data }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({
      step: "rpc",
      ok: false,
      diagnostic: describeError(error),
      status: error.status || null,
      code: error.code || null,
    }, null, 2));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
