"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { canManageInventory } = require("../middleware/inventoryAccess");
const { resolvePeriod } = require("../utils/period");
const {
  apiError, text, num, nonNegative, positive, requireUuid, paginate,
  paginationPayload, locationScope, mapLocation, mapUser, fetchLocationsByIds,
  fetchUsersByIds, fetchProductsByIds, fetchAllPages,
} = require("../utils/supabaseData");
const { userCanAccessLocation } = require("../utils/locationAccess");
const crypto = require("node:crypto");

const PAYMENT_METHODS = ["cash", "card", "transfer", "pos", "credit", "mixed"];
const SALE_STATUSES = ["completed", "voided", "refunded", "partially_refunded"];
const MANAGEMENT_ROLES = new Set(["director", "manager", "supervisor"]);

function canManageSales(user) { return MANAGEMENT_ROLES.has(user?.role); }
function canEditSale(user) { return MANAGEMENT_ROLES.has(user?.role); }
function canVoidSale(user) { return MANAGEMENT_ROLES.has(user?.role); }

function serialiseUser(user) {
  return {
    _id: user.id || user._id,
    id: user.id || user._id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
  };
}

function mapSale(row, maps = {}) {
  const locationRow = maps.locations?.get(row.location_id) || row.location || null;
  const addedByRow = maps.users?.get(row.added_by) || null;
  const voidedByRow = maps.users?.get(row.voided_by) || null;
  const lastEditedByRow = maps.users?.get(row.last_edited_by) || null;
  const location = locationRow && typeof locationRow === "object" ? mapLocation(locationRow) : row.location_id;
  const addedBy = addedByRow ? mapUser(addedByRow) : row.added_by || null;
  const voidedBy = voidedByRow ? mapUser(voidedByRow) : row.voided_by || null;
  const lastEditedBy = lastEditedByRow ? mapUser(lastEditedByRow) : row.last_edited_by || null;
  return {
    _id: row.id,
    id: row.id,
    saleNumber: row.sale_number,
    location,
    subtotal: num(row.subtotal),
    discountAmount: num(row.discount_amount),
    taxAmount: num(row.tax_amount),
    grandTotal: num(row.grand_total),
    paymentMethod: row.payment_method,
    amountPaid: num(row.amount_paid),
    changeDue: num(row.change_due),
    paymentReference: row.payment_reference || "",
    status: row.status,
    addedBy,
    customerName: row.customer_name || "",
    customerPhone: row.customer_phone || "",
    notes: row.notes || "",
    editHistory: Array.isArray(row.edit_history) ? row.edit_history : [],
    lastEditedAt: row.last_edited_at || null,
    lastEditedBy,
    voidReason: row.void_reason || "",
    voidedAt: row.voided_at || null,
    voidedBy,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadSale(saleId) {
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase
    .from("sales")
    .select("*")
    .eq("id", saleId)
    .maybeSingle();
  throwIfSupabaseError(error, "Load sale");
  if (!row) throw apiError("Sale not found.", 404);

  const { data: itemRows, error: itemError } = await supabase
    .from("sale_items")
    .select("*")
    .eq("sale_id", saleId)
    .order("created_at");
  throwIfSupabaseError(itemError, "Load sale items");

  const [locations, users, products] = await Promise.all([
    fetchLocationsByIds([row.location_id]),
    fetchUsersByIds([row.added_by, row.voided_by, row.last_edited_by]),
    fetchProductsByIds((itemRows || []).map((item) => item.product_id)),
  ]);
  const sale = mapSale(row, { locations, users });
  sale.items = (itemRows || []).map((item) => ({
    _id: item.id,
    product: products.get(item.product_id) || item.product_id,
    productName: item.product_name,
    sku: item.sku,
    category: item.category,
    brand: item.brand || "",
    unit: item.unit,
    quantity: num(item.quantity),
    unitPrice: num(item.unit_price),
    costPrice: num(item.cost_price),
    discountAmount: num(item.discount_amount),
    lineTotal: num(item.line_total),
  }));
  return sale;
}

async function createSale(req, res, next) {
  try {
    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body
        : null;

    if (!body) throw apiError("A valid JSON request body is required.", 400);

    const locationId = requireUuid(body.location || body.locationId, "Location ID");
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this selling location.", 403);
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) throw apiError("Add at least one product to the sale.");
    // The server/database always uses the product's current selling price.
    // Any permitted reduction must be represented as an explicit audited discount.
    const normalisedItems = items.map((item) => ({
      productId: requireUuid(item.product || item.productId, "Product ID"),
      quantity: positive(item.quantity, "Quantity"),
      discountAmount: nonNegative(item.discountAmount || 0, "Item discount"),
    }));
    const idempotencyKey = text(
      req.get("idempotency-key") || body.idempotencyKey || crypto.randomUUID(),
      120,
      true,
      "Idempotency key",
    );
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_create_sale_v2", {
      p_location_id: locationId,
      p_items: normalisedItems,
      p_order_discount: nonNegative(body.discountAmount || 0, "Sale discount"),
      p_tax_amount: nonNegative(body.taxAmount || 0, "Tax amount"),
      p_payment_method: text(body.paymentMethod, 30, true, "Payment method"),
      p_amount_paid: nonNegative(body.amountPaid || 0, "Amount paid"),
      p_payment_reference: text(body.paymentReference, 150),
      p_customer_name: text(body.customerName, 150),
      p_customer_phone: text(body.customerPhone, 50),
      p_notes: text(body.notes, 500),
      p_actor_id: req.user.id || req.user._id,
      p_idempotency_key: idempotencyKey,
    });
    throwIfSupabaseError(error, "Complete sale");
    const sale = await loadSale(data.id);
    const replay = data?.idempotentReplay === true;
    return res.status(replay ? 200 : 201).json({
      success: true,
      message: replay ? "The original completed sale was returned safely." : "Sale completed successfully.",
      data: { sale, idempotentReplay: replay },
    });
  } catch (error) { next(error); }
}

async function getSalesMeta(req, res, next) {
  try {
    const scope = await locationScope(req.user);
    const supabase = getSupabaseAdmin();
    const { data: cashierIds, error } = await supabase
      .from("sales")
      .select("added_by")
      .in("location_id", scope.locationIds)
      .not("added_by", "is", null)
      .limit(5000);
    throwIfSupabaseError(error, "Load sales cashiers");
    const users = await fetchUsersByIds((cashierIds || []).map((row) => row.added_by));
    return res.status(200).json({
      success: true,
      data: {
        user: serialiseUser(req.user),
        locations: scope.locations,
        cashiers: [...users.values()].filter((user) => user.isActive !== false),
        paymentMethods: PAYMENT_METHODS,
        statuses: SALE_STATUSES,
        permissions: { canManageSales: canManageSales(req.user), canEditSale: canEditSale(req.user), canVoidSale: canVoidSale(req.user) },
      },
    });
  } catch (error) { next(error); }
}

function applySaleFilters(builder, req, locationIds, period) {
  let query = builder.in("location_id", locationIds).gte("created_at", period.from).lt("created_at", period.toExclusive);
  const status = String(req.query.status || "").trim();
  const paymentMethod = String(req.query.paymentMethod || "").trim();
  const cashierId = String(req.query.cashierId || "").trim();
  const search = String(req.query.q || "").trim();
  if (status) query = query.eq("status", status);
  if (paymentMethod) query = query.eq("payment_method", paymentMethod);
  if (cashierId) query = query.eq("added_by", requireUuid(cashierId, "Cashier ID"));
  if (search) {
    const safe = search.replaceAll(",", " ");
    query = query.or(`sale_number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,payment_reference.ilike.%${safe}%`);
  }
  return query;
}

async function listSales(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 100);
    const scope = await locationScope(req.user, req.query.locationId);
    const period = resolvePeriod(req.query);
    const supabase = getSupabaseAdmin();

    let listQuery = supabase.from("sales").select("*", { count: "exact" });
    listQuery = applySaleFilters(listQuery, req, scope.locationIds, period)
      .order("created_at", { ascending: false })
      .range(paging.from, paging.to);
    const { data: rows, error, count } = await listQuery;
    throwIfSupabaseError(error, "Load sales history");

    const summaryRows = await fetchAllPages((from, to) => {
      let query = supabase.from("sales").select("grand_total,discount_amount,status,sale_items(discount_amount)");
      query = applySaleFilters(query, req, scope.locationIds, period).range(from, to);
      return query;
    }, 1000, 50000);

    const [locationMap, userMap] = await Promise.all([
      fetchLocationsByIds((rows || []).map((row) => row.location_id)),
      fetchUsersByIds((rows || []).flatMap((row) => [row.added_by, row.voided_by])),
    ]);
    const sales = (rows || []).map((row) => mapSale(row, { locations: locationMap, users: userMap }));
    const summary = summaryRows.reduce((result, row) => {
      result.totalTransactions += 1;
      if (row.status === "completed") {
        result.completedTransactions += 1;
        result.totalSales += num(row.grand_total);
        result.totalDiscount += num(row.discount_amount) + (row.sale_items || []).reduce((sum, item) => sum + num(item.discount_amount), 0);
      } else if (row.status === "voided") result.voidedTransactions += 1;
      return result;
    }, { totalTransactions: 0, completedTransactions: 0, voidedTransactions: 0, totalSales: 0, totalDiscount: 0 });

    return res.status(200).json({
      success: true,
      data: { sales, summary, period, selectedLocation: scope.selectedLocation, pagination: paginationPayload(paging, count || 0) },
    });
  } catch (error) { next(error); }
}

async function getSale(req, res, next) {
  try {
    const sale = await loadSale(requireUuid(req.params.saleId, "Sale ID"));
    const locationId = sale.location?._id || sale.location?.id || sale.location;
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this sale.", 403);
    return res.status(200).json({ success: true, data: { sale, permissions: { canManageSales: canManageSales(req.user), canEditSale: canEditSale(req.user) && sale.status === "completed", canVoidSale: canVoidSale(req.user) && sale.status === "completed" } } });
  } catch (error) { next(error); }
}

async function updateSale(req, res, next) {
  try {
    if (!canEditSale(req.user)) throw apiError("You do not have permission to edit sales.", 403);
    const id = requireUuid(req.params.saleId, "Sale ID");
    const sale = await loadSale(id);
    if (sale.status !== "completed") throw apiError("Only completed sales can be edited.", 409);
    const locationId = sale.location?._id || sale.location?.id || sale.location;
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this sale.", 403);
    const changes = {
      payment_method: text(req.body.paymentMethod ?? sale.paymentMethod, 30, true, "Payment method"),
      payment_reference: text(req.body.paymentReference ?? sale.paymentReference, 150),
      customer_name: text(req.body.customerName ?? sale.customerName, 150),
      customer_phone: text(req.body.customerPhone ?? sale.customerPhone, 50),
      notes: text(req.body.notes ?? sale.notes, 500),
      last_edited_at: new Date().toISOString(),
      last_edited_by: req.user.id || req.user._id,
    };
    if (!PAYMENT_METHODS.includes(changes.payment_method)) throw apiError("Invalid payment method.");
    const history = [...(sale.editHistory || []), {
      editedAt: new Date().toISOString(),
      editedBy: req.user.id || req.user._id,
      previous: { paymentMethod: sale.paymentMethod, paymentReference: sale.paymentReference, customerName: sale.customerName, customerPhone: sale.customerPhone, notes: sale.notes },
      current: { paymentMethod: changes.payment_method, paymentReference: changes.payment_reference, customerName: changes.customer_name, customerPhone: changes.customer_phone, notes: changes.notes },
    }];
    changes.edit_history = history;
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("sales").update(changes).eq("id", id).eq("status", "completed");
    throwIfSupabaseError(error, "Update sale");
    return res.status(200).json({ success: true, message: "Sale details updated.", data: { sale: await loadSale(id) } });
  } catch (error) { next(error); }
}

async function voidSale(req, res, next) {
  try {
    if (!canVoidSale(req.user)) throw apiError("You do not have permission to void sales.", 403);
    const id = requireUuid(req.params.saleId, "Sale ID");
    const sale = await loadSale(id);
    const locationId = sale.location?._id || sale.location?.id || sale.location;
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this sale.", 403);
    const reason = text(req.body.reason || req.body.voidReason, 500, true, "Void reason");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_void_sale", { p_sale_id: id, p_reason: reason, p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Void sale");
    return res.status(200).json({ success: true, message: "Sale voided and stock restored.", data: { sale: await loadSale(data.id) } });
  } catch (error) { next(error); }
}

module.exports = { createSale, getSalesMeta, listSales, getSale, updateSale, voidSale };
