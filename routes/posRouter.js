const express = require("express");

const {
  getPosSession,
  getPosCatalog,
} = require("../controllers/posController");

const router = express.Router();

router.get("/session", getPosSession);
router.get("/catalog", getPosCatalog);

module.exports = router;
