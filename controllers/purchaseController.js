"use strict";

const crypto = require("node:crypto");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const {
  PRODUCT_UNITS, apiError, text, nonNegative, positive, requireUuid,
  paginate, paginationPayload, mapLocation, mapSupplier, mapProduct,
  locationScope, fetchLocationsByIds, fetchProductsByIds, num, compactUuid,
} = require("../utils/supabaseData");

const PAYMENT_METHODS = ["cash", "bank_transfer", "card", "credit"];
const INVOICE_STATUSES = ["draft", "posted", "voided"];

function serialiseUser(user) {
  return {
    _id: user.id || user._id, id: user.id || user._id,
    username: user.username, firstName: user.firstName, lastName: user.lastName,
    email: user.email, role: user.role,
  };
}

function supplierCode() { return compactUuid("SUP").slice(0, 30); }
function generatedSku(name) {
  const stem = String(name || "PRODUCT").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "PRODUCT";
  return `${stem}-${Date.now().toString(36).toUpperCase()}`.slice(0, 80);
}

function normaliseBarcodes(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[\n,;|]+/);
  return [...new Set(list.map((item) => String(item || "").trim().replace(/\.0$/, "")).filter(Boolean))].slice(0, 25);
}

function mapInvoiceItem(row, products = new Map()) {
  const product = products.get(row.product_id) || null;
  return {
    _id: row.id, id: row.id,
    product: product ? mapProduct(product) : row.product_id,
    productName: row.product_name, sku: row.sku,
    category: row.category || "Uncategorised", unit: row.unit || "piece",
    quantity: num(row.quantity), unitCost: num(row.unit_cost),
    lineDiscount: num(row.line_discount),
    allocatedInvoiceDiscount: num(row.allocated_invoice_discount),
    effectiveUnitCost: num(row.effective_unit_cost), lineTotal: num(row.line_total),
  };
}

function mapInvoice(row, context = {}) {
  const location = context.locations?.get(row.location_id) || row.location || null;
  const supplier = context.suppliers?.get(row.supplier_id) || row.supplier || null;
  const items = (context.items?.get(row.id) || row.purchase_invoice_items || []).map((item) => mapInvoiceItem(item, context.products));
  return {
    _id: row.id, id: row.id,
    invoiceNumber: row.invoice_number,
    supplier: supplier ? mapSupplier(supplier) : row.supplier_id,
    supplierName: row.supplier_name, supplierPhone: row.supplier_phone || "",
    supplierEmail: row.supplier_email || "", supplierContactPerson: row.supplier_contact_person || "",
    supplierAddress: row.supplier_address || "", supplierInvoiceNumber: row.supplier_invoice_number || "",
    location: location ? mapLocation(location) : row.location_id,
    purchaseDate: row.purchase_date, dueDate: row.due_date,
    subtotal: num(row.subtotal), discountAmount: num(row.discount_amount), taxAmount: num(row.tax_amount),
    totalAmount: num(row.total_amount), amountPaid: num(row.amount_paid),
    balance: Math.max(num(row.total_amount) - num(row.amount_paid), 0),
    paymentMethod: row.payment_method, paymentStatus: row.payment_status,
    paymentReference: row.payment_reference || "", status: row.status,
    notes: row.notes || "", items,
    postedAt: row.posted_at || null, voidedAt: row.voided_at || null,
    voidReason: row.void_reason || "", createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function loadInvoice(id) {
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase.from("purchase_invoices").select("*").eq("id", id).maybeSingle();
  throwIfSupabaseError(error, "Load purchase invoice");
  if (!row) throw apiError("Purchase invoice not found.", 404);
  const { data: itemRows, error: itemError } = await supabase.from("purchase_invoice_items").select("*").eq("invoice_id", id).order("created_at");
  throwIfSupabaseError(itemError, "Load purchase invoice items");
  const [locations, productRows, supplierRows] = await Promise.all([
    fetchLocationsByIds([row.location_id]),
    fetchProductsByIds((itemRows || []).map((item) => item.product_id)),
    row.supplier_id
      ? supabase.from("suppliers").select("*").eq("id", row.supplier_id).then(({ data, error }) => { throwIfSupabaseError(error, "Load supplier"); return data || []; })
      : Promise.resolve([]),
  ]);
  const items = new Map([[id, itemRows || []]]);
  const suppliers = new Map((supplierRows || []).map((item) => [item.id, item]));
  return mapInvoice(row, { locations, products: productRows, suppliers, items });
}

async function getPurchaseMeta(req, res, next) {
  try {
    const scope = await locationScope(req.user);
    const supabase = getSupabaseAdmin();
    const { data: categoryRows, error } = await supabase.from("products").select("category").eq("is_active", true).limit(10000);
    throwIfSupabaseError(error, "Load purchase metadata");
    const categories = [...new Set((categoryRows || []).map((row) => row.category).filter(Boolean))].sort();
    return res.json({ success: true, data: {
      user: serialiseUser(req.user), locations: scope.locations, categories,
      productUnits: PRODUCT_UNITS, paymentMethods: PAYMENT_METHODS,
      invoiceStatuses: INVOICE_STATUSES,
    } });
  } catch (error) { next(error); }
}

async function searchPurchaseProducts(req, res, next) {
  try {
    const locationId = requireUuid(req.query.locationId, "Location ID");
    const scope = await locationScope(req.user, locationId);
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q.length < 1) return res.json({ success: true, data: { products: [] } });
    const supabase = getSupabaseAdmin();
    const { data: barcodeRows, error: barcodeError } = await supabase.from("product_barcodes").select("product_id").ilike("barcode", `%${q}%`).limit(100);
    throwIfSupabaseError(barcodeError, "Search product barcodes");
    const barcodeIds = (barcodeRows || []).map((row) => row.product_id);
    let query = supabase.from("products").select("id,name,sku,category,brand,unit,cost_price,selling_price,image_url,product_barcodes(barcode,is_primary),stocks!inner(id,product_id,location_id,quantity_in_stock,reserved_quantity,available_quantity,average_cost,last_purchase_price,reorder_level,maximum_stock_level)")
      .eq("is_active", true).eq("stocks.location_id", scope.selectedLocation._id || scope.selectedLocation.id);
    const clauses = [`name.ilike.%${q}%`, `sku.ilike.%${q}%`];
    if (barcodeIds.length) clauses.push(`id.in.(${barcodeIds.join(",")})`);
    query = query.or(clauses.join(",")).order("name").limit(60);
    const { data, error } = await query;
    throwIfSupabaseError(error, "Search purchase products");
    const products = (data || []).map((row) => {
      const stock = row.stocks?.[0] || {};
      return {
        productId: row.id, _id: row.id, name: row.name, sku: row.sku,
        category: row.category, brand: row.brand || "", unit: row.unit,
        costPrice: num(row.cost_price), sellingPrice: num(row.selling_price),
        quantityInStock: num(stock.quantity_in_stock), availableQuantity: num(stock.available_quantity),
        averageCost: num(stock.average_cost, num(row.cost_price)), lastPurchasePrice: stock.last_purchase_price == null ? null : num(stock.last_purchase_price),
        barcodes: (row.product_barcodes || []).map((item) => item.barcode),
      };
    });
    return res.json({ success: true, data: { products } });
  } catch (error) { next(error); }
}

async function searchSuppliers(req, res, next) {
  try {
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("suppliers").select("*").eq("is_active", true);
    if (q) query = query.or(`name.ilike.%${q}%,supplier_code.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%,contact_person.ilike.%${q}%`);
    const { data, error } = await query.order("name").limit(limit);
    throwIfSupabaseError(error, "Search suppliers");
    return res.json({ success: true, data: { suppliers: (data || []).map(mapSupplier) } });
  } catch (error) { next(error); }
}

async function createSupplier(req, res, next) {
  try {
    const payload = {
      supplier_code: text(req.body.supplierCode, 30) || supplierCode(),
      name: text(req.body.name, 150, true, "Supplier name"),
      phone: text(req.body.phone, 50), email: text(req.body.email, 150).toLowerCase(),
      contact_person: text(req.body.contactPerson, 150), address: text(req.body.address, 500),
      tax_id: text(req.body.taxId, 100), notes: text(req.body.notes, 1000),
      created_by: req.user.id || req.user._id, updated_by: req.user.id || req.user._id,
    };
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("suppliers").insert(payload).select("*").single();
    throwIfSupabaseError(error, "Create supplier");
    return res.status(201).json({ success: true, message: "Supplier saved successfully.", data: { supplier: mapSupplier(data) } });
  } catch (error) { next(error); }
}

async function quickCreatePurchaseProduct(req, res, next) {
  try {
    const locationId = requireUuid(req.body.location || req.body.locationId, "Location ID");
    await locationScope(req.user, locationId);
    const name = text(req.body.name, 150, true, "Product name");
    const sku = (text(req.body.sku, 80) || generatedSku(name)).toUpperCase();
    const costPrice = nonNegative(req.body.costPrice, "Cost price");
    const sellingPrice = nonNegative(req.body.sellingPrice, "Selling price");
    if (sellingPrice < costPrice) throw apiError("Selling price cannot be below cost price.");
    const unit = (text(req.body.unit, 30) || "piece").toLowerCase();
    if (!PRODUCT_UNITS.includes(unit)) throw apiError("Invalid product unit.");
    const barcodes = normaliseBarcodes(req.body.barcodes || req.body.barcode);
    const actor = req.user.id || req.user._id;
    const supabase = getSupabaseAdmin();
    const { data: product, error } = await supabase.from("products").insert({
      name, sku, category: text(req.body.category, 100) || "Uncategorised",
      brand: text(req.body.brand, 100), description: text(req.body.description, 1000), unit,
      cost_price: costPrice, selling_price: sellingPrice, image_url: text(req.body.imageUrl, 1000) || null,
      created_by: actor, updated_by: actor,
    }).select("*").single();
    throwIfSupabaseError(error, "Create purchase product");
    try {
      if (barcodes.length) {
        const { error: barcodeError } = await supabase.from("product_barcodes").insert(barcodes.map((barcode, index) => ({ product_id: product.id, barcode, is_primary: index === 0 })));
        throwIfSupabaseError(barcodeError, "Save product barcodes");
      }
      const { data: stock, error: stockError } = await supabase.from("stocks").insert({
        product_id: product.id, location_id: locationId, quantity_in_stock: 0, reserved_quantity: 0,
        average_cost: costPrice, reorder_level: nonNegative(req.body.reorderLevel ?? 5, "Reorder level"),
        maximum_stock_level: req.body.maximumStockLevel === "" || req.body.maximumStockLevel == null ? null : nonNegative(req.body.maximumStockLevel, "Maximum stock level"),
        created_by: actor, updated_by: actor,
      }).select("*").single();
      throwIfSupabaseError(stockError, "Assign product to location");
      return res.status(201).json({ success: true, message: "Product created and added to the invoice.", data: { product: {
        productId: product.id, _id: product.id, name: product.name, sku: product.sku,
        category: product.category, brand: product.brand, unit: product.unit,
        costPrice, sellingPrice, averageCost: num(stock.average_cost), quantityInStock: 0,
        availableQuantity: 0, barcodes,
      } } });
    } catch (inner) {
      await supabase.from("products").delete().eq("id", product.id);
      throw inner;
    }
  } catch (error) { next(error); }
}

async function invoiceContext(rows) {
  const itemMap = new Map();
  if (!rows.length) return { locations: new Map(), suppliers: new Map(), items: itemMap, products: new Map() };
  const supabase = getSupabaseAdmin();
  const ids = rows.map((row) => row.id);
  const { data: itemRows, error: itemError } = await supabase.from("purchase_invoice_items").select("*").in("invoice_id", ids).order("created_at");
  throwIfSupabaseError(itemError, "Load invoice items");
  for (const item of itemRows || []) {
    if (!itemMap.has(item.invoice_id)) itemMap.set(item.invoice_id, []);
    itemMap.get(item.invoice_id).push(item);
  }
  const [locations, products, supplierRows] = await Promise.all([
    fetchLocationsByIds(rows.map((row) => row.location_id)),
    fetchProductsByIds((itemRows || []).map((row) => row.product_id)),
    supabase.from("suppliers").select("*").in("id", rows.map((row) => row.supplier_id).filter(Boolean)).then(({ data, error }) => { throwIfSupabaseError(error, "Load invoice suppliers"); return data || []; }),
  ]);
  return { locations, products, items: itemMap, suppliers: new Map(supplierRows.map((row) => [row.id, row])) };
}

function applyDateFilters(query, req) {
  if (req.query.dateFrom) query = query.gte("purchase_date", `${req.query.dateFrom}T00:00:00+01:00`);
  if (req.query.dateTo) query = query.lte("purchase_date", `${req.query.dateTo}T23:59:59.999+01:00`);
  return query;
}

async function listPurchaseInvoices(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 200);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("purchase_invoices").select("*", { count: "exact" }).in("location_id", scope.locationIds);
    const status = String(req.query.status || "all").toLowerCase();
    if (status !== "all") {
      if (!INVOICE_STATUSES.includes(status)) throw apiError("Invalid purchase invoice status.");
      query = query.eq("status", status);
    }
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q) query = query.or(`invoice_number.ilike.%${q}%,supplier_name.ilike.%${q}%,supplier_invoice_number.ilike.%${q}%,supplier_phone.ilike.%${q}%`);
    query = applyDateFilters(query, req);
    const { data: rows, error, count } = await query.order("purchase_date", { ascending: false }).order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load purchase invoices");
    const context = await invoiceContext(rows || []);
    const invoices = (rows || []).map((row) => mapInvoice(row, context));

    let summaryQuery = supabase.from("purchase_invoices").select("status,total_amount,amount_paid").in("location_id", scope.locationIds);
    summaryQuery = applyDateFilters(summaryQuery, req);
    const { data: summaryRows, error: summaryError } = await summaryQuery;
    throwIfSupabaseError(summaryError, "Load purchase summary");
    const summary = (summaryRows || []).reduce((result, row) => {
      result.totalInvoices += 1;
      if (row.status === "draft") result.draftCount += 1;
      if (row.status === "posted") {
        result.postedPurchases += num(row.total_amount);
        result.unpaidBalance += Math.max(num(row.total_amount) - num(row.amount_paid), 0);
      }
      return result;
    }, { postedPurchases: 0, unpaidBalance: 0, draftCount: 0, totalInvoices: 0 });
    return res.json({ success: true, data: { invoices, summary, selectedLocation: scope.selectedLocation, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

async function resolveHeaderAndItems(body, current = null) {
  const locationId = requireUuid(body.location || body.locationId || current?.location_id, "Location ID");
  const itemsInput = Array.isArray(body.items) ? body.items : [];
  if (!itemsInput.length) throw apiError("Add at least one product to the invoice.");
  const productIds = itemsInput.map((item) => requireUuid(item.product || item.productId, "Product ID"));
  const products = await fetchProductsByIds(productIds);
  if (products.size !== new Set(productIds).size) throw apiError("One or more purchase products no longer exist.");
  const supabase = getSupabaseAdmin();
  const { data: stockRows, error: stockError } = await supabase.from("stocks").select("product_id").eq("location_id", locationId).in("product_id", productIds);
  throwIfSupabaseError(stockError, "Validate purchase product locations");
  const assigned = new Set((stockRows || []).map((row) => row.product_id));
  if (productIds.some((id) => !assigned.has(id))) throw apiError("Every invoice product must be assigned to the receiving location.");

  let supplier = null;
  const supplierIdRaw = String(body.supplier || body.supplierId || current?.supplier_id || "").trim();
  if (supplierIdRaw) {
    const supplierId = requireUuid(supplierIdRaw, "Supplier ID");
    const { data, error } = await supabase.from("suppliers").select("*").eq("id", supplierId).eq("is_active", true).maybeSingle();
    throwIfSupabaseError(error, "Load supplier");
    if (!data) throw apiError("The selected supplier is unavailable.", 404);
    supplier = data;
  }
  const supplierName = text(body.supplierName ?? supplier?.name ?? current?.supplier_name, 150, true, "Supplier name");
  const header = {
    supplierId: supplier?.id || null,
    supplierName,
    supplierPhone: text(body.supplierPhone ?? supplier?.phone ?? current?.supplier_phone, 50),
    supplierEmail: text(body.supplierEmail ?? supplier?.email ?? current?.supplier_email, 150),
    supplierContactPerson: text(body.supplierContactPerson ?? supplier?.contact_person ?? current?.supplier_contact_person, 150),
    supplierAddress: text(body.supplierAddress ?? supplier?.address ?? current?.supplier_address, 500),
    supplierInvoiceNumber: text(body.supplierInvoiceNumber ?? current?.supplier_invoice_number, 100),
    locationId,
    purchaseDate: body.purchaseDate || current?.purchase_date || new Date().toISOString(),
    dueDate: body.dueDate || current?.due_date || "",
    paymentMethod: PAYMENT_METHODS.includes(body.paymentMethod) ? body.paymentMethod : current?.payment_method || "credit",
    amountPaid: nonNegative(body.amountPaid ?? current?.amount_paid ?? 0, "Amount paid"),
    paymentReference: text(body.paymentReference ?? current?.payment_reference, 150),
    discountAmount: nonNegative(body.discountAmount ?? current?.discount_amount ?? 0, "Invoice discount"),
    taxAmount: nonNegative(body.taxAmount ?? current?.tax_amount ?? 0, "Tax amount"),
    notes: text(body.notes ?? current?.notes, 1000),
  };
  const items = itemsInput.map((item, index) => {
    const id = productIds[index];
    const p = products.get(id);
    return {
      productId: id, productName: p.name, sku: p.sku,
      category: p.category || "Uncategorised", unit: p.unit || "piece",
      quantity: positive(item.quantity, `Quantity for ${p.name}`),
      unitCost: nonNegative(item.unitCost, `Unit cost for ${p.name}`),
      lineDiscount: nonNegative(item.lineDiscount || 0, `Line discount for ${p.name}`),
    };
  });
  return { header, items, locationId };
}

async function createPurchaseInvoice(req, res, next) {
  try {
    const { header, items, locationId } = await resolveHeaderAndItems(req.body);
    await locationScope(req.user, locationId);
    const supabase = getSupabaseAdmin();
    const idempotencyKey = String(req.get("Idempotency-Key") || req.body.idempotencyKey || crypto.randomUUID()).slice(0, 200);
    const { data, error } = await supabase.rpc("app_save_purchase_invoice_v2", { p_invoice_id: null, p_header: header, p_items: items, p_actor_id: req.user.id || req.user._id, p_idempotency_key: idempotencyKey });
    throwIfSupabaseError(error, "Create purchase invoice");
    if (req.body.postNow && data.status === "draft") {
      const { error: postError } = await supabase.rpc("post_purchase_invoice", { p_invoice_id: data.id, p_actor_id: req.user.id || req.user._id });
      throwIfSupabaseError(postError, "Post purchase invoice");
    }
    const replay = data?.idempotentReplay === true;
    return res.status(replay ? 200 : 201).json({
      success: true,
      message: replay
        ? "The original purchase invoice was returned safely."
        : (req.body.postNow ? "Purchase invoice posted and stock updated." : "Purchase invoice saved as draft."),
      data: { invoice: await loadInvoice(data.id), idempotentReplay: replay },
    });
  } catch (error) { next(error); }
}

async function getPurchaseInvoice(req, res, next) {
  try {
    const invoice = await loadInvoice(requireUuid(req.params.invoiceId, "Invoice ID"));
    const locationId = invoice.location?._id || invoice.location;
    await locationScope(req.user, locationId);
    return res.json({ success: true, data: { invoice } });
  } catch (error) { next(error); }
}

async function updatePurchaseInvoice(req, res, next) {
  try {
    const id = requireUuid(req.params.invoiceId, "Invoice ID");
    const supabase = getSupabaseAdmin();
    const { data: current, error } = await supabase.from("purchase_invoices").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load purchase invoice");
    if (!current) throw apiError("Purchase invoice not found.", 404);
    await locationScope(req.user, current.location_id);
    if (current.status !== "draft") throw apiError("Only draft purchase invoices can be edited.", 409);
    const { header, items, locationId } = await resolveHeaderAndItems(req.body, current);
    await locationScope(req.user, locationId);
    const idempotencyKey = String(req.get("Idempotency-Key") || req.body.idempotencyKey || current.idempotency_key || crypto.randomUUID()).slice(0, 200);
    const { error: saveError } = await supabase.rpc("app_save_purchase_invoice_v2", { p_invoice_id: id, p_header: header, p_items: items, p_actor_id: req.user.id || req.user._id, p_idempotency_key: idempotencyKey });
    throwIfSupabaseError(saveError, "Update purchase invoice");
    return res.json({ success: true, message: "Purchase invoice updated.", data: { invoice: await loadInvoice(id) } });
  } catch (error) { next(error); }
}

async function postPurchaseInvoice(req, res, next) {
  try {
    const id = requireUuid(req.params.invoiceId, "Invoice ID");
    const invoice = await loadInvoice(id);
    await locationScope(req.user, invoice.location?._id || invoice.location);
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.rpc("post_purchase_invoice", { p_invoice_id: id, p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Post purchase invoice");
    return res.json({ success: true, message: "Purchase posted and stock quantities updated.", data: { invoice: await loadInvoice(id) } });
  } catch (error) { next(error); }
}

async function voidPurchaseInvoice(req, res, next) {
  try {
    const id = requireUuid(req.params.invoiceId, "Invoice ID");
    const invoice = await loadInvoice(id);
    await locationScope(req.user, invoice.location?._id || invoice.location);
    const reason = text(req.body.reason || req.body.voidReason, 500, true, "Void reason");
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.rpc("app_void_purchase_invoice", { p_invoice_id: id, p_reason: reason, p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Void purchase invoice");
    return res.json({ success: true, message: "Purchase invoice voided. Posted stock was reversed where applicable.", data: { invoice: await loadInvoice(id) } });
  } catch (error) { next(error); }
}

async function deletePurchaseInvoice(req, res, next) {
  try {
    const id = requireUuid(req.params.invoiceId, "Invoice ID");
    const invoice = await loadInvoice(id);
    await locationScope(req.user, invoice.location?._id || invoice.location);
    if (invoice.status !== "draft") throw apiError("Only draft purchase invoices can be deleted. Void posted invoices instead.", 409);
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("purchase_invoices").delete().eq("id", id).eq("status", "draft");
    throwIfSupabaseError(error, "Delete purchase invoice");
    return res.json({ success: true, message: "Draft purchase invoice deleted." });
  } catch (error) { next(error); }
}

module.exports = {
  getPurchaseMeta, searchPurchaseProducts, searchSuppliers, createSupplier,
  quickCreatePurchaseProduct, listPurchaseInvoices, createPurchaseInvoice,
  getPurchaseInvoice, updatePurchaseInvoice, postPurchaseInvoice,
  voidPurchaseInvoice, deletePurchaseInvoice,
};
