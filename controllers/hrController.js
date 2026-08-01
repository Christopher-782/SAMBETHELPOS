"use strict";

const crypto = require("node:crypto");
const {
  getSupabaseAdmin, throwIfSupabaseError,
} = require("../config/supabase");
const {
  apiError, text, nonNegative, requireUuid, paginate, paginationPayload,
  mapLocation, mapUser, fetchLocationsByIds, fetchUsersByIds, num,
} = require("../utils/supabaseData");
const { assignedLocationIds, isDirector, assertLocationAccess } = require("../middleware/authorization");

const EMPLOYMENT_TYPES = ["permanent", "contract", "temporary", "casual", "intern"];
const EMPLOYMENT_STATUSES = ["active", "on_leave", "suspended", "terminated"];
const GENDERS = ["male", "female", "other", "prefer_not_to_say"];

function scopedLocationIds(req) {
  return isDirector(req.user) ? [] : assignedLocationIds(req.user);
}

function assertStaffLocation(req, locationId) {
  if (!isDirector(req.user)) assertLocationAccess(req.user, locationId, "staff location");
}

function maybeUuid(value, label) {
  const raw = String(value || "").trim();
  return raw ? requireUuid(raw, label) : null;
}
function maybeDate(value, label) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+01:00` : raw);
  if (Number.isNaN(date.getTime())) throw apiError(`${label} is invalid.`);
  return raw.slice(0, 10);
}
const PASSPORT_BUCKET = process.env.SUPABASE_STAFF_PASSPORT_BUCKET || "staff-passports";

function passportExtension(mimeType) {
  return ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[mimeType] || "bin";
}

async function uploadPassport(file, staffId) {
  if (!file) return null;
  const supabase = getSupabaseAdmin();
  const objectPath = `${staffId}/${Date.now()}-${crypto.randomBytes(10).toString("hex")}.${passportExtension(file.mimetype)}`;
  const { error } = await supabase.storage
    .from(PASSPORT_BUCKET)
    .upload(objectPath, file.buffer, { contentType: file.mimetype, cacheControl: "3600", upsert: false });
  throwIfSupabaseError(error, "Upload staff passport");
  return {
    bucket: PASSPORT_BUCKET,
    objectPath,
    originalName: file.originalname,
    mimeType: file.mimetype,
    size: file.size,
    uploadedAt: new Date().toISOString(),
  };
}

async function removePassport(passport) {
  const objectPath = passport?.objectPath;
  const bucket = passport?.bucket || PASSPORT_BUCKET;
  if (!objectPath) return;
  const { error } = await getSupabaseAdmin().storage.from(bucket).remove([objectPath]);
  if (error) console.warn("Passport cleanup warning:", error.message);
}

async function validateReferences(payload) {
  const supabase = getSupabaseAdmin();
  const checks = [];
  if (payload.location_id) checks.push(supabase.from("locations").select("id").eq("id", payload.location_id).eq("is_active", true).maybeSingle().then(({ data, error }) => { throwIfSupabaseError(error, "Validate staff location"); if (!data) throw apiError("The selected staff location is inactive or missing."); }));
  if (payload.user_account_id) checks.push(supabase.from("app_users").select("id").eq("id", payload.user_account_id).maybeSingle().then(({ data, error }) => { throwIfSupabaseError(error, "Validate linked user"); if (!data) throw apiError("The linked user account was not found."); }));
  if (payload.supervisor_id) checks.push(supabase.from("app_users").select("id").eq("id", payload.supervisor_id).eq("is_active", true).maybeSingle().then(({ data, error }) => { throwIfSupabaseError(error, "Validate supervisor"); if (!data) throw apiError("The selected supervisor is unavailable."); }));
  await Promise.all(checks);
}

function staffPayload(body, current = {}) {
  const employmentType = String(body.employmentType ?? current.employment_type ?? "permanent");
  const employmentStatus = String(body.employmentStatus ?? current.employment_status ?? "active");
  const gender = String(body.gender ?? current.gender ?? "prefer_not_to_say");
  if (!EMPLOYMENT_TYPES.includes(employmentType)) throw apiError("Invalid employment type.");
  if (!EMPLOYMENT_STATUSES.includes(employmentStatus)) throw apiError("Invalid employment status.");
  if (!GENDERS.includes(gender)) throw apiError("Invalid gender selection.");
  return {
    staff_number: text(body.staffNumber ?? current.staff_number, 50, true, "Staff number").toUpperCase(),
    user_account_id: body.userAccount === undefined ? current.user_account_id || null : maybeUuid(body.userAccount, "Linked user account"),
    first_name: text(body.firstName ?? current.first_name, 100, true, "First name"),
    middle_name: text(body.middleName ?? current.middle_name, 100),
    last_name: text(body.lastName ?? current.last_name, 100, true, "Last name"),
    gender,
    date_of_birth: body.dateOfBirth === undefined ? current.date_of_birth || null : maybeDate(body.dateOfBirth, "Date of birth"),
    phone: text(body.phone ?? current.phone, 50, true, "Phone"),
    email: text(body.email ?? current.email, 150).toLowerCase(),
    address: text(body.address ?? current.address, 500),
    department: text(body.department ?? current.department, 100, true, "Department"),
    job_title: text(body.jobTitle ?? current.job_title, 100, true, "Job title"),
    employment_type: employmentType, employment_status: employmentStatus,
    hire_date: body.hireDate === undefined ? current.hire_date || new Date().toISOString().slice(0,10) : maybeDate(body.hireDate, "Hire date") || new Date().toISOString().slice(0,10),
    termination_date: body.terminationDate === undefined ? current.termination_date || null : maybeDate(body.terminationDate, "Termination date"),
    location_id: body.location === undefined ? current.location_id : requireUuid(body.location, "Location"),
    supervisor_id: body.supervisor === undefined ? current.supervisor_id || null : maybeUuid(body.supervisor, "Supervisor"),
    monthly_salary: nonNegative(body.monthlySalary ?? current.monthly_salary ?? 0, "Monthly salary"),
    national_id_number: text(body.nationalIdNumber ?? current.national_id_number, 100),
    bank_name: text(body.bankName ?? current.bank_name, 100),
    bank_account_name: text(body.bankAccountName ?? current.bank_account_name, 150),
    bank_account_number: text(body.bankAccountNumber ?? current.bank_account_number, 50),
    next_of_kin_name: text(body.nextOfKinName ?? current.next_of_kin_name, 150),
    next_of_kin_relationship: text(body.nextOfKinRelationship ?? current.next_of_kin_relationship, 100),
    next_of_kin_phone: text(body.nextOfKinPhone ?? current.next_of_kin_phone, 50),
    notes: text(body.notes ?? current.notes, 2000),
  };
}

function mapStaff(row, maps = {}) {
  const passport = row.passport && typeof row.passport === "object" ? row.passport : null;
  return {
    _id: row.id, id: row.id, staffNumber: row.staff_number,
    userAccount: mapUser(maps.users?.get(row.user_account_id)) || row.user_account_id,
    firstName: row.first_name, middleName: row.middle_name || "", lastName: row.last_name,
    gender: row.gender, dateOfBirth: row.date_of_birth, phone: row.phone, email: row.email || "", address: row.address || "",
    department: row.department, jobTitle: row.job_title, employmentType: row.employment_type,
    employmentStatus: row.employment_status, hireDate: row.hire_date, terminationDate: row.termination_date,
    location: mapLocation(maps.locations?.get(row.location_id)) || row.location_id,
    supervisor: mapUser(maps.users?.get(row.supervisor_id)) || row.supervisor_id,
    monthlySalary: num(row.monthly_salary), nationalIdNumber: row.national_id_number || "",
    bankName: row.bank_name || "", bankAccountName: row.bank_account_name || "", bankAccountNumber: row.bank_account_number || "",
    nextOfKinName: row.next_of_kin_name || "", nextOfKinRelationship: row.next_of_kin_relationship || "", nextOfKinPhone: row.next_of_kin_phone || "",
    passport: passport ? { ...passport, objectPath: undefined } : null,
    hasPassport: Boolean(passport?.objectPath), passportUrl: passport?.objectPath ? `/hr-api/staff/${row.id}/passport?v=${Date.parse(passport.uploadedAt || row.updated_at || row.created_at) || Date.now()}` : null,
    notes: row.notes || "", isArchived: row.is_archived, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function hydrateRows(rows) {
  const [locations, users] = await Promise.all([
    fetchLocationsByIds(rows.map((row) => row.location_id)),
    fetchUsersByIds(rows.flatMap((row) => [row.user_account_id, row.supervisor_id, row.created_by, row.updated_by])),
  ]);
  return (rows || []).map((row) => mapStaff(row, { locations, users }));
}

async function getHrMeta(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const scope = scopedLocationIds(req);
    let locationQuery = supabase.from("locations").select("*").eq("is_active", true).order("name");
    let departmentQuery = supabase.from("staff").select("department").eq("is_archived", false).limit(10000);
    let accessQuery = null;
    if (scope.length) {
      locationQuery = locationQuery.in("id", scope);
      departmentQuery = departmentQuery.in("location_id", scope);
      accessQuery = supabase.from("user_location_access").select("user_id").in("location_id", scope);
    }
    let candidateUserIds = null;
    if (accessQuery) {
      const { data: access, error: accessError } = await accessQuery;
      throwIfSupabaseError(accessError, "Load HR location users");
      candidateUserIds = [...new Set((access || []).map((row) => row.user_id))];
    }
    let userQuery = supabase.from("app_users").select("*").eq("is_active", true).order("first_name").order("last_name");
    if (candidateUserIds) {
      userQuery = candidateUserIds.length
        ? userQuery.in("id", candidateUserIds).neq("role", "director")
        : userQuery.eq("id", "00000000-0000-0000-0000-000000000000");
    }
    const [{ data: locations, error: locError }, { data: users, error: userError }, { data: departments, error: depError }] = await Promise.all([locationQuery, userQuery, departmentQuery]);
    throwIfSupabaseError(locError, "Load HR locations");
    throwIfSupabaseError(userError, "Load HR users");
    throwIfSupabaseError(depError, "Load departments");
    return res.json({ success: true, data: {
      user: req.user, locations: (locations || []).map(mapLocation), users: (users || []).map(mapUser),
      departments: [...new Set((departments || []).map((row) => row.department).filter(Boolean))].sort(),
      employmentTypes: EMPLOYMENT_TYPES, employmentStatuses: EMPLOYMENT_STATUSES, genders: GENDERS,
    } });
  } catch (error) { next(error); }
}

async function listStaff(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 200);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("staff").select("*", { count: "exact" }).eq("is_archived", false);
    const scope = scopedLocationIds(req);
    if (scope.length) query = query.in("location_id", scope);
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q) query = query.or(`staff_number.ilike.%${q}%,first_name.ilike.%${q}%,middle_name.ilike.%${q}%,last_name.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%,department.ilike.%${q}%,job_title.ilike.%${q}%`);
    if (req.query.department) query = query.eq("department", String(req.query.department));
    if (req.query.status) {
      if (!EMPLOYMENT_STATUSES.includes(String(req.query.status))) throw apiError("Invalid employment status.");
      query = query.eq("employment_status", String(req.query.status));
    }
    if (req.query.locationId) {
      const requested = requireUuid(req.query.locationId, "Location ID");
      assertStaffLocation(req, requested);
      query = query.eq("location_id", requested);
    }
    const { data: rows, error, count } = await query.order("employment_status").order("first_name").order("last_name").range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load staff");
    const staff = await hydrateRows(rows || []);
    let summaryQuery = supabase.from("staff").select("employment_status,department").eq("is_archived", false);
    if (scope.length) summaryQuery = summaryQuery.in("location_id", scope);
    const { data: allRows, error: summaryError } = await summaryQuery;
    throwIfSupabaseError(summaryError, "Load staff summary");
    const statusMap = new Map(); const departments = new Set();
    const summary = (allRows || []).reduce((out, row) => { out.totalStaff += 1; if (row.employment_status === "active") out.activeStaff += 1; if (row.employment_status === "on_leave") out.onLeaveStaff += 1; departments.add(row.department); const item=statusMap.get(row.employment_status)||{_id:row.employment_status,count:0};item.count++;statusMap.set(row.employment_status,item);return out; }, { totalStaff:0,activeStaff:0,onLeaveStaff:0,departments:0,statuses:[] });
    summary.departments = departments.size; summary.statuses = [...statusMap.values()];
    return res.json({ success: true, data: { staff, summary, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

async function getStaff(req, res, next) {
  try {
    const id = requireUuid(req.params.staffId, "Staff ID"); const supabase=getSupabaseAdmin();
    const {data,error}=await supabase.from("staff").select("*").eq("id",id).eq("is_archived",false).maybeSingle();throwIfSupabaseError(error,"Load staff record");if(!data)throw apiError("Staff record not found.",404);
    assertStaffLocation(req, data.location_id);
    return res.json({success:true,data:{staff:(await hydrateRows([data]))[0]}});
  } catch (error) { next(error); }
}

async function createStaff(req, res, next) {
  let createdId = null;
  let uploadedPassport = null;
  try {
    const payload = staffPayload(req.body);
    assertStaffLocation(req, payload.location_id);
    await validateReferences(payload);
    const actor = req.user.id || req.user._id;
    const supabase = getSupabaseAdmin();
    const { data: created, error } = await supabase
      .from("staff")
      .insert({ ...payload, passport: null, created_by: actor, updated_by: actor })
      .select("*")
      .single();
    throwIfSupabaseError(error, "Create staff record");
    createdId = created.id;
    let row = created;
    if (req.file) {
      uploadedPassport = await uploadPassport(req.file, created.id);
      const { data: updated, error: updateError } = await supabase
        .from("staff")
        .update({ passport: uploadedPassport, updated_by: actor })
        .eq("id", created.id)
        .select("*")
        .single();
      throwIfSupabaseError(updateError, "Attach staff passport");
      row = updated;
    }
    return res.status(201).json({
      success: true,
      message: "Staff record created successfully.",
      data: { staff: (await hydrateRows([row]))[0] },
    });
  } catch (error) {
    if (uploadedPassport) await removePassport(uploadedPassport);
    if (createdId) await getSupabaseAdmin().from("staff").delete().eq("id", createdId);
    return next(error);
  }
}

async function updateStaff(req, res, next) {
  let uploadedPassport = null;
  try {
    const id = requireUuid(req.params.staffId, "Staff ID");
    const supabase = getSupabaseAdmin();
    const { data: current, error } = await supabase.from("staff").select("*").eq("id", id).eq("is_archived", false).maybeSingle();
    throwIfSupabaseError(error, "Load staff record");
    if (!current) throw apiError("Staff record not found.", 404);
    assertStaffLocation(req, current.location_id);
    const payload = staffPayload(req.body, current);
    assertStaffLocation(req, payload.location_id);
    await validateReferences(payload);
    if (req.file) uploadedPassport = await uploadPassport(req.file, id);
    const nextPassport = uploadedPassport || current.passport;
    const { data, error: updateError } = await supabase
      .from("staff")
      .update({ ...payload, passport: nextPassport, updated_by: req.user.id || req.user._id })
      .eq("id", id)
      .select("*")
      .single();
    throwIfSupabaseError(updateError, "Update staff record");
    if (uploadedPassport && current.passport) await removePassport(current.passport);
    return res.json({ success: true, message: "Staff record updated successfully.", data: { staff: (await hydrateRows([data]))[0] } });
  } catch (error) {
    if (uploadedPassport) await removePassport(uploadedPassport);
    return next(error);
  }
}

async function archiveStaff(req,res,next){try{const id=requireUuid(req.params.staffId,"Staff ID");const supabase=getSupabaseAdmin();const{data:current,error:loadError}=await supabase.from("staff").select("id,location_id").eq("id",id).eq("is_archived",false).maybeSingle();throwIfSupabaseError(loadError,"Load staff record");if(!current)throw apiError("Staff record not found.",404);assertStaffLocation(req,current.location_id);const{data,error}=await supabase.from("staff").update({is_archived:true,employment_status:"terminated",termination_date:new Date().toISOString().slice(0,10),updated_by:req.user.id||req.user._id}).eq("id",id).eq("is_archived",false).select("id").maybeSingle();throwIfSupabaseError(error,"Archive staff record");return res.json({success:true,message:"Staff record archived. Employment and audit history were preserved."});}catch(error){next(error);}}

async function servePassport(req, res, next) {
  try {
    const id = requireUuid(req.params.staffId, "Staff ID");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("staff").select("passport,is_archived,location_id").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load staff passport");
    if (!data || data.is_archived || !data.passport?.objectPath) throw apiError("Passport image not found.", 404);
    assertStaffLocation(req, data.location_id);
    const bucket = data.passport.bucket || PASSPORT_BUCKET;
    const { data: object, error: downloadError } = await supabase.storage.from(bucket).download(data.passport.objectPath);
    throwIfSupabaseError(downloadError, "Download staff passport");
    const buffer = Buffer.from(await object.arrayBuffer());
    res.setHeader("Content-Type", data.passport.mimeType || "image/jpeg");
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.send(buffer);
  } catch (error) {
    return next(error);
  }
}

module.exports={getHrMeta,listStaff,getStaff,createStaff,updateStaff,archiveStaff,servePassport};
