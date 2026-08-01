const express = require("express");
const {
  getReportMeta,
  getProfitLoss,
  getStockValuation,
  exportProfitLossExcel,
  exportProfitLossPdf,
  exportStockValuationExcel,
  exportStockValuationPdf,
} = require("../controllers/reportController");
const {
  requireFinancialAccess,
} = require("../middleware/financialAccess");

const router = express.Router();
router.use(requireFinancialAccess);

router.get("/meta", getReportMeta);
router.get("/profit-loss", getProfitLoss);
router.get("/profit-loss/excel", exportProfitLossExcel);
router.get("/profit-loss/pdf", exportProfitLossPdf);
router.get("/stock-valuation", getStockValuation);
router.get("/stock-valuation/excel", exportStockValuationExcel);
router.get("/stock-valuation/pdf", exportStockValuationPdf);

module.exports = router;
