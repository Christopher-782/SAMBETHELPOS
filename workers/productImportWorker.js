"use strict";

require("dotenv").config();

const { checkSupabaseHealth } = require("../config/supabase");
const { resumePendingProductImports } = require("../controllers/productBulkController");

const intervalMs = Math.max(
  Number(process.env.PRODUCT_IMPORT_WORKER_INTERVAL_MS) || 15000,
  5000,
);

let running = false;
let stopping = false;

async function tick() {
  if (running || stopping) return;
  running = true;
  try {
    await checkSupabaseHealth({ retries: 1, timeoutMs: 10000 });
    const count = await resumePendingProductImports();
    if (count) {
      console.log(`[product-import-worker] inspected ${count} pending import job(s).`);
    }
  } catch (error) {
    console.error(`[product-import-worker] ${error.message}`);
  } finally {
    running = false;
  }
}

const timer = setInterval(tick, intervalMs);
timer.unref?.();
tick();

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  console.log(`[product-import-worker] ${signal} received; worker stopped.`);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
