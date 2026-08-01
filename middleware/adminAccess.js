"use strict";

const { ROLES, normalizeRole } = require("../constants/roles");
const { PERMISSIONS, hasPermission } = require("../constants/permissions");

const ADMIN_ROLES = new Set([ROLES.DIRECTOR, ROLES.MANAGER]);
const ANNOUNCEMENT_ROLES = new Set([ROLES.DIRECTOR, ROLES.MANAGER]);

function canManageAdministration(user) {
  return hasPermission(user, PERMISSIONS.USERS_MANAGE);
}

function canSendPopupAnnouncement(user) {
  return hasPermission(user, PERMISSIONS.ANNOUNCEMENTS_SEND);
}

function requireAdminDirector(req, res, next) {
  if (!canManageAdministration(req.user)) {
    return res.status(403).json({ success: false, message: "Administration is restricted to Directors and Managers." });
  }
  return next();
}

function requireDirector(req, res, next) {
  if (normalizeRole(req.user?.role) !== ROLES.DIRECTOR) {
    return res.status(403).json({ success: false, message: "Only a Director can manage locations or company-wide settings." });
  }
  return next();
}

function requireAnnouncementAccess(req, res, next) {
  if (!canSendPopupAnnouncement(req.user)) {
    return res.status(403).json({ success: false, message: "Only Directors and Managers can send announcements." });
  }
  return next();
}

module.exports = {
  ADMIN_ROLES,
  ANNOUNCEMENT_ROLES,
  canManageAdministration,
  canSendPopupAnnouncement,
  requireAdminDirector,
  requireDirector,
  requireAnnouncementAccess,
};
