"use strict";
const { getSupabaseAdmin, throwIfSupabaseError } = require('../config/supabase');
const { locationScope, requireUuid, apiError } = require('./supabaseData');

async function lookupProducts(user, rawLocation, rawQuery, mode = 'available') {
  const locationId = requireUuid(rawLocation, 'Location ID');
  const { selectedLocation: location } = await locationScope(user, locationId);
  const q = String(rawQuery || '').trim();
  if (q.length > 150) throw apiError('Search must be at most 150 characters.');
  if (!q) return { location, rows: [] };
  const { data, error } = await getSupabaseAdmin().rpc('app_product_lookup', {
    p_location_id: locationId, p_query: q, p_mode: mode, p_limit: 40,
  });
  throwIfSupabaseError(error, 'Search products (migration 014 required)');
  return { location, rows: data || [] };
}
module.exports = { lookupProducts };
