"use strict";

require("dotenv").config();
const { getSupabasePublic, throwIfSupabaseError } = require("../config/supabase");

async function main() {
  const supabase = getSupabasePublic();
  const { data, error } = await supabase.rpc("app_health");
  throwIfSupabaseError(error, "Supabase health check");
  console.log(JSON.stringify(data, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  if (error.details) console.error(error.details);
  if (error.hint) console.error(error.hint);
  process.exitCode = 1;
});
