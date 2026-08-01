(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    user: null,
    locations: [],
    categories: [],
    report: null,
  };

  const E = {
    form: document.getElementById("stock-filter-form"),
    search: document.getElementById("stock-search"),
    location: document.getElementById("stock-location"),
    category: document.getElementById("stock-category"),
    status: document.getElementById("stock-status"),
    exportPdf: document.getElementById("stock-export-pdf"),
    exportExcel: document.getElementById("stock-export-excel"),
    print: document.getElementById("stock-print"),
    costValue: document.getElementById("stock-cost-value"),
    sellingValue: document.getElementById("stock-selling-value"),
    profitValue: document.getElementById("stock-profit-value"),
    margin: document.getElementById("stock-margin"),
    available: document.getElementById("stock-available-quantity"),
    quantityDetail: document.getElementById("stock-quantity-detail"),
    pageLocationLabel: document.getElementById("page-location-label"),
    resultNote: document.getElementById("stock-result-note"),
    productsBody: document.getElementById("stock-products-body"),
    locationsBody: document.getElementById("stock-locations-body"),
    categoriesBody: document.getElementById("stock-categories-body"),
    productsPanel: document.getElementById("stock-products-panel"),
    locationsPanel: document.getElementById("stock-locations-panel"),
    categoriesPanel: document.getElementById("stock-categories-panel"),
  };

  async function loadMeta() {
    const data = await A.request("/reports-api/meta");
    state.user = data.user;
    state.locations = data.locations || [];
    state.categories = data.categories || [];

    A.initialiseShell(state.user);

    E.location.innerHTML = [
      '<option value="">All locations</option>',
      ...state.locations.map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");

    E.category.innerHTML = [
      '<option value="">All categories</option>',
      ...state.categories.map(
        (category) =>
          `<option value="${A.escapeHtml(category)}">${A.escapeHtml(
            category,
          )}</option>`,
      ),
    ].join("");

    if (state.locations.length === 1) {
      E.location.value = String(state.locations[0]._id);
      E.pageLocationLabel.textContent = state.locations[0].name;
    }
  }

  function queryString() {
    return A.queryString({
      q: E.search.value.trim(),
      locationId: E.location.value,
      category: E.category.value,
      stockStatus: E.status.value,
    });
  }

  async function generateReport() {
    E.form.querySelector('button[type="submit"]').disabled = true;

    try {
      const data = await A.request(
        `/reports-api/stock-valuation?${queryString()}`,
      );
      state.report = data.report;
      renderReport();
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      E.form.querySelector('button[type="submit"]').disabled = false;
    }
  }

  function renderReport() {
    const report = state.report;
    if (!report) return;
    const S = report.summary;

    E.costValue.textContent = A.money(S.costValue);
    E.sellingValue.textContent = A.money(S.sellingValue);
    E.profitValue.textContent = A.money(S.potentialProfit);
    E.margin.textContent = `${Number(S.margin).toFixed(
      2,
    )}% potential margin`;
    E.available.textContent = A.number(S.availableQuantity);
    E.quantityDetail.textContent = `${A.number(
      S.physicalQuantity,
    )} physical; ${A.number(S.reservedQuantity)} reserved`;
    E.pageLocationLabel.textContent = report.locationLabel;
    E.resultNote.textContent = report.rowsTruncated
      ? `Showing the first ${A.number(report.rows.length)} of ${A.number(report.rowCount)} stock records. Export to Excel for the complete valuation schedule.`
      : `${A.number(report.rowCount || report.rows.length)} stock records included in this valuation.`;

    renderProducts(report.rows || []);
    renderLocations(report.locations || []);
    renderCategories(report.categories || []);
  }

  function renderProducts(rows) {
    E.productsBody.innerHTML = rows.length
      ? rows
          .map(
            (row) => `
              <tr>
                <td>${A.escapeHtml(row.locationName)}</td>
                <td><strong>${A.escapeHtml(row.productName)}</strong><small>${A.escapeHtml(row.brand || "")}</small></td>
                <td>${A.escapeHtml(row.sku)}</td>
                <td>${A.escapeHtml(row.category)}</td>
                <td class="numeric">${A.number(row.physicalQuantity)}</td>
                <td class="numeric">${A.number(row.reservedQuantity)}</td>
                <td class="numeric">${A.number(row.availableQuantity)}</td>
                <td class="numeric">${A.money(row.averageCost)}</td>
                <td class="numeric">${A.money(row.sellingPrice)}</td>
                <td class="numeric">${A.money(row.costValue)}</td>
                <td class="numeric">${A.money(row.sellingValue)}</td>
                <td class="numeric"><strong>${A.money(row.potentialProfit)}</strong></td>
                <td class="numeric">${Number(row.margin).toFixed(2)}%</td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="13" class="accounting-empty">No stock records match the selected filters.</td></tr>';
  }

  function renderLocations(rows) {
    E.locationsBody.innerHTML = rows.length
      ? rows
          .map(
            (row) => `
              <tr>
                <td><strong>${A.escapeHtml(row.locationName)}</strong></td>
                <td class="numeric">${A.number(row.physicalQuantity)}</td>
                <td class="numeric">${A.money(row.costValue)}</td>
                <td class="numeric">${A.money(row.sellingValue)}</td>
                <td class="numeric"><strong>${A.money(row.potentialProfit)}</strong></td>
                <td class="numeric">${Number(row.margin).toFixed(2)}%</td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="accounting-empty">No location totals are available.</td></tr>';
  }

  function renderCategories(rows) {
    E.categoriesBody.innerHTML = rows.length
      ? rows
          .map(
            (row) => `
              <tr>
                <td><strong>${A.escapeHtml(row.category)}</strong></td>
                <td class="numeric">${A.number(row.physicalQuantity)}</td>
                <td class="numeric">${A.money(row.costValue)}</td>
                <td class="numeric">${A.money(row.sellingValue)}</td>
                <td class="numeric"><strong>${A.money(row.potentialProfit)}</strong></td>
                <td class="numeric">${Number(row.margin).toFixed(2)}%</td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="accounting-empty">No category totals are available.</td></tr>';
  }

  function exportReport(format) {
    const endpoint =
      format === "pdf"
        ? "/reports-api/stock-valuation/pdf"
        : "/reports-api/stock-valuation/excel";
    window.location.assign(`${endpoint}?${queryString()}`);
  }

  function switchTab(tab) {
    document.querySelectorAll("[data-stock-tab]").forEach((button) => {
      button.classList.toggle("active", button.dataset.stockTab === tab);
    });
    E.productsPanel.hidden = tab !== "products";
    E.locationsPanel.hidden = tab !== "locations";
    E.categoriesPanel.hidden = tab !== "categories";
  }

  function bindEvents() {
    E.form.addEventListener("submit", (event) => {
      event.preventDefault();
      generateReport();
    });
    E.exportPdf.addEventListener("click", () => exportReport("pdf"));
    E.exportExcel.addEventListener("click", () => exportReport("excel"));
    E.print.addEventListener("click", () => window.print());

    document.querySelectorAll("[data-stock-tab]").forEach((button) => {
      button.addEventListener("click", () =>
        switchTab(button.dataset.stockTab),
      );
    });
  }

  async function initialise() {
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
