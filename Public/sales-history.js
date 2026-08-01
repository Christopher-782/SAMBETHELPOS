(function () {
  "use strict";

  const API = Object.freeze({
    meta: "/sales/meta",
    sales: "/sales",
    logout: "/logout",
  });

  const LOGO_URL =
    "https://res.cloudinary.com/deoqw88yb/image/upload/v1785073768/cropped-Sambethel-favicon-180x180_lctk8f.png";

  const state = {
    user: null,
    permissions: {
      canManageSales: false,
      canEditSale: false,
      canVoidSale: false,
    },
    locations: [],
    cashiers: [],
    paymentMethods: [],
    sales: [],
    selectedSale: null,
    selectedSalePermissions: {},
    actionSaleId: null,
    page: 1,
    limit: 20,
    lastPagedLimit: 20,
    pagination: {
      page: 1,
      totalPages: 1,
      totalRecords: 0,
      hasPreviousPage: false,
      hasNextPage: false,
      viewAll: false,
    },
    requestController: null,
    searchTimer: null,
  };

  const moneyFormatter = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const numberFormatter = new Intl.NumberFormat("en-NG");

  const dateTimeFormatter = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  });

  const elements = {
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    openSidebar: document.getElementById("open-sidebar"),
    closeSidebar: document.getElementById("close-sidebar"),
    logoutButton: document.getElementById("logout-button"),
    currentDate: document.getElementById("current-date"),
    activeLocationLabel: document.getElementById("active-location-label"),
    sidebarAvatar: document.getElementById("sidebar-avatar"),
    sidebarUserName: document.getElementById("sidebar-user-name"),
    sidebarUserRole: document.getElementById("sidebar-user-role"),
    inventoryNavigation: document.getElementById("inventory-navigation"),
    expenseNavigation: document.getElementById("expense-navigation"),
    financialNavigation: document.getElementById("financial-navigation"),
    refreshButton: document.getElementById("refresh-sales"),
    errorBanner: document.getElementById("sales-error"),
    filterForm: document.getElementById("sales-filter-form"),
    searchInput: document.getElementById("sales-search"),
    periodFilter: document.getElementById("period-filter"),
    periodDay: document.getElementById("period-day"),
    periodMonth: document.getElementById("period-month"),
    periodYear: document.getElementById("period-year"),
    periodDayField: document.getElementById("period-day-field"),
    periodMonthField: document.getElementById("period-month-field"),
    periodYearField: document.getElementById("period-year-field"),
    customDateFromField: document.getElementById("custom-date-from-field"),
    customDateToField: document.getElementById("custom-date-to-field"),
    dateFrom: document.getElementById("date-from"),
    dateTo: document.getElementById("date-to"),
    locationFilter: document.getElementById("location-filter"),
    cashierFilter: document.getElementById("cashier-filter"),
    paymentFilter: document.getElementById("payment-filter"),
    statusFilter: document.getElementById("status-filter"),
    pageSize: document.getElementById("page-size"),
    resetFilters: document.getElementById("reset-filters"),
    actionsHeading: document.getElementById("sales-actions-heading"),
    tableBody: document.getElementById("sales-table-body"),
    rowActionMenu: document.getElementById("sale-row-action-menu"),
    loading: document.getElementById("sales-loading"),
    empty: document.getElementById("sales-empty"),
    resultLabel: document.getElementById("sales-result-label"),
    previousPage: document.getElementById("previous-page"),
    nextPage: document.getElementById("next-page"),
    pagination: document.getElementById("sales-pagination"),
    paginationLabel: document.getElementById("pagination-label"),
    viewAllPage: document.getElementById("view-all-page"),
    summaryPeriodLabel: document.getElementById("summary-period-label"),
    summaryPeriodRange: document.getElementById("summary-period-range"),
    summaryTotalSales: document.getElementById("summary-total-sales"),
    summaryCompletedCount: document.getElementById("summary-completed-count"),
    summaryTransactions: document.getElementById("summary-transactions"),
    summaryVoided: document.getElementById("summary-voided"),
    summaryDiscounts: document.getElementById("summary-discounts"),
    saleModal: document.getElementById("sale-modal"),
    saleModalTitle: document.getElementById("sale-modal-title"),
    saleModalBody: document.getElementById("sale-modal-body"),
    printSaleButton: document.getElementById("print-sale-button"),
    editSaleButton: document.getElementById("edit-sale-button"),
    voidSaleButton: document.getElementById("void-sale-button"),
    editModal: document.getElementById("edit-sale-modal"),
    editForm: document.getElementById("edit-sale-form"),
    editCustomerName: document.getElementById("edit-customer-name"),
    editCustomerPhone: document.getElementById("edit-customer-phone"),
    editPaymentMethod: document.getElementById("edit-payment-method"),
    editPaymentReference: document.getElementById("edit-payment-reference"),
    editNotes: document.getElementById("edit-notes"),
    editReason: document.getElementById("edit-reason"),
    saveSaleEditButton: document.getElementById("save-sale-edit-button"),
    voidModal: document.getElementById("void-modal"),
    voidForm: document.getElementById("void-sale-form"),
    voidReason: document.getElementById("void-reason"),
    confirmVoidButton: document.getElementById("confirm-void-button"),
    toast: document.getElementById("history-toast"),
  };


  const periodDateFormatter = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeZone: "Africa/Lagos",
  });

  const periodMonthFormatter = new Intl.DateTimeFormat("en-NG", {
    month: "long",
    year: "numeric",
    timeZone: "Africa/Lagos",
  });

  function getLagosDateParts() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());

    return Object.fromEntries(
      parts
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]),
    );
  }

  function setDefaultPeriodValues() {
    const { year, month, day } = getLagosDateParts();
    const today = `${year}-${month}-${day}`;

    elements.periodDay.value = today;
    elements.periodMonth.value = `${year}-${month}`;
    elements.periodYear.value = year;

    if (!elements.dateFrom.value) {
      elements.dateFrom.value = today;
    }

    if (!elements.dateTo.value) {
      elements.dateTo.value = today;
    }
  }

  function isPeriodReady() {
    const period = elements.periodFilter.value;

    if (period === "day") return Boolean(elements.periodDay.value);
    if (period === "month") return Boolean(elements.periodMonth.value);
    if (period === "year") return Boolean(elements.periodYear.value);

    if (period === "custom") {
      return Boolean(elements.dateFrom.value && elements.dateTo.value);
    }

    return true;
  }

  function updatePeriodControls() {
    const period = elements.periodFilter.value;

    elements.periodDayField.hidden = period !== "day";
    elements.periodMonthField.hidden = period !== "month";
    elements.periodYearField.hidden = period !== "year";
    elements.customDateFromField.hidden = period !== "custom";
    elements.customDateToField.hidden = period !== "custom";

    [
      elements.periodDayField,
      elements.periodMonthField,
      elements.periodYearField,
      elements.customDateFromField,
      elements.customDateToField,
    ].forEach((field) => {
      field.classList.toggle("is-period-active", !field.hidden);
    });
  }

  function dateFromInput(value) {
    if (!value) return null;

    const date = new Date(`${value}T12:00:00+01:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function describePeriod(period = {}) {
    const type = period.type || elements.periodFilter.value;
    const from = dateFromInput(period.dateFrom);
    const to = dateFromInput(period.dateTo);

    if (type === "all") {
      return {
        heading: "All-time completed sales",
        range: "All recorded sales dates",
      };
    }

    if (type === "day") {
      return {
        heading: "Total sales for selected day",
        range: from ? periodDateFormatter.format(from) : "Selected day",
      };
    }

    if (type === "month") {
      return {
        heading: "Total sales for selected month",
        range: from ? periodMonthFormatter.format(from) : "Selected month",
      };
    }

    if (type === "year") {
      return {
        heading: "Total sales for selected year",
        range: period.value || elements.periodYear.value || "Selected year",
      };
    }

    if (type === "custom") {
      const range =
        from && to
          ? `${periodDateFormatter.format(from)} – ${periodDateFormatter.format(to)}`
          : "Custom date range";

      return {
        heading: "Total sales for custom period",
        range,
      };
    }

    return {
      heading: "Filtered completed sales",
      range: "Active sales period",
    };
  }

  function money(value) {
    return moneyFormatter.format(Number(value) || 0);
  }

  function formatDateTime(value) {
    if (!value) return "Not available";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Not available";
    }

    return dateTimeFormatter.format(date);
  }

  function titleCase(value) {
    return String(value || "")
      .replaceAll("_", " ")
      .replace(/\b\w/g, (character) => character.toUpperCase());
  }

  function roleLabel(value) {
    const labels = {
      director: "Director",
      admin: "Admin",
      manager1: "Manager 1",
      manager2: "Manager 2",
      supervisor: "Supervisor",
      sales_associate: "Sales Associate",
    };

    return labels[value] || titleCase(value || "Authenticated user");
  }

  function paymentLabel(value) {
    const labels = {
      cash: "Cash",
      card: "Card",
      transfer: "Transfer",
      pos: "POS",
      credit: "Credit",
      mixed: "Mixed",
    };

    return labels[value] || titleCase(value || "Unknown");
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replaceAll("`", "&#096;");
  }

  function getUserName(user) {
    return (
      [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() ||
      user?.username ||
      "Authenticated user"
    );
  }

  function getInitials(user) {
    const names = [user?.firstName, user?.lastName].filter(Boolean);

    if (names.length > 0) {
      return names
        .slice(0, 2)
        .map((name) => String(name).charAt(0))
        .join("")
        .toUpperCase();
    }

    return String(user?.username || "US").slice(0, 2).toUpperCase();
  }

  function setCurrentDate() {
    if (!elements.currentDate) return;

    elements.currentDate.textContent = new Intl.DateTimeFormat("en-NG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Africa/Lagos",
    }).format(new Date());
  }

  function showError(message) {
    elements.errorBanner.textContent = message;
    elements.errorBanner.hidden = false;
  }

  function hideError() {
    elements.errorBanner.hidden = true;
    elements.errorBanner.textContent = "";
  }

  function showToast(message, type = "success") {
    if (!elements.toast) return;

    elements.toast.textContent = message;
    elements.toast.classList.toggle("is-error", type === "error");
    elements.toast.hidden = false;

    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      elements.toast.hidden = true;
    }, 4500);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      ...options,
    });

    if (response.status === 401) {
      window.location.assign("/");
      throw new Error("Your session has expired.");
    }

    const contentType = response.headers.get("content-type") || "";

    if (!contentType.includes("application/json")) {
      throw new Error(
        "The server returned a page instead of JSON. Confirm the sales routes are registered before the 404 handler.",
      );
    }

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(payload.message || "The request could not be completed.");
    }

    return payload;
  }

  function setupSidebar() {
    document.querySelectorAll(".nav-group__trigger").forEach((button) => {
      button.addEventListener("click", () => {
        const group = button.closest(".nav-group");
        const isOpen = group?.classList.toggle("is-open") || false;
        button.setAttribute("aria-expanded", String(isOpen));
      });
    });

    document.querySelectorAll(".nav-link.is-disabled").forEach((link) => {
      link.addEventListener("click", (event) => event.preventDefault());
    });

    elements.openSidebar?.addEventListener("click", openSidebar);
    elements.closeSidebar?.addEventListener("click", closeSidebar);
    elements.sidebarOverlay?.addEventListener("click", closeSidebar);
  }

  function openSidebar() {
    elements.sidebar?.classList.add("is-open");

    if (elements.sidebarOverlay) {
      elements.sidebarOverlay.hidden = false;
    }

    document.body.style.overflow = "hidden";
  }

  function closeSidebar() {
    elements.sidebar?.classList.remove("is-open");

    if (elements.sidebarOverlay) {
      elements.sidebarOverlay.hidden = true;
    }

    document.body.style.overflow = "";
  }

  function renderUser() {
    const user = state.user || {};
    const name = getUserName(user);

    elements.sidebarUserName.textContent = name;
    elements.sidebarUserRole.textContent = roleLabel(user.role);
    elements.sidebarAvatar.textContent = getInitials(user);

    if (elements.inventoryNavigation) {
      elements.inventoryNavigation.hidden =
        String(user.role || "").trim().toLowerCase() === "sales_associate";
    }
  }

  function appendOptions(select, items, valueKey, labelBuilder) {
    const fragment = document.createDocumentFragment();

    items.forEach((item) => {
      const option = document.createElement("option");
      option.value = String(item[valueKey] ?? item._id ?? "");
      option.textContent = labelBuilder(item);
      fragment.appendChild(option);
    });

    select.appendChild(fragment);
  }

  async function loadMeta() {
    const payload = await request(API.meta);
    const data = payload?.data || {};

    state.user = data.user || null;
    state.permissions = data.permissions || {
      canManageSales: false,
      canEditSale: false,
      canVoidSale: false,
    };
    state.locations = Array.isArray(data.locations) ? data.locations : [];
    state.cashiers = Array.isArray(data.cashiers) ? data.cashiers : [];
    state.paymentMethods = Array.isArray(data.paymentMethods)
      ? data.paymentMethods
      : [];

    elements.actionsHeading.hidden = !state.permissions.canManageSales;

    renderUser();

    elements.locationFilter.innerHTML = "";

    if (state.locations.length > 1) {
      const allOption = document.createElement("option");
      allOption.value = "";
      allOption.textContent = "All accessible locations";
      elements.locationFilter.appendChild(allOption);
      elements.activeLocationLabel.textContent = "All accessible locations";
    }

    appendOptions(
      elements.locationFilter,
      state.locations,
      "_id",
      (location) => `${location.name} (${location.code})`,
    );

    if (state.locations.length === 1) {
      elements.locationFilter.value = String(state.locations[0]._id);
      elements.locationFilter.disabled = true;
      elements.activeLocationLabel.textContent = state.locations[0].name;
    }

    elements.cashierFilter.innerHTML =
      '<option value="">All cashiers</option>';
    appendOptions(
      elements.cashierFilter,
      state.cashiers,
      "_id",
      (cashier) => `${getUserName(cashier)} · ${roleLabel(cashier.role)}`,
    );

    elements.paymentFilter.innerHTML =
      '<option value="">All payment methods</option>';
    state.paymentMethods.forEach((method) => {
      const option = document.createElement("option");
      option.value = method;
      option.textContent = paymentLabel(method);
      elements.paymentFilter.appendChild(option);
    });

    elements.editPaymentMethod.innerHTML = "";
    state.paymentMethods.forEach((method) => {
      const option = document.createElement("option");
      option.value = method;
      option.textContent = paymentLabel(method);
      elements.editPaymentMethod.appendChild(option);
    });

    elements.statusFilter.innerHTML =
      '<option value="">All statuses</option>';
    (data.statuses || []).forEach((status) => {
      const option = document.createElement("option");
      option.value = status;
      option.textContent = titleCase(status);
      elements.statusFilter.appendChild(option);
    });
  }

  function buildQuery() {
    const period = elements.periodFilter.value;
    const query = new URLSearchParams({
      page: String(state.page),
      limit: String(state.limit),
      period,
    });

    if (period === "day" && elements.periodDay.value) {
      query.set("day", elements.periodDay.value);
    } else if (period === "month" && elements.periodMonth.value) {
      query.set("month", elements.periodMonth.value);
    } else if (period === "year" && elements.periodYear.value) {
      query.set("year", elements.periodYear.value);
    } else if (period === "custom") {
      if (elements.dateFrom.value) {
        query.set("dateFrom", elements.dateFrom.value);
      }

      if (elements.dateTo.value) {
        query.set("dateTo", elements.dateTo.value);
      }
    }

    const fields = [
      ["q", elements.searchInput.value.trim()],
      ["locationId", elements.locationFilter.value],
      ["cashierId", elements.cashierFilter.value],
      ["paymentMethod", elements.paymentFilter.value],
      ["status", elements.statusFilter.value],
    ];

    fields.forEach(([key, value]) => {
      if (value) query.set(key, value);
    });

    return query;
  }

  function setLoading(isLoading) {
    elements.loading.hidden = !isLoading;
    elements.refreshButton.disabled = isLoading;
    elements.previousPage.disabled =
      isLoading ||
      state.pagination.viewAll ||
      !state.pagination.hasPreviousPage;
    elements.nextPage.disabled =
      isLoading ||
      state.pagination.viewAll ||
      !state.pagination.hasNextPage;
    if (elements.viewAllPage) {
      elements.viewAllPage.disabled = isLoading;
    }
  }

  async function loadSales(options = {}) {
    if (options.resetPage !== false) {
      state.page = 1;
    }

    state.requestController?.abort();
    state.requestController = new AbortController();

    hideError();
    setLoading(true);

    try {
      const query = buildQuery();
      const payload = await request(`${API.sales}?${query.toString()}`, {
        signal: state.requestController.signal,
      });
      const data = payload?.data || {};

      state.sales = Array.isArray(data.sales) ? data.sales : [];
      state.pagination = {
        page: Number(data.pagination?.page) || 1,
        totalPages: Number(data.pagination?.totalPages) || 1,
        totalRecords: Number(data.pagination?.totalRecords) || 0,
        hasPreviousPage: Boolean(data.pagination?.hasPreviousPage),
        hasNextPage: Boolean(data.pagination?.hasNextPage),
        viewAll:
          data.pagination?.viewAll === true ||
          String(data.pagination?.limit || "").toLowerCase() === "all",
      };
      state.page = state.pagination.page;

      renderSummary(data.summary || {}, data.period || {});
      renderSales();
      renderPagination();

      const selectedLocation = data.selectedLocation;
      elements.activeLocationLabel.textContent = selectedLocation?.name
        ? selectedLocation.name
        : state.locations.length === 1
          ? state.locations[0].name
          : "All accessible locations";
    } catch (error) {
      if (error.name === "AbortError") return;

      console.error("Sales history load failed:", error);
      showError(error.message || "Unable to load sales history.");
      state.sales = [];
      renderSales();
    } finally {
      setLoading(false);
    }
  }

  function renderSummary(summary, period) {
    const periodDescription = describePeriod(period);

    elements.summaryPeriodLabel.textContent = periodDescription.heading;
    elements.summaryPeriodRange.textContent = periodDescription.range;
    elements.summaryTotalSales.textContent = money(summary.totalSales);
    elements.summaryTransactions.textContent = numberFormatter.format(
      Number(summary.totalTransactions) || 0,
    );
    elements.summaryVoided.textContent = numberFormatter.format(
      Number(summary.voidedTransactions) || 0,
    );
    elements.summaryDiscounts.textContent = money(summary.totalDiscount);
    elements.summaryCompletedCount.textContent = `${numberFormatter.format(
      Number(summary.completedTransactions) || 0,
    )} completed transactions`;
  }

  function renderSales() {
    closeRowActionMenu();
    elements.tableBody.innerHTML = "";
    elements.empty.hidden = state.sales.length > 0;

    if (state.sales.length === 0) {
      elements.resultLabel.textContent = "No sales match the active filters.";
      return;
    }

    if (state.pagination.viewAll) {
      elements.resultLabel.textContent = `Showing all ${numberFormatter.format(
        state.pagination.totalRecords,
      )} sales`;
    } else {
      const numericLimit = Number(state.limit) || state.lastPagedLimit;
      const startRecord =
        (state.pagination.page - 1) * numericLimit + 1;
      const endRecord = Math.min(
        startRecord + state.sales.length - 1,
        state.pagination.totalRecords,
      );

      elements.resultLabel.textContent = `Showing ${numberFormatter.format(
        startRecord,
      )}–${numberFormatter.format(endRecord)} of ${numberFormatter.format(
        state.pagination.totalRecords,
      )} sales`;
    }

    const fragment = document.createDocumentFragment();
    const canManage = Boolean(state.permissions.canManageSales);

    state.sales.forEach((sale) => {
      const row = document.createElement("tr");
      const cashier = getUserName(sale.addedBy);
      const customer = sale.customerName || "Walk-in customer";
      const customerPhone = sale.customerPhone || "No phone";
      const location = sale.location?.name || "Unknown location";

      const actionCell = canManage
        ? `
          <td class="history-actions-cell">
            <button
              class="history-action-trigger"
              type="button"
              data-action-toggle
              data-sale-id="${escapeAttribute(sale._id)}"
              aria-haspopup="menu"
              aria-expanded="false"
            >
              Actions
            </button>
          </td>`
        : "";

      row.innerHTML = `
        ${actionCell}
        <td>
          <span class="history-receipt-number" title="${escapeAttribute(sale.saleNumber)}">${escapeHtml(sale.saleNumber)}</span>
        </td>
        <td>
          <span class="history-primary-cell">${escapeHtml(formatDateTime(sale.createdAt))}</span>
        </td>
        <td>
          <span class="history-primary-cell" title="${escapeAttribute(location)}">${escapeHtml(location)}</span>
          <span class="history-secondary-cell">${escapeHtml(sale.location?.code || "")}</span>
        </td>
        <td>
          <span class="history-primary-cell" title="${escapeAttribute(cashier)}">${escapeHtml(cashier)}</span>
          <span class="history-secondary-cell">${escapeHtml(roleLabel(sale.addedBy?.role))}</span>
        </td>
        <td>
          <span class="history-primary-cell" title="${escapeAttribute(customer)}">${escapeHtml(customer)}</span>
          <span class="history-secondary-cell">${escapeHtml(customerPhone)}</span>
        </td>
        <td>
          <span class="history-primary-cell">${escapeHtml(paymentLabel(sale.paymentMethod))}</span>
          <span class="history-secondary-cell">${escapeHtml(sale.paymentReference || "No reference")}</span>
        </td>
        <td>
          <span class="history-status history-status--${escapeAttribute(sale.status)}">${escapeHtml(titleCase(sale.status))}</span>
        </td>
        <td class="history-money-cell">
          <span class="history-total">${escapeHtml(money(sale.grandTotal))}</span>
        </td>
      `;

      fragment.appendChild(row);
    });

    elements.tableBody.appendChild(fragment);
  }

  function renderPagination() {
    const viewAll = state.pagination.viewAll;

    elements.pagination?.classList.toggle("is-view-all", viewAll);
    elements.previousPage.hidden = viewAll;
    elements.nextPage.hidden = viewAll;
    elements.previousPage.disabled =
      viewAll || !state.pagination.hasPreviousPage;
    elements.nextPage.disabled =
      viewAll || !state.pagination.hasNextPage;

    if (elements.viewAllPage) {
      elements.viewAllPage.textContent = viewAll
        ? "Use pagination"
        : "View all";
      elements.viewAllPage.setAttribute(
        "aria-pressed",
        String(viewAll),
      );
    }

    elements.paginationLabel.textContent = viewAll
      ? `Viewing all ${numberFormatter.format(
          state.pagination.totalRecords,
        )} sales`
      : `Page ${numberFormatter.format(
          state.pagination.page,
        )} of ${numberFormatter.format(state.pagination.totalPages)}`;
  }

  function toggleViewAll() {
    const currentlyViewingAll =
      state.limit === "all" || state.pagination.viewAll;

    if (currentlyViewingAll) {
      state.limit = state.lastPagedLimit || 20;
      elements.pageSize.value = String(state.limit);
    } else {
      const currentNumericLimit = Number(state.limit);

      if (Number.isFinite(currentNumericLimit) && currentNumericLimit > 0) {
        state.lastPagedLimit = currentNumericLimit;
      }

      state.limit = "all";
      elements.pageSize.value = "all";
    }

    loadSales();
  }

  async function fetchSaleDetails(saleId) {
    const payload = await request(
      `${API.sales}/${encodeURIComponent(saleId)}`,
    );
    const data = payload?.data || {};

    if (!data.sale) {
      throw new Error("The sale record was not returned.");
    }

    return data;
  }

  async function openSale(saleId) {
    elements.saleModal.classList.remove("hidden");
    document.body.classList.add("history-modal-open");
    elements.saleModalTitle.textContent = "Loading receipt…";
    elements.saleModalBody.innerHTML = `
      <div class="history-modal-loading">
        <span class="spinner"></span>
        Loading receipt…
      </div>`;
    elements.printSaleButton.disabled = true;
    elements.editSaleButton.hidden = true;
    elements.voidSaleButton.hidden = true;
    state.selectedSale = null;
    state.selectedSalePermissions = {};

    try {
      const data = await fetchSaleDetails(saleId);
      const sale = data.sale;

      state.selectedSale = sale;
      state.selectedSalePermissions = data.permissions || {};
      renderSaleDetails(sale);
      elements.printSaleButton.disabled = false;
      elements.editSaleButton.hidden = !Boolean(
        data.permissions?.canEditSale,
      );
      elements.voidSaleButton.hidden = !Boolean(
        data.permissions?.canVoidSale,
      );
    } catch (error) {
      elements.saleModalTitle.textContent = "Unable to load sale";
      elements.saleModalBody.innerHTML = `
        <div class="history-empty">
          <strong>Receipt unavailable</strong>
          <span>${escapeHtml(error.message)}</span>
        </div>`;
      showToast(error.message, "error");
    }
  }

  function renderSaleDetails(sale) {
    const cashier = getUserName(sale.addedBy);
    const customer = sale.customerName || "Walk-in customer";
    const items = Array.isArray(sale.items) ? sale.items : [];

    elements.saleModalTitle.textContent = sale.saleNumber;

    const itemRows = items
      .map(
        (item) => `
          <tr>
            <td>
              <span class="history-primary-cell">${escapeHtml(item.productName || item.product?.name || "Product")}</span>
              <span class="history-secondary-cell">${escapeHtml(item.sku || item.product?.sku || "")}</span>
            </td>
            <td>${numberFormatter.format(Number(item.quantity) || 0)}</td>
            <td class="history-money-cell">${escapeHtml(money(item.unitPrice))}</td>
            <td class="history-money-cell">${escapeHtml(money(item.discountAmount))}</td>
            <td class="history-money-cell"><strong>${escapeHtml(money(item.lineTotal))}</strong></td>
          </tr>`,
      )
      .join("");

    const editHistory = Array.isArray(sale.editHistory)
      ? [...sale.editHistory].reverse()
      : [];

    const editAudit =
      editHistory.length > 0
        ? `
          <section class="history-detail-section">
            <h3>Edit audit</h3>
            <div class="history-edit-audit-list">
              ${editHistory
                .map(
                  (entry) => `
                    <div class="history-edit-audit-item">
                      <strong>${escapeHtml(entry.reason || "Sale details corrected")}</strong><br />
                      Edited by ${escapeHtml(getUserName(entry.editedBy))} on
                      ${escapeHtml(formatDateTime(entry.editedAt))}.
                      <div class="history-edit-audit-changes">
                        ${(entry.changes || [])
                          .map(
                            (change) => `
                              <span class="history-edit-audit-change">
                                ${escapeHtml(titleCase(change.field))}
                              </span>`,
                          )
                          .join("")}
                      </div>
                    </div>`,
                )
                .join("")}
            </div>
          </section>`
        : "";

    const voidAudit =
      sale.status === "voided"
        ? `
          <section class="history-detail-section">
            <h3>Void audit</h3>
            <div class="history-void-audit">
              <strong>${escapeHtml(sale.voidReason || "No reason recorded")}</strong><br />
              Voided by ${escapeHtml(getUserName(sale.voidedBy))} on ${escapeHtml(formatDateTime(sale.voidedAt))}.
            </div>
          </section>`
        : "";

    elements.saleModalBody.innerHTML = `
      <div class="history-detail-grid">
        <div class="history-detail-card">
          <span>Status</span>
          <strong><span class="history-status history-status--${escapeAttribute(sale.status)}">${escapeHtml(titleCase(sale.status))}</span></strong>
        </div>
        <div class="history-detail-card">
          <span>Date and time</span>
          <strong>${escapeHtml(formatDateTime(sale.createdAt))}</strong>
        </div>
        <div class="history-detail-card">
          <span>Location</span>
          <strong>${escapeHtml(sale.location?.name || "Unknown location")}</strong>
        </div>
        <div class="history-detail-card">
          <span>Cashier</span>
          <strong>${escapeHtml(cashier)}</strong>
        </div>
        <div class="history-detail-card">
          <span>Customer</span>
          <strong>${escapeHtml(customer)}</strong>
        </div>
        <div class="history-detail-card">
          <span>Customer phone</span>
          <strong>${escapeHtml(sale.customerPhone || "Not provided")}</strong>
        </div>
        <div class="history-detail-card">
          <span>Payment</span>
          <strong>${escapeHtml(paymentLabel(sale.paymentMethod))}</strong>
        </div>
        <div class="history-detail-card">
          <span>Reference</span>
          <strong>${escapeHtml(sale.paymentReference || "Not provided")}</strong>
        </div>
      </div>

      <section class="history-detail-section">
        <h3>Items</h3>
        <div class="history-detail-table-wrap">
          <table class="history-detail-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Qty</th>
                <th class="history-money-cell">Unit price</th>
                <th class="history-money-cell">Discount</th>
                <th class="history-money-cell">Line total</th>
              </tr>
            </thead>
            <tbody>${itemRows}</tbody>
          </table>
        </div>
      </section>

      <div class="history-detail-totals">
        <div class="history-detail-total-row"><span>Subtotal</span><strong>${escapeHtml(money(sale.subtotal))}</strong></div>
        <div class="history-detail-total-row"><span>Discount</span><strong>${escapeHtml(money(sale.discountAmount))}</strong></div>
        <div class="history-detail-total-row"><span>Tax</span><strong>${escapeHtml(money(sale.taxAmount))}</strong></div>
        <div class="history-detail-total-row history-detail-total-row--grand"><span>Grand total</span><strong>${escapeHtml(money(sale.grandTotal))}</strong></div>
        <div class="history-detail-total-row"><span>Amount paid</span><strong>${escapeHtml(money(sale.amountPaid))}</strong></div>
        <div class="history-detail-total-row"><span>Change</span><strong>${escapeHtml(money(sale.changeDue))}</strong></div>
      </div>

      ${
        sale.notes
          ? `<section class="history-detail-section"><h3>Notes</h3><div class="history-notes">${escapeHtml(sale.notes)}</div></section>`
          : ""
      }

      ${editAudit}
      ${voidAudit}
    `;
  }


  function closeRowActionMenu() {
    document
      .querySelectorAll("[data-action-toggle][aria-expanded='true']")
      .forEach((button) => button.setAttribute("aria-expanded", "false"));

    elements.rowActionMenu.hidden = true;
    state.actionSaleId = null;
  }

  function positionRowActionMenu(trigger) {
    const rect = trigger.getBoundingClientRect();
    const menu = elements.rowActionMenu;
    const margin = 8;

    menu.hidden = false;

    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    let left = rect.left;

    if (top + menuRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - menuRect.height - 6);
    }

    if (left + menuRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - menuRect.width - margin);
    }

    menu.style.top = `${Math.max(margin, top)}px`;
    menu.style.left = `${Math.max(margin, left)}px`;
  }

  function toggleRowActionMenu(trigger) {
    if (!state.permissions.canManageSales) {
      return;
    }

    const saleId = trigger.dataset.saleId;
    const sale = state.sales.find(
      (item) => String(item._id) === String(saleId),
    );

    if (!sale) {
      return;
    }

    const sameSale =
      state.actionSaleId === saleId && !elements.rowActionMenu.hidden;

    closeRowActionMenu();

    if (sameSale) {
      return;
    }

    state.actionSaleId = saleId;
    trigger.setAttribute("aria-expanded", "true");

    const editButton = elements.rowActionMenu.querySelector(
      '[data-row-action="edit"]',
    );
    const voidButton = elements.rowActionMenu.querySelector(
      '[data-row-action="void"]',
    );
    const isCompleted = sale.status === "completed";

    editButton.disabled = !isCompleted || !state.permissions.canEditSale;
    voidButton.disabled = !isCompleted || !state.permissions.canVoidSale;

    positionRowActionMenu(trigger);
  }

  async function printSaleById(saleId) {
    try {
      const data = await fetchSaleDetails(saleId);
      state.selectedSale = data.sale;
      state.selectedSalePermissions = data.permissions || {};
      printReceipt();
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  async function openEditSale(saleId = state.selectedSale?._id) {
    if (!state.permissions.canEditSale || !saleId) {
      showToast(
        "Only supervisors and higher roles can edit a sale.",
        "error",
      );
      return;
    }

    try {
      let sale = state.selectedSale;

      if (!sale || String(sale._id) !== String(saleId)) {
        const data = await fetchSaleDetails(saleId);
        sale = data.sale;
        state.selectedSalePermissions = data.permissions || {};
      }

      if (!state.selectedSalePermissions.canEditSale) {
        throw new Error("This sale cannot be edited.");
      }

      state.selectedSale = sale;
      elements.editCustomerName.value = sale.customerName || "";
      elements.editCustomerPhone.value = sale.customerPhone || "";
      elements.editPaymentMethod.value = sale.paymentMethod || "";
      elements.editPaymentReference.value = sale.paymentReference || "";
      elements.editNotes.value = sale.notes || "";
      elements.editReason.value = "";

      elements.editModal.classList.remove("hidden");
      document.body.classList.add("history-modal-open");
      setTimeout(() => elements.editCustomerName.focus(), 50);
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function closeEditModal() {
    elements.editModal.classList.add("hidden");

    if (
      elements.saleModal.classList.contains("hidden") &&
      elements.voidModal.classList.contains("hidden")
    ) {
      document.body.classList.remove("history-modal-open");
    }
  }

  async function submitSaleEdit(event) {
    event.preventDefault();

    const sale = state.selectedSale;

    if (!sale) {
      return;
    }

    const reason = elements.editReason.value.trim();

    if (reason.length < 5) {
      showToast("Enter a clear reason for editing the sale.", "error");
      elements.editReason.focus();
      return;
    }

    const originalText = elements.saveSaleEditButton.textContent;
    elements.saveSaleEditButton.disabled = true;
    elements.saveSaleEditButton.textContent = "Saving…";

    try {
      const payload = await request(
        `${API.sales}/${encodeURIComponent(sale._id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            customerName: elements.editCustomerName.value.trim(),
            customerPhone: elements.editCustomerPhone.value.trim(),
            paymentMethod: elements.editPaymentMethod.value,
            paymentReference:
              elements.editPaymentReference.value.trim(),
            notes: elements.editNotes.value.trim(),
            reason,
          }),
        },
      );

      state.selectedSale = payload?.data?.sale || sale;
      closeEditModal();

      if (!elements.saleModal.classList.contains("hidden")) {
        renderSaleDetails(state.selectedSale);
        elements.editSaleButton.hidden =
          state.selectedSale.status !== "completed";
      }

      showToast(payload.message || "Sale details updated successfully.");
      await loadSales({ resetPage: false });
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.saveSaleEditButton.disabled = false;
      elements.saveSaleEditButton.textContent = originalText;
    }
  }

  async function openVoidForSale(saleId) {
    if (!state.permissions.canVoidSale) {
      showToast(
        "Only supervisors and higher roles can void a sale.",
        "error",
      );
      return;
    }

    try {
      const data = await fetchSaleDetails(saleId);

      if (!data.permissions?.canVoidSale) {
        throw new Error("This sale cannot be voided.");
      }

      state.selectedSale = data.sale;
      state.selectedSalePermissions = data.permissions || {};
      openVoidModal();
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  async function handleRowAction(action, saleId) {
    closeRowActionMenu();

    if (!saleId) {
      return;
    }

    if (action === "view") {
      await openSale(saleId);
    } else if (action === "edit") {
      await openEditSale(saleId);
    } else if (action === "print") {
      await printSaleById(saleId);
    } else if (action === "void") {
      await openVoidForSale(saleId);
    }
  }

  function closeSaleModal() {
    elements.saleModal.classList.add("hidden");
    document.body.classList.remove("history-modal-open");
  }

  function openVoidModal() {
    if (!state.selectedSale) return;

    elements.voidReason.value = "";
    elements.voidModal.classList.remove("hidden");
    document.body.classList.add("history-modal-open");
    setTimeout(() => elements.voidReason.focus(), 50);
  }

  function closeVoidModal() {
    elements.voidModal.classList.add("hidden");

    if (elements.saleModal.classList.contains("hidden")) {
      document.body.classList.remove("history-modal-open");
    }
  }

  async function submitVoid(event) {
    event.preventDefault();

    if (!state.selectedSale) return;

    const reason = elements.voidReason.value.trim();

    if (reason.length < 5) {
      showToast("Enter a clear void reason.", "error");
      elements.voidReason.focus();
      return;
    }

    const originalText = elements.confirmVoidButton.textContent;
    elements.confirmVoidButton.disabled = true;
    elements.confirmVoidButton.textContent = "Voiding…";

    try {
      const payload = await request(
        `${API.sales}/${encodeURIComponent(state.selectedSale._id)}/void`,
        {
          method: "POST",
          body: JSON.stringify({ reason }),
        },
      );

      state.selectedSale = payload?.data?.sale || state.selectedSale;
      closeVoidModal();

      if (!elements.saleModal.classList.contains("hidden")) {
        renderSaleDetails(state.selectedSale);
        elements.editSaleButton.hidden = true;
        elements.voidSaleButton.hidden = true;
      }
      showToast(payload.message || "Sale voided successfully.");
      await loadSales({ resetPage: false });
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.confirmVoidButton.disabled = false;
      elements.confirmVoidButton.textContent = originalText;
    }
  }

  function printReceipt() {
    const sale = state.selectedSale;

    if (!sale) {
      showToast("Receipt information is unavailable.", "error");
      return;
    }

    const receiptWindow = window.open("", "_blank", "width=420,height=760");

    if (!receiptWindow) {
      showToast("Allow pop-ups to print the receipt.", "error");
      return;
    }

    const items = Array.isArray(sale.items) ? sale.items : [];
    const cashier = getUserName(sale.addedBy);
    const statusNotice =
      sale.status === "voided"
        ? `<div class="voided">VOIDED SALE<br><small>${escapeHtml(sale.voidReason || "")}</small></div>`
        : "";

    receiptWindow.document.write(`
      <!doctype html>
      <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>${escapeHtml(sale.saleNumber || "Receipt")}</title>
          <style>
            @page { size: 80mm auto; margin: 4mm; }
            * { box-sizing: border-box; }
            body {
              width: 72mm;
              margin: 0 auto;
              padding: 3mm;
              color: #111;
              background: #fff;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 11px;
              line-height: 1.35;
            }
            .logo { display:block; width:54px; height:54px; margin:0 auto 5px; object-fit:contain; }
            h1, p { margin:0; }
            .centre { text-align:center; }
            .muted { color:#555; }
            .rule { margin:8px 0; border-top:1px dashed #111; }
            .meta { display:grid; gap:2px; }
            .row { display:flex; justify-content:space-between; gap:8px; }
            .row span:first-child { flex:1; }
            .items { width:100%; border-collapse:collapse; }
            .items th, .items td { padding:3px 0; text-align:left; vertical-align:top; }
            .items th:last-child, .items td:last-child { text-align:right; }
            .items .product { max-width:42mm; }
            .totals { display:grid; gap:3px; }
            .grand { padding-top:4px; border-top:1px solid #111; font-size:13px; font-weight:700; }
            .voided { margin:7px 0; padding:6px; border:2px solid #111; text-align:center; font-weight:700; }
            .footer { margin-top:9px; text-align:center; }
          </style>
        </head>
        <body>
          <img class="logo" src="${LOGO_URL}" alt="Sambethel" />
          <div class="centre">
            <h1>Sambethel Superstore</h1>
            <p>${escapeHtml(sale.location?.name || "")}</p>
            <p class="muted">${escapeHtml(sale.location?.address || "")}</p>
          </div>
          ${statusNotice}
          <div class="rule"></div>
          <div class="meta">
            <div class="row"><strong>Receipt:</strong><span>${escapeHtml(sale.saleNumber)}</span></div>
            <div class="row"><strong>Date:</strong><span>${escapeHtml(formatDateTime(sale.createdAt))}</span></div>
            <div class="row"><strong>Cashier:</strong><span>${escapeHtml(cashier)}</span></div>
            <div class="row"><strong>Customer:</strong><span>${escapeHtml(sale.customerName || "Walk-in customer")}</span></div>
          </div>
          <div class="rule"></div>
          <table class="items">
            <thead>
              <tr><th>Item</th><th>Amount</th></tr>
            </thead>
            <tbody>
              ${items
                .map(
                  (item) => `
                    <tr>
                      <td class="product">
                        ${escapeHtml(item.productName || item.product?.name || "Product")}<br />
                        <span class="muted">${numberFormatter.format(Number(item.quantity) || 0)} × ${escapeHtml(money(item.unitPrice))}</span>
                      </td>
                      <td>${escapeHtml(money(item.lineTotal))}</td>
                    </tr>`,
                )
                .join("")}
            </tbody>
          </table>
          <div class="rule"></div>
          <div class="totals">
            <div class="row"><span>Subtotal</span><strong>${escapeHtml(money(sale.subtotal))}</strong></div>
            <div class="row"><span>Discount</span><strong>${escapeHtml(money(sale.discountAmount))}</strong></div>
            <div class="row"><span>Tax</span><strong>${escapeHtml(money(sale.taxAmount))}</strong></div>
            <div class="row grand"><span>Total</span><strong>${escapeHtml(money(sale.grandTotal))}</strong></div>
            <div class="row"><span>Payment</span><strong>${escapeHtml(paymentLabel(sale.paymentMethod))}</strong></div>
            <div class="row"><span>Amount paid</span><strong>${escapeHtml(money(sale.amountPaid))}</strong></div>
            <div class="row"><span>Change</span><strong>${escapeHtml(money(sale.changeDue))}</strong></div>
          </div>
          <div class="rule"></div>
          <div class="footer">
            <strong>Thank you for shopping with us.</strong>
            <p class="muted">Keep this receipt for your records.</p>
          </div>
          <script>
            window.addEventListener("load", () => {
              window.print();
            });
          <\/script>
        </body>
      </html>
    `);

    receiptWindow.document.close();
  }

  function scheduleSearch() {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      loadSales();
    }, 350);
  }

  function resetFilters() {
    elements.filterForm.reset();
    elements.periodFilter.value = "day";
    elements.pageSize.value = "20";
    state.limit = 20;
    state.lastPagedLimit = 20;

    setDefaultPeriodValues();
    updatePeriodControls();

    if (state.locations.length === 1) {
      elements.locationFilter.value = String(state.locations[0]._id);
    }

    loadSales();
  }

  async function logout() {
    elements.logoutButton.disabled = true;

    try {
      await request(API.logout, {
        method: "POST",
      });
    } catch (error) {
      console.error("Logout failed:", error);
    } finally {
      window.location.assign("/");
    }
  }

  function bindEvents() {
    elements.filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      loadSales();
    });

    elements.searchInput.addEventListener("input", scheduleSearch);

    elements.periodFilter.addEventListener("change", () => {
      updatePeriodControls();

      if (isPeriodReady()) {
        loadSales();
      }
    });

    [
      elements.periodDay,
      elements.periodMonth,
      elements.periodYear,
      elements.dateFrom,
      elements.dateTo,
    ].forEach((element) => {
      element.addEventListener("change", () => {
        if (isPeriodReady()) {
          loadSales();
        }
      });
    });

    [
      elements.locationFilter,
      elements.cashierFilter,
      elements.paymentFilter,
      elements.statusFilter,
    ].forEach((element) => {
      element.addEventListener("change", () => loadSales());
    });

    elements.pageSize.addEventListener("change", () => {
      const selectedValue = elements.pageSize.value;

      if (selectedValue === "all") {
        const currentNumericLimit = Number(state.limit);

        if (Number.isFinite(currentNumericLimit) && currentNumericLimit > 0) {
          state.lastPagedLimit = currentNumericLimit;
        }

        state.limit = "all";
      } else {
        state.limit = Number(selectedValue) || 20;
        state.lastPagedLimit = state.limit;
      }

      loadSales();
    });

    elements.viewAllPage?.addEventListener("click", toggleViewAll);

    elements.resetFilters.addEventListener("click", resetFilters);
    elements.refreshButton.addEventListener("click", () =>
      loadSales({ resetPage: false }),
    );

    elements.previousPage.addEventListener("click", () => {
      if (!state.pagination.hasPreviousPage) return;
      state.page -= 1;
      loadSales({ resetPage: false });
    });

    elements.nextPage.addEventListener("click", () => {
      if (!state.pagination.hasNextPage) return;
      state.page += 1;
      loadSales({ resetPage: false });
    });

    elements.tableBody.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-action-toggle]");

      if (trigger) {
        event.stopPropagation();
        toggleRowActionMenu(trigger);
      }
    });

    elements.rowActionMenu.addEventListener("click", (event) => {
      const actionButton = event.target.closest("[data-row-action]");

      if (!actionButton || actionButton.disabled) {
        return;
      }

      const saleId = state.actionSaleId;
      handleRowAction(actionButton.dataset.rowAction, saleId);
    });

    document.addEventListener("click", (event) => {
      if (
        !elements.rowActionMenu.hidden &&
        !elements.rowActionMenu.contains(event.target)
      ) {
        closeRowActionMenu();
      }
    });

    window.addEventListener("resize", closeRowActionMenu);
    window.addEventListener("scroll", closeRowActionMenu, true);

    document.querySelectorAll("[data-close-sale-modal]").forEach((element) => {
      element.addEventListener("click", closeSaleModal);
    });

    document.querySelectorAll("[data-close-edit-modal]").forEach((element) => {
      element.addEventListener("click", closeEditModal);
    });

    document.querySelectorAll("[data-close-void-modal]").forEach((element) => {
      element.addEventListener("click", closeVoidModal);
    });

    elements.printSaleButton.addEventListener("click", printReceipt);
    elements.editSaleButton.addEventListener("click", () =>
      openEditSale(),
    );
    elements.voidSaleButton.addEventListener("click", openVoidModal);
    elements.editForm.addEventListener("submit", submitSaleEdit);
    elements.voidForm.addEventListener("submit", submitVoid);
    elements.logoutButton.addEventListener("click", logout);

    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;

      if (!elements.rowActionMenu.hidden) {
        closeRowActionMenu();
      } else if (!elements.editModal.classList.contains("hidden")) {
        closeEditModal();
      } else if (!elements.voidModal.classList.contains("hidden")) {
        closeVoidModal();
      } else if (!elements.saleModal.classList.contains("hidden")) {
        closeSaleModal();
      } else {
        closeSidebar();
      }
    });
  }

  async function initialise() {
    setupSidebar();
    setCurrentDate();
    setDefaultPeriodValues();
    updatePeriodControls();
    bindEvents();

    try {
      await loadMeta();
      state.limit = Number(elements.pageSize.value) || 20;
      await loadSales();
    } catch (error) {
      console.error("Sales history initialisation failed:", error);
      showError(error.message || "Unable to initialise sales history.");
      elements.loading.hidden = true;
    }
  }

  initialise();
})();
