"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { userCanAccessLocation, getAccessibleLocations, isUuid } = require("../utils/locationAccess");

function serialiseCurrentUser(user) {
  return {
    _id: user.id || user._id,
    id: user.id || user._id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    isActive: user.isActive !== false,
    locationAccess: (user.locationAccess || []).map((location) => location._id || location.id || location),
    hasAllLocationAccess: Boolean(user.hasAllLocationAccess),
  };
}

function getPosSession(req, res) {
  return res.status(200).json({ success: true, data: { user: serialiseCurrentUser(req.user) } });
}

async function getPosCatalog(req, res, next) {
  try {
    const locationId = String(req.query.locationId || "").trim();
    const search = String(req.query.q || "").trim();
    if (!isUuid(locationId)) return res.status(400).json({ success: false, message: "A valid location ID is required." });
    if (!userCanAccessLocation(req.user, locationId)) return res.status(403).json({ success: false, message: "You do not have access to this location." });

    const locations = await getAccessibleLocations(req.user);
    const location = locations.find((item) => String(item._id || item.id) === locationId);
    if (!location) return res.status(404).json({ success: false, message: "Location unavailable." });
    if (!search) return res.status(200).json({ success: true, data: { location, products: [], count: 0 } });

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("pos_catalog", {
      p_location_id: locationId,
      p_query: search,
      p_limit: 100,
    });
    throwIfSupabaseError(error, "Search POS catalogue");

    const productIds = (data || []).map((row) => row.id);
    let barcodeRows = [];
    if (productIds.length) {
      const response = await supabase
        .from("product_barcodes")
        .select("product_id,barcode,is_primary,created_at")
        .in("product_id", productIds)
        .order("is_primary", { ascending: false })
        .order("created_at");
      throwIfSupabaseError(response.error, "Load POS barcodes");
      barcodeRows = response.data || [];
    }
    const barcodeMap = barcodeRows.reduce((map, row) => {
      if (!map.has(row.product_id)) map.set(row.product_id, []);
      map.get(row.product_id).push(row.barcode);
      return map;
    }, new Map());

    const products = (data || []).map((row) => ({
      productId: row.id,
      _id: row.id,
      name: row.name,
      sku: row.sku,
      barcode: row.primary_barcode || barcodeMap.get(row.id)?.[0] || "",
      barcodes: barcodeMap.get(row.id) || (row.primary_barcode ? [row.primary_barcode] : []),
      category: row.category || "Uncategorised",
      brand: row.brand || "",
      unit: row.unit || "piece",
      sellingPrice: Number(row.selling_price) || 0,
      costPrice: Number(row.cost_price) || 0,
      imageUrl: row.image_url || "",
      physicalQuantity: Number(row.quantity_in_stock ?? row.available_quantity) || 0,
      reservedQuantity: Number(row.reserved_quantity) || 0,
      quantityInStock: Number(row.available_quantity) || 0,
      reorderLevel: Number(row.reorder_level) || 0,
      maximumStockLevel: row.maximum_stock_level == null ? null : Number(row.maximum_stock_level),
      available: Number(row.available_quantity) > 0,
    }));

    return res.status(200).json({ success: true, data: { location, products, count: products.length } });
  } catch (error) {
    next(error);
  }
}

module.exports = { getPosSession, getPosCatalog };
