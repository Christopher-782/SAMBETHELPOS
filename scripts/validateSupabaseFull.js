"use strict";

const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config();

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");

const REQUIRED_FILES = [
  "server.js",
  "controllers/posController.js",
  "controllers/salesControler.js",
  "controllers/inventoryController.js",
  "controllers/productBulkController.js",
  "controllers/purchaseController.js",
  "controllers/conversionController.js",
  "controllers/expenseController.js",
  "controllers/reportController.js",
  "controllers/adminController.js",
  "controllers/hrController.js",
  "controllers/chatController.js",
  "realtime/socket.js",
  "supabase/migrations/202607310005_full_operations.sql",
  "supabase/migrations/202607310006_transfer_update_and_catalog.sql",
  "supabase/migrations/202607310007_storage_and_chat_performance.sql",
];

const TABLES = [
  "locations", "app_users", "products", "product_barcodes", "stocks",
  "suppliers", "purchase_invoices", "purchase_invoice_items", "sales",
  "sale_items", "expenses", "stock_movements", "stock_transfers",
  "stock_transfer_items", "product_conversion_rules", "stock_conversions",
  "product_imports", "staff", "chat_messages", "chat_read_receipts",
];

async function main() {
  const missing = REQUIRED_FILES.filter((file) => !fs.existsSync(path.join(__dirname, "..", file)));
  if (missing.length) throw new Error(`Missing application files: ${missing.join(", ")}`);
  if (String(process.env.DB_PROVIDER || "").toLowerCase() !== "supabase") throw new Error("DB_PROVIDER must be supabase.");
  if (String(process.env.JWT_SECRET || "").length < 32) throw new Error("JWT_SECRET must contain at least 32 characters.");

  const supabase = getSupabaseAdmin();
  const results = {};
  for (const table of TABLES) {
    const { count, error } = await supabase.from(table).select("*", { count: "exact", head: true });
    throwIfSupabaseError(error, `Validate ${table}`);
    results[table] = count || 0;
  }
  const [{ data: health, error: healthError }, { data: capabilities, error: capabilityError }] = await Promise.all([
    supabase.rpc("app_health"),
    supabase.rpc("app_full_capabilities"),
  ]);
  throwIfSupabaseError(healthError, "Validate app_health");
  throwIfSupabaseError(capabilityError, "Validate app_full_capabilities");
  if (!capabilities?.ok) throw new Error("One or more full operational database functions are missing.");
  if (!capabilities?.storageBucket) throw new Error("The private staff-passports Storage bucket is missing.");
  const { data: locations, error: locationError } = await supabase.from("locations").select("id").eq("is_active", true).limit(1);
  throwIfSupabaseError(locationError, "Load validation location");
  if (locations?.[0]) {
    const { error } = await supabase.rpc("pos_catalog", { p_location_id: locations[0].id, p_query: "", p_limit: 1 });
    throwIfSupabaseError(error, "Validate pos_catalog");
  }

  console.log(JSON.stringify({
    ok: true,
    application: health?.application || "SAMBETHELPOS",
    schemaVersion: health?.schemaVersion || null,
    capabilities,
    tables: results,
    operationalMigrationsRequired: [
      "202607310005_full_operations.sql",
      "202607310006_transfer_update_and_catalog.sql",
      "202607310007_storage_and_chat_performance.sql",
    ],
  }, null, 2));
}

main().catch((error) => {
  console.error("Full Supabase validation failed:", error.message);
  process.exit(1);
});
