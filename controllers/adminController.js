"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { ROLE_VALUES, ROLES, normalizeRole } = require("../constants/roles");
const { requireStrongPassword } = require("../utils/passwordPolicy");
const { invalidateUserCache, clearUserCache } = require("../services/supabaseUserService");
const { assignedLocationIds, isDirector } = require("../middleware/authorization");
const {
  apiError, text, bool, requireUuid, paginate, paginationPayload,
  mapLocation, mapUser, fetchLocationsByIds,
} = require("../utils/supabaseData");

const LOCATION_TYPES = ["Superstore", "Bakery"];

function actorLocations(req) {
  return isDirector(req.user) ? [] : assignedLocationIds(req.user);
}

function actorRoles(req) {
  return isDirector(req.user)
    ? ROLE_VALUES
    : [ROLES.MANAGER, ROLES.SUPERVISOR, ROLES.CASHIER];
}

async function userLocationIds(userId) {
  const { data, error } = await getSupabaseAdmin()
    .from("user_location_access")
    .select("location_id")
    .eq("user_id", userId);
  throwIfSupabaseError(error, "Load user locations");
  return (data || []).map((row) => row.location_id);
}

async function assertTargetManageable(req, row) {
  if (isDirector(req.user)) return;
  if (normalizeRole(row.role) === ROLES.DIRECTOR) throw apiError("Managers cannot manage Director accounts.", 403);
  const permitted = new Set(actorLocations(req));
  const targetLocations = await userLocationIds(row.id);
  if (!targetLocations.some((id) => permitted.has(id))) {
    throw apiError("This user does not belong to your assigned location.", 403);
  }
}

async function validateLocationIds(req, values) {
  const requested = [...new Set((Array.isArray(values) ? values : []).map((value) => requireUuid(value, "Location ID")))];
  const resolved = isDirector(req.user) ? requested : actorLocations(req);
  if (!isDirector(req.user) && resolved.length !== 1) throw apiError("Managers must be assigned to exactly one active location.", 403);
  if (!resolved.length) return [];
  const { data, error } = await getSupabaseAdmin()
    .from("locations")
    .select("id")
    .in("id", resolved)
    .eq("is_active", true);
  throwIfSupabaseError(error, "Validate locations");
  if ((data || []).length !== resolved.length) throw apiError("One or more selected locations are inactive or invalid.");
  return resolved;
}

async function saveUserLocations(req, userId, role, requested) {
  const supabase = getSupabaseAdmin();
  const normalizedRole = normalizeRole(role);
  const allAccess = normalizedRole === ROLES.DIRECTOR;
  if (!isDirector(req.user) && allAccess) throw apiError("Managers cannot grant Director access.", 403);
  const ids = allAccess ? [] : await validateLocationIds(req, requested);
  if (!allAccess && ids.length !== 1) throw apiError("Assign exactly one active location to this account.");
  const { error: deleteError } = await supabase.from("user_location_access").delete().eq("user_id", userId);
  throwIfSupabaseError(deleteError, "Reset user locations");
  if (ids.length) {
    const { error } = await supabase.from("user_location_access").insert(ids.map((location_id) => ({ user_id: userId, location_id })));
    throwIfSupabaseError(error, "Assign user location");
  }
  return allAccess;
}

async function hydrateUsers(rows) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const supabase = getSupabaseAdmin();
  const [{ data: accessRows, error }, { data: allLocations, error: allError }] = await Promise.all([
    supabase.from("user_location_access").select("user_id,location_id").in("user_id", ids),
    rows.some((row) => normalizeRole(row.role) === ROLES.DIRECTOR)
      ? supabase.from("locations").select("*").eq("is_active", true).order("name")
      : Promise.resolve({ data: [], error: null }),
  ]);
  throwIfSupabaseError(error, "Load user location assignments");
  throwIfSupabaseError(allError, "Load all locations");
  const locationMap = await fetchLocationsByIds((accessRows || []).map((row) => row.location_id));
  const byUser = new Map();
  for (const access of accessRows || []) {
    if (!byUser.has(access.user_id)) byUser.set(access.user_id, []);
    const location = locationMap.get(access.location_id);
    if (location) byUser.get(access.user_id).push(mapLocation(location));
  }
  return rows.map((row) => ({
    ...mapUser({ ...row, role: normalizeRole(row.role) }),
    locationAccess: normalizeRole(row.role) === ROLES.DIRECTOR
      ? (allLocations || []).map(mapLocation)
      : (byUser.get(row.id) || []),
  }));
}

async function scopedUserIds(req) {
  if (isDirector(req.user)) return null;
  const ids = actorLocations(req);
  if (!ids.length) return [];
  const { data, error } = await getSupabaseAdmin()
    .from("user_location_access")
    .select("user_id")
    .in("location_id", ids);
  throwIfSupabaseError(error, "Load location users");
  return [...new Set((data || []).map((row) => row.user_id))];
}

function applyUserFilters(query, req) {
  const q = String(req.query.q || "").trim().replaceAll(",", " ");
  if (q) query = query.or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%,username.ilike.%${q}%,email.ilike.%${q}%`);
  const role = normalizeRole(req.query.role);
  if (role) {
    if (!ROLE_VALUES.includes(role)) throw apiError("Invalid user role.");
    query = query.eq("role", role);
  }
  const active = String(req.query.active || "").trim();
  if (["true", "false"].includes(active)) query = query.eq("is_active", active === "true");
  return query;
}

async function getAdminMeta(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const locationIds = actorLocations(req);
    let locationsQuery = supabase.from("locations").select("*").eq("is_active", true).order("name");
    if (locationIds.length) locationsQuery = locationsQuery.in("id", locationIds);
    const candidateIds = await scopedUserIds(req);
    let usersQuery = supabase.from("app_users").select("*").eq("is_active", true).order("first_name").order("last_name");
    if (candidateIds) usersQuery = candidateIds.length ? usersQuery.in("id", candidateIds).neq("role", ROLES.DIRECTOR) : usersQuery.eq("id", "00000000-0000-0000-0000-000000000000");
    const [{ data: locations, error: locationError }, { data: users, error: userError }] = await Promise.all([locationsQuery, usersQuery]);
    throwIfSupabaseError(locationError, "Load administration locations");
    throwIfSupabaseError(userError, "Load administration users");
    return res.json({ success: true, data: {
      user: req.user,
      locations: (locations || []).map(mapLocation),
      users: (await hydrateUsers(users || [])).map((user) => ({ id:user.id,_id:user.id,firstName:user.firstName,lastName:user.lastName,username:user.username,email:user.email,role:user.role })),
      roles: actorRoles(req),
      locationTypes: isDirector(req.user) ? LOCATION_TYPES : [],
      canManageLocations: isDirector(req.user),
    } });
  } catch (error) { next(error); }
}

async function listUsers(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 200);
    const candidateIds = await scopedUserIds(req);
    if (candidateIds && !candidateIds.length) return res.json({ success:true, data:{ users:[], summary:{totalUsers:0,activeUsers:0,inactiveUsers:0,roles:[]}, pagination:paginationPayload(paging,0) } });
    const supabase = getSupabaseAdmin();
    let query = applyUserFilters(supabase.from("app_users").select("*", { count: "exact" }), req);
    if (candidateIds) query = query.in("id", candidateIds).neq("role", ROLES.DIRECTOR);
    if (req.query.locationId) {
      const requested = requireUuid(req.query.locationId, "Location ID");
      if (!isDirector(req.user) && !actorLocations(req).includes(requested)) throw apiError("You cannot view users from another location.", 403);
      const { data: access, error } = await supabase.from("user_location_access").select("user_id").eq("location_id", requested);
      throwIfSupabaseError(error, "Filter users by location");
      const ids = (access || []).map((row) => row.user_id);
      if (!ids.length) return res.json({ success:true, data:{ users:[], summary:{totalUsers:0,activeUsers:0,inactiveUsers:0,roles:[]}, pagination:paginationPayload(paging,0) } });
      query = query.in("id", ids);
    }
    const { data: rows, error, count } = await query.order("is_active", { ascending:false }).order("role").order("first_name").range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load users");
    const users = await hydrateUsers(rows || []);
    const roleMap = new Map();
    const summary = users.reduce((out, user) => {
      out.totalUsers += 1;
      user.isActive ? out.activeUsers += 1 : out.inactiveUsers += 1;
      const item = roleMap.get(user.role) || { _id:user.role, role:user.role, total:0, active:0 };
      item.total += 1; if (user.isActive) item.active += 1; roleMap.set(user.role, item); return out;
    }, { totalUsers:0, activeUsers:0, inactiveUsers:0, roles:[] });
    summary.roles = [...roleMap.values()];
    return res.json({ success:true, data:{ users, summary, pagination:paginationPayload(paging,count || 0) } });
  } catch (error) { next(error); }
}

async function getUser(req, res, next) {
  try {
    const id = requireUuid(req.params.userId, "User ID");
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("app_users").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load user");
    if (!row) throw apiError("User not found.", 404);
    await assertTargetManageable(req, row);
    const [user] = await hydrateUsers([row]);
    const { data: staff, error: staffError } = await supabase.from("staff").select("staff_number,department,job_title,employment_status").eq("user_account_id", id).eq("is_archived", false).maybeSingle();
    throwIfSupabaseError(staffError, "Load linked staff profile");
    return res.json({ success:true, data:{ user, staffProfile:staff ? {staffNumber:staff.staff_number,department:staff.department,jobTitle:staff.job_title,employmentStatus:staff.employment_status} : null } });
  } catch (error) { next(error); }
}

async function ensureLastDirector(row, nextRole, nextActive) {
  if (normalizeRole(row.role) !== ROLES.DIRECTOR || (normalizeRole(nextRole) === ROLES.DIRECTOR && nextActive)) return;
  const { count, error } = await getSupabaseAdmin().from("app_users").select("id", { count:"exact", head:true }).eq("role", ROLES.DIRECTOR).eq("is_active", true);
  throwIfSupabaseError(error, "Check Director safety");
  if ((count || 0) <= 1) throw apiError("The last active Director cannot be deactivated or assigned another role.", 409);
}

async function createUser(req, res, next) {
  let authUserId = null;
  try {
    const role = normalizeRole(req.body.role || ROLES.CASHIER);
    if (!actorRoles(req).includes(role)) throw apiError("The selected role is not available to your account.", 403);
    const password = requireStrongPassword(req.body.password);
    const email = text(req.body.email,150,true,"Email").toLowerCase();
    const username = text(req.body.username,80,true,"Username").toLowerCase();
    const firstName = text(req.body.firstName,100,true,"First name");
    const lastName = text(req.body.lastName,100,true,"Last name");
    const supabase = getSupabaseAdmin();
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({ email,password,email_confirm:true,user_metadata:{first_name:firstName,last_name:lastName,username} });
    throwIfSupabaseError(authError, "Create Supabase Auth user");
    authUserId = authData.user.id;
    const allAccess = role === ROLES.DIRECTOR;
    const { data: profile, error } = await supabase.from("app_users").insert({
      auth_user_id:authUserId, username, first_name:firstName, last_name:lastName, email, role,
      is_active:req.body.isActive !== false, has_all_location_access:allAccess,
    }).select("*").single();
    throwIfSupabaseError(error, "Create application user");
    await saveUserLocations(req, profile.id, role, req.body.locationAccess);
    clearUserCache();
    const [user] = await hydrateUsers([profile]);
    return res.status(201).json({ success:true, message:"User account created successfully.", data:{user} });
  } catch (error) {
    if (authUserId) { try { await getSupabaseAdmin().auth.admin.deleteUser(authUserId); } catch {} }
    next(error);
  }
}

async function updateUser(req, res, next) {
  try {
    const id = requireUuid(req.params.userId,"User ID");
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("app_users").select("*").eq("id",id).maybeSingle();
    throwIfSupabaseError(error,"Load user"); if(!row)throw apiError("User not found.",404);
    await assertTargetManageable(req,row);
    const role = req.body.role === undefined ? normalizeRole(row.role) : normalizeRole(req.body.role);
    if (!actorRoles(req).includes(role)) throw apiError("The selected role is not available to your account.",403);
    const active = req.body.isActive === undefined ? row.is_active : bool(req.body.isActive,row.is_active);
    await ensureLastDirector(row,role,active);
    const updates = {
      username:req.body.username===undefined?row.username:text(req.body.username,80,true,"Username").toLowerCase(),
      first_name:req.body.firstName===undefined?row.first_name:text(req.body.firstName,100,true,"First name"),
      last_name:req.body.lastName===undefined?row.last_name:text(req.body.lastName,100,true,"Last name"),
      email:req.body.email===undefined?row.email:text(req.body.email,150,true,"Email").toLowerCase(),
      role,is_active:active,has_all_location_access:role===ROLES.DIRECTOR,
    };
    if(row.auth_user_id&&updates.email!==row.email){const{error:authError}=await supabase.auth.admin.updateUserById(row.auth_user_id,{email:updates.email,email_confirm:true});throwIfSupabaseError(authError,"Update Auth email");}
    const requested=req.body.locationAccess===undefined?await userLocationIds(id):req.body.locationAccess;
    await saveUserLocations(req,id,role,requested);
    const {data,error:updateError}=await supabase.from("app_users").update(updates).eq("id",id).select("*").single();
    throwIfSupabaseError(updateError,"Update user");invalidateUserCache(id);
    const [user]=await hydrateUsers([data]);
    return res.json({success:true,message:"User account updated successfully.",data:{user}});
  } catch (error) { next(error); }
}

async function resetUserPassword(req,res,next){
  try{const id=requireUuid(req.params.userId,"User ID");const password=requireStrongPassword(req.body.password);const supabase=getSupabaseAdmin();const{data:row,error}=await supabase.from("app_users").select("*").eq("id",id).maybeSingle();throwIfSupabaseError(error,"Load user");if(!row?.auth_user_id)throw apiError("This user has no Auth account.",409);await assertTargetManageable(req,row);const{error:authError}=await supabase.auth.admin.updateUserById(row.auth_user_id,{password});throwIfSupabaseError(authError,"Reset user password");const changed=new Date().toISOString();const{error:updateError}=await supabase.from("app_users").update({password_changed_at:changed,session_version:(Number(row.session_version)||0)+1,must_change_password:false}).eq("id",id);throwIfSupabaseError(updateError,"Record password change");invalidateUserCache(id);return res.json({success:true,message:"The user's password has been reset and all previous sessions were invalidated."});}catch(error){next(error);}
}

async function setUserActive(req,res,next,active){
  try{const id=requireUuid(req.params.userId,"User ID");const supabase=getSupabaseAdmin();const{data:row,error}=await supabase.from("app_users").select("*").eq("id",id).maybeSingle();throwIfSupabaseError(error,"Load user");if(!row)throw apiError("User not found.",404);await assertTargetManageable(req,row);await ensureLastDirector(row,row.role,active);const{error:updateError}=await supabase.from("app_users").update({is_active:active,session_version:(Number(row.session_version)||0)+(active?0:1)}).eq("id",id);throwIfSupabaseError(updateError,active?"Activate user":"Deactivate user");if(row.auth_user_id){const{error:authError}=await supabase.auth.admin.updateUserById(row.auth_user_id,{ban_duration:active?"none":"876000h"});if(authError)console.warn("Auth ban warning:",authError.message);}invalidateUserCache(id);return res.json({success:true,message:active?"User account activated.":"User account deactivated and existing sessions invalidated."});}catch(error){next(error);}
}
function deactivateUser(req,res,next){return setUserActive(req,res,next,false);}function activateUser(req,res,next){return setUserActive(req,res,next,true);}

function applyLocationFilters(query,req){const q=String(req.query.q||"").trim().replaceAll(","," ");if(q)query=query.or(`name.ilike.%${q}%,code.ilike.%${q}%,address.ilike.%${q}%,region.ilike.%${q}%`);const type=String(req.query.type||"").trim();if(type){if(!LOCATION_TYPES.includes(type))throw apiError("Invalid location type.");query=query.eq("type",type);}const active=String(req.query.active||"").trim();if(["true","false"].includes(active))query=query.eq("is_active",active==="true");return query;}
async function listLocations(req,res,next){try{const paging=paginate(req.query,20,200);const supabase=getSupabaseAdmin();let query=applyLocationFilters(supabase.from("locations").select("*",{count:"exact"}),req);const{data:rows,error,count}=await query.order("is_active",{ascending:false}).order("name").range(paging.from,paging.to);throwIfSupabaseError(error,"Load locations");return res.json({success:true,data:{locations:(rows||[]).map(mapLocation),summary:{totalLocations:count||0},pagination:paginationPayload(paging,count||0)}});}catch(error){next(error);}}
async function getLocation(req,res,next){try{const id=requireUuid(req.params.locationId,"Location ID");const{data,error}=await getSupabaseAdmin().from("locations").select("*").eq("id",id).maybeSingle();throwIfSupabaseError(error,"Load location");if(!data)throw apiError("Location not found.",404);return res.json({success:true,data:{location:mapLocation(data)}});}catch(error){next(error);}}
function locationPayload(body,current={}){const type=String(body.type??current.type??"Superstore");if(!LOCATION_TYPES.includes(type))throw apiError("Invalid location type.");return{name:text(body.name??current.name,150,true,"Location name"),code:text(body.code??current.code,50,true,"Location code").toUpperCase().replace(/\s+/g,"-"),type,address:text(body.address??current.address,500,true,"Address"),region:text(body.region??current.region??"Lagos",100)||"Lagos",is_active:body.isActive===undefined?(current.is_active!==false):bool(body.isActive,true)};}
async function createLocation(req,res,next){try{const{data,error}=await getSupabaseAdmin().from("locations").insert(locationPayload(req.body)).select("*").single();throwIfSupabaseError(error,"Create location");clearUserCache();return res.status(201).json({success:true,message:"Location created successfully.",data:{location:mapLocation(data)}});}catch(error){next(error);}}
async function updateLocation(req,res,next){try{const id=requireUuid(req.params.locationId,"Location ID");const supabase=getSupabaseAdmin();const{data:current,error}=await supabase.from("locations").select("*").eq("id",id).maybeSingle();throwIfSupabaseError(error,"Load location");if(!current)throw apiError("Location not found.",404);const{data,error:updateError}=await supabase.from("locations").update(locationPayload(req.body,current)).eq("id",id).select("*").single();throwIfSupabaseError(updateError,"Update location");clearUserCache();return res.json({success:true,message:"Location updated successfully.",data:{location:mapLocation(data)}});}catch(error){next(error);}}
async function setLocationActive(req,res,next,active){try{const id=requireUuid(req.params.locationId,"Location ID");const supabase=getSupabaseAdmin();if(!active){const{count,error}=await supabase.from("locations").select("id",{count:"exact",head:true}).eq("is_active",true);throwIfSupabaseError(error,"Check active locations");if((count||0)<=1)throw apiError("The last active location cannot be deactivated.",409);}const{data,error}=await supabase.from("locations").update({is_active:active}).eq("id",id).select("id").maybeSingle();throwIfSupabaseError(error,active?"Activate location":"Deactivate location");if(!data)throw apiError("Location not found.",404);clearUserCache();return res.json({success:true,message:active?"Location activated.":"Location deactivated. Historical records were preserved."});}catch(error){next(error);}}
function deactivateLocation(req,res,next){return setLocationActive(req,res,next,false);}function activateLocation(req,res,next){return setLocationActive(req,res,next,true);}

module.exports={getAdminMeta,listUsers,getUser,createUser,updateUser,resetUserPassword,deactivateUser,activateUser,listLocations,getLocation,createLocation,updateLocation,deactivateLocation,activateLocation};
