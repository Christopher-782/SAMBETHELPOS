"use strict";

const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const {
  num,
  mapLocation,
  mapUser,
  locationScope,
  fetchAllPages,
} = require("../utils/supabaseData");
const { resolvePeriod, previousPeriod } = require("../utils/period");

const PRODUCT_DETAIL_LIMIT = 500;
const STOCK_DETAIL_LIMIT = 1000;

function percent(numerator, denominator) {
  return denominator ? (num(numerator) / num(denominator)) * 100 : 0;
}

function moneyNumber(value) {
  return Math.round((num(value) + Number.EPSILON) * 100) / 100;
}

function userDisplayName(user) {
  const full = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
  return full || user?.username || user?.email || "System user";
}

async function getReportMeta(req, res, next) {
  try {
    const scope = await locationScope(req.user);
    const supabase = getSupabaseAdmin();
    const { data: categoryRows, error } = await supabase
      .from("products")
      .select("category")
      .eq("is_active", true)
      .order("category");
    throwIfSupabaseError(error, "Load report metadata");
    const categories = [...new Set((categoryRows || []).map((r) => r.category || "Uncategorised"))];
    return res.json({
      success: true,
      data: {
        user: mapUser(req.user),
        locations: scope.locations.map(mapLocation),
        categories,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function loadSales(period, locationIds) {
  const supabase = getSupabaseAdmin();
  return fetchAllPages((from, to) => {
    let query = supabase
      .from("sales")
      .select("id,sale_number,location_id,subtotal,discount_amount,tax_amount,grand_total,status,created_at,sale_items(id,product_id,product_name,sku,category,brand,unit,quantity,unit_price,cost_price,discount_amount,line_total)")
      .eq("status", "completed")
      .gte("created_at", period.from)
      .lt("created_at", period.toExclusive)
      .in("location_id", locationIds)
      .order("created_at", { ascending: true });
    return query.range(from, to);
  });
}

async function loadExpenses(period, locationIds) {
  const supabase = getSupabaseAdmin();
  return fetchAllPages((from, to) => supabase
    .from("expenses")
    .select("id,location_id,expense_date,category,amount,tax_amount,total_amount,status")
    .eq("status", "posted")
    .gte("expense_date", period.from)
    .lt("expense_date", period.toExclusive)
    .in("location_id", locationIds)
    .order("expense_date", { ascending: true })
    .range(from, to));
}

async function loadPurchases(period, locationIds) {
  const supabase = getSupabaseAdmin();
  return fetchAllPages((from, to) => supabase
    .from("purchase_invoices")
    .select("id,location_id,purchase_date,subtotal,discount_amount,tax_amount,total_amount,status")
    .eq("status", "posted")
    .gte("purchase_date", period.from)
    .lt("purchase_date", period.toExclusive)
    .in("location_id", locationIds)
    .order("purchase_date", { ascending: true })
    .range(from, to));
}

function aggregateProfitLossRows(sales, expenses, purchases) {
  const categories = new Map();
  const products = new Map();
  let grossSales = 0;
  let itemDiscounts = 0;
  let orderDiscounts = 0;
  let taxCollected = 0;
  let cogs = 0;
  let unitsSold = 0;

  for (const sale of sales) {
    const saleItems = sale.sale_items || [];
    const itemSubtotal = saleItems.reduce((sum, item) => sum + num(item.unit_price) * num(item.quantity), 0);
    const saleItemDiscounts = saleItems.reduce((sum, item) => sum + num(item.discount_amount), 0);
    grossSales += itemSubtotal || num(sale.subtotal) + num(sale.discount_amount);
    itemDiscounts += saleItemDiscounts;
    orderDiscounts += Math.max(num(sale.discount_amount) - saleItemDiscounts, 0);
    taxCollected += num(sale.tax_amount);

    for (const item of saleItems) {
      const quantity = num(item.quantity);
      const itemGross = num(item.unit_price) * quantity;
      const discount = num(item.discount_amount);
      const itemNet = num(item.line_total, itemGross - discount);
      const cost = num(item.cost_price) * quantity;
      const profit = itemNet - cost;
      unitsSold += quantity;
      cogs += cost;

      const categoryName = item.category || "Uncategorised";
      const category = categories.get(categoryName) || {
        category: categoryName,
        grossSales: 0,
        discounts: 0,
        netSales: 0,
        cogs: 0,
        grossProfit: 0,
        unitsSold: 0,
      };
      category.grossSales += itemGross;
      category.discounts += discount;
      category.netSales += itemNet;
      category.cogs += cost;
      category.grossProfit += profit;
      category.unitsSold += quantity;
      categories.set(categoryName, category);

      const productKey = item.product_id || `${item.sku}|${item.product_name}`;
      const product = products.get(productKey) || {
        productId: item.product_id || null,
        productName: item.product_name,
        sku: item.sku,
        category: categoryName,
        brand: item.brand || "",
        grossSales: 0,
        discounts: 0,
        netSales: 0,
        cogs: 0,
        grossProfit: 0,
        unitsSold: 0,
      };
      product.grossSales += itemGross;
      product.discounts += discount;
      product.netSales += itemNet;
      product.cogs += cost;
      product.grossProfit += profit;
      product.unitsSold += quantity;
      products.set(productKey, product);
    }
  }

  const expenseCategoriesMap = new Map();
  let operatingExpenses = 0;
  let expenseTax = 0;
  for (const expense of expenses) {
    const categoryName = expense.category || "Other operating expenses";
    const row = expenseCategoriesMap.get(categoryName) || {
      category: categoryName,
      count: 0,
      amount: 0,
      taxAmount: 0,
      total: 0,
    };
    row.count += 1;
    row.amount += num(expense.amount);
    row.taxAmount += num(expense.tax_amount);
    row.total += num(expense.total_amount);
    operatingExpenses += num(expense.total_amount);
    expenseTax += num(expense.tax_amount);
    expenseCategoriesMap.set(categoryName, row);
  }

  const purchasesTotal = purchases.reduce((sum, row) => sum + num(row.total_amount), 0);
  const purchaseTax = purchases.reduce((sum, row) => sum + num(row.tax_amount), 0);
  const netSales = grossSales - itemDiscounts - orderDiscounts;
  const grossProfit = netSales - cogs;
  const operatingProfit = grossProfit - operatingExpenses;
  const financeCosts = 0;
  const profitBeforeTax = operatingProfit - financeCosts;
  const incomeTaxExpense = 0;
  const profitForPeriod = profitBeforeTax - incomeTaxExpense;

  const summary = {
    grossSales: moneyNumber(grossSales),
    itemDiscounts: moneyNumber(itemDiscounts),
    orderDiscounts: moneyNumber(orderDiscounts),
    netSales: moneyNumber(netSales),
    taxCollected: moneyNumber(taxCollected),
    cogs: moneyNumber(cogs),
    grossProfit: moneyNumber(grossProfit),
    operatingExpenses: moneyNumber(operatingExpenses),
    operatingProfit: moneyNumber(operatingProfit),
    financeCosts: moneyNumber(financeCosts),
    profitBeforeTax: moneyNumber(profitBeforeTax),
    incomeTaxExpense: moneyNumber(incomeTaxExpense),
    profitForPeriod: moneyNumber(profitForPeriod),
    transactions: sales.length,
    unitsSold: moneyNumber(unitsSold),
    expenseCount: expenses.length,
    expenseTax: moneyNumber(expenseTax),
    purchases: moneyNumber(purchasesTotal),
    purchaseTax: moneyNumber(purchaseTax),
    purchaseInvoiceCount: purchases.length,
    grossMargin: moneyNumber(percent(grossProfit, netSales)),
    operatingMargin: moneyNumber(percent(operatingProfit, netSales)),
    netMargin: moneyNumber(percent(profitForPeriod, netSales)),
  };

  const categoryRows = [...categories.values()]
    .map((row) => ({ ...row, margin: moneyNumber(percent(row.grossProfit, row.netSales)) }))
    .sort((a, b) => b.grossProfit - a.grossProfit);
  const productRows = [...products.values()]
    .map((row) => ({ ...row, margin: moneyNumber(percent(row.grossProfit, row.netSales)) }))
    .sort((a, b) => b.grossProfit - a.grossProfit);
  const expenseCategories = [...expenseCategoriesMap.values()].sort((a, b) => b.total - a.total);

  return { summary, categories: categoryRows, products: productRows, expenseCategories };
}

function comparisonFor(current, previous, period) {
  const keys = ["netSales", "grossProfit", "operatingExpenses", "operatingProfit", "profitForPeriod", "transactions", "unitsSold"];
  const variance = {};
  const variancePercent = {};
  for (const key of keys) {
    variance[key] = moneyNumber(num(current[key]) - num(previous[key]));
    variancePercent[key] = num(previous[key]) === 0
      ? null
      : moneyNumber((variance[key] / Math.abs(num(previous[key]))) * 100);
  }
  return { period, summary: previous, variance, variancePercent };
}

async function buildProfitLossData(req, { includeAllProducts = false } = {}) {
  const period = resolvePeriod(req.query);
  const previous = previousPeriod(period);
  const scope = await locationScope(req.user, req.query.locationId);
  const [sales, expenses, purchases, previousSales, previousExpenses, previousPurchases] = await Promise.all([
    loadSales(period, scope.locationIds),
    loadExpenses(period, scope.locationIds),
    loadPurchases(period, scope.locationIds),
    loadSales(previous, scope.locationIds),
    loadExpenses(previous, scope.locationIds),
    loadPurchases(previous, scope.locationIds),
  ]);
  const currentData = aggregateProfitLossRows(sales, expenses, purchases);
  const previousData = aggregateProfitLossRows(previousSales, previousExpenses, previousPurchases);
  const locationLabel = scope.locations.length === 1 ? scope.locations[0].name : "All accessible locations";
  const productCount = currentData.products.length;
  const products = includeAllProducts ? currentData.products : currentData.products.slice(0, PRODUCT_DETAIL_LIMIT);
  return {
    status: "Unaudited management report",
    period,
    locationLabel,
    locationIds: scope.locationIds,
    generatedAt: new Date().toISOString(),
    generatedBy: userDisplayName(req.user),
    summary: currentData.summary,
    comparison: comparisonFor(currentData.summary, previousData.summary, previous),
    categories: currentData.categories,
    products,
    productCount,
    productsTruncated: productCount > products.length,
    expenseCategories: currentData.expenseCategories,
    accountingBasis: {
      framework: "Management accounting presentation",
      inventoryMethod: "Moving weighted-average cost by product and location",
      revenueBasis: "Completed sales recorded during the selected reporting period",
      costBasis: "Quantity sold multiplied by the cost captured on each sale line",
      expenseBasis: "Posted operating expenses recorded during the selected period",
      expenseTaxTreatment: "Expense tax is included in operating expenses and separately disclosed",
      limitations: [
        "This statement is generated from operational POS records and has not been audited.",
        "Income tax and finance costs are shown as zero unless separately recorded in the operational database.",
      ],
    },
  };
}

async function getProfitLoss(req, res, next) {
  try {
    const report = await buildProfitLossData(req);
    return res.json({ success: true, data: { report } });
  } catch (error) {
    return next(error);
  }
}

async function loadStockRows(req, { includeAll = false } = {}) {
  const scope = await locationScope(req.user, req.query.locationId);
  const supabase = getSupabaseAdmin();
  const q = String(req.query.q || "").trim();
  const category = String(req.query.category || "").trim();
  const stockStatus = String(req.query.stockStatus || "all").trim().toLowerCase();
  const rows = await fetchAllPages((from, to) => {
    let query = supabase
      .from("stocks")
      .select("id,location_id,product_id,quantity_in_stock,reserved_quantity,available_quantity,average_cost,reorder_level,maximum_stock_level,location:locations(id,name,code,type,address,region,is_active),product:products!inner(id,name,sku,category,brand,unit,selling_price,is_active)")
      .in("location_id", scope.locationIds)
      .eq("product.is_active", true)
      .order("location_id")
      .range(from, to);
    if (stockStatus === "out") query = query.lte("available_quantity", 0);
    else if (stockStatus === "available") query = query.gt("available_quantity", 0);
    return query;
  }, 1000, 100000);

  const searchLower = q.toLowerCase();
  let filtered = rows.filter((row) => {
    if (category && String(row.product?.category || "") !== category) return false;
    if (searchLower) {
      const haystack = `${row.product?.name || ""} ${row.product?.sku || ""} ${row.product?.brand || ""}`.toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }
    return true;
  });
  if (stockStatus === "low") {
    filtered = filtered.filter((row) => num(row.available_quantity) > 0 && num(row.available_quantity) <= num(row.reorder_level));
  }

  const mapped = filtered.map((row) => {
    const physical = num(row.quantity_in_stock);
    const reserved = num(row.reserved_quantity);
    const available = num(row.available_quantity);
    const averageCost = num(row.average_cost);
    const sellingPrice = num(row.product?.selling_price);
    const costValue = physical * averageCost;
    const sellingValue = physical * sellingPrice;
    const potentialProfit = sellingValue - costValue;
    return {
      stockId: row.id,
      locationId: row.location_id,
      locationName: row.location?.name || "Unknown location",
      locationCode: row.location?.code || "",
      productId: row.product_id,
      productName: row.product?.name || "Unknown product",
      sku: row.product?.sku || "",
      category: row.product?.category || "Uncategorised",
      brand: row.product?.brand || "",
      unit: row.product?.unit || "piece",
      physicalQuantity: moneyNumber(physical),
      reservedQuantity: moneyNumber(reserved),
      availableQuantity: moneyNumber(available),
      averageCost: moneyNumber(averageCost),
      sellingPrice: moneyNumber(sellingPrice),
      costValue: moneyNumber(costValue),
      sellingValue: moneyNumber(sellingValue),
      potentialProfit: moneyNumber(potentialProfit),
      margin: moneyNumber(percent(potentialProfit, sellingValue)),
      reorderLevel: moneyNumber(row.reorder_level),
      maximumStockLevel: row.maximum_stock_level == null ? null : moneyNumber(row.maximum_stock_level),
    };
  }).sort((a, b) => a.locationName.localeCompare(b.locationName) || a.productName.localeCompare(b.productName));

  const aggregate = (keyName, rowsInput) => {
    const map = new Map();
    for (const row of rowsInput) {
      const key = row[keyName];
      const current = map.get(key) || {
        ...(keyName === "locationName" ? { locationName: key } : { category: key }),
        physicalQuantity: 0,
        reservedQuantity: 0,
        availableQuantity: 0,
        costValue: 0,
        sellingValue: 0,
        potentialProfit: 0,
      };
      for (const field of ["physicalQuantity", "reservedQuantity", "availableQuantity", "costValue", "sellingValue", "potentialProfit"]) current[field] += num(row[field]);
      map.set(key, current);
    }
    return [...map.values()].map((row) => ({
      ...row,
      physicalQuantity: moneyNumber(row.physicalQuantity),
      reservedQuantity: moneyNumber(row.reservedQuantity),
      availableQuantity: moneyNumber(row.availableQuantity),
      costValue: moneyNumber(row.costValue),
      sellingValue: moneyNumber(row.sellingValue),
      potentialProfit: moneyNumber(row.potentialProfit),
      margin: moneyNumber(percent(row.potentialProfit, row.sellingValue)),
    })).sort((a, b) => b.costValue - a.costValue);
  };

  const summary = mapped.reduce((acc, row) => {
    for (const field of ["physicalQuantity", "reservedQuantity", "availableQuantity", "costValue", "sellingValue", "potentialProfit"]) acc[field] += num(row[field]);
    return acc;
  }, { physicalQuantity: 0, reservedQuantity: 0, availableQuantity: 0, costValue: 0, sellingValue: 0, potentialProfit: 0 });
  Object.keys(summary).forEach((key) => { summary[key] = moneyNumber(summary[key]); });
  summary.margin = moneyNumber(percent(summary.potentialProfit, summary.sellingValue));

  const detailRows = includeAll ? mapped : mapped.slice(0, STOCK_DETAIL_LIMIT);
  return {
    status: "Unaudited inventory valuation",
    generatedAt: new Date().toISOString(),
    generatedBy: userDisplayName(req.user),
    locationLabel: scope.locations.length === 1 ? scope.locations[0].name : "All accessible locations",
    summary,
    rows: detailRows,
    rowCount: mapped.length,
    rowsTruncated: mapped.length > detailRows.length,
    locations: aggregate("locationName", mapped),
    categories: aggregate("category", mapped),
  };
}

async function getStockValuation(req, res, next) {
  try {
    const report = await loadStockRows(req);
    return res.json({ success: true, data: { report } });
  } catch (error) {
    return next(error);
  }
}

function styleHeader(row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B6B3A" } };
  row.alignment = { vertical: "middle", wrapText: true };
}

function autoWidth(sheet, max = 34) {
  sheet.columns.forEach((column) => {
    let width = 12;
    column.eachCell({ includeEmpty: true }, (cell) => { width = Math.max(width, String(cell.value ?? "").length + 2); });
    column.width = Math.min(width, max);
  });
}

async function exportProfitLossExcel(req, res, next) {
  try {
    const report = await buildProfitLossData(req, { includeAllProducts: true });
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "SAMBETHELPOS";
    const statement = workbook.addWorksheet("Profit and Loss");
    statement.addRow(["SAMBETHEL SUPERSTORES LIMITED"]);
    statement.addRow(["Statement of Profit or Loss"]);
    statement.addRow([report.locationLabel]);
    statement.addRow([`${report.period.dateFrom} to ${report.period.dateTo}`]);
    statement.addRow([]);
    statement.addRow(["Description", "Amount (NGN)"]);
    styleHeader(statement.getRow(6));
    const S = report.summary;
    [
      ["Gross sales", S.grossSales], ["Item discounts", -S.itemDiscounts], ["Order discounts", -S.orderDiscounts],
      ["Net revenue", S.netSales], ["Cost of goods sold", -S.cogs], ["Gross profit", S.grossProfit],
      ["Operating expenses", -S.operatingExpenses], ["Operating profit / (loss)", S.operatingProfit],
      ["Profit before income tax", S.profitBeforeTax], ["Profit / (loss) for the period", S.profitForPeriod],
    ].forEach((row) => statement.addRow(row));
    statement.getColumn(2).numFmt = '₦#,##0.00;[Red]-₦#,##0.00';
    autoWidth(statement, 48);

    const products = workbook.addWorksheet("Product Profitability");
    const productHeaders = ["Product", "SKU", "Category", "Gross sales", "Discounts", "Net sales", "COGS", "Gross profit", "Margin %", "Units sold"];
    products.addRow(productHeaders); styleHeader(products.getRow(1));
    report.products.forEach((r) => products.addRow([r.productName, r.sku, r.category, r.grossSales, r.discounts, r.netSales, r.cogs, r.grossProfit, r.margin, r.unitsSold]));
    [4,5,6,7,8].forEach((c) => { products.getColumn(c).numFmt = '₦#,##0.00;[Red]-₦#,##0.00'; });
    autoWidth(products, 42);

    const expenses = workbook.addWorksheet("Operating Expenses");
    expenses.addRow(["Category", "Count", "Amount", "Tax", "Total"]); styleHeader(expenses.getRow(1));
    report.expenseCategories.forEach((r) => expenses.addRow([r.category, r.count, r.amount, r.taxAmount, r.total]));
    [3,4,5].forEach((c) => { expenses.getColumn(c).numFmt = '₦#,##0.00'; });
    autoWidth(expenses, 42);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="SAMBETHEL_Profit_and_Loss.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error) {
    return next(error);
  }
}

async function exportStockValuationExcel(req, res, next) {
  try {
    const report = await loadStockRows(req, { includeAll: true });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Stock Valuation");
    const headers = ["Location", "Product", "SKU", "Category", "Brand", "Physical", "Reserved", "Available", "Average cost", "Selling price", "Cost value", "Selling value", "Potential profit", "Margin %"];
    sheet.addRow(headers); styleHeader(sheet.getRow(1));
    report.rows.forEach((r) => sheet.addRow([r.locationName, r.productName, r.sku, r.category, r.brand, r.physicalQuantity, r.reservedQuantity, r.availableQuantity, r.averageCost, r.sellingPrice, r.costValue, r.sellingValue, r.potentialProfit, r.margin]));
    [9,10,11,12,13].forEach((c) => { sheet.getColumn(c).numFmt = '₦#,##0.00;[Red]-₦#,##0.00'; });
    autoWidth(sheet, 42);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="SAMBETHEL_Stock_Valuation.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error) {
    return next(error);
  }
}

function pdfMoney(value) {
  return `NGN ${moneyNumber(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function setupPdf(res, filename) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  const doc = new PDFDocument({ size: "A4", margin: 42, bufferPages: true });
  doc.pipe(res);
  return doc;
}

function pdfHeading(doc, title, subtitle) {
  doc.font("Helvetica-Bold").fontSize(16).text("SAMBETHEL SUPERSTORES LIMITED", { align: "center" });
  doc.moveDown(0.25).fontSize(13).text(title, { align: "center" });
  doc.moveDown(0.25).font("Helvetica").fontSize(9).text(subtitle, { align: "center" });
  doc.moveDown();
}

async function exportProfitLossPdf(req, res, next) {
  try {
    const report = await buildProfitLossData(req);
    const doc = setupPdf(res, "SAMBETHEL_Profit_and_Loss.pdf");
    pdfHeading(doc, "Statement of Profit or Loss", `${report.locationLabel} | ${report.period.dateFrom} to ${report.period.dateTo}`);
    const S = report.summary;
    const lines = [
      ["Gross sales", S.grossSales], ["Less: item discounts", -S.itemDiscounts], ["Less: order discounts", -S.orderDiscounts],
      ["Net revenue", S.netSales], ["Less: cost of goods sold", -S.cogs], ["Gross profit", S.grossProfit],
      ["Less: operating expenses", -S.operatingExpenses], ["Operating profit / (loss)", S.operatingProfit],
      ["Profit before income tax", S.profitBeforeTax], ["Profit / (loss) for the period", S.profitForPeriod],
    ];
    lines.forEach(([label, value], index) => {
      const bold = [3,5,7,8,9].includes(index);
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(label, 50, doc.y, { width: 330 });
      doc.text(pdfMoney(value), 380, doc.y - 12, { width: 160, align: "right" });
      doc.moveDown(0.35);
    });
    doc.moveDown().font("Helvetica").fontSize(8).fillColor("#555555").text(`${report.status}. Generated ${new Date(report.generatedAt).toLocaleString("en-NG")} by ${report.generatedBy}.`);
    doc.end();
  } catch (error) {
    return next(error);
  }
}

async function exportStockValuationPdf(req, res, next) {
  try {
    const report = await loadStockRows(req);
    const doc = setupPdf(res, "SAMBETHEL_Stock_Valuation.pdf");
    pdfHeading(doc, "Inventory Valuation Report", `${report.locationLabel} | Generated ${new Date(report.generatedAt).toLocaleString("en-NG")}`);
    doc.font("Helvetica-Bold").fontSize(10).text(`Cost value: ${pdfMoney(report.summary.costValue)}`);
    doc.text(`Selling value: ${pdfMoney(report.summary.sellingValue)}`);
    doc.text(`Potential profit: ${pdfMoney(report.summary.potentialProfit)}`);
    doc.moveDown();
    doc.fontSize(8).text("Location", 42, doc.y, { width: 90 });
    doc.text("Product / SKU", 132, doc.y - 9, { width: 210 });
    doc.text("Qty", 342, doc.y - 9, { width: 45, align: "right" });
    doc.text("Cost value", 390, doc.y - 9, { width: 85, align: "right" });
    doc.text("Selling value", 478, doc.y - 9, { width: 75, align: "right" });
    doc.moveDown(0.5).font("Helvetica");
    for (const row of report.rows.slice(0, 250)) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.text(row.locationName, 42, y, { width: 90 });
      doc.text(`${row.productName}\n${row.sku}`, 132, y, { width: 210 });
      doc.text(String(row.physicalQuantity), 342, y, { width: 45, align: "right" });
      doc.text(pdfMoney(row.costValue), 390, y, { width: 85, align: "right" });
      doc.text(pdfMoney(row.sellingValue), 478, y, { width: 75, align: "right" });
      doc.y = Math.max(doc.y, y + 24);
    }
    doc.end();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getReportMeta,
  getProfitLoss,
  getStockValuation,
  exportProfitLossExcel,
  exportProfitLossPdf,
  exportStockValuationExcel,
  exportStockValuationPdf,
};
