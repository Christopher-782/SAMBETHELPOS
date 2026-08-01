"use strict";

require("dotenv").config();

const {
  getSupabaseAdmin,
  getSupabasePublic,
  throwIfSupabaseError,
} = require("../config/supabase");

async function main() {
  const provider = String(process.env.DB_PROVIDER || "").trim().toLowerCase();
  if (provider !== "supabase") {
    throw new Error("DB_PROVIDER must be set to supabase.");
  }

  const jwtSecret = String(process.env.JWT_SECRET || "").trim();
  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  }

  const publicClient = getSupabasePublic();
  const admin = getSupabaseAdmin();

  const { data: health, error: healthError } = await publicClient.rpc("app_health");
  throwIfSupabaseError(healthError, "Health check");

  const { data: users, error: usersError } = await admin
    .from("app_users")
    .select("id,auth_user_id,username,email,role,is_active,has_all_location_access")
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  throwIfSupabaseError(usersError, "Load active application users");

  const { data: locations, error: locationsError } = await admin
    .from("locations")
    .select("id,code,name,type,is_active")
    .eq("is_active", true)
    .order("name", { ascending: true });
  throwIfSupabaseError(locationsError, "Load active locations");

  if (!users?.length) throw new Error("No active app_users record exists.");
  if (!locations?.length) throw new Error("No active location exists.");

  const director = users.find((user) => user.role === "director") || users[0];
  if (!director.auth_user_id) {
    throw new Error("The initial application user is not linked to Supabase Auth.");
  }

  const { data: authUser, error: authError } = await admin.auth.admin.getUserById(
    director.auth_user_id,
  );
  if (authError || !authUser?.user) {
    throw new Error(
      `Linked Supabase Auth user could not be loaded: ${authError?.message || "Unknown error"}`,
    );
  }

  const { data: dashboard, error: dashboardError } = await admin.rpc(
    "dashboard_home",
    {
      p_location_ids: locations.map((location) => location.id),
      p_selected_location_id: locations[0].id,
      p_days: 7,
    },
  );
  throwIfSupabaseError(dashboardError, "Dashboard RPC check");

  console.log(
    JSON.stringify(
      {
        ok: true,
        phase: 2,
        provider,
        health,
        administrator: {
          id: director.id,
          username: director.username,
          role: director.role,
          authUserId: director.auth_user_id,
        },
        locations,
        dashboard: {
          days: dashboard?.days,
          salesTrendRows: Array.isArray(dashboard?.salesTrend)
            ? dashboard.salesTrend.length
            : 0,
          reorderAlerts: Array.isArray(dashboard?.reorderAlerts)
            ? dashboard.reorderAlerts.length
            : 0,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error("Supabase Phase 2 validation failed:", error.message || error);
  if (error.details) console.error("Details:", error.details);
  if (error.hint) console.error("Hint:", error.hint);
  process.exitCode = 1;
});
