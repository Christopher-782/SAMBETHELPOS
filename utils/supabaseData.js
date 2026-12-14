"use strict";

const crypto = require("node:crypto");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { getAccessibleLocations, userCanAccessLocation, isUuid } = require("./locationAccess");

const PRODUCT_UNITS = Object.freeze([
  "piece", "pack", "carton", "bottle", "sachet", "bag",
  "kg", "gram", "litre", "millilitre", "dozen",
]);

const MOVEMENT_TYPES = Object.freeze([
  "opening_stock", "adjustment_in", "adjustment_out", "sale",
  "sale_void", "receipt", "purchase_void", "invoice_amendment", "supplier_return", "transfer_reserved",
  "transfer_reservation_released", "transfer_out", "transfer_in",
  "conversion_out", "conversion_in",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function apiError(message, status = 400, code = null) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function text(value, max = 500, required = false, label = "Value") {
  const result = String(value ?? "").trim();
  if (required && !result) throw apiError(`${label} is required.`);
  if (result.length > max) throw apiError(`${label} cannot exceed ${max} characters.`);
  return result;
}

function num(value, fallback = 0) {
  const result = Number(String(value ?? "").replaceAll(",", ""));
  return Number.isFinite(result) ? result : fallback;
}

function nonNegative(value, label, fallback = 0) {
  const result = num(value, Number.NaN);
  if (!Number.isFinite(result) || result < 0) {
    throw apiError(`${label} must be a non-negative number.`);
  }
  return result;
}

function positive(value, label) {
  const result = num(value, Number.NaN);
  if (!Number.isFinite(result) || result <= 0) {
    throw apiError(`${label} must be greater than zero.`);
  }
  return result;
}

function whole(value, label, fallback = 0) {
  const result = Number(value === "" || value == null ? fallback : value);
  if (!Number.isInteger(result) || result < 0) {
    throw apiError(`${label} must be a whole number.`);
  }
  return result;
}

function bool(value, fallback = false) {
  if (value === true || value === "true" || value === 1 || value === "1") return true;
  if (value === false || value === "false" || value === 0 || value === "0") return false;
  return fallback;
}

function requireUuid(value, label = "ID") {
  const id = String(value || "").trim();
  if (!UUID_RE.test(id)) throw apiError(`${label} is invalid.`);
  return id;
}

function compactUuid(prefix) {
  return `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
}

function paginate(query, defaultLimit = 20, maxLimit = 200) {
  const viewAll = String(query.limit || "").toLowerCase() === "all";
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
  const limit = viewAll
    ? Math.min(Number(process.env.MAX_VIEW_ALL_ROWS) || 5000, 20000)
    : Math.min(Math.max(Number.parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  const from = viewAll ? 0 : (page - 1) * limit;
  const to = from + limit - 1;
  return { page, limit, from, to, viewAll };
}

function paginationPayload({ page, limit, viewAll }, totalRecords) {
  const totalPages = viewAll ? 1 : Math.max(Math.ceil(totalRecords / limit), 1);
  return {
    page,
    limit: viewAll ? "all" : limit,
    viewAll,
    totalRecords,
    totalPages,
    hasPreviousPage: !viewAll && page > 1,
    hasNextPage: !viewAll && page < totalPages,
  };
}

function mapLocation(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    code: row.code,
    type: row.type,
    address: row.address,
    region: row.region,
    isActive: row.is_active !== false,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    authUserId: row.auth_user_id || null,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    role: row.role,
    isActive: row.is_active !== false,
    hasAllLocationAccess: row.has_all_location_access === true || row.role === "director",
    lastLoginAt: row.last_login_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapBarcodeRows(rows = []) {
  return rows
    .filter((row) => row?.barcode)
    .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)))
    .map((row) => String(row.barcode));
}

function mapStock(row) {
  if (!row) return null;
  const location = mapLocation(row.location || row.locations);
  return {
    _id: row.id,
    id: row.id,
    product: row.product_id,
    location: location || row.location_id,
    locationId: row.location_id,
    quantityInStock: num(row.quantity_in_stock),
    reservedQuantity: num(row.reserved_quantity),
    availableQuantity: num(row.available_quantity, Math.max(num(row.quantity_in_stock) - num(row.reserved_quantity), 0)),
    averageCost: num(row.average_cost),
    lastPurchasePrice: row.last_purchase_price == null ? null : num(row.last_purchase_price),
    reorderLevel: num(row.reorder_level),
    maximumStockLevel: row.maximum_stock_level == null ? null : num(row.maximum_stock_level),
    lastRestockedAt: row.last_restocked_at || null,
    lastSoldAt: row.last_sold_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapProduct(row, stockRows = null, barcodeRows = null) {
  if (!row) return null;
  const embeddedBarcodes = barcodeRows || row.product_barcodes || row.barcodes || [];
  const barcodes = Array.isArray(embeddedBarcodes)
    ? embeddedBarcodes.map((item) => typeof item === "string" ? item : item?.barcode).filter(Boolean)
    : [];
  const embeddedStocks = stockRows || row.stocks || [];
  const stocks = Array.isArray(embeddedStocks) ? embeddedStocks.map(mapStock).filter(Boolean) : [];
  const quantityInStock = stocks.reduce((sum, item) => sum + num(item.quantityInStock), 0);
  const reservedQuantity = stocks.reduce((sum, item) => sum + num(item.reservedQuantity), 0);
  const availableQuantity = stocks.reduce((sum, item) => sum + num(item.availableQuantity), 0);
  const hasLowStock = stocks.some((item) => item.availableQuantity > 0 && item.availableQuantity <= item.reorderLevel);
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    sku: row.sku,
    barcode: barcodes[0] || "",
    barcodes,
    category: row.category || "Uncategorised",
    brand: row.brand || "",
    description: row.description || "",
    unit: row.unit || "piece",
    costPrice: num(row.cost_price),
    sellingPrice: num(row.selling_price),
    lastPurchasePrice: row.last_purchase_price == null ? null : num(row.last_purchase_price),
    lastPurchasedAt: row.last_purchased_at || null,
    imageUrl: row.image_url || "",
    isActive: row.is_active !== false,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    stocks,
    quantityInStock,
    reservedQuantity,
    availableQuantity,
    hasLowStock,
    isOutOfStock: availableQuantity <= 0,
    stockLocationCount: stocks.length,
  };
}

function mapSupplier(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    supplierCode: row.supplier_code,
    name: row.name,
    phone: row.phone || "",
    email: row.email || "",
    contactPerson: row.contact_person || "",
    address: row.address || "",
    taxId: row.tax_id || "",
    notes: row.notes || "",
    isActive: row.is_active !== false,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapMovement(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    movementNumber: row.movement_number,
    product: row.product ? mapProduct(row.product) : row.product_id,
    location: row.location ? mapLocation(row.location) : row.location_id,
    type: row.type,
    quantityChange: num(row.quantity_change),
    quantityBefore: num(row.quantity_before),
    quantityAfter: num(row.quantity_after),
    reservedChange: num(row.reserved_change),
    reservedBefore: num(row.reserved_before),
    reservedAfter: num(row.reserved_after),
    reason: row.reason,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    referenceNumber: row.reference_number || "",
    sourceLocation: row.source_location ? mapLocation(row.source_location) : row.source_location_id,
    destinationLocation: row.destination_location ? mapLocation(row.destination_location) : row.destination_location_id,
    performedBy: row.performed_by_user ? mapUser(row.performed_by_user) : row.performed_by,
    createdAt: row.created_at,
  };
}

async function locationScope(user, requestedLocationId = "", { includeAllActiveForDirector = false } = {}) {
  const locations = await getAccessibleLocations(user);
  if (!locations.length) throw apiError("You do not have access to an active location.", 403);
  const requested = String(requestedLocationId || "").trim();
  if (requested) {
    if (!isUuid(requested)) throw apiError("The selected location ID is invalid.");
    if (!userCanAccessLocation(user, requested)) throw apiError("You do not have access to the selected location.", 403);
    const selectedLocation = locations.find((location) => String(location._id || location.id) === requested);
    if (!selectedLocation) throw apiError("The selected location is unavailable.", 404);
    return { locations, selectedLocation, locationIds: [requested] };
  }
  if (locations.length === 1) {
    return { locations, selectedLocation: locations[0], locationIds: [locations[0]._id || locations[0].id] };
  }
  return {
    locations,
    selectedLocation: null,
    locationIds: locations.map((location) => location._id || location.id),
  };
}

async function allActiveLocations() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("locations")
    .select("id,name,code,type,address,region,is_active,created_at,updated_at")
    .eq("is_active", true)
    .order("type")
    .order("name");
  throwIfSupabaseError(error, "Load active locations");
  return (data || []).map(mapLocation);
}

async function fetchUsersByIds(ids = []) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("app_users")
    .select("id,auth_user_id,username,first_name,last_name,email,role,is_active,has_all_location_access,last_login_at,created_at,updated_at")
    .in("id", unique);
  throwIfSupabaseError(error, "Load users");
  return new Map((data || []).map((row) => [row.id, mapUser(row)]));
}

async function fetchLocationsByIds(ids = []) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("locations")
    .select("id,name,code,type,address,region,is_active,created_at,updated_at")
    .in("id", unique);
  throwIfSupabaseError(error, "Load locations");
  return new Map((data || []).map((row) => [row.id, mapLocation(row)]));
}

async function fetchProductsByIds(ids = [], { includeBarcodes = true } = {}) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("products")
    .select("id,name,sku,category,brand,description,unit,cost_price,selling_price,last_purchase_price,last_purchased_at,image_url,is_active,created_at,updated_at")
    .in("id", unique);
  throwIfSupabaseError(error, "Load products");
  let barcodeMap = new Map();
  if (includeBarcodes) {
    const { data: barcodeRows, error: barcodeError } = await supabase
      .from("product_barcodes")
      .select("product_id,barcode,is_primary,created_at")
      .in("product_id", unique)
      .order("is_primary", { ascending: false })
      .order("created_at");
    throwIfSupabaseError(barcodeError, "Load product barcodes");
    barcodeMap = (barcodeRows || []).reduce((map, row) => {
      if (!map.has(row.product_id)) map.set(row.product_id, []);
      map.get(row.product_id).push(row);
      return map;
    }, new Map());
  }
  return new Map((data || []).map((row) => [row.id, mapProduct(row, [], barcodeMap.get(row.id) || [])]));
}

async function fetchAllPages(builder, pageSize = 1000, maximum = 100000) {
  const rows = [];
  for (let from = 0; from < maximum; from += pageSize) {
    const { data, error } = await builder(from, from + pageSize - 1);
    throwIfSupabaseError(error, "Load paged data");
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

function dateRangeFromQuery(query, fieldPrefix = "") {
  const fromValue = query.dateFrom || query.from || "";
  const toValue = query.dateTo || query.to || "";
  const result = {};
  if (fromValue) {
    const date = new Date(`${fromValue}T00:00:00+01:00`);
    if (Number.isNaN(date.getTime())) throw apiError("Start date is invalid.");
    result.from = date.toISOString();
  }
  if (toValue) {
    const date = new Date(`${toValue}T00:00:00+01:00`);
    if (Number.isNaN(date.getTime())) throw apiError("End date is invalid.");
    date.setDate(date.getDate() + 1);
    result.toExclusive = date.toISOString();
  }
  return result;
}

module.exports = {
  PRODUCT_UNITS,
  MOVEMENT_TYPES,
  apiError,
  text,
  num,
  nonNegative,
  positive,
  whole,
  bool,
  requireUuid,
  compactUuid,
  paginate,
  paginationPayload,
  mapLocation,
  mapUser,
  mapStock,
  mapProduct,
  mapSupplier,
  mapMovement,
  mapBarcodeRows,
  locationScope,
  allActiveLocations,
  fetchUsersByIds,
  fetchLocationsByIds,
  fetchProductsByIds,
  fetchAllPages,
  dateRangeFromQuery,
};
