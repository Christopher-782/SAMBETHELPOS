const express = require("express");
const {
  getPurchaseMeta,
  searchPurchaseProducts,
  searchSuppliers,
  createSupplier,
  quickCreatePurchaseProduct,
  listPurchaseInvoices,
  createPurchaseInvoice,
  getPurchaseInvoice,
  updatePurchaseInvoice,
  postPurchaseInvoice,
  voidPurchaseInvoice,
  deletePurchaseInvoice,
} = require("../controllers/purchaseController");
const { requireInventoryAccess } = require("../middleware/inventoryAccess");

const router = express.Router();
router.use(requireInventoryAccess);

router.get("/meta", getPurchaseMeta);
router.get("/products/search", searchPurchaseProducts);
router.post("/products/quick-create", quickCreatePurchaseProduct);
router.get("/suppliers/search", searchSuppliers);
router.post("/suppliers", createSupplier);
router.get("/", listPurchaseInvoices);
router.post("/", createPurchaseInvoice);
router.get("/:invoiceId", getPurchaseInvoice);
router.patch("/:invoiceId", updatePurchaseInvoice);
router.delete("/:invoiceId", deletePurchaseInvoice);
router.post("/:invoiceId/post", postPurchaseInvoice);
router.post("/:invoiceId/void", voidPurchaseInvoice);

module.exports = router;
