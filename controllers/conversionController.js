"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const {
  apiError, text, positive, whole, requireUuid, paginate, paginationPayload,
  mapProduct, mapLocation, mapUser, locationScope, fetchLocationsByIds,
  fetchUsersByIds, fetchProductsByIds, num,
} = require("../utils/supabaseData");

function userPayload(user) {
  return { _id: user.id || user._id, id: user.id || user._id, username: user.username,
    firstName: user.firstName, lastName: user.lastName, email: user.email, role: user.role };
}

function productAtLocation(product, stock = null) {
  const mapped = mapProduct(product, stock ? [stock] : []);
  return { ...mapped, hasStockRecord: Boolean(stock), quantityInStock: num(stock?.quantity_in_stock),
    reservedQuantity: num(stock?.reserved_quantity), availableQuantity: num(stock?.available_quantity),
    averageCost: num(stock?.average_cost, num(product?.cost_price)), reorderLevel: num(stock?.reorder_level) };
}

async function loadRules(locationId = null) {
  const supabase = getSupabaseAdmin();
  const { data: rules, error } = await supabase.from("product_conversion_rules").select("*").eq("is_active", true).order("updated_at", { ascending: false });
  throwIfSupabaseError(error, "Load conversion rules");
  const productIds = (rules || []).flatMap((row) => [row.carton_product_id, row.piece_product_id]);
  const products = await fetchProductsByIds(productIds);
  let stockMap = new Map();
  if (locationId && productIds.length) {
    const { data: stocks, error: stockError } = await supabase.from("stocks").select("*").eq("location_id", locationId).in("product_id", [...new Set(productIds)]);
    throwIfSupabaseError(stockError, "Load conversion stock");
    stockMap = new Map((stocks || []).map((row) => [row.product_id, row]));
  }
  return (rules || []).map((row) => ({
    _id: row.id, id: row.id,
    cartonProduct: productAtLocation(products.get(row.carton_product_id), stockMap.get(row.carton_product_id)),
    pieceProduct: productAtLocation(products.get(row.piece_product_id), stockMap.get(row.piece_product_id)),
    piecesPerCarton: Number(row.pieces_per_carton), isActive: row.is_active,
    createdAt: row.created_at, updatedAt: row.updated_at,
  })).filter((rule) => rule.cartonProduct?.id && rule.pieceProduct?.id);
}

async function getConversionMeta(req, res, next) {
  try {
    const scope = await locationScope(req.user, req.query.locationId);
    const locationId = scope.selectedLocation?._id || scope.selectedLocation?.id || (scope.locations.length === 1 ? scope.locations[0]._id : null);
    const rules = await loadRules(locationId);
    return res.json({ success: true, data: { user: userPayload(req.user), locations: scope.locations, selectedLocation: scope.selectedLocation, rules } });
  } catch (error) { next(error); }
}

async function searchConversionProducts(req, res, next) {
  try {
    const locationId = requireUuid(req.query.locationId, "Location ID");
    await locationScope(req.user, locationId);
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q.length < 2) return res.json({ success: true, data: { products: [] } });
    const supabase = getSupabaseAdmin();
    const { data: barcodeRows, error: barcodeError } = await supabase.from("product_barcodes").select("product_id").ilike("barcode", `%${q}%`).limit(100);
    throwIfSupabaseError(barcodeError, "Search product barcodes");
    const ids = (barcodeRows || []).map((row) => row.product_id);
    const clauses = [`name.ilike.%${q}%`, `sku.ilike.%${q}%`];
    if (ids.length) clauses.push(`id.in.(${ids.join(",")})`);
    const { data: products, error } = await supabase.from("products")
      .select("id,name,sku,category,brand,unit,cost_price,selling_price,image_url,product_barcodes(barcode,is_primary),stocks(id,product_id,location_id,quantity_in_stock,reserved_quantity,available_quantity,average_cost,reorder_level)")
      .eq("is_active", true).eq("stocks.location_id", locationId).or(clauses.join(",")).order("name").limit(50);
    throwIfSupabaseError(error, "Search conversion products");
    const result = (products || []).map((row) => productAtLocation(row, row.stocks?.[0] || null));
    return res.json({ success: true, data: { products: result } });
  } catch (error) { next(error); }
}

async function createConversionRule(req, res, next) {
  try {
    const carton = requireUuid(req.body.cartonProductId || req.body.cartonProduct, "Carton product ID");
    const piece = requireUuid(req.body.pieceProductId || req.body.pieceProduct, "Piece product ID");
    if (carton === piece) throw apiError("Carton and piece products must be different.");
    const pieces = whole(req.body.piecesPerCarton, "Pieces per carton");
    if (pieces < 2) throw apiError("Pieces per carton must be at least 2.");
    const supabase = getSupabaseAdmin();
    const products = await fetchProductsByIds([carton, piece]);
    if (products.size !== 2) throw apiError("One or both products could not be found.", 404);
    const actor = req.user.id || req.user._id;
    const { data, error } = await supabase.from("product_conversion_rules").insert({
      carton_product_id: carton, piece_product_id: piece, pieces_per_carton: pieces,
      is_active: true, created_by: actor, updated_by: actor,
    }).select("id").single();
    throwIfSupabaseError(error, "Create conversion rule");
    return res.status(201).json({ success: true, message: "Conversion rule created successfully.", data: { ruleId: data.id } });
  } catch (error) { next(error); }
}

async function updateConversionRule(req, res, next) {
  try {
    const id = requireUuid(req.params.ruleId, "Rule ID");
    const pieces = whole(req.body.piecesPerCarton, "Pieces per carton");
    if (pieces < 2) throw apiError("Pieces per carton must be at least 2.");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("product_conversion_rules").update({ pieces_per_carton: pieces, updated_by: req.user.id || req.user._id }).eq("id", id).eq("is_active", true).select("id").maybeSingle();
    throwIfSupabaseError(error, "Update conversion rule");
    if (!data) throw apiError("Active conversion rule not found.", 404);
    return res.json({ success: true, message: "Conversion ratio updated successfully." });
  } catch (error) { next(error); }
}

async function archiveConversionRule(req, res, next) {
  try {
    const id = requireUuid(req.params.ruleId, "Rule ID");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("product_conversion_rules").update({ is_active: false, updated_by: req.user.id || req.user._id }).eq("id", id).select("id").maybeSingle();
    throwIfSupabaseError(error, "Archive conversion rule");
    if (!data) throw apiError("Conversion rule not found.", 404);
    return res.json({ success: true, message: "Conversion rule archived successfully." });
  } catch (error) { next(error); }
}

function throwConversionRpcError(error) {
  if (!error) return;
  const message = String(error.message || error.error_description || error.msg || "Stock conversion failed.");
  if (/insufficient available (carton|piece) stock/i.test(message)) {
    throw apiError(message, 409);
  }
  if (/active conversion rule not found/i.test(message)) {
    throw apiError("Active conversion rule not found.", 404);
  }
  if (/invalid conversion direction|carton quantity must be greater than zero/i.test(message)) {
    throw apiError(message, 400);
  }
  throwIfSupabaseError(error, "Convert product stock");
}

async function convertStock(req, res, next) {
  try {
    const ruleId = requireUuid(req.body.ruleId, "Rule ID");
    const locationId = requireUuid(req.body.locationId, "Location ID");
    await locationScope(req.user, locationId);
    const direction = String(req.body.direction || "");
    if (!['carton_to_pieces','pieces_to_carton'].includes(direction)) throw apiError("Invalid conversion direction.");
    const cartonQuantity = positive(req.body.cartonQuantity, "Carton quantity");
    if (!Number.isInteger(cartonQuantity)) throw apiError("Carton quantity must be a whole number.");
    const reason = text(req.body.reason, 500, true, "Conversion reason");
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("convert_product_stock", {
      p_rule_id: ruleId, p_location_id: locationId, p_direction: direction,
      p_carton_quantity: cartonQuantity, p_reason: reason, p_actor_id: req.user.id || req.user._id,
    });
    throwConversionRpcError(error);
    return res.status(201).json({ success: true, message: "Stock conversion posted successfully.", data: { conversion: data } });
  } catch (error) { next(error); }
}

async function listConversions(req, res, next) {
  try {
    const paging = paginate(req.query, 20, 100);
    const scope = await locationScope(req.user, req.query.locationId);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("stock_conversions").select("*", { count: "exact" }).in("location_id", scope.locationIds);
    const direction = String(req.query.direction || "").trim();
    if (direction) {
      if (!['carton_to_pieces','pieces_to_carton'].includes(direction)) throw apiError("Invalid conversion direction.");
      query = query.eq("direction", direction);
    }
    if (req.query.dateFrom) query = query.gte("created_at", `${req.query.dateFrom}T00:00:00+01:00`);
    if (req.query.dateTo) query = query.lte("created_at", `${req.query.dateTo}T23:59:59.999+01:00`);
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q) query = query.or(`conversion_number.ilike.%${q}%,reason.ilike.%${q}%`);
    const { data: rows, error, count } = await query.order("created_at", { ascending: false }).range(paging.from, paging.to);
    throwIfSupabaseError(error, "Load stock conversion history");
    const [locations, users, products] = await Promise.all([
      fetchLocationsByIds((rows || []).map((row) => row.location_id)),
      fetchUsersByIds((rows || []).map((row) => row.performed_by)),
      fetchProductsByIds((rows || []).flatMap((row) => [row.carton_product_id, row.piece_product_id])),
    ]);
    const conversions = (rows || []).map((row) => ({
      _id: row.id, id: row.id, conversionNumber: row.conversion_number,
      location: mapLocation(locations.get(row.location_id)), direction: row.direction,
      cartonProduct: mapProduct(products.get(row.carton_product_id)), pieceProduct: mapProduct(products.get(row.piece_product_id)),
      piecesPerCarton: Number(row.pieces_per_carton), cartonQuantity: num(row.carton_quantity), pieceQuantity: num(row.piece_quantity),
      cartonQuantityBefore: num(row.carton_quantity_before), cartonQuantityAfter: num(row.carton_quantity_after),
      pieceQuantityBefore: num(row.piece_quantity_before), pieceQuantityAfter: num(row.piece_quantity_after),
      cartonAverageCostBefore: num(row.carton_average_cost_before), cartonAverageCostAfter: num(row.carton_average_cost_after),
      pieceAverageCostBefore: num(row.piece_average_cost_before), pieceAverageCostAfter: num(row.piece_average_cost_after),
      reason: row.reason, performedBy: mapUser(users.get(row.performed_by)), createdAt: row.created_at,
    }));
    return res.json({ success: true, data: { conversions, selectedLocation: scope.selectedLocation, pagination: paginationPayload(paging, count || 0) } });
  } catch (error) { next(error); }
}

module.exports = { getConversionMeta, searchConversionProducts, createConversionRule, updateConversionRule, archiveConversionRule, convertStock, listConversions };
