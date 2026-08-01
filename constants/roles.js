"use strict";

const ROLES = Object.freeze({
  DIRECTOR: "director",
  MANAGER: "manager",
  SUPERVISOR: "supervisor",
  CASHIER: "cashier",
});

const LEGACY_ROLE_ALIASES = Object.freeze({
  admin: ROLES.MANAGER,
  manager1: ROLES.MANAGER,
  manager2: ROLES.MANAGER,
  sales_associate: ROLES.CASHIER,
});

const ROLE_VALUES = Object.freeze(Object.values(ROLES));

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase().replaceAll("-", "_");
  return LEGACY_ROLE_ALIASES[role] || role;
}

function isRole(value, expected) {
  return normalizeRole(value) === expected;
}

module.exports = {
  ROLES,
  ROLE_VALUES,
  LEGACY_ROLE_ALIASES,
  normalizeRole,
  isRole,
};
