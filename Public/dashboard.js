(function () {
  "use strict";

  const DASHBOARD_ENDPOINT = "/dashboard/home";
  const LOGOUT_ENDPOINT = "/logout";

  const currencyFormatter = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  });

  const numberFormatter = new Intl.NumberFormat("en-NG");
  const dateLabelFormatter = new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
  });

  const elements = {
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    openSidebar: document.getElementById("open-sidebar"),
    closeSidebar: document.getElementById("close-sidebar"),
    refreshButton: document.getElementById("refresh-dashboard"),
    logoutButton: document.getElementById("logout-button"),
    periodSelect: document.getElementById("sales-period"),
    locationSelect: document.getElementById("location-select"),
    chartCanvas: document.getElementById("sales-chart"),
    chartLoading: document.getElementById("chart-loading"),
    reorderLoading: document.getElementById("reorder-loading"),
    reorderList: document.getElementById("reorder-list"),
    errorBanner: document.getElementById("dashboard-error"),
    currentDate: document.getElementById("current-date"),
    welcomeName: document.getElementById("welcome-name"),
    sidebarUserName: document.getElementById("sidebar-user-name"),
    sidebarUserRole: document.getElementById("sidebar-user-role"),
    inventoryNavigation: document.getElementById("inventory-navigation"),
    expenseNavigation: document.getElementById("expense-navigation"),
    financialNavigation: document.getElementById("financial-navigation"),
    sidebarAvatar: document.getElementById("sidebar-avatar"),
    notificationCount: document.getElementById("notification-count"),
    salesToday: document.getElementById("sales-today"),
    salesTodayNote: document.getElementById("sales-today-note"),
    transactionsToday: document.getElementById("transactions-today"),
    averageTransaction: document.getElementById("average-transaction"),
    reorderCount: document.getElementById("reorder-count"),
    periodSales: document.getElementById("period-sales"),
    dailyAverage: document.getElementById("daily-average"),
  };

  let salesChart = null;
  let activeRequestController = null;
  let activeLocationId = "";

  const requiredElements = [
    elements.periodSelect,
    elements.locationSelect,
    elements.chartCanvas,
    elements.chartLoading,
    elements.reorderLoading,
    elements.reorderList,
    elements.errorBanner,
    elements.salesToday,
    elements.transactionsToday,
    elements.averageTransaction,
    elements.reorderCount,
  ];

  if (requiredElements.some((element) => !element)) {
    console.error(
      "Required dashboard elements are missing from dashboard.html.",
    );
    return;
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

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeSidebar();
      }
    });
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

  function setCurrentDate() {
    if (!elements.currentDate) return;

    elements.currentDate.textContent = new Intl.DateTimeFormat("en-NG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date());
  }

  function clampDays(value) {
    const parsedValue = Number.parseInt(value, 10);

    if (!Number.isFinite(parsedValue)) {
      return 30;
    }

    return Math.min(Math.max(parsedValue, 1), 30);
  }

  function showError(message) {
    elements.errorBanner.textContent = message;
    elements.errorBanner.hidden = false;
  }

  function hideError() {
    elements.errorBanner.hidden = true;
    elements.errorBanner.textContent = "";
  }

  function setLoading(isLoading) {
    elements.refreshButton?.classList.toggle("is-loading", isLoading);

    if (elements.refreshButton) {
      elements.refreshButton.disabled = isLoading;
    }

    elements.periodSelect.disabled = isLoading;
    elements.locationSelect.disabled =
      isLoading || elements.locationSelect.options.length <= 1;
    elements.chartLoading.hidden = !isLoading;

    if (isLoading && !elements.reorderList.querySelector(".reorder-item")) {
      elements.reorderLoading.hidden = false;
    }
  }

  function getSelectedLocationId() {
    return elements.locationSelect.value || activeLocationId || "";
  }

  async function loadDashboard(days = 30, requestedLocationId = "") {
    const safeDays = clampDays(days);
    const locationId = requestedLocationId || getSelectedLocationId();
    const query = new URLSearchParams({ days: String(safeDays) });

    if (locationId) {
      query.set("locationId", locationId);
    }

    activeRequestController?.abort();
    activeRequestController = new AbortController();

    hideError();
    setLoading(true);

    try {
      const response = await fetch(
        `${DASHBOARD_ENDPOINT}?${query.toString()}`,
        {
          method: "GET",
          credentials: "include",
          headers: {
            Accept: "application/json",
          },
          signal: activeRequestController.signal,
        },
      );

      if (response.status === 401) {
        window.location.assign("/");
        return;
      }

      const contentType = response.headers.get("content-type") || "";

      if (!contentType.includes("application/json")) {
        throw new Error(
          "The dashboard data route returned a page instead of JSON. Confirm that GET /dashboard/home is registered before the 404 handler.",
        );
      }

      const responseBody = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          responseBody.message || "Unable to load dashboard data.",
        );
      }

      const payload = normalisePayload(responseBody);
      const reorderAlerts = Array.isArray(payload.reorderAlerts)
        ? payload.reorderAlerts
        : [];
      const salesTrend = normaliseSalesTrend(
        payload.salesTrend || payload.dailySales || [],
        safeDays,
      );
      const summary = normaliseSummary(
        payload.summary || {},
        salesTrend,
        reorderAlerts,
      );

      activeLocationId = String(
        payload.locationId ||
          payload.location?._id ||
          payload.activeLocation?._id ||
          locationId ||
          "",
      );

      renderUser(payload.user || {});
      renderLocations(payload.user || {}, payload, reorderAlerts);
      renderSummary(summary);
      renderSalesChart(salesTrend, safeDays);
      renderReorderAlerts(reorderAlerts);
    } catch (error) {
      if (error.name === "AbortError") {
        return;
      }

      console.error("Dashboard load failed:", error);
      showError(
        error.message || "Unable to load dashboard data. Please try again.",
      );
      renderSalesChart([], safeDays);
      renderReorderAlerts([]);
    } finally {
      setLoading(false);
      elements.reorderLoading.hidden = true;
    }
  }

  function normalisePayload(responseBody) {
    const nestedData =
      responseBody?.data &&
      typeof responseBody.data === "object" &&
      !Array.isArray(responseBody.data)
        ? responseBody.data
        : {};

    return {
      ...responseBody,
      ...nestedData,
      user: nestedData.user || responseBody.user || {},
      summary: nestedData.summary || responseBody.summary || {},
      salesTrend: nestedData.salesTrend || responseBody.salesTrend || undefined,
      dailySales: nestedData.dailySales || responseBody.dailySales || undefined,
      reorderAlerts:
        nestedData.reorderAlerts || responseBody.reorderAlerts || [],
    };
  }

  function normaliseSummary(summary, salesTrend, reorderAlerts) {
    const today = salesTrend.at(-1) || {};
    const salesToday = Number(summary.salesToday ?? today.totalSales) || 0;
    const transactionsToday =
      Number(summary.transactionsToday ?? today.transactionCount) || 0;
    const averageTransaction =
      Number(summary.averageTransaction) ||
      (transactionsToday > 0 ? salesToday / transactionsToday : 0);
    const reorderCount =
      Number(summary.reorderCount ?? summary.reorderAlertCount) ||
      reorderAlerts.length;

    return {
      ...summary,
      salesToday,
      transactionsToday,
      averageTransaction,
      reorderCount,
    };
  }

  function normaliseSalesTrend(rawSalesTrend, days) {
    const rowsByDate = new Map();

    rawSalesTrend.forEach((item) => {
      const dateValue = item.date || item._id || item.label;
      const dateKey = getDateKey(dateValue);

      if (!dateKey) return;

      const existing = rowsByDate.get(dateKey) || {
        totalSales: 0,
        transactionCount: 0,
      };

      existing.totalSales +=
        Number(item.totalSales ?? item.sales ?? item.revenue) || 0;
      existing.transactionCount +=
        Number(item.transactionCount ?? item.transactions) || 0;

      rowsByDate.set(dateKey, existing);
    });

    const normalised = [];

    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - offset);

      const dateKey = getDateKey(date);
      const row = rowsByDate.get(dateKey) || {};

      normalised.push({
        date: dateKey,
        label: dateLabelFormatter.format(date),
        totalSales: Number(row.totalSales) || 0,
        transactionCount: Number(row.transactionCount) || 0,
      });
    }

    return normalised;
  }

  function getDateKey(value) {
    if (!value) return "";

    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return formatDateKey(value);
    }

    const stringValue = String(value);
    const dateOnlyMatch = stringValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);

    if (dateOnlyMatch) {
      return stringValue;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    return formatDateKey(date);
  }

  function formatDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  function renderUser(user) {
    const firstName = user.firstName || "Administrator";
    const lastName = user.lastName || "";
    const fullName = `${firstName} ${lastName}`.trim();
    const initials =
      `${firstName.charAt(0)}${lastName.charAt(0) || ""}`.toUpperCase();

    if (elements.welcomeName) elements.welcomeName.textContent = firstName;
    if (elements.sidebarUserName)
      elements.sidebarUserName.textContent = fullName;
    if (elements.sidebarUserRole) {
      elements.sidebarUserRole.textContent = String(
        user.role || "Administrator",
      ).replaceAll("_", " ");
    }
    if (elements.sidebarAvatar) {
      elements.sidebarAvatar.textContent = initials || "SA";
    }

    const isSalesAssociate =
      String(user.role || "").trim().toLowerCase() === "sales_associate";

    if (elements.inventoryNavigation) {
      elements.inventoryNavigation.hidden = isSalesAssociate;
    }
    if (elements.expenseNavigation) {
      elements.expenseNavigation.hidden = isSalesAssociate;
    }
    if (elements.financialNavigation) {
      elements.financialNavigation.hidden = isSalesAssociate;
    }
  }

  function renderLocations(user, payload, reorderAlerts) {
    const candidates = [];

    const addLocation = (location) => {
      if (!location || typeof location !== "object") return;

      const id = String(location._id || location.id || "");
      const name = location.name || location.locationName || "";

      if (!id || !name) return;

      candidates.push({
        id,
        name,
        code: location.code || "",
      });
    };

    (Array.isArray(payload.locations) ? payload.locations : []).forEach(
      addLocation,
    );
    (Array.isArray(user.locationAccess) ? user.locationAccess : []).forEach(
      addLocation,
    );
    addLocation(payload.location);
    addLocation(payload.activeLocation);
    reorderAlerts.forEach((stock) => addLocation(stock.location));

    const uniqueLocations = Array.from(
      new Map(candidates.map((location) => [location.id, location])).values(),
    );

    const previousValue = elements.locationSelect.value;
    const selectedId = activeLocationId || previousValue;
    elements.locationSelect.innerHTML = "";

    if (!uniqueLocations.length) {
      const fallbackName =
        payload.locationName || user.locationName || "Assigned location";
      const option = new Option(fallbackName, selectedId || "");
      elements.locationSelect.add(option);
      elements.locationSelect.disabled = true;
      return;
    }

    uniqueLocations
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((location) => {
        const label = location.code
          ? `${location.name} (${location.code})`
          : location.name;
        elements.locationSelect.add(new Option(label, location.id));
      });

    const valueToSelect = uniqueLocations.some(
      (location) => location.id === selectedId,
    )
      ? selectedId
      : uniqueLocations[0].id;

    elements.locationSelect.value = valueToSelect;
    activeLocationId = valueToSelect;
    elements.locationSelect.disabled = uniqueLocations.length <= 1;
  }

  function renderSummary(summary) {
    const salesToday = Number(summary.salesToday) || 0;
    const transactionsToday = Number(summary.transactionsToday) || 0;
    const averageTransaction = Number(summary.averageTransaction) || 0;
    const reorderCount = Number(summary.reorderCount) || 0;

    elements.salesToday.textContent = currencyFormatter.format(salesToday);
    elements.transactionsToday.textContent =
      numberFormatter.format(transactionsToday);
    elements.averageTransaction.textContent =
      currencyFormatter.format(averageTransaction);
    elements.reorderCount.textContent = numberFormatter.format(reorderCount);

    if (elements.notificationCount) {
      elements.notificationCount.textContent =
        reorderCount > 99 ? "99+" : String(reorderCount);
    }

    if (elements.salesTodayNote) {
      elements.salesTodayNote.textContent = transactionsToday
        ? `${numberFormatter.format(transactionsToday)} completed transaction${transactionsToday === 1 ? "" : "s"}`
        : "No completed sales yet";
    }
  }

  function renderSalesChart(salesTrend, days) {
    const labels = salesTrend.map((item) => item.label);
    const values = salesTrend.map((item) => Number(item.totalSales) || 0);
    const periodTotal = values.reduce((sum, value) => sum + value, 0);
    const dailyAverage = days > 0 ? periodTotal / days : 0;

    if (elements.periodSales) {
      elements.periodSales.textContent = currencyFormatter.format(periodTotal);
    }

    if (elements.dailyAverage) {
      elements.dailyAverage.textContent =
        currencyFormatter.format(dailyAverage);
    }

    salesChart?.destroy();

    if (!window.Chart) {
      showError(
        "The chart library could not be loaded. Check your internet connection.",
      );
      return;
    }

    const context = elements.chartCanvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, 300);
    gradient.addColorStop(0, "rgba(11, 138, 66, 0.24)");
    gradient.addColorStop(1, "rgba(11, 138, 66, 0.01)");

    salesChart = new Chart(context, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Daily sales",
            data: values,
            borderColor: "#0B8A42",
            backgroundColor: gradient,
            borderWidth: 2.5,
            pointRadius: labels.length <= 14 ? 3 : 0,
            pointHoverRadius: 5,
            pointBackgroundColor: "#ffffff",
            pointBorderColor: "#0B8A42",
            pointBorderWidth: 2,
            fill: true,
            tension: 0.36,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: "index",
          intersect: false,
        },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            backgroundColor: "#17221c",
            titleColor: "#ffffff",
            bodyColor: "#ffffff",
            padding: 12,
            displayColors: false,
            callbacks: {
              label(context) {
                return `Sales: ${currencyFormatter.format(context.parsed.y || 0)}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: {
              display: false,
            },
            border: {
              display: false,
            },
            ticks: {
              color: "#98A2B3",
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: days <= 7 ? 7 : 8,
              font: {
                family: "Inter",
                size: 10,
              },
            },
          },
          y: {
            beginAtZero: true,
            border: {
              display: false,
            },
            grid: {
              color: "rgba(152, 162, 179, 0.16)",
            },
            ticks: {
              color: "#98A2B3",
              padding: 8,
              font: {
                family: "Inter",
                size: 10,
              },
              callback(value) {
                return compactNaira(value);
              },
            },
          },
        },
      },
    });
  }

  function compactNaira(value) {
    const numericValue = Number(value) || 0;

    if (Math.abs(numericValue) >= 1_000_000) {
      return `₦${(numericValue / 1_000_000).toFixed(1).replace(".0", "")}m`;
    }

    if (Math.abs(numericValue) >= 1_000) {
      return `₦${(numericValue / 1_000).toFixed(1).replace(".0", "")}k`;
    }

    return `₦${numericValue}`;
  }

  function renderReorderAlerts(stockRecords) {
    elements.reorderList.innerHTML = "";

    const validRecords = stockRecords.filter((stock) => {
      if (!stock) return false;
      if ("product" in stock && stock.product === null) return false;
      return true;
    });

    if (!validRecords.length) {
      elements.reorderList.innerHTML = `
        <div class="empty-state">
          <strong>Stock levels look healthy</strong>
          <span>No product is currently at or below its configured re-order level for this location.</span>
        </div>
      `;
      return;
    }

    const fragment = document.createDocumentFragment();

    validRecords.forEach((stock) => {
      const product =
        stock.product && typeof stock.product === "object"
          ? stock.product
          : stock;
      const location =
        stock.location && typeof stock.location === "object"
          ? stock.location
          : {};
      const productName = product.name || "Unnamed product";
      const sku = product.sku || "No SKU";
      const locationName = location.name || "Current location";
      const currentStock =
        Number(stock.quantityInStock ?? stock.currentStock) || 0;
      const reorderLevel = Number(stock.reorderLevel) || 0;
      const shortage = Math.max(reorderLevel - currentStock, 0);
      const imageUrl = product.imageUrl || stock.imageUrl || "";
      const item = document.createElement("article");
      item.className = "reorder-item";

      const imageContent = imageUrl
        ? `<img src="${escapeAttribute(imageUrl)}" alt="">`
        : escapeHtml(getInitials(productName));

      item.innerHTML = `
        <div class="reorder-item__image">${imageContent}</div>
        <div class="reorder-item__details">
          <strong title="${escapeAttribute(productName)}">${escapeHtml(productName)}</strong>
          <span>${escapeHtml(sku)} · ${escapeHtml(locationName)}</span>
          <span>Re-order at ${numberFormatter.format(reorderLevel)}${shortage > 0 ? ` · Short by ${numberFormatter.format(shortage)}` : " · At threshold"}</span>
        </div>
        <div class="stock-badge" title="Current quantity at ${escapeAttribute(locationName)}">
          <strong>${numberFormatter.format(currentStock)}</strong>
          <span>In stock</span>
        </div>
      `;

      fragment.appendChild(item);
    });

    elements.reorderList.appendChild(fragment);
  }

  function getInitials(value) {
    return String(value || "PR")
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join("")
      .toUpperCase();
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replaceAll("`", "&#096;");
  }

  async function logout() {
    if (elements.logoutButton) {
      elements.logoutButton.disabled = true;
    }

    try {
      await fetch(LOGOUT_ENDPOINT, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      });
    } catch (error) {
      console.error("Logout request failed:", error);
    } finally {
      window.location.assign("/");
    }
  }

  function initialise() {
    setupSidebar();
    setCurrentDate();

    elements.periodSelect.addEventListener("change", () => {
      loadDashboard(elements.periodSelect.value, getSelectedLocationId());
    });

    elements.locationSelect.addEventListener("change", () => {
      activeLocationId = elements.locationSelect.value;
      loadDashboard(elements.periodSelect.value, activeLocationId);
    });

    elements.refreshButton?.addEventListener("click", () => {
      loadDashboard(elements.periodSelect.value, getSelectedLocationId());
    });

    elements.logoutButton?.addEventListener("click", logout);

    loadDashboard(elements.periodSelect.value || 30);
  }

  initialise();
})();
