"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { canManageInventory } = require("../middleware/inventoryAccess");
const { userCanAccessLocation } = require("../utils/locationAccess");
const {
  PRODUCT_UNITS, MOVEMENT_TYPES, apiError, text, num, nonNegative, positive,
  requireUuid, bool, paginate, paginationPayload, mapProduct, mapStock,
  mapMovement, mapLocation, mapUser, locationScope, allActiveLocations,
  fetchLocationsByIds, fetchUsersByIds, fetchProductsByIds,
} = require("../utils/supabaseData");

const TRANSFER_STATUSES = ["pending", "accepted", "rejected", "cancelled"];

function movementLabel(value) {
  return String(value || "")
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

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

function normaliseBarcodes(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[\n,;|]+/);
  const output = [];
  const seen = new Set();
  for (const item of raw) {
    const barcode = String(item || "").trim().replace(/\.0$/, "");
    if (!barcode || seen.has(barcode)) continue;
    if (!/^[A-Za-z0-9._-]{3,80}$/.test(barcode)) throw apiError(`Invalid barcode: ${barcode}`);
    seen.add(barcode);
    output.push(barcode);
  }
  return output.slice(0, 25);
}

function productPayload(body, current = {}) {
  const costPrice = nonNegative(body.costPrice ?? current.cost_price ?? 0, "Cost price");
  const sellingPrice = nonNegative(body.sellingPrice ?? current.selling_price ?? 0, "Selling price");
  if (sellingPrice < costPrice) throw apiError("Selling price cannot be below cost price.");
  const unit = text(body.unit ?? current.unit ?? "piece", 30, true, "Unit").toLowerCase();
  if (!PRODUCT_UNITS.includes(unit)) throw apiError("The selected product unit is invalid.");
  return {
    name: text(body.name ?? current.name, 150, true, "Product name"),
    sku: text(body.sku ?? current.sku, 80, true, "SKU").toUpperCase(),
    category: text(body.category ?? current.category ?? "Uncategorised", 100) || "Uncategorised",
    brand: text(body.brand ?? current.brand, 100),
    description: text(body.description ?? current.description, 1000),
    unit,
    cost_price: costPrice,
    selling_price: sellingPrice,
    image_url: text(body.imageUrl ?? current.image_url, 1000),
  };
}

async function ensureIdentifiers(sku, barcodes, excludeId = null) {
  const supabase = getSupabaseAdmin();
  let skuQuery = supabase.from("products").select("id,name").eq("sku", sku);
  if (excludeId) skuQuery = skuQuery.neq("id", excludeId);
  const { data: skuRows, error: skuError } = await skuQuery.limit(1);
  throwIfSupabaseError(skuError, "Validate product SKU");
  if (skuRows?.length) throw apiError(`SKU ${sku} already belongs to ${skuRows[0].name}.`, 409);
  if (!barcodes.length) return;
  const { data: barcodeRows, error } = await supabase
    .from("product_barcodes")
    .select("product_id,barcode,product:products(name)")
    .in("barcode", barcodes);
  throwIfSupabaseError(error, "Validate product barcodes");
  const conflict = (barcodeRows || []).find((row) => !excludeId || row.product_id !== excludeId);
  if (conflict) throw apiError(`Barcode ${conflict.barcode} already belongs to ${conflict.product?.name || "another product"}.`, 409);
}

async function getInventoryMeta(req, res, next) {
  try {
    const [scope, destinations] = await Promise.all([locationScope(req.user), allActiveLocations()]);
    const supabase = getSupabaseAdmin();
    const { data: categoryRows, error } = await supabase
      .from("products")
      .select("category")
      .neq("category", "")
      .limit(10000);
    throwIfSupabaseError(error, "Load product categories");
    const categories = [...new Set((categoryRows || []).map((row) => row.category).filter(Boolean))].sort();
    return res.status(200).json({
      success: true,
      data: {
        user: serialiseUser(req.user),
        permissions: {
          canManageProducts: canManageInventory(req.user),
          canAdjustStock: canManageInventory(req.user),
          canTransferStock: canManageInventory(req.user),
          canBulkImportProducts: canManageInventory(req.user),
          canExportProducts: canManageInventory(req.user),
        },
        locations: scope.locations,
        transferDestinations: destinations,
        categories,
        units: PRODUCT_UNITS,
        transferStatuses: TRANSFER_STATUSES,
        movementTypes: MOVEMENT_TYPES.map((value) => ({ value, label: movementLabel(value) })),
      },
    });
  } catch (error) { next(error); }
}

function productSelect(inner = true) {
  return `id,name,sku,category,brand,description,unit,cost_price,selling_price,last_purchase_price,last_purchased_at,image_url,is_active,created_at,updated_at,product_barcodes(barcode,is_primary,created_at),stocks${inner ? "!inner" : ""}(id,product_id,location_id,quantity_in_stock,reserved_quantity,available_quantity,average_cost,last_purchase_price,reorder_level,maximum_stock_level,last_restocked_at,last_sold_at,created_at,updated_at,location:locations(id,name,code,type,address,region,is_active,created_at,updated_at))`;
}

function applyProductFilters(query, req, locationIds, barcodeProductIds = []) {
  query = query.in("stocks.location_id", locationIds);
  const status = String(req.query.status || "active").toLowerCase();
  if (status === "active") query = query.eq("is_active", true);
  else if (status === "inactive") query = query.eq("is_active", false);
  else if (status !== "all") throw apiError("Product status must be active, inactive or all.");
  const category = String(req.query.category || "").trim();
  if (category) query = query.eq("category", category);
  const stockState = String(req.query.stockState || "all").toLowerCase();
  if (stockState === "available") query = query.gt("stocks.available_quantity", 0);
  else if (stockState === "out") query = query.lte("stocks.available_quantity", 0);
  else if (stockState === "low") query = query.gt("stocks.available_quantity", 0);
  else if (stockState !== "all") throw apiError("Stock state must be available, low, out or all.");
  const search = String(req.query.q || "").trim().replaceAll(",", " ");
  if (search) {
    const clauses = [`name.ilike.%${search}%`, `sku.ilike.%${search}%`, `category.ilike.%${search}%`, `brand.ilike.%${search}%`];
    if (barcodeProductIds.length) clauses.push(`id.in.(${barcodeProductIds.join(",")})`);
    query = query.or(clauses.join(","));
  }
  return query;
}

async function listProducts(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 200);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    const search = String(req.query.q || "").trim();
    const stockState = String(req.query.stockState || "all").toLowerCase();
    let barcodeProductIds = [];
    if (search) {
      const { data, error } = await supabase
        .from("product_barcodes")
        .select("product_id")
        .ilike("barcode", `%${search}%`)
        .limit(500);
      throwIfSupabaseError(error, "Search product barcodes");
      barcodeProductIds = (data || []).map((row) => row.product_id);
    }

    // Low-stock means available_quantity <= reorder_level. PostgREST filters do
    // not compare two columns, so this state is evaluated after the scoped rows
    // are loaded. Other states remain server-filtered and paginated.
    if (stockState === "low") {
      let query = supabase.from("products").select(productSelect(true));
      query = applyProductFilters(query, req, scope.locationIds, barcodeProductIds)
        .order("name")
        .limit(10000);
      const { data: rows, error } = await query;
      throwIfSupabaseError(error, "Load low-stock products");
      const allProducts = (rows || [])
        .map((row) => mapProduct(
          row,
          (row.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id)),
          row.product_barcodes,
        ))
        .filter((product) => product.hasLowStock);
      const products = paging.viewAll
        ? allProducts.slice(0, paging.limit)
        : allProducts.slice(paging.from, paging.to + 1);
      const summary = allProducts.reduce((result, product) => {
        result.totalProducts += 1;
        if (product.isActive) result.activeProducts += 1;
        if (product.hasLowStock) result.lowStockProducts += 1;
        if (product.isOutOfStock) result.outOfStockProducts += 1;
        result.totalPhysicalStock += product.quantityInStock;
        result.totalAvailableStock += product.availableQuantity;
        return result;
      }, { totalProducts: 0, activeProducts: 0, lowStockProducts: 0, outOfStockProducts: 0, totalPhysicalStock: 0, totalAvailableStock: 0 });
      return res.status(200).json({
        success: true,
        data: {
          products,
          summary,
          selectedLocation: scope.selectedLocation,
          pagination: paginationPayload(paging, allProducts.length),
        },
      });
    }

    let query = supabase.from("products").select(productSelect(true), { count: "exact" });
    query = applyProductFilters(query, req, scope.locationIds, barcodeProductIds)
      .order("name")
      .range(paging.from, paging.to);
    const { data: rows, error, count } = await query;
    throwIfSupabaseError(error, "Load products");
    const products = (rows || []).map((row) => mapProduct(
      row,
      (row.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id)),
      row.product_barcodes,
    ));

    let summaryQuery = supabase.from("products").select(productSelect(true));
    summaryQuery = applyProductFilters(summaryQuery, req, scope.locationIds, barcodeProductIds).limit(10000);
    const { data: summaryRows, error: summaryError } = await summaryQuery;
    throwIfSupabaseError(summaryError, "Load inventory summary");
    const summaryProducts = (summaryRows || []).map((row) => mapProduct(
      row,
      (row.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id)),
      row.product_barcodes,
    ));
    const summary = summaryProducts.reduce((result, product) => {
      result.totalProducts += 1;
      if (product.isActive) result.activeProducts += 1;
      if (product.hasLowStock) result.lowStockProducts += 1;
      if (product.isOutOfStock) result.outOfStockProducts += 1;
      result.totalPhysicalStock += product.quantityInStock;
      result.totalAvailableStock += product.availableQuantity;
      return result;
    }, { totalProducts: 0, activeProducts: 0, lowStockProducts: 0, outOfStockProducts: 0, totalPhysicalStock: 0, totalAvailableStock: 0 });

    return res.status(200).json({
      success: true,
      data: {
        products,
        summary,
        selectedLocation: scope.selectedLocation,
        pagination: paginationPayload(paging, count || 0),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function listLabelCategoryProducts(req, res, next) {
  try {
    const scope = await locationScope(req.user, req.query.locationId);
    const category = text(req.query.category, 100, true, "Category");
    const supabase = getSupabaseAdmin();
    let query = supabase.from("products").select(productSelect(true))
      .eq("is_active", true).eq("category", category).in("stocks.location_id", scope.locationIds).order("name").limit(10000);
    const { data, error } = await query;
    throwIfSupabaseError(error, "Load category products");
    const products = (data || []).map((row) => mapProduct(row, (row.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id)), row.product_barcodes));
    return res.status(200).json({ success: true, data: { products, count: products.length, selectedLocation: scope.selectedLocation } });
  } catch (error) { next(error); }
}

async function getProduct(req, res, next) {
  try {
    const id = requireUuid(req.params.productId, "Product ID");
    const scope = await locationScope(req.user);
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("products").select(productSelect(false)).eq("id", id).maybeSingle();
    throwIfSupabaseError(error, "Load product");
    if (!row) throw apiError("Product not found.", 404);
    const stocks = (row.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id));
    return res.status(200).json({ success: true, data: { product: mapProduct(row, stocks, row.product_barcodes) } });
  } catch (error) { next(error); }
}

async function createProduct(req, res, next) {
  const supabase = getSupabaseAdmin();
  let createdId = null;
  try {
    const payload = productPayload(req.body);
    const barcodes = normaliseBarcodes(req.body.barcodes || req.body.barcode);
    await ensureIdentifiers(payload.sku, barcodes);
    const actor = req.user.id || req.user._id;
    const { data: product, error } = await supabase.from("products").insert({ ...payload, created_by: actor, updated_by: actor }).select("*").single();
    throwIfSupabaseError(error, "Create product");
    createdId = product.id;
    if (barcodes.length) {
      const { error: barcodeError } = await supabase.from("product_barcodes").insert(barcodes.map((barcode, index) => ({ product_id: product.id, barcode, is_primary: index === 0 })));
      throwIfSupabaseError(barcodeError, "Save product barcodes");
    }
    const initialLocationId = String(req.body.initialLocationId || "").trim();
    if (initialLocationId) {
      requireUuid(initialLocationId, "Initial location ID");
      if (!userCanAccessLocation(req.user, initialLocationId)) throw apiError("You do not have access to the selected location.", 403);
      const quantity = nonNegative(req.body.initialQuantity || 0, "Opening quantity");
      const reorder = nonNegative(req.body.reorderLevel ?? 5, "Re-order level");
      const maximum = req.body.maximumStockLevel === "" || req.body.maximumStockLevel == null ? null : nonNegative(req.body.maximumStockLevel, "Maximum stock level");
      const { error: stockError } = await supabase.from("stocks").insert({ product_id: product.id, location_id: initialLocationId, quantity_in_stock: quantity, reserved_quantity: 0, average_cost: payload.cost_price, reorder_level: reorder, maximum_stock_level: maximum, created_by: actor, updated_by: actor, last_restocked_at: quantity > 0 ? new Date().toISOString() : null });
      throwIfSupabaseError(stockError, "Create opening stock");
      if (quantity > 0) {
        const { error: movementError } = await supabase.from("stock_movements").insert({ movement_number: `MOV-${Date.now()}-${Math.random().toString(36).slice(2,8).toUpperCase()}`, product_id: product.id, location_id: initialLocationId, type: "opening_stock", quantity_change: quantity, quantity_before: 0, quantity_after: quantity, reserved_change: 0, reserved_before: 0, reserved_after: 0, reason: "Opening stock entered when product was created.", reference_type: "adjustment", performed_by: actor });
        throwIfSupabaseError(movementError, "Record opening stock");
      }
    }
    return res.status(201).json({ success: true, message: "Product created successfully.", data: { product: (await loadProductInternal(product.id, req.user)) } });
  } catch (error) {
    if (createdId) await supabase.from("products").delete().eq("id", createdId);
    next(error);
  }
}

async function loadProductInternal(id, user) {
  const scope = await locationScope(user);
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("products").select(productSelect(false)).eq("id", id).single();
  throwIfSupabaseError(error, "Load product");
  return mapProduct(data, (data.stocks || []).filter((stock) => scope.locationIds.includes(stock.location_id)), data.product_barcodes);
}

async function updateProduct(req, res, next) {
  try {
    const id = requireUuid(req.params.productId, "Product ID");
    const supabase = getSupabaseAdmin();
    const { data: current, error: currentError } = await supabase.from("products").select("*").eq("id", id).maybeSingle();
    throwIfSupabaseError(currentError, "Load product");
    if (!current) throw apiError("Product not found.", 404);
    if (Object.keys(req.body).length === 1 && Object.hasOwn(req.body, "isActive")) {
      const active = bool(req.body.isActive, current.is_active);
      const { error } = await supabase.from("products").update({ is_active: active, deactivated_at: active ? null : new Date().toISOString(), deactivated_by: active ? null : (req.user.id || req.user._id), updated_by: req.user.id || req.user._id }).eq("id", id);
      throwIfSupabaseError(error, "Update product status");
      return res.status(200).json({ success: true, message: active ? "Product restored successfully." : "Product deactivated successfully.", data: { product: await loadProductInternal(id, req.user) } });
    }
    const payload = productPayload(req.body, current);
    const barcodes = normaliseBarcodes(req.body.barcodes ?? req.body.barcode ?? []);
    await ensureIdentifiers(payload.sku, barcodes, id);
    const { error } = await supabase.from("products").update({ ...payload, updated_by: req.user.id || req.user._id }).eq("id", id);
    throwIfSupabaseError(error, "Update product");
    if (req.body.barcodes != null || req.body.barcode != null) {
      const { error: deleteError } = await supabase.from("product_barcodes").delete().eq("product_id", id);
      throwIfSupabaseError(deleteError, "Replace product barcodes");
      if (barcodes.length) {
        const { error: barcodeError } = await supabase.from("product_barcodes").insert(barcodes.map((barcode, index) => ({ product_id: id, barcode, is_primary: index === 0 })));
        throwIfSupabaseError(barcodeError, "Save product barcodes");
      }
    }
    return res.status(200).json({ success: true, message: "Product updated successfully.", data: { product: await loadProductInternal(id, req.user) } });
  } catch (error) { next(error); }
}

async function deleteProduct(req, res, next) {
  req.body = { isActive: false };
  return updateProduct(req, res, next);
}

async function adjustProductStock(req, res, next) {
  try {
    const productId = requireUuid(req.params.productId, "Product ID");
    const locationId = requireUuid(req.body.locationId, "Location ID");
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this location.", 403);
    const modeMap = { add: "increase", subtract: "decrease", set: "set", increase: "increase", decrease: "decrease" };
    const mode = modeMap[String(req.body.mode || "").toLowerCase()];
    if (!mode) throw apiError("Adjustment mode is invalid.");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_adjust_stock", {
      p_product_id: productId,
      p_location_id: locationId,
      p_mode: mode,
      p_quantity: nonNegative(req.body.quantity, "Quantity"),
      p_reorder_level: req.body.reorderLevel === "" || req.body.reorderLevel == null ? null : nonNegative(req.body.reorderLevel, "Re-order level"),
      p_maximum_stock_level: req.body.maximumStockLevel === "" || req.body.maximumStockLevel == null ? null : nonNegative(req.body.maximumStockLevel, "Maximum stock level"),
      p_reason: text(req.body.reason, 400, true, "Reason"),
      p_actor_id: req.user.id || req.user._id,
    });
    throwIfSupabaseError(error, "Adjust stock");
    return res.status(200).json({ success: true, message: "Stock adjusted successfully.", data: { result: data, product: await loadProductInternal(productId, req.user) } });
  } catch (error) { next(error); }
}

async function listProductHistory(req, res, next) {
  try {
    const productId = requireUuid(req.params.productId, "Product ID");
    const paging = paginate(req.query, 30, 200);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("stock_movements").select("*", { count: "exact" }).eq("product_id", productId).in("location_id", scope.locationIds);
    if (req.query.type) query = query.eq("type", req.query.type);
    if (req.query.dateFrom) query = query.gte("created_at", `${req.query.dateFrom}T00:00:00+01:00`);
    if (req.query.dateTo) query = query.lt("created_at", `${req.query.dateTo}T23:59:59.999+01:00`);
    const { data: rows, error, count } = await query.order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load product history");
    const [locations, users] = await Promise.all([fetchLocationsByIds((rows || []).map((row) => row.location_id)), fetchUsersByIds((rows || []).map((row) => row.performed_by))]);
    const movements = (rows || []).map((row) => mapMovement({ ...row, location: locations.get(row.location_id), performed_by_user: users.get(row.performed_by) }));
    return res.status(200).json({ success: true, data: { movements, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

async function searchTransferProducts(req, res, next) {
  try {
    const locationId = requireUuid(req.query.locationId, "Location ID");
    if (!userCanAccessLocation(req.user, locationId)) throw apiError("You do not have access to this location.", 403);
    const q = text(req.query.q, 150, true, "Search");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("pos_catalog", { p_location_id: locationId, p_query: q, p_limit: 100 });
    throwIfSupabaseError(error, "Search transfer products");
    const products = (data || []).map((row) => ({ productId: row.id, _id: row.id, name: row.name, sku: row.sku, category: row.category, brand: row.brand || "", unit: row.unit, sellingPrice: num(row.selling_price), availableQuantity: num(row.available_quantity), quantityInStock: num(row.available_quantity) }));
    return res.status(200).json({ success: true, data: { products } });
  } catch (error) { next(error); }
}

async function createTransfer(req, res, next) {
  try {
    const source = requireUuid(req.body.sourceLocation, "Source location ID");
    const destination = requireUuid(req.body.destinationLocation, "Destination location ID");
    if (!userCanAccessLocation(req.user, source)) throw apiError("You do not have access to the sending location.", 403);
    const items = (Array.isArray(req.body.items) ? req.body.items : []).map((item) => ({ productId: requireUuid(item.product || item.productId, "Product ID"), quantity: positive(item.quantity, "Transfer quantity") }));
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_create_transfer", { p_source_location_id: source, p_destination_location_id: destination, p_items: items, p_notes: text(req.body.notes, 500), p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Create stock transfer");
    return res.status(201).json({ success: true, message: "Transfer sent to the receiving location as pending.", data: { transfer: await loadTransfer(data.id, req.user) } });
  } catch (error) { next(error); }
}

function transferActions(transfer, user) {
  const sourceId = transfer.sourceLocation?._id || transfer.sourceLocation;
  const destinationId = transfer.destinationLocation?._id || transfer.destinationLocation;
  const pending = transfer.status === "pending";
  return {
    canEdit: pending && userCanAccessLocation(user, sourceId),
    canCancel: pending && userCanAccessLocation(user, sourceId),
    canAccept: pending && userCanAccessLocation(user, destinationId),
    canReject: pending && userCanAccessLocation(user, destinationId),
  };
}

async function loadTransfer(id, user) {
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase.from("stock_transfers").select("*").eq("id", id).maybeSingle();
  throwIfSupabaseError(error, "Load transfer");
  if (!row) throw apiError("Transfer not found.", 404);
  const [{ data: itemRows, error: itemError }, { data: historyRows, error: historyError }] = await Promise.all([
    supabase.from("stock_transfer_items").select("*").eq("transfer_id", id).order("id"),
    supabase.from("stock_transfer_history").select("*").eq("transfer_id", id).order("occurred_at"),
  ]);
  throwIfSupabaseError(itemError, "Load transfer items");
  throwIfSupabaseError(historyError, "Load transfer history");
  const [locations, users, products] = await Promise.all([
    fetchLocationsByIds([row.source_location_id, row.destination_location_id]),
    fetchUsersByIds([row.sent_by, row.updated_by, row.accepted_by, row.rejected_by, row.cancelled_by, ...(historyRows || []).map((item) => item.performed_by)]),
    fetchProductsByIds((itemRows || []).map((item) => item.product_id)),
  ]);
  const transfer = {
    _id: row.id,
    id: row.id,
    transferNumber: row.transfer_number,
    sourceLocation: locations.get(row.source_location_id) || row.source_location_id,
    destinationLocation: locations.get(row.destination_location_id) || row.destination_location_id,
    status: row.status,
    notes: row.notes || "",
    sentBy: users.get(row.sent_by) || row.sent_by,
    sentAt: row.sent_at,
    acceptedBy: users.get(row.accepted_by) || row.accepted_by,
    acceptedAt: row.accepted_at,
    rejectedBy: users.get(row.rejected_by) || row.rejected_by,
    rejectedAt: row.rejected_at,
    rejectionReason: row.rejection_reason || "",
    cancelledBy: users.get(row.cancelled_by) || row.cancelled_by,
    cancelledAt: row.cancelled_at,
    cancellationReason: row.cancellation_reason || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: (itemRows || []).map((item) => ({ _id: item.id, product: products.get(item.product_id) || item.product_id, productName: item.product_name, sku: item.sku, unit: item.unit, quantity: num(item.quantity) })),
    history: (historyRows || []).map((item) => ({ _id: item.id, event: item.event, performedBy: users.get(item.performed_by) || item.performed_by, note: item.note || "", occurredAt: item.occurred_at })),
  };
  transfer.actions = transferActions(transfer, user);
  return transfer;
}

async function listTransfers(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 100);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("stock_transfers").select("*", { count: "exact" }).or(`source_location_id.in.(${scope.locationIds.join(",")}),destination_location_id.in.(${scope.locationIds.join(",")})`);
    if (req.query.status) query = query.eq("status", req.query.status);
    const search = String(req.query.q || "").trim().replaceAll(",", " ");
    if (search) query = query.or(`transfer_number.ilike.%${search}%,notes.ilike.%${search}%`);
    const { data: rows, error, count } = await query.order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load stock transfers");
    const transfers = [];
    for (const row of rows || []) transfers.push(await loadTransfer(row.id, req.user));
    const summary = transfers.reduce((result, transfer) => { result.total += 1; result[transfer.status] = (result[transfer.status] || 0) + 1; return result; }, { total: 0, pending: 0, accepted: 0, rejected: 0, cancelled: 0 });
    return res.status(200).json({ success: true, data: { transfers, summary, selectedLocation: scope.selectedLocation, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

async function getTransfer(req, res, next) {
  try {
    const transfer = await loadTransfer(requireUuid(req.params.transferId, "Transfer ID"), req.user);
    const source = transfer.sourceLocation?._id || transfer.sourceLocation;
    const destination = transfer.destinationLocation?._id || transfer.destinationLocation;
    if (!userCanAccessLocation(req.user, source) && !userCanAccessLocation(req.user, destination)) throw apiError("You do not have access to this transfer.", 403);
    return res.status(200).json({ success: true, data: { transfer } });
  } catch (error) { next(error); }
}

async function updateTransfer(req, res, next) {
  try {
    const id = requireUuid(req.params.transferId, "Transfer ID");
    const current = await loadTransfer(id, req.user);
    const source = current.sourceLocation?._id || current.sourceLocation;
    if (!current.actions.canEdit) throw apiError("Only the sending location can edit a pending transfer.", 403);
    const destination = requireUuid(req.body.destinationLocation, "Destination location ID");
    const items = (Array.isArray(req.body.items) ? req.body.items : []).map((item) => ({ productId: requireUuid(item.product || item.productId, "Product ID"), quantity: positive(item.quantity, "Transfer quantity") }));
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_update_transfer", { p_transfer_id: id, p_destination_location_id: destination, p_items: items, p_notes: text(req.body.notes, 500), p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Update stock transfer");
    return res.status(200).json({ success: true, message: "Pending transfer updated successfully.", data: { transfer: await loadTransfer(data.id, req.user) } });
  } catch (error) { next(error); }
}

async function acceptTransfer(req, res, next) {
  try {
    const id = requireUuid(req.params.transferId, "Transfer ID");
    const transfer = await loadTransfer(id, req.user);
    if (!transfer.actions.canAccept) throw apiError("Only the receiving location can accept this transfer.", 403);
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_accept_transfer", { p_transfer_id: id, p_note: text(req.body.note, 400), p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, "Accept stock transfer");
    return res.status(200).json({ success: true, message: "Transfer accepted. Stock quantities were updated at both locations.", data: { transfer: await loadTransfer(data.id, req.user) } });
  } catch (error) { next(error); }
}

async function closeTransfer(req, res, next, action) {
  try {
    const id = requireUuid(req.params.transferId, "Transfer ID");
    const transfer = await loadTransfer(id, req.user);
    if (action === "reject" && !transfer.actions.canReject) throw apiError("Only the receiving location can reject this transfer.", 403);
    if (action === "cancel" && !transfer.actions.canCancel) throw apiError("Only the sending location can cancel this transfer.", 403);
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("app_close_transfer", { p_transfer_id: id, p_action: action, p_reason: text(req.body.reason, 400, true, "Reason"), p_actor_id: req.user.id || req.user._id });
    throwIfSupabaseError(error, `${action} stock transfer`);
    return res.status(200).json({ success: true, message: action === "reject" ? "Transfer rejected and source reservations released." : "Transfer cancelled and source reservations released.", data: { transfer: await loadTransfer(data.id, req.user) } });
  } catch (error) { next(error); }
}

function rejectTransfer(req, res, next) { return closeTransfer(req, res, next, "reject"); }
function cancelTransfer(req, res, next) { return closeTransfer(req, res, next, "cancel"); }

async function listStockMovements(req, res, next) {
  try {
    const paging = paginate(req.query, 30, 200);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("stock_movements").select("*", { count: "exact" }).in("location_id", scope.locationIds);
    if (req.query.type) query = query.eq("type", req.query.type);
    if (req.query.dateFrom) query = query.gte("created_at", `${req.query.dateFrom}T00:00:00+01:00`);
    if (req.query.dateTo) query = query.lt("created_at", `${req.query.dateTo}T23:59:59.999+01:00`);
    const search = String(req.query.q || "").trim().replaceAll(",", " ");
    let productIds = [];
    if (search) {
      const { data } = await supabase.from("products").select("id").or(`name.ilike.%${search}%,sku.ilike.%${search}%`).limit(500);
      productIds = (data || []).map((row) => row.id);
      const clauses = [`movement_number.ilike.%${search}%`, `reference_number.ilike.%${search}%`, `reason.ilike.%${search}%`];
      if (productIds.length) clauses.push(`product_id.in.(${productIds.join(",")})`);
      query = query.or(clauses.join(","));
    }
    const { data: rows, error, count } = await query.order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load stock movements");
    const [locations, users, products] = await Promise.all([
      fetchLocationsByIds((rows || []).flatMap((row) => [row.location_id, row.source_location_id, row.destination_location_id])),
      fetchUsersByIds((rows || []).map((row) => row.performed_by)),
      fetchProductsByIds((rows || []).map((row) => row.product_id)),
    ]);
    const movements = (rows || []).map((row) => mapMovement({ ...row, product: products.get(row.product_id), location: locations.get(row.location_id), source_location: locations.get(row.source_location_id), destination_location: locations.get(row.destination_location_id), performed_by_user: users.get(row.performed_by) }));
    return res.status(200).json({ success: true, data: { movements, selectedLocation: scope.selectedLocation, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

module.exports = {
  getInventoryMeta, listProducts, listLabelCategoryProducts, getProduct,
  createProduct, updateProduct, deleteProduct, adjustProductStock,
  listProductHistory, searchTransferProducts, createTransfer, listTransfers,
  getTransfer, updateTransfer, acceptTransfer, rejectTransfer, cancelTransfer,
  listStockMovements,
};
