"use strict";

const { ROLES, normalizeRole } = require("../constants/roles");
const {
  PERMISSIONS,
  hasPermission,
  permissionsForRole,
  defaultRouteForRole,
} = require("../constants/permissions");
const { isUuid, userCanAccessLocation } = require("../utils/locationAccess");

function forbidden(res, message = "You do not have permission to perform this action.") {
  return res.status(403).json({
    success: false,
    code: "FORBIDDEN",
    message,
  });
}

function requirePermission(permission) {
  return function permissionMiddleware(req, res, next) {
    if (!hasPermission(req.user, permission)) return forbidden(res);
    return next();
  };
}

function requireAnyPermission(...permissions) {
  return function anyPermissionMiddleware(req, res, next) {
    if (!permissions.some((permission) => hasPermission(req.user, permission))) {
      return forbidden(res);
    }
    return next();
  };
}

function requirePagePermission(permission) {
  return function pagePermissionMiddleware(req, res, next) {
    if (hasPermission(req.user, permission)) return next();
    const target = defaultRouteForRole(req.user?.role);
    return res.redirect(303, `${target}?accessDenied=1`);
  };
}

function requireDirector(req, res, next) {
  if (normalizeRole(req.user?.role) !== ROLES.DIRECTOR) {
    return forbidden(res, "Only a Director can perform this action.");
  }
  return next();
}

function assignedLocationIds(user) {
  if (!user) return [];
  return [...new Set((user.locationAccess || [])
    .map((location) => String(location?.id || location?._id || location || ""))
    .filter(isUuid))];
}

function primaryAssignedLocationId(user) {
  return assignedLocationIds(user)[0] || null;
}

function isDirector(user) {
  return normalizeRole(user?.role) === ROLES.DIRECTOR;
}

function assertLocationAccess(user, locationId, label = "location") {
  const value = String(locationId || "").trim();
  if (!value) return;
  if (!isUuid(value)) {
    const error = new Error(`Invalid ${label} identifier.`);
    error.status = 400;
    throw error;
  }
  if (!userCanAccessLocation(user, value)) {
    const error = new Error(`You do not have access to the selected ${label}.`);
    error.status = 403;
    throw error;
  }
}

function requestLocationCandidates(req) {
  const values = [
    [req.params?.locationId, "location"],
    [req.query?.locationId, "location"],
    [req.query?.location, "location"],
    [req.body?.locationId, "location"],
    [req.body?.location_id, "location"],
    [req.body?.location, "location"],
    [req.body?.sourceLocationId, "source location"],
    [req.body?.source_location_id, "source location"],
    [req.body?.sourceLocation, "source location"],
  ];
  const seen = new Set();
  return values.filter(([value]) => {
    const text = String(value || "").trim();
    if (!text || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

function enforceLocationBoundary(req, res, next) {
  try {
    if (isDirector(req.user)) return next();
    for (const [value, label] of requestLocationCandidates(req)) {
      assertLocationAccess(req.user, value, label);
    }
    return next();
  } catch (error) {
    return res.status(error.status || 403).json({
      success: false,
      code: error.status === 400 ? "INVALID_LOCATION" : "LOCATION_FORBIDDEN",
      message: error.message,
    });
  }
}

function requireSingleAssignedLocation(req, res, next) {
  if (isDirector(req.user)) return next();
  const locations = assignedLocationIds(req.user);
  if (locations.length !== 1) {
    return res.status(403).json({
      success: false,
      code: "LOCATION_ASSIGNMENT_REQUIRED",
      message: "This account must be assigned to exactly one active location.",
    });
  }
  req.assignedLocationId = locations[0];
  return next();
}

function accessSnapshot(user) {
  const role = normalizeRole(user?.role);
  return {
    role,
    permissions: permissionsForRole(role),
    defaultRoute: defaultRouteForRole(role),
    locationIds: assignedLocationIds(user),
    hasAllLocationAccess: role === ROLES.DIRECTOR,
  };
}

module.exports = {
  PERMISSIONS,
  forbidden,
  requirePermission,
  requireAnyPermission,
  requirePagePermission,
  requireDirector,
  assignedLocationIds,
  primaryAssignedLocationId,
  isDirector,
  assertLocationAccess,
  enforceLocationBoundary,
  requireSingleAssignedLocation,
  accessSnapshot,
};
