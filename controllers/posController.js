"use strict";

const { lookupProducts } = require("../utils/productLookup");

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
    const { location, rows } = await lookupProducts(req.user, req.query.locationId, req.query.q);
    const products = rows.map((row) => ({
      productId: row.id,
      _id: row.id,
      name: row.name,
      sku: row.sku,
      barcode: row.barcodes?.[0] || "",
      barcodes: row.barcodes || [],
      exactCode: row.exact_code === true,
      exactCodeCount: Number(row.exact_code_count),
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
