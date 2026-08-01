"use strict";

require("dotenv").config();
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");

const tables = ["locations", "app_users", "products", "stocks", "suppliers", "purchase_invoices", "sales"];

async function main() {
  const supabase = getSupabaseAdmin();
  const counts = {};
  for (const table of tables) {
    const { count, error } = await supabase.from(table).select("id", { count: "exact", head: true });
    throwIfSupabaseError(error, `Count ${table}`);
    counts[table] = count || 0;
  }
  console.log(JSON.stringify({ ok: true, counts }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
