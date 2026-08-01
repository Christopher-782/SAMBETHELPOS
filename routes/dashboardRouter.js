const express = require("express");

const { getDashboardHome } = require("../controllers/dashboardController");

const router = express.Router();

router.get("/home", getDashboardHome);

module.exports = router;
