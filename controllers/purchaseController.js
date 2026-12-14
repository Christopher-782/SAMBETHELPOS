"use strict";

const crypto = require("node:crypto");
const { lookupProducts } = require("../utils/productLookup");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const {
  PRODUCT_UNITS, apiError, text, nonNegative, positive, requireUuid,
  paginate, paginationPayload, mapLocation, mapSupplier, mapProduct,
  locationScope, fetchLocationsByIds, fetchProductsByIds, num, compactUuid,
} = require("../utils/supabaseData");

const PAYMENT_METHODS = ["cash", "bank_transfer", "card", "credit"];
const PAYMENT_TERMS = ["sales70", "delivery", "timeline", "sor90"];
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
    performance: row.performance || null,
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
    supplierAdjustment: num(row.supplier_adjustment), totalAmount: num(row.total_amount), amountPaid: num(row.amount_paid),
    balance: Math.max(num(row.total_amount) - num(row.amount_paid), 0),
    paymentTerm: row.payment_term || "legacy", paymentDuration: row.payment_duration, paymentPeriod: row.payment_period,
    monitoring: context.monitoring?.get(row.id) || null,
    paymentMethod: row.payment_method, paymentStatus: row.payment_status,
    paymentReference: row.payment_reference || "", status: row.status,
    notes: row.notes || "", items, itemCount: context.monitoring?.get(row.id)?.item_count ?? items.length,
    postedAt: row.posted_at || null, voidedAt: row.voided_at || null,
    voidReason: row.void_reason || "", createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function loadMonitoring(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const db = getSupabaseAdmin();
  for (let i=0; i<ids.length; i+=100) {
    const {data,error}=await db.from("invoice_monitoring").select("*").in("id",ids.slice(i,i+100));
    throwIfSupabaseError(error,"Load invoice sales progress");
    for (const row of data || []) map.set(row.id,row);
  }
  return map;
}

async function loadInvoice(id) {
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase.from("purchase_invoices").select("*").eq("id", id).maybeSingle();
  throwIfSupabaseError(error, "Load purchase invoice");
  if (!row) throw apiError("Purchase invoice not found.", 404);
  const loadItems = async()=>{
    const result=await supabase.from("purchase_invoice_items").select("*").eq("invoice_id",id).order("created_at");
    throwIfSupabaseError(result.error,"Load purchase invoice items");
    return result.data||[];
  };
  const loadPerformance=async()=>{
    const map=new Map();
    for(let start=0;;start+=500){
      const {data,error}=await supabase.from("invoice_item_performance").select("*").eq("invoice_id",id).order("item_id").range(start,start+499);
      throwIfSupabaseError(error,"Load invoice product performance");
      for(const r of data||[])map.set(r.item_id,r);
      if(!data||data.length<500)break;
    }
    return map;
  };
  const itemsAndProducts=loadItems().then(async itemRows=>[itemRows,await fetchProductsByIds(itemRows.map(i=>i.product_id))]);
  const [[itemRows,productRows],locations,supplierRows,monitoring,performance,paymentResult]=await Promise.all([
    itemsAndProducts,fetchLocationsByIds([row.location_id]),
    row.supplier_id ? supabase.from("suppliers").select("*").eq("id",row.supplier_id).then(({data,error})=>{throwIfSupabaseError(error,"Load supplier");return data||[];}) : Promise.resolve([]),
    loadMonitoring([id]),loadPerformance(),
    supabase.from("supplier_invoice_payments").select("id,amount,method,reference,recorded_by,recorded_at").eq("invoice_id",id).order("recorded_at",{ascending:false}),
  ]);
  throwIfSupabaseError(paymentResult.error,"Load supplier payments");
  const items=new Map([[id,itemRows.map(r=>({...r,performance:performance.get(r.id)||null}))]]);
  const suppliers=new Map(supplierRows.map(r=>[r.id,r]));
  const invoice=mapInvoice(row,{locations,products:productRows,suppliers,items,monitoring});
  invoice.payments=paymentResult.data||[];
  return invoice;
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
      invoiceStatuses: INVOICE_STATUSES, paymentTerms: PAYMENT_TERMS,
    } });
  } catch (error) { next(error); }
}

async function searchPurchaseProducts(req, res, next) {
  try {
    const { rows } = await lookupProducts(req.user, req.query.locationId, req.query.q, 'catalog');
    const products = rows.map((row) => ({
      productId: row.id, _id: row.id, name: row.name, sku: row.sku,
      category: row.category, brand: row.brand || "", unit: row.unit,
      costPrice: num(row.cost_price), sellingPrice: num(row.selling_price),
      quantityInStock: num(row.quantity_in_stock), availableQuantity: num(row.available_quantity),
      averageCost: num(row.average_cost, num(row.cost_price)), lastPurchasePrice: row.last_purchase_price == null ? null : num(row.last_purchase_price),
      barcodes: row.barcodes || [], exactCode: row.exact_code === true, exactCodeCount: Number(row.exact_code_count),
    }));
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
    const compact = req.query.compact === "1";
    const [pageResult, summaryResult] = await Promise.all([
      query.order("purchase_date", { ascending: false }).order("created_at", { ascending: false }).order("id", {ascending:false}).range(paging.from, paging.to),
      supabase.rpc("invoice_register_summary", {
        p_locations: scope.locationIds,
        p_from: req.query.dateFrom ? `${req.query.dateFrom}T00:00:00+01:00` : null,
        p_to: req.query.dateTo ? `${req.query.dateTo}T23:59:59.999+01:00` : null,
      }),
    ]);
    const { data: rows, error, count } = pageResult;
    throwIfSupabaseError(error, "Load purchase invoices");
    throwIfSupabaseError(summaryResult.error, "Load purchase summary");
    const [context, monitoring] = await Promise.all([
      compact ? Promise.resolve({ locations: new Map(scope.locations.map(l=>[l.id||l._id,l])) }) : invoiceContext(rows || []),
      loadMonitoring((rows || []).map(r=>r.id)),
    ]);
    context.monitoring=monitoring;
    const invoices = (rows || []).map(row=>mapInvoice(row,context));
    const summary=summaryResult.data;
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
  const paymentTerm = String(body.paymentTerm ?? current?.payment_term ?? "");
  if (!PAYMENT_TERMS.includes(paymentTerm) && !(paymentTerm === "legacy" && current?.payment_term === "legacy")) throw apiError("Select a valid agreed payment term.");
  const paymentDuration = paymentTerm === "timeline" ? Number(body.paymentDuration ?? current?.payment_duration) : null;
  const paymentPeriod = paymentTerm === "timeline" ? String(body.paymentPeriod ?? current?.payment_period ?? "") : null;
  if (paymentTerm === "timeline" && (!Number.isInteger(paymentDuration) || paymentDuration<1 || paymentDuration>3650 || !["days","weeks","months"].includes(paymentPeriod))) throw apiError("Enter a valid payment timeline (1–3650 days, weeks or months).");
  if (paymentTerm !== "legacy" && current?.payment_term === "legacy" && Number(current.amount_paid)>0) throw apiError("Legacy draft has recorded payments; reconcile before changing terms.");
  if (paymentTerm !== "legacy" && Number(body.amountPaid ?? current?.amount_paid ?? 0)>0) throw apiError("Record supplier payments after posting and eligibility.");
  const header = {
    paymentTerm, paymentDuration, paymentPeriod,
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

// Posted amendments have their own transaction; the draft PATCH remains unchanged.
async function amendPostedInvoice(req,res,next) {
  try {
    if (!["director","manager"].includes(String(req.user?.role||"").toLowerCase())) throw apiError("Only directors and managers may amend posted invoices.",403);
    const id=requireUuid(req.params.invoiceId,"Invoice ID");
    const requestId=requireUuid(req.body.requestId,"Amendment request ID");
    const expected=text(req.body.expectedUpdatedAt,80,true,"Invoice version");
    if (!Number.isFinite(Date.parse(expected))) throw apiError("Invalid invoice version.");
    const reason=text(req.body.reason,500,true,"Amendment reason");
    if(reason.length<5) throw apiError("Enter a reason of at least five characters.");
    const patch=req.body.patch;
    const allowed=["supplierInvoiceNumber","notes","paymentTerm","paymentDuration","paymentPeriod","items","discountAmount","taxAmount"];
    if(!patch||typeof patch!=="object"||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!allowed.includes(k))) throw apiError("Invalid amendment fields.");
    if(patch.items!==undefined && (!Array.isArray(patch.items)||patch.items.length>500)) throw apiError("Invalid invoice lines (maximum 500).");
    const {data,error}=await getSupabaseAdmin().rpc("amend_posted_invoice",{p_invoice:id,p_actor:req.user.id||req.user._id,p_request:requestId,p_expected:expected,p_reason:reason,p_patch:patch});
    if(error){
      if(error.code==="42501") throw apiError(error.message,403);
      if(error.code==="P0002") throw apiError(error.message,404);
      if(["40001","40P01","55P03"].includes(error.code)) throw apiError("Invoice or stock changed concurrently. Reload and try again.",409);
      if(["P0001","22P02","22003","23514"].includes(error.code)) throw apiError(error.message,409);
      throwIfSupabaseError(error,"Amend posted invoice");
    }
    return res.json({success:true,message:"Posted invoice amended.",data});
  } catch(error){next(error);}
}
async function listInvoiceAmendments(req,res,next){
  try{
    const id=requireUuid(req.params.invoiceId,"Invoice ID");
    if(!["director","manager"].includes(String(req.user?.role||"").toLowerCase()))throw apiError("Amendment history is restricted.",403);
    const db=getSupabaseAdmin();
    const result=await db.from("purchase_invoices").select("location_id").eq("id",id).maybeSingle();
    throwIfSupabaseError(result.error,"Load invoice");if(!result.data)throw apiError("Invoice not found.",404);
    await locationScope(req.user,result.data.location_id);
    const paging=paginate(req.query,10,50);if(paging.viewAll)throw apiError("Use paginated amendment history.");
    const {data,error,count}=await db.from("invoice_amendments").select("id,actor_id,reason,amended_at,before_state,after_state",{count:"exact"}).eq("invoice_id",id).order("amended_at",{ascending:false}).order("id",{ascending:false}).range(paging.from,paging.to);
    throwIfSupabaseError(error,"Load amendment history");
    return res.json({success:true,data:{amendments:data||[],pagination:paginationPayload(paging,count||0)}});
  }catch(error){next(error);}
}
async function listSupplierPaymentQueue(req,res,next){
  try{
    const scope=await locationScope(req.user,req.query.locationId);
    const paging=paginate(req.query,20,100);if(paging.viewAll||paging.page>100000)throw apiError("Use a valid payment queue page.");
    const filter=String(req.query.eligibility||"actionable");
    if(!["actionable","due","overdue","not_due","review","paid","all"].includes(filter))throw apiError("Invalid payment status filter.");
    const {data,error}=await getSupabaseAdmin().rpc("supplier_payment_queue",{p_locations:scope.locationIds,p_actor:req.user.id||req.user._id,p_filter:filter,p_page:paging.page,p_limit:paging.limit});
    throwIfSupabaseError(error,"Load supplier payment centre");
    return res.json({success:true,data:{...data,pagination:paginationPayload(paging,Number(data.total)||0)}});
  }catch(error){next(error);}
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

async function recordSupplierPayment(req,res,next) {
  try {
    financeRole(req);
    const id=requireUuid(req.params.invoiceId,"Invoice ID");
    const amount=Number(req.body?.amount),method=req.body?.method;
    const reference=text(req.body?.reference,150,true,"Payment reference");
    if(typeof req.body?.reference!=="string"||!reference)throw apiError("Payment reference is required.");
    if(!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>0.000001||!["cash","bank_transfer","card"].includes(method))throw apiError("Enter a valid payment amount, method and reference.");
    const {data,error}=await getSupabaseAdmin().rpc("record_supplier_invoice_payment",{p_invoice:id,p_amount:amount,p_method:method,p_reference:reference,p_actor:req.user.id||req.user._id});
    financeError(error);return res.json({success:true,data});
  }catch(error){next(error);}
}
function financeRole(req){if(!["director","manager"].includes(String(req.user?.role||"").toLowerCase()))throw apiError("Supplier finance is restricted to managers and directors.",403);}
function financeError(error){if(!error)return;throw apiError(error.message||"Supplier finance transaction failed",error.code==="42501"?403:["P0002"].includes(error.code)?404:(["P0001","40001","40P01","55P03","23505","23514","22P02","22003"].includes(error.code)?409:500));}
async function financeAction(req,res,next){try{
  financeRole(req);const id=requireUuid(req.params.invoiceId,"Invoice ID"),request=requireUuid(req.body.requestId,"Request ID");const body=req.body.details;
  if(!body||typeof body!=="object"||Array.isArray(body))throw apiError("Invalid finance action details.");
  const args={p_invoice:id,p_actor:req.user.id||req.user._id,p_request:request,p_body:body};
  let rpc;switch(req.body.action){case "note":rpc="apply_supplier_note";break;case "add-line":rpc="add_posted_invoice_line";args.p_expected=text(req.body.expectedUpdatedAt,80,true,"Invoice version");if(!Number.isFinite(Date.parse(args.p_expected)))throw apiError("Invalid invoice version");break;
  case "reverse":rpc="supplier_payment_action";args.p_action=req.body.action;break;default:throw apiError("Unknown finance action");}
  const {data,error}=await getSupabaseAdmin().rpc(rpc,args);financeError(error);return res.json({success:true,data});
}catch(error){next(error);}}
async function getInvoiceFinance(req,res,next){try{
  financeRole(req);const id=requireUuid(req.params.invoiceId,"Invoice ID");const db=getSupabaseAdmin();const {data:inv,error}=await db.from("purchase_invoices").select("location_id,supplier_adjustment").eq("id",id).maybeSingle();financeError(error);if(!inv)throw apiError("Invoice not found",404);await locationScope(req.user,inv.location_id);
  const p=paginate(req.query,25,100);if(p.viewAll)throw apiError("Use paginated history");
  const queries=[["supplier_invoice_notes","id,kind,reference,reason,amount,invoice_item_id,quantity,stock_value,actor_id,created_at","created_at"],["supplier_invoice_payments","*","recorded_at"],["supplier_payment_reversals","*","created_at"]];
  const results=await Promise.all(queries.map(([table,cols,date])=>db.from(table).select(cols,{count:"exact"}).eq("invoice_id",id).order(date,{ascending:false}).order("id",{ascending:false}).range(p.from,p.to)));
  for(const r of results)financeError(r.error);return res.json({success:true,data:{notes:results[0].data,payments:results[1].data,reversals:results[2].data,pagination:paginationPayload(p,Math.max(...results.map(r=>r.count||0)))}});
}catch(error){next(error);}}
async function financeReport(req,res,next){try{
  financeRole(req);const scope=await locationScope(req.user,req.query.locationId);const p=paginate(req.query,25,100);if(p.viewAll)throw apiError("Use paginated reports");
  const args={p_locations:scope.locationIds,p_actor:req.user.id||req.user._id,p_page:p.page,p_limit:p.limit};let rpc;
  if(req.params.report==="statement"){rpc="supplier_account_statement";args.p_supplier=req.query.supplierId?requireUuid(req.query.supplierId,"Supplier ID"):null;args.p_name=text(req.query.supplierName,150);}
  else if(req.params.report==="forecast")rpc="supplier_cash_forecast";else throw apiError("Unknown report");
  const {data,error}=await getSupabaseAdmin().rpc(rpc,args);financeError(error);return res.json({success:true,data:{...data,pagination:paginationPayload(p,Number(data.total)||0)}});
}catch(error){next(error);}}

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
  financeAction,getInvoiceFinance,financeReport,
  amendPostedInvoice, listInvoiceAmendments, listSupplierPaymentQueue,
  recordSupplierPayment,
  getPurchaseMeta, searchPurchaseProducts, searchSuppliers, createSupplier,
  quickCreatePurchaseProduct, listPurchaseInvoices, createPurchaseInvoice,
  getPurchaseInvoice, updatePurchaseInvoice, postPurchaseInvoice,
  voidPurchaseInvoice, deletePurchaseInvoice,
};
