"use strict";

const { ROLES } = require("../constants/roles");

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_PATTERN.test(String(value || "").trim());
}

function hasAllLocationAccess(user) {
  return Boolean(
    user &&
      (user.hasAllLocationAccess === true || user.role === ROLES.DIRECTOR),
  );
}

function locationIdOf(location) {
  return String(location?._id || location?.id || location || "");
}

function userCanAccessLocation(user, locationId) {
  if (!user || !isUuid(locationId)) return false;
  if (hasAllLocationAccess(user)) return true;

  return (user.locationAccess || []).some(
    (location) => locationIdOf(location) === String(locationId),
  );
}

async function getAccessibleLocations(user) {
  if (!user) return [];

  return (Array.isArray(user.locationAccess) ? user.locationAccess : [])
    .filter((location) => location?.isActive !== false)
    .map((location) => ({
      ...location,
      _id: location._id || location.id,
      id: location.id || location._id,
      isActive: location.isActive !== false,
      status: location.isActive === false ? "Inactive" : "Active",
    }))
    .sort((a, b) => {
      const typeComparison = String(a.type || "").localeCompare(
        String(b.type || ""),
      );
      return typeComparison || String(a.name || "").localeCompare(String(b.name || ""));
    });
}

module.exports = {
  isUuid,
  hasAllLocationAccess,
  userCanAccessLocation,
  getAccessibleLocations,
};
