"use strict";

require("dotenv").config();
const { getSupabaseAdmin, throwIfSupabaseError, normalizeProjectUrl } = require("../config/supabase");

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function asBoolean(value) {
  return /^(1|true|yes|on)$/i.test(String(value || "").trim());
}

function maskEmail(email) {
  const value = String(email || "");
  const [local, domain] = value.split("@");
  if (!domain) return "(no email)";
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}${"*".repeat(Math.max(local.length - visible.length, 1))}@${domain}`;
}

function safeError(error) {
  if (!error) return null;
  const result = {
    name: error.name || null,
    message: typeof error.message === "string" ? error.message : JSON.stringify(error.message || null),
    status: Number(error.status) || null,
    code: error.code || null,
    details: error.details || null,
    hint: error.hint || null,
  };
  if (error.cause) {
    result.cause = {
      name: error.cause.name || null,
      message: error.cause.message || String(error.cause),
      code: error.cause.code || null,
    };
  }
  return result;
}

function validateAdminConfiguration() {
  const url = normalizeProjectUrl(required("SUPABASE_URL"));
  const secret = required("SUPABASE_SECRET_KEY");
  const publishable = String(process.env.SUPABASE_PUBLISHABLE_KEY || "").trim();

  if (secret === publishable || secret.startsWith("sb_publishable_")) {
    throw new Error("SUPABASE_SECRET_KEY contains the publishable key. Use an sb_secret_ key.");
  }

  console.log(JSON.stringify({
    step: "configuration",
    ok: true,
    supabaseUrl: url,
    secretKeyType: secret.startsWith("sb_secret_") ? "secret" : secret.startsWith("eyJ") ? "legacy-service-role" : "unknown",
    useExistingAuthUser: asBoolean(process.env.USE_EXISTING_AUTH_USER),
  }, null, 2));
}

async function listAllUsers(supabase) {
  const users = [];
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw Object.assign(new Error(`List Supabase users failed: ${error.message || "Unknown Auth error"}`), safeError(error));
    const batch = Array.isArray(data?.users) ? data.users : [];
    users.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }
  return users;
}

async function ensureLocation(supabase) {
  const payload = {
    code: String(process.env.INITIAL_LOCATION_CODE || "SS-OGBA").trim().toUpperCase(),
    name: String(process.env.INITIAL_LOCATION_NAME || "Sambethel Superstore Ogba").trim(),
    type: String(process.env.INITIAL_LOCATION_TYPE || "Superstore").trim(),
    address: String(process.env.INITIAL_LOCATION_ADDRESS || "7 Thomas Salako Street, Ogba, Lagos").trim(),
    region: String(process.env.INITIAL_LOCATION_REGION || "Lagos").trim(),
    is_active: true,
  };
  const { data, error } = await supabase.from("locations").upsert(payload, { onConflict: "code" }).select("id,code,name").single();
  throwIfSupabaseError(error, "Create initial location");
  return data;
}

async function chooseAuthUser(supabase) {
  const configuredEmail = String(process.env.INITIAL_ADMIN_EMAIL || "").trim().toLowerCase();
  const configuredId = String(process.env.INITIAL_ADMIN_AUTH_USER_ID || "").trim();
  const useExisting = asBoolean(process.env.USE_EXISTING_AUTH_USER);
  let users = await listAllUsers(supabase);

  console.log(JSON.stringify({
    step: "auth-users",
    count: users.length,
    users: users.map((u) => ({ id: u.id, email: maskEmail(u.email), confirmed: Boolean(u.email_confirmed_at) })),
  }, null, 2));

  if (configuredId) {
    const byId = users.find((u) => u.id === configuredId);
    if (!byId) throw new Error(`INITIAL_ADMIN_AUTH_USER_ID does not match an existing Auth user: ${configuredId}`);
    return byId;
  }

  if (configuredEmail) {
    const byEmail = users.find((u) => String(u.email || "").toLowerCase() === configuredEmail);
    if (byEmail) return byEmail;
  }

  if (useExisting) {
    if (users.length !== 1) {
      throw new Error(`USE_EXISTING_AUTH_USER=true requires exactly one existing Auth user, but ${users.length} were found. Set INITIAL_ADMIN_AUTH_USER_ID instead.`);
    }
    console.warn(`[bootstrap] Using the only existing Auth user (${maskEmail(users[0].email)}) as the initial administrator.`);
    return users[0];
  }

  const email = required("INITIAL_ADMIN_EMAIL").toLowerCase();
  const password = required("INITIAL_ADMIN_PASSWORD");
  if (password.length < 8) throw new Error("INITIAL_ADMIN_PASSWORD must contain at least 8 characters.");

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      first_name: String(process.env.INITIAL_ADMIN_FIRST_NAME || "System").trim(),
      last_name: String(process.env.INITIAL_ADMIN_LAST_NAME || "Administrator").trim(),
    },
  });
  if (!error && data?.user) return data.user;

  users = await listAllUsers(supabase);
  const created = users.find((u) => String(u.email || "").toLowerCase() === email);
  if (created) return created;

  const diagnostic = safeError(error);
  const wrapped = new Error(`Create initial administrator login failed: ${diagnostic?.message || "Unknown Auth error"}`);
  wrapped.authDiagnostic = diagnostic;
  throw wrapped;
}

async function ensureAppUser(supabase, authUser) {
  const authEmail = String(authUser.email || "").trim().toLowerCase();
  if (!authEmail) throw new Error("The selected Auth user has no email address.");

  const payload = {
    auth_user_id: authUser.id,
    username: String(process.env.INITIAL_ADMIN_USERNAME || "admin").trim().toLowerCase(),
    first_name: String(process.env.INITIAL_ADMIN_FIRST_NAME || authUser.user_metadata?.first_name || "System").trim(),
    last_name: String(process.env.INITIAL_ADMIN_LAST_NAME || authUser.user_metadata?.last_name || "Administrator").trim(),
    email: authEmail,
    role: "director",
    is_active: true,
    has_all_location_access: true,
  };

  const { data, error } = await supabase.from("app_users").upsert(payload, { onConflict: "auth_user_id" }).select("id,username,email,role").single();
  throwIfSupabaseError(error, "Create administrator profile");
  return data;
}

async function main() {
  validateAdminConfiguration();
  const supabase = getSupabaseAdmin();
  const location = await ensureLocation(supabase);
  const authUser = await chooseAuthUser(supabase);
  const appUser = await ensureAppUser(supabase, authUser);

  const { error } = await supabase.from("user_location_access").upsert(
    { user_id: appUser.id, location_id: location.id },
    { onConflict: "user_id,location_id" },
  );
  throwIfSupabaseError(error, "Assign administrator to initial location");

  console.log(JSON.stringify({
    ok: true,
    message: "Fresh Supabase database bootstrapped successfully.",
    location,
    administrator: appUser,
    authUserId: authUser.id,
  }, null, 2));
}

main().catch((error) => {
  console.error("\nBOOTSTRAP FAILED");
  console.error(error.message || String(error));
  if (error.authDiagnostic) console.error(JSON.stringify(error.authDiagnostic, null, 2));
  console.error("\nFor an existing Auth user, set USE_EXISTING_AUTH_USER=true or INITIAL_ADMIN_AUTH_USER_ID=<uuid> and rerun.");
  process.exitCode = 1;
});
