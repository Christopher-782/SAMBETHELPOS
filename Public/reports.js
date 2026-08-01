(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    user: null,
    locations: [],
    report: null,
    activeRequest: null,
  };

  const byId = (id) => document.getElementById(id);
  const E = {
    form: byId("pnl-filter-form"),
    generateButton: byId("pnl-generate-button"),
    period: byId("pnl-period"),
    dayField: byId("pnl-day-field"),
    weekField: byId("pnl-week-field"),
    monthField: byId("pnl-month-field"),
    yearField: byId("pnl-year-field"),
    fromField: byId("pnl-from-field"),
    toField: byId("pnl-to-field"),
    day: byId("pnl-day"),
    week: byId("pnl-week"),
    month: byId("pnl-month"),
    year: byId("pnl-year"),
    dateFrom: byId("pnl-date-from"),
    dateTo: byId("pnl-date-to"),
    location: byId("pnl-location"),
    exportPdf: byId("pnl-export-pdf"),
    exportExcel: byId("pnl-export-excel"),
    print: byId("pnl-print"),
    netSales: byId("pnl-net-sales"),
    grossProfit: byId("pnl-gross-profit"),
    expenses: byId("pnl-expenses"),
    netProfit: byId("pnl-net-profit"),
    periodLabel: byId("pnl-period-label"),
    grossMargin: byId("pnl-gross-margin"),
    expenseRatio: byId("pnl-expense-ratio"),
    netMargin: byId("pnl-net-margin"),
    locationLabel: byId("pnl-location-label"),
    pageLocationLabel: byId("page-location-label"),
    reportStatus: byId("pnl-report-status"),
    generatedAt: byId("pnl-generated-at"),
    statementPeriod: byId("statement-period"),
    frameworkLabel: byId("pnl-framework-label"),
    accountingNotes: byId("pnl-accounting-notes"),
    lineGrossSales: byId("line-gross-sales"),
    lineItemDiscounts: byId("line-item-discounts"),
    lineOrderDiscounts: byId("line-order-discounts"),
    lineNetSales: byId("line-net-sales"),
    lineTax: byId("line-tax"),
    lineCogs: byId("line-cogs"),
    lineGrossProfit: byId("line-gross-profit"),
    lineExpenses: byId("line-expenses"),
    lineOperatingProfit: byId("line-operating-profit"),
    lineFinanceCosts: byId("line-finance-costs"),
    lineProfitBeforeTax: byId("line-profit-before-tax"),
    lineIncomeTax: byId("line-income-tax"),
    lineNetProfit: byId("line-net-profit"),
    statementExpenseCategories: byId("statement-expense-categories"),
    transactions: byId("metric-transactions"),
    units: byId("metric-units"),
    metricGrossMargin: byId("metric-gross-margin"),
    metricOperatingMargin: byId("metric-operating-margin"),
    metricNetMargin: byId("metric-net-margin"),
    expenseCount: byId("metric-expense-count"),
    expenseTax: byId("metric-expense-tax"),
    purchases: byId("metric-purchases"),
    purchaseCount: byId("metric-purchase-count"),
    comparisonPanel: byId("pnl-comparison-panel"),
    comparisonLabel: byId("pnl-comparison-label"),
    comparisonBody: byId("pnl-comparison-body"),
    detailNote: byId("pnl-detail-note"),
    categoryBody: byId("pnl-category-body"),
    productBody: byId("pnl-product-body"),
    expenseBody: byId("pnl-expense-body"),
    categoryPanel: byId("pnl-category-panel"),
    productPanel: byId("pnl-product-panel"),
    expensePanel: byId("pnl-expense-panel"),
  };

  function setDefaults() {
    const today = A.todayInputValue();
    const [year, month] = today.split("-");
    E.day.value = today;
    E.week.value = today;
    E.month.value = `${year}-${month}`;
    E.year.value = year;
    E.dateFrom.value = `${year}-${month}-01`;
    E.dateTo.value = today;
  }

  function updatePeriodFields() {
    const period = E.period.value;
    E.dayField.hidden = period !== "day";
    E.weekField.hidden = period !== "week";
    E.monthField.hidden = period !== "month";
    E.yearField.hidden = period !== "year";
    E.fromField.hidden = period !== "custom";
    E.toField.hidden = period !== "custom";
  }

  function locationOptions() {
    return [
      '<option value="">All locations</option>',
      ...state.locations.map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await A.request("/reports-api/meta");
    state.user = data.user;
    state.locations = data.locations || [];
    A.initialiseShell(state.user);
    E.location.innerHTML = locationOptions();

    if (state.locations.length === 1) {
      E.location.value = String(state.locations[0]._id);
      E.pageLocationLabel.textContent = state.locations[0].name;
    }
  }

  function queryObject() {
    const period = E.period.value;
    const query = { period, locationId: E.location.value };
    if (period === "day") query.day = E.day.value;
    if (period === "week") query.week = E.week.value;
    if (period === "month") query.month = E.month.value;
    if (period === "year") query.year = E.year.value;
    if (period === "custom") {
      query.dateFrom = E.dateFrom.value;
      query.dateTo = E.dateTo.value;
    }
    return query;
  }

  function queryString() {
    return A.queryString(queryObject());
  }

  function setLoading(isLoading) {
    E.generateButton.disabled = isLoading;
    E.generateButton.classList.toggle("is-loading", isLoading);
    E.generateButton.querySelector("span").textContent = isLoading
      ? "Generating…"
      : "Generate statement";
    document.querySelector(".pnl-report-page")?.setAttribute(
      "aria-busy",
      String(isLoading),
    );
  }

  async function generateReport() {
    state.activeRequest?.abort();
    const controller = new AbortController();
    state.activeRequest = controller;
    setLoading(true);

    try {
      const data = await A.request(`/reports-api/profit-loss?${queryString()}`, {
        signal: controller.signal,
      });
      if (state.activeRequest !== controller) return;
      state.report = data.report;
      renderReport();
    } catch (error) {
      if (error.name !== "AbortError") A.showToast(error.message, "error");
    } finally {
      if (state.activeRequest === controller) {
        state.activeRequest = null;
        setLoading(false);
      }
    }
  }

  function displayPeriod(period) {
    if (!period) return "Selected reporting period";
    if (period.dateFrom && period.dateTo) {
      if (period.dateFrom === period.dateTo) return period.dateFrom;
      return `${period.dateFrom} to ${period.dateTo}`;
    }
    return period.label || "All time";
  }

  function deduction(value) {
    return `(${A.money(Math.abs(Number(value) || 0))})`;
  }

  function setProfitColour(element, value) {
    element.classList.toggle("negative-value", Number(value) < 0);
    element.classList.toggle("positive-value", Number(value) >= 0);
  }

  function renderReport() {
    const report = state.report;
    if (!report) return;
    const S = report.summary;
    const periodText = displayPeriod(report.period);
    const expenseRatio = S.netSales > 0
      ? (Number(S.operatingExpenses) / Number(S.netSales)) * 100
      : 0;

    E.netSales.textContent = A.money(S.netSales);
    E.grossProfit.textContent = A.money(S.grossProfit);
    E.expenses.textContent = A.money(S.operatingExpenses);
    E.netProfit.textContent = A.money(S.profitForPeriod);
    setProfitColour(E.netProfit, S.profitForPeriod);
    E.periodLabel.textContent = periodText;
    E.grossMargin.textContent = `${Number(S.grossMargin).toFixed(2)}% gross margin`;
    E.expenseRatio.textContent = `${expenseRatio.toFixed(2)}% of net revenue`;
    E.netMargin.textContent = `${Number(S.netMargin).toFixed(2)}% net margin`;
    E.locationLabel.textContent = report.locationLabel;
    E.pageLocationLabel.textContent = report.locationLabel;
    E.reportStatus.textContent = report.status || "Unaudited management report";
    E.generatedAt.textContent = `Generated ${A.dateTime(report.generatedAt)} by ${report.generatedBy}`;
    E.statementPeriod.textContent = `For the period ${periodText}`;

    E.lineGrossSales.textContent = A.money(S.grossSales);
    E.lineItemDiscounts.textContent = deduction(S.itemDiscounts);
    E.lineOrderDiscounts.textContent = deduction(S.orderDiscounts);
    E.lineNetSales.textContent = A.money(S.netSales);
    E.lineTax.textContent = A.money(S.taxCollected);
    E.lineCogs.textContent = deduction(S.cogs);
    E.lineGrossProfit.textContent = A.money(S.grossProfit);
    E.lineExpenses.textContent = deduction(S.operatingExpenses);
    E.lineOperatingProfit.textContent = A.money(S.operatingProfit);
    E.lineFinanceCosts.textContent = deduction(S.financeCosts);
    E.lineProfitBeforeTax.textContent = A.money(S.profitBeforeTax);
    E.lineIncomeTax.textContent = deduction(S.incomeTaxExpense);
    E.lineNetProfit.textContent = A.money(S.profitForPeriod);
    setProfitColour(E.lineOperatingProfit, S.operatingProfit);
    setProfitColour(E.lineProfitBeforeTax, S.profitBeforeTax);
    setProfitColour(E.lineNetProfit, S.profitForPeriod);

    E.transactions.textContent = A.number(S.transactions);
    E.units.textContent = A.number(S.unitsSold);
    E.metricGrossMargin.textContent = `${Number(S.grossMargin).toFixed(2)}%`;
    E.metricOperatingMargin.textContent = `${Number(S.operatingMargin).toFixed(2)}%`;
    E.metricNetMargin.textContent = `${Number(S.netMargin).toFixed(2)}%`;
    E.expenseCount.textContent = A.number(S.expenseCount);
    E.expenseTax.textContent = A.money(S.expenseTax);
    E.purchases.textContent = A.money(S.purchases);
    E.purchaseCount.textContent = A.number(S.purchaseInvoiceCount);

    renderStatementExpenses(report.expenseCategories || []);
    renderComparison(report.comparison);
    renderCategoryTable(report.categories || []);
    renderProductTable(report.products || []);
    renderExpenseTable(report.expenseCategories || [], S.operatingExpenses || 0);
    renderAccountingBasis(report.accountingBasis);

    E.detailNote.textContent = report.productsTruncated
      ? `Showing the top ${A.number(report.products.length)} of ${A.number(report.productCount)} products by gross profit. Export to Excel for the complete product schedule.`
      : `Showing ${A.number(report.productCount)} product profitability records for this period.`;
  }

  function renderStatementExpenses(rows) {
    if (!rows.length) {
      E.statementExpenseCategories.innerHTML =
        '<div class="statement-line muted-line"><span>No posted operating expenses</span><span>₦0.00</span></div>';
      return;
    }

    const displayRows = rows.slice(0, 10);
    const remaining = rows.slice(10);
    let otherTotal = 0;
    remaining.forEach((row) => { otherTotal += Number(row.total) || 0; });

    E.statementExpenseCategories.innerHTML = [
      ...displayRows.map(
        (row) => `<div class="statement-line expense-detail-line"><span>${A.escapeHtml(row.category)}</span><span>${deduction(row.total)}</span></div>`,
      ),
      ...(otherTotal > 0
        ? [`<div class="statement-line expense-detail-line"><span>Other operating expenses</span><span>${deduction(otherTotal)}</span></div>`]
        : []),
    ].join("");
  }

  function renderComparison(comparison) {
    if (!comparison) {
      E.comparisonPanel.hidden = true;
      return;
    }

    const current = state.report.summary;
    const previous = comparison.summary;
    const labels = [
      ["Net revenue", "netSales", true],
      ["Gross profit", "grossProfit", true],
      ["Operating expenses", "operatingExpenses", true],
      ["Operating profit / (loss)", "operatingProfit", true],
      ["Profit / (loss) for the period", "profitForPeriod", true],
      ["Transactions", "transactions", false],
      ["Units sold", "unitsSold", false],
    ];

    E.comparisonLabel.textContent = `Previous comparable period: ${displayPeriod(comparison.period)}`;
    E.comparisonBody.innerHTML = labels.map(([label, key, isMoney]) => {
      const variance = Number(comparison.variance[key]) || 0;
      const change = comparison.variancePercent[key];
      const favourable = key === "operatingExpenses" ? variance <= 0 : variance >= 0;
      const value = (number) => isMoney ? A.money(number) : A.number(number);
      return `<tr>
        <td><strong>${label}</strong></td>
        <td class="numeric">${value(current[key])}</td>
        <td class="numeric">${value(previous[key])}</td>
        <td class="numeric ${favourable ? "variance-positive" : "variance-negative"}">${variance > 0 ? "+" : ""}${value(variance)}</td>
        <td class="numeric ${favourable ? "variance-positive" : "variance-negative"}">${change === null ? "—" : `${change > 0 ? "+" : ""}${Number(change).toFixed(2)}%`}</td>
      </tr>`;
    }).join("");
    E.comparisonPanel.hidden = false;
  }

  function renderCategoryTable(rows) {
    E.categoryBody.innerHTML = rows.length
      ? rows.map((row) => `<tr>
          <td><strong>${A.escapeHtml(row.category)}</strong></td>
          <td class="numeric">${A.money(row.grossSales)}</td>
          <td class="numeric">${A.money(row.discounts)}</td>
          <td class="numeric">${A.money(row.netSales)}</td>
          <td class="numeric">${A.money(row.cogs)}</td>
          <td class="numeric"><strong>${A.money(row.grossProfit)}</strong></td>
          <td class="numeric">${Number(row.margin).toFixed(2)}%</td>
          <td class="numeric">${A.number(row.unitsSold)}</td>
        </tr>`).join("")
      : '<tr><td colspan="8" class="accounting-empty">No completed sales were recorded in this period.</td></tr>';
  }

  function renderProductTable(rows) {
    E.productBody.innerHTML = rows.length
      ? rows.map((row) => `<tr>
          <td><strong>${A.escapeHtml(row.productName)}</strong></td>
          <td>${A.escapeHtml(row.sku || "—")}</td>
          <td>${A.escapeHtml(row.category)}</td>
          <td class="numeric">${A.money(row.netSales)}</td>
          <td class="numeric">${A.money(row.cogs)}</td>
          <td class="numeric"><strong>${A.money(row.grossProfit)}</strong></td>
          <td class="numeric">${Number(row.margin).toFixed(2)}%</td>
          <td class="numeric">${A.number(row.unitsSold)}</td>
        </tr>`).join("")
      : '<tr><td colspan="8" class="accounting-empty">No product sales were recorded in this period.</td></tr>';
  }

  function renderExpenseTable(rows, totalExpenses) {
    E.expenseBody.innerHTML = rows.length
      ? rows.map((row) => {
          const share = totalExpenses > 0 ? (row.total / totalExpenses) * 100 : 0;
          return `<tr>
            <td><strong>${A.escapeHtml(row.category)}</strong></td>
            <td class="numeric">${A.number(row.count)}</td>
            <td class="numeric">${A.money(row.amount)}</td>
            <td class="numeric">${A.money(row.taxAmount)}</td>
            <td class="numeric"><strong>${A.money(row.total)}</strong></td>
            <td class="numeric">${share.toFixed(2)}%</td>
          </tr>`;
        }).join("")
      : '<tr><td colspan="6" class="accounting-empty">No posted operating expenses were recorded in this period.</td></tr>';
  }

  function renderAccountingBasis(basis) {
    if (!basis) return;
    E.frameworkLabel.textContent = basis.framework || "Management presentation";
    const policies = [
      `Inventory method: ${basis.inventoryMethod}.`,
      `Revenue recognition used by this report: ${basis.revenueBasis}.`,
      `Cost of sales basis: ${basis.costBasis}.`,
      `Operating-expense basis: ${basis.expenseBasis}.`,
      ...(basis.expenseTaxTreatment
        ? [`Expense-tax treatment: ${basis.expenseTaxTreatment}`]
        : []),
      ...(basis.limitations || []),
    ];
    E.accountingNotes.innerHTML = policies
      .map((item) => `<li>${A.escapeHtml(item)}</li>`)
      .join("");
  }

  function exportReport(format) {
    const endpoint = format === "pdf"
      ? "/reports-api/profit-loss/pdf"
      : "/reports-api/profit-loss/excel";
    window.location.assign(`${endpoint}?${queryString()}`);
  }

  function switchTab(tab) {
    document.querySelectorAll("[data-pnl-tab]").forEach((button) => {
      button.classList.toggle("active", button.dataset.pnlTab === tab);
    });
    E.categoryPanel.hidden = tab !== "category";
    E.productPanel.hidden = tab !== "product";
    E.expensePanel.hidden = tab !== "expense";
  }

  function bindEvents() {
    E.period.addEventListener("change", updatePeriodFields);
    E.form.addEventListener("submit", (event) => {
      event.preventDefault();
      generateReport();
    });
    E.exportPdf.addEventListener("click", () => exportReport("pdf"));
    E.exportExcel.addEventListener("click", () => exportReport("excel"));
    E.print.addEventListener("click", () => window.print());
    document.querySelectorAll("[data-pnl-tab]").forEach((button) => {
      button.addEventListener("click", () => switchTab(button.dataset.pnlTab));
    });
  }

  async function initialise() {
    setDefaults();
    updatePeriodFields();
    bindEvents();
    try {
      await loadMeta();
      await generateReport();
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
