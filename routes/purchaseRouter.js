const express = require("express");
const {
  amendPostedInvoice, listInvoiceAmendments, listSupplierPaymentQueue,
  recordSupplierPayment, financeAction, getInvoiceFinance, financeReport,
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
router.get("/payment-centre", listSupplierPaymentQueue);
router.get("/finance/report/:report", financeReport);
router.get("/:invoiceId/finance", getInvoiceFinance);
router.post("/:invoiceId/finance", financeAction);
router.get("/:invoiceId/amendments", listInvoiceAmendments);
router.post("/:invoiceId/amendments", amendPostedInvoice);
router.get("/:invoiceId", getPurchaseInvoice);
router.patch("/:invoiceId", updatePurchaseInvoice);
router.delete("/:invoiceId", deletePurchaseInvoice);
router.post("/:invoiceId/payments", recordSupplierPayment);
router.post("/:invoiceId/post", postPurchaseInvoice);
router.post("/:invoiceId/void", voidPurchaseInvoice);

module.exports = router;
