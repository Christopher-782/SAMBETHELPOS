"use strict";

const { ROLES, normalizeRole } = require("./roles");

const PERMISSIONS = Object.freeze({
  DASHBOARD_VIEW: "dashboard.view",
  POS_USE: "pos.use",
  SALES_VIEW: "sales.view",
  SALES_MANAGE: "sales.manage",
  INVENTORY_MANAGE: "inventory.manage",
  PURCHASES_MANAGE: "purchases.manage",
  EXPENSES_MANAGE: "expenses.manage",
  REPORTS_VIEW: "reports.view",
  CHAT_USE: "chat.use",
  ANNOUNCEMENTS_SEND: "announcements.send",
  USERS_MANAGE: "users.manage",
  HR_MANAGE: "hr.manage",
  LOCATIONS_MANAGE: "locations.manage",
  SETTINGS_MANAGE: "settings.manage",
  AUDIT_VIEW: "audit.view",
  DISCOUNTS_APPLY: "discounts.apply",
});

const ALL_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));

const ROLE_PERMISSIONS = Object.freeze({
  [ROLES.DIRECTOR]: Object.freeze([...ALL_PERMISSIONS]),
  [ROLES.MANAGER]: Object.freeze([
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.POS_USE,
    PERMISSIONS.SALES_VIEW,
    PERMISSIONS.SALES_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.PURCHASES_MANAGE,
    PERMISSIONS.EXPENSES_MANAGE,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.CHAT_USE,
    PERMISSIONS.ANNOUNCEMENTS_SEND,
    PERMISSIONS.USERS_MANAGE,
    PERMISSIONS.HR_MANAGE,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.DISCOUNTS_APPLY,
  ]),
  [ROLES.SUPERVISOR]: Object.freeze([
    PERMISSIONS.POS_USE,
    PERMISSIONS.SALES_VIEW,
    PERMISSIONS.SALES_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.PURCHASES_MANAGE,
    PERMISSIONS.EXPENSES_MANAGE,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.CHAT_USE,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.DISCOUNTS_APPLY,
  ]),
  [ROLES.CASHIER]: Object.freeze([
    PERMISSIONS.POS_USE,
  ]),
});

function permissionsForRole(role) {
  return ROLE_PERMISSIONS[normalizeRole(role)] || [];
}

function hasPermission(userOrRole, permission) {
  const role = typeof userOrRole === "string" ? userOrRole : userOrRole?.role;
  return permissionsForRole(role).includes(permission);
}

function defaultRouteForRole(role) {
  switch (normalizeRole(role)) {
    case ROLES.CASHIER:
      return "/pos";
    case ROLES.SUPERVISOR:
      return "/products";
    case ROLES.DIRECTOR:
    case ROLES.MANAGER:
    default:
      return "/dashboard";
  }
}

module.exports = {
  PERMISSIONS,
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  permissionsForRole,
  hasPermission,
  defaultRouteForRole,
};
