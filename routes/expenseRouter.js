const express = require("express");
const {
  getExpenseMeta,
  listExpenses,
  createExpense,
  getExpense,
  updateExpense,
  voidExpense,
} = require("../controllers/expenseController");
const {
  requireFinancialAccess,
} = require("../middleware/financialAccess");

const router = express.Router();
router.use(requireFinancialAccess);

router.get("/meta", getExpenseMeta);
router.get("/", listExpenses);
router.post("/", createExpense);
router.get("/:expenseId", getExpense);
router.patch("/:expenseId", updateExpense);
router.post("/:expenseId/void", voidExpense);
router.delete("/:expenseId", voidExpense);

module.exports = router;
