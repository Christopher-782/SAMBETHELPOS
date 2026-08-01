"use strict";

require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");

const REQUIRED_MARKERS = Object.freeze({
  "controllers/salesControler.js": ["app_create_sale_v2", "Idempotency key"],
  "controllers/purchaseController.js": ["app_save_purchase_invoice_v2", "idempotentReplay"],
  "controllers/productBulkController.js": ["product_import_row_results", "resumePendingProductImports", "source_object_path"],
  "routes/inventoryRouter.js": ["cancelProductImport", "/products/imports/:importId/cancel"],
  "Public/pos.js": ["pendingSaleKey", "Idempotency-Key"],
  "Public/purchase-invoices.js": ["pendingInvoiceKey", "Idempotency-Key"],
  "server.js": ["resumePendingProductImports", "Phase 2 reliability active"],
});

function inspectFiles() {
  const root = path.resolve(__dirname, "..");
  const result = {};
  let ok = true;
  for (const [relative, markers] of Object.entries(REQUIRED_MARKERS)) {
    const filePath = path.join(root, relative);
    const exists = fs.existsSync(filePath);
    const content = exists ? fs.readFileSync(filePath, "utf8") : "";
    const missingMarkers = markers.filter((marker) => !content.includes(marker));
    result[relative] = { exists, markersOk: missingMarkers.length === 0, missingMarkers };
    if (!exists || missingMarkers.length) ok = false;
  }
  return { ok, files: result };
}

async function main() {
  const supabase = getSupabaseAdmin();
  const { data: capability, error: capabilityError } = await supabase.rpc(
    "phase2_reliability_capabilities",
  );
  throwIfSupabaseError(capabilityError, "Validate Phase 2 capabilities");

  const { data: integrity, error: integrityError } = await supabase.rpc(
    "app_phase2_integrity_report",
  );
  throwIfSupabaseError(integrityError, "Run Phase 2 integrity report");

  const { data: buckets, error: bucketError } = await supabase.storage.listBuckets();
  throwIfSupabaseError(bucketError, "Validate product import storage");
  const importBucket = (buckets || []).some((bucket) => bucket.id === "product-imports");

  const fileCheck = inspectFiles();
  const blockers = {
    capability: capability?.ok !== true,
    importBucket: !importBucket,
    applicationFiles: !fileCheck.ok,
    databaseIntegrity: integrity?.ok !== true,
  };
  const ok = !Object.values(blockers).some(Boolean);

  const output = {
    ok,
    schemaVersion: capability?.schemaVersion || null,
    capability,
    importBucket,
    integrity,
    blockers,
    files: fileCheck.files,
  };

  console.log(JSON.stringify(output, null, 2));
  if (!ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, message: error.message, code: error.code || null }, null, 2));
  process.exitCode = 1;
});
