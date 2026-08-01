"use strict";

require("dotenv").config();
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");

async function main() {
  const supabase = getSupabaseAdmin();
  const { data: capability, error: capabilityError } = await supabase.rpc(
    "app_import_progress_capabilities",
  );
  throwIfSupabaseError(capabilityError, "Check product import progress capability");

  const { error: columnError } = await supabase
    .from("product_imports")
    .select(
      "id,status,stage,progress_percent,processed_rows,total_rows,message,error_message,file_size_bytes,started_at,completed_at,duration_milliseconds",
    )
    .limit(1);
  throwIfSupabaseError(columnError, "Validate product import progress columns");

  if (!capability?.ok) {
    throw new Error("The dynamic import progress migration is incomplete.");
  }

  console.log(JSON.stringify({ ok: true, capability }, null, 2));
}

main().catch((error) => {
  console.error("Import progress validation failed:", error.message || error);
  process.exitCode = 1;
});
