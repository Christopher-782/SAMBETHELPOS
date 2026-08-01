"use strict";

const {
  getSupabaseAdmin,
  throwIfSupabaseError,
} = require("../config/supabase");
const {
  getAccessibleLocations,
  isUuid,
  userCanAccessLocation,
} = require("../utils/locationAccess");

function emptySummary() {
  return {
    salesToday: 0,
    transactionsToday: 0,
    averageTransaction: 0,
    reorderCount: 0,
    periodSales: 0,
    dailyAverage: 0,
  };
}

async function getDashboardHome(req, res, next) {
  try {
    const requestedDays = Number.parseInt(req.query.days, 10);
    const days = Number.isFinite(requestedDays)
      ? Math.min(Math.max(requestedDays, 1), 30)
      : 30;

    const accessibleLocations = await getAccessibleLocations(req.user);
    if (!accessibleLocations.length) {
      return res.status(403).json({
        success: false,
        message: "You do not have access to any active location.",
      });
    }

    const requestedLocationId = String(req.query.locationId || "").trim();
    let selectedLocation = null;

    if (requestedLocationId) {
      if (!isUuid(requestedLocationId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid location ID.",
        });
      }

      if (!userCanAccessLocation(req.user, requestedLocationId)) {
        return res.status(403).json({
          success: false,
          message: "You do not have access to this location.",
        });
      }

      selectedLocation = accessibleLocations.find(
        (location) => String(location.id || location._id) === requestedLocationId,
      );

      if (!selectedLocation) {
        return res.status(404).json({
          success: false,
          message: "The selected location is unavailable or inactive.",
        });
      }
    }

    const locationIds = accessibleLocations.map(
      (location) => location.id || location._id,
    );

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("dashboard_home", {
      p_location_ids: locationIds,
      p_selected_location_id: selectedLocation?.id || selectedLocation?._id || null,
      p_days: days,
    });

    throwIfSupabaseError(error, "Load dashboard");

    const dashboard = data && typeof data === "object" ? data : {};
    const activeLocation = selectedLocation ||
      (accessibleLocations.length === 1 ? accessibleLocations[0] : null);

    return res.status(200).json({
      success: true,
      data: {
        user: {
          id: req.user.id,
          _id: req.user.id,
          username: req.user.username,
          firstName: req.user.firstName,
          lastName: req.user.lastName,
          email: req.user.email,
          role: req.user.role,
          hasAllLocationAccess: req.user.hasAllLocationAccess === true,
          locationAccess: accessibleLocations,
          locationName: activeLocation?.name || "All locations",
        },
        locations: accessibleLocations,
        locationId: activeLocation?.id || activeLocation?._id || "",
        location: activeLocation,
        activeLocation,
        selectedLocation,
        days: Number(dashboard.days) || days,
        summary: {
          ...emptySummary(),
          ...(dashboard.summary || {}),
        },
        salesTrend: Array.isArray(dashboard.salesTrend)
          ? dashboard.salesTrend
          : [],
        reorderAlerts: Array.isArray(dashboard.reorderAlerts)
          ? dashboard.reorderAlerts
          : [],
      },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getDashboardHome,
};
