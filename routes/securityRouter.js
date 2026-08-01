"use strict";
const express = require("express");
const { getSession, listAuditLogs } = require("../controllers/securityController");
const { requirePermission, PERMISSIONS } = require("../middleware/authorization");
const router = express.Router();
router.get("/session", getSession);
router.get("/audit-logs", requirePermission(PERMISSIONS.AUDIT_VIEW), listAuditLogs);
module.exports = router;
