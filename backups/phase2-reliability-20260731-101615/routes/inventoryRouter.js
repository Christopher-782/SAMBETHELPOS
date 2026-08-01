const express = require("express");
const multer = require("multer");

const {
  getInventoryMeta,
  listProducts,
  listLabelCategoryProducts,
  getProduct,
  createProduct,
  updateProduct,
  deleteProduct,
  adjustProductStock,
  listProductHistory,
  searchTransferProducts,
  createTransfer,
  listTransfers,
  getTransfer,
  updateTransfer,
  acceptTransfer,
  rejectTransfer,
  cancelTransfer,
  listStockMovements,
} = require("../controllers/inventoryController");

const {
  requireInventoryAccess,
} = require("../middleware/inventoryAccess");
const {
  downloadImportTemplate,
  importProducts,
  getProductImportStatus,
  downloadProductImportErrors,
  listProductImports,
  cancelProductImport,
  exportProducts,
} = require("../controllers/productBulkController");


const {
  getConversionMeta,
  searchConversionProducts,
  createConversionRule,
  updateConversionRule,
  archiveConversionRule,
  convertStock,
  listConversions,
} = require("../controllers/conversionController");

const productUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    const extension = String(file.originalname || "")
      .toLowerCase()
      .split(".")
      .pop();
    const allowedExtensions = new Set(["xlsx", "xlsm", "csv"]);

    if (!allowedExtensions.has(extension)) {
      const error = new Error(
        "Product imports must use an .xlsx, .xlsm or .csv file.",
      );
      error.status = 400;
      return callback(error);
    }

    callback(null, true);
  },
});

const router = express.Router();

router.use(requireInventoryAccess);

router.get("/meta", getInventoryMeta);


router.get("/conversions/meta", getConversionMeta);
router.get("/conversions/products", searchConversionProducts);
router.get("/conversions/history", listConversions);
router.post("/conversions/rules", createConversionRule);
router.patch("/conversions/rules/:ruleId", updateConversionRule);
router.delete("/conversions/rules/:ruleId", archiveConversionRule);
router.post("/conversions", convertStock);

router.get("/products/label-category", listLabelCategoryProducts);
router.get("/products/import-template", downloadImportTemplate);
router.get("/products/export", exportProducts);
router.get("/products/imports", listProductImports);
router.get("/products/imports/:importId/status", getProductImportStatus);
router.get("/products/imports/:importId/errors.csv", downloadProductImportErrors);
router.post("/products/imports/:importId/cancel", cancelProductImport);
router.post(
  "/products/import",
  productUpload.single("file"),
  importProducts,
);
router.get("/products/search", searchTransferProducts);
router.get("/products", listProducts);
router.post("/products", createProduct);
router.get("/products/:productId", getProduct);
router.patch("/products/:productId", updateProduct);
router.delete("/products/:productId", deleteProduct);
router.post("/products/:productId/adjust-stock", adjustProductStock);
router.get("/products/:productId/history", listProductHistory);

router.get("/transfers", listTransfers);
router.post("/transfers", createTransfer);
router.get("/transfers/:transferId", getTransfer);
router.patch("/transfers/:transferId", updateTransfer);
router.post("/transfers/:transferId/accept", acceptTransfer);
router.post("/transfers/:transferId/reject", rejectTransfer);
router.post("/transfers/:transferId/cancel", cancelTransfer);

// Deleting a transfer is an audited cancellation. No inventory history is lost.
router.delete("/transfers/:transferId", cancelTransfer);

router.get("/movements", listStockMovements);

module.exports = router;
