"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const {
  apiError, text, nonNegative, requireUuid, paginate, paginationPayload,
  mapLocation, mapUser, locationScope, fetchLocationsByIds, fetchUsersByIds,
  num, compactUuid,
} = require("../utils/supabaseData");

const STATUSES = ["posted", "voided"];
const PAYMENT_METHODS = ["cash", "bank_transfer", "card", "credit", "other"];

function mapExpense(row, locations = new Map(), users = new Map()) {
  return {
    _id: row.id, id: row.id, expenseNumber: row.expense_number,
    location: mapLocation(locations.get(row.location_id)) || row.location_id,
    expenseDate: row.expense_date, category: row.category, description: row.description,
    vendor: row.vendor || "", amount: num(row.amount), taxAmount: num(row.tax_amount),
    totalAmount: num(row.total_amount), paymentMethod: row.payment_method,
    paymentReference: row.payment_reference || "", receiptNumber: row.receipt_number || "",
    notes: row.notes || "", status: row.status,
    createdBy: mapUser(users.get(row.created_by)) || row.created_by,
    updatedBy: mapUser(users.get(row.updated_by)) || row.updated_by,
    voidedBy: mapUser(users.get(row.voided_by)) || row.voided_by,
    editHistory: Array.isArray(row.edit_history) ? row.edit_history : [],
    voidedAt: row.voided_at || null, voidReason: row.void_reason || "",
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function context(rows) {
  const [locations, users] = await Promise.all([
    fetchLocationsByIds(rows.map((row) => row.location_id)),
    fetchUsersByIds(rows.flatMap((row) => [row.created_by, row.updated_by, row.voided_by])),
  ]);
  return { locations, users };
}

async function getExpenseMeta(req, res, next) {
  try {
    const scope = await locationScope(req.user);
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("expenses").select("category").eq("status", "posted").limit(10000);
    throwIfSupabaseError(error, "Load expense metadata");
    const categories = [...new Set((data || []).map((row) => row.category).filter(Boolean))].sort();
    return res.json({ success: true, data: {
      user: req.user, locations: scope.locations, categories,
      statuses: STATUSES, paymentMethods: PAYMENT_METHODS,
    } });
  } catch (error) { next(error); }
}

function applyFilters(query, req, locationIds) {
  query = query.in("location_id", locationIds);
  const status = String(req.query.status || "").trim();
  if (status) {
    if (!STATUSES.includes(status)) throw apiError("Invalid expense status.");
    query = query.eq("status", status);
  }
  const category = String(req.query.category || "").trim();
  if (category) query = query.eq("category", category);
  if (req.query.dateFrom) query = query.gte("expense_date", `${req.query.dateFrom}T00:00:00+01:00`);
  if (req.query.dateTo) query = query.lte("expense_date", `${req.query.dateTo}T23:59:59.999+01:00`);
  const q = String(req.query.q || "").trim().replaceAll(",", " ");
  if (q) query = query.or(`expense_number.ilike.%${q}%,description.ilike.%${q}%,category.ilike.%${q}%,vendor.ilike.%${q}%,payment_reference.ilike.%${q}%,receipt_number.ilike.%${q}%`);
  return query;
}

async function listExpenses(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 200);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = applyFilters(supabase.from("expenses").select("*", { count: "exact" }), req, scope.locationIds);
    const { data: rows, error, count } = await query.order("expense_date", { ascending: false }).order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load expenses");
    const ctx = await context(rows || []);
    const expenses = (rows || []).map((row) => mapExpense(row, ctx.locations, ctx.users));

    let allQuery = applyFilters(supabase.from("expenses").select("status,total_amount,category"), req, scope.locationIds);
    const { data: allRows, error: summaryError } = await allQuery;
    throwIfSupabaseError(summaryError, "Load expense summary");
    const categoryTotals = new Map();
    const summary = (allRows || []).reduce((out, row) => {
      out.totalRecords += 1;
      if (row.status === "posted") {
        out.postedTotal += num(row.total_amount); out.postedCount += 1;
        categoryTotals.set(row.category, (categoryTotals.get(row.category) || 0) + num(row.total_amount));
      } else if (row.status === "voided") out.voidedCount += 1;
      return out;
    }, { totalRecords: 0, postedTotal: 0, postedCount: 0, voidedCount: 0, topCategory: null });
    const top = [...categoryTotals.entries()].sort((a,b) => b[1]-a[1])[0];
    summary.topCategory = top ? { _id: top[0], category: top[0], total: top[1] } : null;
    const categories = [...categoryTotals.entries()].sort((a,b) => b[1]-a[1]).slice(0,10).map(([category,total]) => ({ _id: category, category, total }));
    return res.json({ success: true, data: { expenses, locations: scope.locations, categories, summary, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

function expensePayload(body, current = {}) {
  const amount = nonNegative(body.amount ?? current.amount ?? 0, "Expense amount");
  const taxAmount = nonNegative(body.taxAmount ?? current.tax_amount ?? 0, "Tax amount");
  const paymentMethod = String(body.paymentMethod ?? current.payment_method ?? "cash");
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw apiError("Invalid payment method.");
  return {
    expense_date: body.expenseDate || current.expense_date || new Date().toISOString(),
    category: text(body.category ?? current.category, 100, true, "Expense category"),
    description: text(body.description ?? current.description, 500, true, "Description"),
    vendor: text(body.vendor ?? current.vendor, 150), amount, tax_amount: taxAmount,
    total_amount: amount + taxAmount, payment_method: paymentMethod,
    payment_reference: text(body.paymentReference ?? current.payment_reference, 150),
    receipt_number: text(body.receiptNumber ?? current.receipt_number, 150),
    notes: text(body.notes ?? current.notes, 1000),
  };
}

async function createExpense(req, res, next) {
  try {
    const locationId = requireUuid(req.body.location || req.body.locationId, "Location ID");
    await locationScope(req.user, locationId);
    const actor = req.user.id || req.user._id;
    const payload = { ...expensePayload(req.body), expense_number: compactUuid("EXP"), location_id: locationId, status: "posted", created_by: actor, updated_by: actor };
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("expenses").insert(payload).select("*").single();
    throwIfSupabaseError(error, "Create expense");
    const ctx = await context([data]);
    return res.status(201).json({ success: true, message: "Expense recorded successfully.", data: { expense: mapExpense(data, ctx.locations, ctx.users) } });
  } catch (error) { next(error); }
}

async function getExpense(req, res, next) {
  try {
    const id = requireUuid(req.params.expenseId, "Expense ID");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("expenses").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load expense");
    if (!data) throw apiError("Expense not found.", 404);
    await locationScope(req.user, data.location_id);
    const ctx = await context([data]);
    return res.json({ success: true, data: { expense: mapExpense(data, ctx.locations, ctx.users) } });
  } catch (error) { next(error); }
}

async function updateExpense(req, res, next) {
  try {
    const id = requireUuid(req.params.expenseId, "Expense ID");
    const reason = text(req.body.reason, 500, true, "Edit reason");
    if (reason.length < 3) throw apiError("A clear edit reason is required.");
    const supabase = getSupabaseAdmin();
    const { data: current, error } = await supabase.from("expenses").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load expense");
    if (!current) throw apiError("Expense not found.", 404);
    if (current.status !== "posted") throw apiError("Voided expenses cannot be edited.", 409);
    let locationId = current.location_id;
    if (req.body.location || req.body.locationId) locationId = requireUuid(req.body.location || req.body.locationId, "Location ID");
    await locationScope(req.user, locationId);
    const nextPayload = expensePayload(req.body, current);
    const history = Array.isArray(current.edit_history) ? current.edit_history : [];
    history.push({ editedBy: req.user.id || req.user._id, editedAt: new Date().toISOString(), reason, previousAmount: num(current.total_amount), newAmount: nextPayload.total_amount });
    const { data, error: updateError } = await supabase.from("expenses").update({ ...nextPayload, location_id: locationId, edit_history: history, updated_by: req.user.id || req.user._id }).eq("id", id).select("*").single();
    throwIfSupabaseError(updateError, "Update expense");
    const ctx = await context([data]);
    return res.json({ success: true, message: "Expense updated and audit history recorded.", data: { expense: mapExpense(data, ctx.locations, ctx.users) } });
  } catch (error) { next(error); }
}

async function voidExpense(req, res, next) {
  try {
    const id = requireUuid(req.params.expenseId, "Expense ID");
    const reason = text(req.body.reason || req.body.voidReason, 500, true, "Void reason");
    if (reason.length < 3) throw apiError("A clear void reason is required.");
    const supabase = getSupabaseAdmin();
    const { data: current, error } = await supabase.from("expenses").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load expense");
    if (!current) throw apiError("Expense not found.", 404);
    if (current.status === "voided") throw apiError("This expense has already been voided.", 409);
    await locationScope(req.user, current.location_id);
    const { data, error: updateError } = await supabase.from("expenses").update({ status: "voided", void_reason: reason, voided_at: new Date().toISOString(), voided_by: req.user.id || req.user._id, updated_by: req.user.id || req.user._id }).eq("id", id).select("*").single();
    throwIfSupabaseError(updateError, "Void expense");
    const ctx = await context([data]);
    return res.json({ success: true, message: "Expense voided. The original record remains in the audit trail.", data: { expense: mapExpense(data, ctx.locations, ctx.users) } });
  } catch (error) { next(error); }
}

module.exports = { getExpenseMeta, listExpenses, createExpense, getExpense, updateExpense, voidExpense };
