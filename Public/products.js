(function () {
  "use strict";

  const API = Object.freeze({
    meta: "/inventory/meta",
    products: "/inventory/products",
    productTemplate: "/inventory/products/import-template",
    productImport: "/inventory/products/import",
    productImports: "/inventory/products/imports",
    productImportStatus: (id) =>
      `/inventory/products/imports/${encodeURIComponent(id)}/status`,
    productImportErrors: (id) =>
      `/inventory/products/imports/${encodeURIComponent(id)}/errors.csv`,
    productExport: "/inventory/products/export",
    logout: "/logout",
  });

  const currency = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat("en-NG");
  const dateTime = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const state = {
    user: null,
    permissions: {},
    locations: [],
    categories: [],
    units: [],
    movementTypes: [],
    products: [],
    page: 1,
    limit: 20,
    previousLimit: 20,
    pagination: {
      page: 1,
      totalPages: 1,
      totalRecords: 0,
      viewAll: false,
      hasPreviousPage: false,
      hasNextPage: false,
    },
    selectedProduct: null,
    historyProduct: null,
    historyRows: [],
    searchTimer: null,
    activeController: null,
    importErrors: [],
    importHistory: [],
    importInProgress: false,
    activeImportId: null,
    lastImportId: null,
    importPollTimer: null,
    importPollFailures: 0,
  };

  const elements = {
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    openSidebar: document.getElementById("open-sidebar"),
    closeSidebar: document.getElementById("close-sidebar"),
    logoutButton: document.getElementById("logout-button"),
    sidebarAvatar: document.getElementById("sidebar-avatar"),
    sidebarUserName: document.getElementById("sidebar-user-name"),
    sidebarUserRole: document.getElementById("sidebar-user-role"),
    currentDate: document.getElementById("current-date"),
    activeLocationLabel: document.getElementById("active-location-label"),
    error: document.getElementById("products-error"),
    toast: document.getElementById("inventory-toast"),
    addProduct: document.getElementById("add-product"),
    printProducts: document.getElementById("print-products"),
    downloadTemplate: document.getElementById("download-product-template"),
    importProducts: document.getElementById("import-products"),
    exportProductsXlsx: document.getElementById("export-products-xlsx"),
    exportProductsCsv: document.getElementById("export-products-csv"),
    importModal: document.getElementById("product-import-modal"),
    importForm: document.getElementById("product-import-form"),
    importFile: document.getElementById("product-import-file"),
    importDuplicateMode: document.getElementById(
      "product-import-duplicate-mode",
    ),
    submitImport: document.getElementById("submit-product-import"),
    importProgress: document.getElementById("product-import-progress"),
    importProgressBar: document.getElementById("import-progress-bar"),
    importProgressPercent: document.getElementById("import-progress-percent"),
    importProgressStage: document.getElementById("import-progress-stage"),
    importProgressMessage: document.getElementById("import-progress-message"),
    importProgressProcessed: document.getElementById(
      "import-progress-processed",
    ),
    importProgressTotal: document.getElementById("import-progress-total"),
    importProgressFile: document.getElementById("import-progress-file"),
    importProgressCounts: document.getElementById("import-progress-counts"),
    importProgressStatus: document.getElementById("import-progress-status"),
    importResult: document.getElementById("product-import-result"),
    importResultTitle: document.getElementById("import-result-title"),
    importResultMessage: document.getElementById("import-result-message"),
    importTotalRows: document.getElementById("import-total-rows"),
    importCreatedCount: document.getElementById("import-created-count"),
    importUpdatedCount: document.getElementById("import-updated-count"),
    importSkippedCount: document.getElementById("import-skipped-count"),
    importFailedCount: document.getElementById("import-failed-count"),
    importStockCount: document.getElementById("import-stock-count"),
    importErrorsWrap: document.getElementById("import-errors-wrap"),
    importErrorsBody: document.getElementById("product-import-errors"),
    downloadImportErrors: document.getElementById("download-import-errors"),
    importHistoryBody: document.getElementById("product-import-history"),
    refreshImportHistory: document.getElementById("refresh-import-history"),
    filterForm: document.getElementById("product-filter-form"),
    search: document.getElementById("product-search"),
    location: document.getElementById("product-location"),
    category: document.getElementById("product-category"),
    status: document.getElementById("product-status"),
    stockState: document.getElementById("product-stock-state"),
    resetFilters: document.getElementById("reset-product-filters"),
    pageSize: document.getElementById("product-page-size"),
    resultLabel: document.getElementById("product-result-label"),
    tableBody: document.getElementById("products-table-body"),
    loading: document.getElementById("products-loading"),
    empty: document.getElementById("products-empty"),
    pagination: document.getElementById("product-pagination"),
    paginationLabel: document.getElementById("product-pagination-label"),
    previous: document.getElementById("product-previous"),
    next: document.getElementById("product-next"),
    viewAll: document.getElementById("product-view-all"),
    summaryTotal: document.getElementById("summary-total-products"),
    summaryActive: document.getElementById("summary-active-products"),
    summaryLow: document.getElementById("summary-low-stock"),
    summaryOut: document.getElementById("summary-out-stock"),
    productModal: document.getElementById("product-modal"),
    productModalTitle: document.getElementById("product-modal-title"),
    productForm: document.getElementById("product-form"),
    productId: document.getElementById("product-id"),
    productName: document.getElementById("product-name"),
    productSku: document.getElementById("product-sku"),
    productBarcodes: document.getElementById("product-barcodes"),
    productCategoryInput: document.getElementById("product-category-input"),
    productBrand: document.getElementById("product-brand"),
    productUnit: document.getElementById("product-unit"),
    productCost: document.getElementById("product-cost-price"),
    productSelling: document.getElementById("product-selling-price"),
    productImage: document.getElementById("product-image-url"),
    productDescription: document.getElementById("product-description"),
    categoryOptions: document.getElementById("category-options"),
    initialStockSection: document.getElementById("initial-stock-section"),
    initialLocation: document.getElementById("initial-stock-location"),
    initialQuantity: document.getElementById("initial-stock-quantity"),
    initialReorder: document.getElementById("initial-reorder-level"),
    initialMaximum: document.getElementById("initial-maximum-level"),
    saveProduct: document.getElementById("save-product"),
    detailsModal: document.getElementById("product-details-modal"),
    detailsTitle: document.getElementById("product-details-title"),
    detailsBody: document.getElementById("product-details-body"),
    printProductDetails: document.getElementById("print-product-details"),
    adjustmentModal: document.getElementById("stock-adjustment-modal"),
    adjustmentForm: document.getElementById("stock-adjustment-form"),
    adjustmentProductId: document.getElementById("adjustment-product-id"),
    adjustmentProductName: document.getElementById("adjustment-product-name"),
    adjustmentLocation: document.getElementById("adjustment-location"),
    adjustmentMode: document.getElementById("adjustment-mode"),
    adjustmentQuantity: document.getElementById("adjustment-quantity"),
    adjustmentReorder: document.getElementById("adjustment-reorder-level"),
    adjustmentMaximum: document.getElementById("adjustment-maximum-level"),
    adjustmentReason: document.getElementById("adjustment-reason"),
    saveAdjustment: document.getElementById("save-adjustment"),
    historyModal: document.getElementById("stock-history-modal"),
    historyTitle: document.getElementById("stock-history-title"),
    historyLocation: document.getElementById("history-location"),
    historyType: document.getElementById("history-type"),
    historyDateFrom: document.getElementById("history-date-from"),
    historyDateTo: document.getElementById("history-date-to"),
    historyBody: document.getElementById("history-table-body"),
    historyLoading: document.getElementById("history-loading"),
    historyEmpty: document.getElementById("history-empty"),
    printHistory: document.getElementById("print-stock-history"),
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function roleLabel(role) {
    const labels = {
      director: "Director",
      admin: "Admin",
      manager1: "Manager 1",
      manager2: "Manager 2",
      supervisor: "Supervisor",
      sales_associate: "Sales Associate",
    };
    return labels[role] || String(role || "User").replaceAll("_", " ");
  }

  function initials(user) {
    const parts = [user?.firstName, user?.lastName].filter(Boolean);
    if (parts.length) {
      return parts
        .slice(0, 2)
        .map((part) => String(part).charAt(0))
        .join("")
        .toUpperCase();
    }
    return String(user?.username || "IN")
      .slice(0, 2)
      .toUpperCase();
  }

  function money(value) {
    return currency.format(Number(value) || 0);
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date);
  }

  function showError(message) {
    elements.error.textContent = message;
    elements.error.hidden = false;
  }

  function hideError() {
    elements.error.hidden = true;
    elements.error.textContent = "";
  }

  function showToast(message, type = "success") {
    elements.toast.textContent = message;
    elements.toast.className = `inventory-toast${type === "error" ? " is-error" : ""}`;
    elements.toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      elements.toast.hidden = true;
    }, 4200);
  }

  async function request(url, options = {}) {
    const isFormData =
      typeof FormData !== "undefined" && options.body instanceof FormData;
    const response = await fetch(url, {
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(options.body && !isFormData
          ? { "Content-Type": "application/json" }
          : {}),
        ...(options.headers || {}),
      },
      ...options,
    });

    if (response.status === 401) {
      window.location.assign("/");
      throw new Error("Your session has expired.");
    }

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};

    if (!response.ok) {
      throw new Error(
        payload.message || `Request failed with status ${response.status}.`,
      );
    }

    return payload?.data || payload;
  }

  function openModal(modal) {
    modal.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal(modal) {
    modal.hidden = true;
    if (!document.querySelector(".inventory-modal:not([hidden])")) {
      document.body.style.overflow = "";
    }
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

    elements.openSidebar?.addEventListener("click", () => {
      elements.sidebar.classList.add("is-open");
      elements.sidebarOverlay.hidden = false;
      document.body.style.overflow = "hidden";
    });

    const closeSidebar = () => {
      elements.sidebar.classList.remove("is-open");
      elements.sidebarOverlay.hidden = true;
      document.body.style.overflow = "";
    };

    elements.closeSidebar?.addEventListener("click", closeSidebar);
    elements.sidebarOverlay?.addEventListener("click", closeSidebar);
  }

  function setCurrentDate() {
    elements.currentDate.textContent = new Intl.DateTimeFormat("en-NG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date());
  }

  function renderUser() {
    const user = state.user || {};
    const fullName =
      [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      user.username ||
      "Inventory user";
    elements.sidebarUserName.textContent = fullName;
    elements.sidebarUserRole.textContent = roleLabel(user.role);
    elements.sidebarAvatar.textContent = initials(user);
  }

  function optionMarkup(items, blankLabel, selected = "") {
    return [
      `<option value="">${escapeHtml(blankLabel)}</option>`,
      ...items.map(
        (item) =>
          `<option value="${escapeHtml(item._id)}"${String(item._id) === String(selected) ? " selected" : ""}>${escapeHtml(item.name)}${item.code ? ` (${escapeHtml(item.code)})` : ""}</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await request(API.meta);
    state.user = data.user;
    state.permissions = data.permissions || {};
    state.locations = Array.isArray(data.locations) ? data.locations : [];
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    state.units = Array.isArray(data.units) ? data.units : [];
    state.movementTypes = Array.isArray(data.movementTypes)
      ? data.movementTypes
      : [];

    renderUser();

    const locationOptions = optionMarkup(
      state.locations,
      "All accessible locations",
    );
    elements.location.innerHTML = locationOptions;
    elements.historyLocation.innerHTML = locationOptions;
    elements.initialLocation.innerHTML = optionMarkup(
      state.locations,
      "No opening stock",
    );
    elements.adjustmentLocation.innerHTML = optionMarkup(
      state.locations,
      "Select location",
    );

    if (state.locations.length === 1) {
      const onlyId = String(state.locations[0]._id);
      elements.location.value = onlyId;
      elements.initialLocation.value = onlyId;
      elements.adjustmentLocation.value = onlyId;
      elements.activeLocationLabel.textContent = state.locations[0].name;
    } else {
      elements.activeLocationLabel.textContent = "All accessible locations";
    }

    elements.category.innerHTML = [
      '<option value="">All categories</option>',
      ...state.categories.map(
        (category) =>
          `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`,
      ),
    ].join("");
    elements.categoryOptions.innerHTML = state.categories
      .map((category) => `<option value="${escapeHtml(category)}"></option>`)
      .join("");
    elements.productUnit.innerHTML = state.units
      .map(
        (unit) =>
          `<option value="${escapeHtml(unit)}">${escapeHtml(unit.replaceAll("_", " "))}</option>`,
      )
      .join("");
    elements.historyType.innerHTML = [
      '<option value="">All movement types</option>',
      ...state.movementTypes.map(
        (item) =>
          `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`,
      ),
    ].join("");
  }

  function buildProductQuery() {
    const params = new URLSearchParams({
      page: String(state.page),
      limit: String(state.limit),
      status: elements.status.value,
      stockState: elements.stockState.value,
    });

    const values = [
      ["q", elements.search.value.trim()],
      ["locationId", elements.location.value],
      ["category", elements.category.value],
    ];
    values.forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params;
  }

  function setProductsLoading(isLoading) {
    elements.loading.hidden = !isLoading;
    elements.tableBody.hidden = isLoading;
    elements.previous.disabled = isLoading || !state.pagination.hasPreviousPage;
    elements.next.disabled = isLoading || !state.pagination.hasNextPage;
    elements.viewAll.disabled = isLoading;
  }

  async function loadProducts() {
    state.activeController?.abort();
    state.activeController = new AbortController();
    hideError();
    setProductsLoading(true);

    try {
      const data = await request(`${API.products}?${buildProductQuery()}`, {
        signal: state.activeController.signal,
      });
      state.products = Array.isArray(data.products) ? data.products : [];
      state.pagination = {
        page: Number(data.pagination?.page) || 1,
        totalPages: Number(data.pagination?.totalPages) || 1,
        totalRecords: Number(data.pagination?.totalRecords) || 0,
        viewAll: Boolean(data.pagination?.viewAll),
        hasPreviousPage: Boolean(data.pagination?.hasPreviousPage),
        hasNextPage: Boolean(data.pagination?.hasNextPage),
      };
      renderSummary(data.summary || {});
      renderProducts();
      renderPagination();
      updateLocationLabel(data.selectedLocation);
    } catch (error) {
      if (error.name !== "AbortError") {
        showError(error.message);
        state.products = [];
        renderProducts();
      }
    } finally {
      setProductsLoading(false);
    }
  }

  function updateLocationLabel(selectedLocation) {
    if (selectedLocation?.name) {
      elements.activeLocationLabel.textContent = selectedLocation.name;
      return;
    }
    if (elements.location.value) {
      const location = state.locations.find(
        (item) => String(item._id) === String(elements.location.value),
      );
      elements.activeLocationLabel.textContent =
        location?.name || "Selected location";
      return;
    }
    elements.activeLocationLabel.textContent = "All accessible locations";
  }

  function renderSummary(summary) {
    elements.summaryTotal.textContent = number.format(
      Number(summary.totalProducts) || 0,
    );
    elements.summaryActive.textContent = number.format(
      Number(summary.activeProducts) || 0,
    );
    elements.summaryLow.textContent = number.format(
      Number(summary.lowStockProducts) || 0,
    );
    elements.summaryOut.textContent = number.format(
      Number(summary.outOfStockProducts) || 0,
    );
  }

  function stockStatus(product) {
    if ((Number(product.availableQuantity) || 0) <= 0) {
      return '<span class="inventory-badge inventory-badge--out">Out of stock</span>';
    }
    if (product.hasLowStock) {
      return '<span class="inventory-badge inventory-badge--low">Low stock</span>';
    }
    return '<span class="inventory-badge inventory-badge--active">Available</span>';
  }

  function productActionButtons(product) {
    return `
      <button type="button" data-product-action="view" data-product-id="${escapeHtml(product._id)}">View details</button>
      <button type="button" data-product-action="edit" data-product-id="${escapeHtml(product._id)}">Edit product</button>
      <button type="button" data-product-action="adjust" data-product-id="${escapeHtml(product._id)}">Adjust stock</button>
      <button type="button" data-product-action="history" data-product-id="${escapeHtml(product._id)}">Stock history</button>
      <button type="button" data-product-action="${product.isActive ? "delete" : "restore"}" data-product-id="${escapeHtml(product._id)}" class="${product.isActive ? "is-danger" : ""}">${product.isActive ? "Delete product" : "Restore product"}</button>`;
  }

  function productActions(product) {
    if (!state.permissions.canManageProducts) return "—";

    return `
      <div class="inventory-actions">
        <button
          type="button"
          class="inventory-actions__trigger"
          data-product-menu-trigger
          data-product-id="${escapeHtml(product._id)}"
          aria-haspopup="menu"
          aria-expanded="false"
        >Actions⌄</button>
      </div>`;
  }

  function closeProductActionMenu() {
    document
      .querySelectorAll("[data-product-menu-trigger][aria-expanded='true']")
      .forEach((trigger) => {
        trigger.setAttribute("aria-expanded", "false");
      });
    document
      .querySelector(".inventory-actions__menu--floating[data-product-menu]")
      ?.remove();
  }

  function positionProductActionMenu(menu, trigger) {
    const gap = 6;
    const edge = 8;
    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const menuWidth = menuRect.width || 185;
    const menuHeight = menuRect.height || 180;

    let left = triggerRect.left;
    if (left + menuWidth > window.innerWidth - edge) {
      left = window.innerWidth - menuWidth - edge;
    }
    left = Math.max(edge, left);

    const roomBelow = window.innerHeight - triggerRect.bottom - gap - edge;
    const roomAbove = triggerRect.top - gap - edge;
    let top;

    if (roomBelow >= menuHeight || roomBelow >= roomAbove) {
      top = triggerRect.bottom + gap;
    } else {
      top = triggerRect.top - menuHeight - gap;
    }

    top = Math.max(edge, Math.min(top, window.innerHeight - menuHeight - edge));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function openProductActionMenu(trigger, product) {
    const existing = document.querySelector(
      ".inventory-actions__menu--floating[data-product-menu]",
    );
    const sameProduct = existing?.dataset.productId === String(product._id);
    closeProductActionMenu();
    if (sameProduct) return;

    const menu = document.createElement("div");
    menu.className =
      "inventory-actions__menu inventory-actions__menu--floating";
    menu.dataset.productMenu = "true";
    menu.dataset.productId = String(product._id);
    menu.setAttribute("role", "menu");
    menu.innerHTML = productActionButtons(product);
    document.body.appendChild(menu);
    trigger.setAttribute("aria-expanded", "true");
    positionProductActionMenu(menu, trigger);
  }

  function renderProducts() {
    closeProductActionMenu();
    elements.empty.hidden = state.products.length > 0;
    elements.tableBody.hidden = state.products.length === 0;

    elements.tableBody.innerHTML = state.products
      .map((product) => {
        const firstBarcode =
          product.barcodes?.[0] || product.barcode || "No barcode";
        const image = product.imageUrl
          ? `<img src="${escapeHtml(product.imageUrl)}" alt="" loading="lazy" />`
          : escapeHtml(
              String(product.name || "P")
                .slice(0, 2)
                .toUpperCase(),
            );

        return `
          <tr>
            <td>${productActions(product)}</td>
            <td>
              <div class="inventory-product-cell">
                <span class="inventory-product-image">${image}</span>
                <span>
                  <strong title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</strong>
                  <span>${escapeHtml(product.brand || "Unbranded")} · ${escapeHtml(product.unit || "piece")}</span>
                </span>
              </div>
            </td>
            <td class="inventory-stacked-cell"><strong>${escapeHtml(product.sku)}</strong><span>${escapeHtml(firstBarcode)}${product.barcodes?.length > 1 ? ` +${product.barcodes.length - 1}` : ""}</span></td>
            <td>${escapeHtml(product.category)}</td>
            <td>${money(product.costPrice)}</td>
            <td><strong>${money(product.sellingPrice)}</strong></td>
            <td>${number.format(Number(product.quantityInStock) || 0)}</td>
            <td><span class="inventory-badge inventory-badge--reserved">${number.format(Number(product.reservedQuantity) || 0)}</span></td>
            <td class="inventory-stacked-cell"><strong>${number.format(Number(product.availableQuantity) || 0)}</strong><span>${stockStatus(product)}</span></td>
            <td>${product.isActive ? '<span class="inventory-badge inventory-badge--active">Active</span>' : '<span class="inventory-badge inventory-badge--inactive">Deleted</span>'}</td>
          </tr>`;
      })
      .join("");

    if (state.pagination.viewAll) {
      elements.resultLabel.textContent = `Showing all ${number.format(state.pagination.totalRecords)} products`;
    } else if (state.pagination.totalRecords === 0) {
      elements.resultLabel.textContent = "No products found";
    } else {
      const start = (state.pagination.page - 1) * Number(state.limit) + 1;
      const end = Math.min(
        start + state.products.length - 1,
        state.pagination.totalRecords,
      );
      elements.resultLabel.textContent = `Showing ${number.format(start)}–${number.format(end)} of ${number.format(state.pagination.totalRecords)} products`;
    }
  }

  function renderPagination() {
    const viewAll = state.pagination.viewAll;
    elements.previous.hidden = viewAll;
    elements.next.hidden = viewAll;
    elements.previous.disabled = viewAll || !state.pagination.hasPreviousPage;
    elements.next.disabled = viewAll || !state.pagination.hasNextPage;
    elements.viewAll.textContent = viewAll ? "Use pagination" : "View all";
    elements.paginationLabel.textContent = viewAll
      ? `Viewing all ${number.format(state.pagination.totalRecords)} products`
      : `Page ${number.format(state.pagination.page)} of ${number.format(state.pagination.totalPages)}`;
  }

  function findProduct(id) {
    return state.products.find((product) => String(product._id) === String(id));
  }

  async function fetchProduct(id) {
    const data = await request(`${API.products}/${encodeURIComponent(id)}`);
    return data.product;
  }

  function resetProductForm() {
    elements.productForm.reset();
    elements.productId.value = "";
    elements.initialQuantity.value = "0";
    elements.initialReorder.value = "5";
    if (state.locations.length === 1) {
      elements.initialLocation.value = String(state.locations[0]._id);
    }
  }

  function openCreateProduct() {
    resetProductForm();
    state.selectedProduct = null;
    elements.productModalTitle.textContent = "Add product";
    elements.initialStockSection.hidden = false;
    openModal(elements.productModal);
    elements.productName.focus();
  }

  async function openEditProduct(id) {
    const product = await fetchProduct(id);
    state.selectedProduct = product;
    elements.productForm.reset();
    elements.productModalTitle.textContent = `Edit ${product.name}`;
    elements.productId.value = product._id;
    elements.productName.value = product.name || "";
    elements.productSku.value = product.sku || "";
    elements.productBarcodes.value = (product.barcodes || []).join("\n");
    elements.productCategoryInput.value = product.category || "";
    elements.productBrand.value = product.brand || "";
    elements.productUnit.value = product.unit || "piece";
    elements.productCost.value = Number(product.costPrice) || 0;
    elements.productSelling.value = Number(product.sellingPrice) || 0;
    elements.productImage.value = product.imageUrl || "";
    elements.productDescription.value = product.description || "";
    elements.initialStockSection.hidden = true;
    openModal(elements.productModal);
  }

  async function submitProduct(event) {
    event.preventDefault();
    const id = elements.productId.value;
    const body = {
      name: elements.productName.value,
      sku: elements.productSku.value,
      barcodes: elements.productBarcodes.value,
      category: elements.productCategoryInput.value,
      brand: elements.productBrand.value,
      unit: elements.productUnit.value,
      costPrice: elements.productCost.value,
      sellingPrice: elements.productSelling.value,
      imageUrl: elements.productImage.value,
      description: elements.productDescription.value,
    };

    if (!id && elements.initialLocation.value) {
      body.initialLocationId = elements.initialLocation.value;
      body.initialQuantity = elements.initialQuantity.value;
      body.reorderLevel = elements.initialReorder.value;
      body.maximumStockLevel = elements.initialMaximum.value;
    }

    elements.saveProduct.disabled = true;
    elements.saveProduct.textContent = id ? "Updating…" : "Creating…";

    try {
      await request(id ? `${API.products}/${id}` : API.products, {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      closeModal(elements.productModal);
      showToast(
        id ? "Product updated successfully." : "Product created successfully.",
      );
      await loadProducts();
      await loadMeta();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.saveProduct.disabled = false;
      elements.saveProduct.textContent = "Save product";
    }
  }

  async function openProductDetails(id) {
    const product = await fetchProduct(id);
    state.selectedProduct = product;
    elements.detailsTitle.textContent = product.name;
    elements.detailsBody.innerHTML = renderProductDetails(product);
    openModal(elements.detailsModal);
  }

  function renderProductDetails(product) {
    const barcodes = product.barcodes?.length
      ? product.barcodes.join(", ")
      : "No barcode";
    const stocks = Array.isArray(product.stocks) ? product.stocks : [];

    return `
      <div class="inventory-details-grid">
        <div class="inventory-detail-card"><span>SKU</span><strong>${escapeHtml(product.sku)}</strong></div>
        <div class="inventory-detail-card"><span>Category</span><strong>${escapeHtml(product.category)}</strong></div>
        <div class="inventory-detail-card"><span>Status</span><strong>${product.isActive ? "Active" : "Deleted / inactive"}</strong></div>
        <div class="inventory-detail-card"><span>Cost price</span><strong>${money(product.costPrice)}</strong></div>
        <div class="inventory-detail-card"><span>Selling price</span><strong>${money(product.sellingPrice)}</strong></div>
        <div class="inventory-detail-card"><span>Unit</span><strong>${escapeHtml(product.unit)}</strong></div>
        <div class="inventory-detail-card" style="grid-column:1/-1"><span>Barcodes</span><strong>${escapeHtml(barcodes)}</strong></div>
        <div class="inventory-detail-card" style="grid-column:1/-1"><span>Description</span><strong>${escapeHtml(product.description || "No description")}</strong></div>
      </div>
      <h3 style="margin:24px 0 10px">Location stock</h3>
      <div class="inventory-table-wrap">
        <table class="inventory-table" style="min-width:760px">
          <thead><tr><th>Location</th><th>Physical</th><th>Reserved</th><th>Available</th><th>Re-order</th><th>Maximum</th><th>Last restocked</th></tr></thead>
          <tbody>
            ${
              stocks.length
                ? stocks
                    .map(
                      (stock) => `
              <tr>
                <td class="inventory-stacked-cell"><strong>${escapeHtml(stock.location?.name || "Unknown")}</strong><span>${escapeHtml(stock.location?.code || "")}</span></td>
                <td>${number.format(Number(stock.quantityInStock) || 0)}</td>
                <td>${number.format(Number(stock.reservedQuantity) || 0)}</td>
                <td><strong>${number.format(Number(stock.availableQuantity) || 0)}</strong></td>
                <td>${number.format(Number(stock.reorderLevel) || 0)}</td>
                <td>${stock.maximumStockLevel == null ? "—" : number.format(stock.maximumStockLevel)}</td>
                <td>${formatDate(stock.lastRestockedAt)}</td>
              </tr>`,
                    )
                    .join("")
                : '<tr><td colspan="7">No stock record has been created at an accessible location.</td></tr>'
            }
          </tbody>
        </table>
      </div>`;
  }

  async function openAdjustment(id) {
    const product = await fetchProduct(id);
    state.selectedProduct = product;
    elements.adjustmentForm.reset();
    elements.adjustmentProductId.value = product._id;
    elements.adjustmentProductName.value = `${product.name} (${product.sku})`;
    elements.adjustmentMode.value = "add";
    elements.adjustmentQuantity.value = "";
    elements.adjustmentReason.value = "";
    if (state.locations.length === 1) {
      elements.adjustmentLocation.value = String(state.locations[0]._id);
    }
    updateAdjustmentStockDefaults();
    openModal(elements.adjustmentModal);
  }

  function updateAdjustmentStockDefaults() {
    const product = state.selectedProduct;
    const stock = product?.stocks?.find(
      (item) =>
        String(item.location?._id || item.location) ===
        String(elements.adjustmentLocation.value),
    );
    elements.adjustmentReorder.value = stock?.reorderLevel ?? 5;
    elements.adjustmentMaximum.value = stock?.maximumStockLevel ?? "";
  }

  async function submitAdjustment(event) {
    event.preventDefault();
    const productId = elements.adjustmentProductId.value;
    elements.saveAdjustment.disabled = true;
    elements.saveAdjustment.textContent = "Saving…";

    try {
      await request(`${API.products}/${productId}/adjust-stock`, {
        method: "POST",
        body: JSON.stringify({
          locationId: elements.adjustmentLocation.value,
          mode: elements.adjustmentMode.value,
          quantity: elements.adjustmentQuantity.value,
          reorderLevel: elements.adjustmentReorder.value,
          maximumStockLevel: elements.adjustmentMaximum.value,
          reason: elements.adjustmentReason.value,
        }),
      });
      closeModal(elements.adjustmentModal);
      showToast("Stock adjusted successfully.");
      await loadProducts();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.saveAdjustment.disabled = false;
      elements.saveAdjustment.textContent = "Save adjustment";
    }
  }

  async function openHistory(id) {
    const product = await fetchProduct(id);
    state.historyProduct = product;
    elements.historyTitle.textContent = `${product.name} stock history`;
    elements.historyLocation.value = elements.location.value || "";
    elements.historyType.value = "";
    elements.historyDateFrom.value = "";
    elements.historyDateTo.value = "";
    openModal(elements.historyModal);
    await loadHistory();
  }

  async function loadHistory() {
    if (!state.historyProduct) return;
    elements.historyLoading.hidden = false;
    elements.historyBody.hidden = true;
    elements.historyEmpty.hidden = true;

    try {
      const params = new URLSearchParams({ limit: "all" });
      [
        ["locationId", elements.historyLocation.value],
        ["type", elements.historyType.value],
        ["dateFrom", elements.historyDateFrom.value],
        ["dateTo", elements.historyDateTo.value],
      ].forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const data = await request(
        `${API.products}/${state.historyProduct._id}/history?${params}`,
      );
      state.historyRows = Array.isArray(data.movements) ? data.movements : [];
      renderHistory();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.historyLoading.hidden = true;
    }
  }

  function movementName(type) {
    const item = state.movementTypes.find(
      (movement) => movement.value === type,
    );
    return item?.label || String(type || "").replaceAll("_", " ");
  }

  function renderHistory() {
    elements.historyEmpty.hidden = state.historyRows.length > 0;
    elements.historyBody.hidden = state.historyRows.length === 0;
    elements.historyBody.innerHTML = state.historyRows
      .map((movement) => {
        const change = Number(movement.quantityChange) || 0;
        const changeClass =
          change > 0
            ? "inventory-number-positive"
            : change < 0
              ? "inventory-number-negative"
              : "inventory-number-neutral";
        const user = movement.performedBy
          ? [movement.performedBy.firstName, movement.performedBy.lastName]
              .filter(Boolean)
              .join(" ") || movement.performedBy.username
          : "System";
        return `<tr>
          <td>${formatDate(movement.createdAt)}</td>
          <td>${escapeHtml(movement.location?.name || "—")}</td>
          <td><span class="inventory-badge inventory-badge--neutral">${escapeHtml(movementName(movement.type))}</span></td>
          <td class="${changeClass}">${change > 0 ? "+" : ""}${number.format(change)}</td>
          <td>${number.format(movement.quantityBefore)}</td>
          <td>${number.format(movement.quantityAfter)}</td>
          <td>${number.format(movement.reservedAfter)}</td>
          <td>${escapeHtml(movement.referenceNumber || "—")}</td>
          <td>${escapeHtml(user)}</td>
          <td>${escapeHtml(movement.reason || "—")}</td>
        </tr>`;
      })
      .join("");
  }

  async function toggleProduct(id, restore) {
    const product = findProduct(id) || (await fetchProduct(id));
    const confirmed = window.confirm(
      restore
        ? `Restore ${product.name} to active use?`
        : `Delete ${product.name} from active use? Existing sales and stock history will be preserved.`,
    );
    if (!confirmed) return;

    try {
      if (restore) {
        await request(`${API.products}/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ isActive: true }),
        });
        showToast("Product restored successfully.");
      } else {
        await request(`${API.products}/${id}`, { method: "DELETE" });
        showToast("Product deleted from active use.");
      }
      await loadProducts();
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function printDocument(title, body) {
    const popup = window.open("", "_blank", "width=1100,height=780");
    if (!popup) {
      showToast("Allow pop-ups to print this document.", "error");
      return;
    }
    popup.document
      .write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
      body{font-family:Arial,sans-serif;color:#111;padding:24px;font-size:12px}h1{font-size:20px;margin:0 0 6px}.meta{color:#555;margin-bottom:18px}table{width:100%;border-collapse:collapse}th,td{padding:8px;border:1px solid #ddd;text-align:left}th{background:#f3f4f6}strong{font-weight:700}@media print{body{padding:0}}
    </style></head><body><h1>Sambethel Superstore</h1><div class="meta">${escapeHtml(title)} · Printed ${escapeHtml(formatDate(new Date()))}</div>${body}</body></html>`);
    popup.document.close();
    popup.focus();
    popup.print();
  }

  function buildExportQuery(format) {
    const params = new URLSearchParams({
      format,
      status: elements.status.value,
      stockState: elements.stockState.value,
    });
    [
      ["q", elements.search.value.trim()],
      ["locationId", elements.location.value],
      ["category", elements.category.value],
    ].forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params;
  }

  function exportProducts(format) {
    const button =
      format === "csv"
        ? elements.exportProductsCsv
        : elements.exportProductsXlsx;
    button.disabled = true;
    const link = document.createElement("a");
    link.href = `${API.productExport}?${buildExportQuery(format)}`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      button.disabled = false;
    }, 1800);
  }

  const ACTIVE_IMPORT_STATUSES = new Set([
    "uploading",
    "queued",
    "validating",
    "processing",
    "finalizing",
  ]);
  const TERMINAL_IMPORT_STATUSES = new Set([
    "completed",
    "completed_with_errors",
    "failed",
    "cancelled",
  ]);

  function importStatusLabel(status) {
    const labels = {
      uploading: "Uploading",
      queued: "Queued",
      validating: "Validating",
      processing: "Importing",
      finalizing: "Finalizing",
      completed: "Completed",
      completed_with_errors: "Completed with errors",
      failed: "Failed",
      cancelled: "Cancelled",
    };
    return labels[status] || "Import";
  }

  function setImportControls(running) {
    state.importInProgress = Boolean(running);
    elements.importFile.disabled = Boolean(running);
    elements.importDuplicateMode.disabled = Boolean(running);
    elements.submitImport.disabled = Boolean(running);
    elements.submitImport.textContent = running
      ? "Import running…"
      : "Import products";
  }

  function renderImportProgress(job = {}) {
    const status = String(job.status || job.stage || "queued");
    const percent = Math.min(
      Math.max(Number(job.progressPercent) || 0, 0),
      100,
    );
    const processed = Number(job.processedRows) || 0;
    const total = Number(job.totalRows) || 0;

    elements.importProgress.hidden = false;
    elements.importProgress.className = `bulk-import-progress is-${status.replaceAll("_", "-")}`;
    elements.importProgressBar.style.width = `${percent}%`;
    elements.importProgressBar.parentElement?.setAttribute(
      "aria-valuenow",
      String(percent),
    );
    elements.importProgressPercent.textContent = `${number.format(percent)}%`;
    elements.importProgressStage.textContent = importStatusLabel(status);
    elements.importProgressStatus.textContent = importStatusLabel(status);
    elements.importProgressStatus.className = `bulk-import-status is-${status.replaceAll("_", "-")}`;
    elements.importProgressMessage.textContent =
      job.message ||
      (ACTIVE_IMPORT_STATUSES.has(status)
        ? "Preparing the import…"
        : "Import status updated.");
    elements.importProgressProcessed.textContent = number.format(processed);
    elements.importProgressTotal.textContent = total
      ? number.format(total)
      : "—";
    elements.importProgressFile.textContent =
      job.fileName ||
      elements.importFile.files?.[0]?.name ||
      "Selected product file";
    elements.importProgressCounts.textContent = [
      `Created ${number.format(job.createdCount || 0)}`,
      `Updated ${number.format(job.updatedCount || 0)}`,
      `Skipped ${number.format(job.skippedCount || 0)}`,
      `Failed ${number.format(job.failedCount || 0)}`,
      `Stock ${number.format(job.stockRecordsCreated || 0)}`,
    ].join("  •  ");
  }

  function stopImportPolling() {
    clearTimeout(state.importPollTimer);
    state.importPollTimer = null;
  }

  async function loadImportHistory() {
    if (!elements.importHistoryBody) return;
    elements.importHistoryBody.innerHTML =
      '<tr><td colspan="10" class="inventory-loading-state">Loading import history…</td></tr>';
    try {
      const data = await request(`${API.productImports}?limit=10`);
      state.importHistory = Array.isArray(data.imports) ? data.imports : [];
      elements.importHistoryBody.innerHTML = state.importHistory.length
        ? state.importHistory
            .map((item) => {
              const userName =
                [item.createdBy?.firstName, item.createdBy?.lastName]
                  .filter(Boolean)
                  .join(" ") ||
                item.createdBy?.username ||
                "—";
              const statusClass = String(item.status || "").replaceAll(
                "_",
                "-",
              );
              const statusText = ACTIVE_IMPORT_STATUSES.has(item.status)
                ? `${importStatusLabel(item.status)} ${number.format(item.progressPercent || 0)}%`
                : importStatusLabel(item.status);
              return `<tr>
                <td>${formatDate(item.createdAt)}</td>
                <td><strong>${escapeHtml(item.importNumber)}</strong></td>
                <td>${escapeHtml(item.fileName)}</td>
                <td>${escapeHtml(item.duplicateMode)}</td>
                <td>${number.format(item.createdCount || 0)}</td>
                <td>${number.format(item.updatedCount || 0)}</td>
                <td>${number.format(item.skippedCount || 0)}</td>
                <td>${number.format(item.failedCount || 0)}</td>
                <td><button class="bulk-import-history-status is-${statusClass}" type="button" data-import-job-id="${escapeHtml(item.id)}">${escapeHtml(statusText)}</button></td>
                <td>${escapeHtml(userName)}</td>
              </tr>`;
            })
            .join("")
        : '<tr><td colspan="10" class="inventory-empty-state">No product imports have been recorded.</td></tr>';

      const active = state.importHistory.find((item) =>
        ACTIVE_IMPORT_STATUSES.has(item.status),
      );
      if (active && !state.importInProgress) {
        state.activeImportId = active.id;
        state.lastImportId = active.id;
        setImportControls(true);
        renderImportProgress(active);
        startImportPolling(active.id);
      }
    } catch (error) {
      elements.importHistoryBody.innerHTML = `<tr><td colspan="10" class="inventory-empty-state">${escapeHtml(
        error.message,
      )}</td></tr>`;
    }
  }

  function openImportProducts() {
    if (!state.importInProgress) {
      elements.importForm.reset();
      elements.importDuplicateMode.value = "skip";
      elements.importProgress.hidden = true;
      elements.importResult.hidden = true;
      elements.importErrorsWrap.hidden = true;
      elements.downloadImportErrors.hidden = true;
      state.importErrors = [];
      state.lastImportId = null;
    }
    openModal(elements.importModal);
    loadImportHistory();
  }

  function renderImportResult(result, message) {
    state.importErrors = Array.isArray(result.errors) ? result.errors : [];
    state.lastImportId = result.id || result._id || state.lastImportId;
    elements.importResult.hidden = false;
    elements.importTotalRows.textContent = number.format(result.totalRows || 0);
    elements.importCreatedCount.textContent = number.format(
      result.createdCount || 0,
    );
    elements.importUpdatedCount.textContent = number.format(
      result.updatedCount || 0,
    );
    elements.importSkippedCount.textContent = number.format(
      result.skippedCount || 0,
    );
    elements.importFailedCount.textContent = number.format(
      result.failedCount || 0,
    );
    elements.importStockCount.textContent = number.format(
      result.stockRecordsCreated || 0,
    );
    elements.importResultTitle.textContent = result.importNumber
      ? `Import ${result.importNumber}`
      : result.status === "failed"
        ? "Import failed"
        : "Import completed";

    const duration = Number(result.durationMilliseconds) || 0;
    const durationText = duration
      ? ` Completed in ${(duration / 1000).toLocaleString("en-NG", { maximumFractionDigits: 1 })} seconds.`
      : "";
    elements.importResultMessage.textContent = `${message || result.message || "Import completed."}${durationText}`;

    if (state.importErrors.length) {
      elements.importErrorsWrap.hidden = false;
      elements.downloadImportErrors.hidden = false;
      elements.importErrorsBody.innerHTML = state.importErrors
        .map(
          (error) => `<tr>
            <td>${number.format(error.row || 0)}</td>
            <td>${escapeHtml(error.sku || "—")}</td>
            <td>${escapeHtml(error.name || "—")}</td>
            <td>${escapeHtml(error.message || "Unknown row error")}</td>
          </tr>`,
        )
        .join("");
    } else {
      elements.importErrorsWrap.hidden = true;
      elements.downloadImportErrors.hidden = true;
      elements.importErrorsBody.innerHTML = "";
    }
  }

  async function completeImportJob(job) {
    stopImportPolling();
    state.importPollFailures = 0;
    state.activeImportId = null;
    state.lastImportId = job.id || job._id || state.lastImportId;
    setImportControls(false);
    renderImportProgress(job);
    renderImportResult(job, job.errorMessage || job.message);

    if (job.status === "failed" || job.status === "cancelled") {
      showToast(
        job.errorMessage || job.message || "Product import failed.",
        "error",
      );
    } else if (job.status === "completed_with_errors") {
      showToast(job.message || "Import completed with row errors.", "error");
      await Promise.all([loadMeta(), loadProducts(), loadImportHistory()]);
    } else {
      showToast(job.message || "Product import completed successfully.");
      await Promise.all([loadMeta(), loadProducts(), loadImportHistory()]);
    }
  }

  async function pollImportJob(importId) {
    if (!importId || state.activeImportId !== importId) return;
    try {
      const data = await request(API.productImportStatus(importId));
      const job = data.job || data;
      state.importPollFailures = 0;
      renderImportProgress(job);
      if (TERMINAL_IMPORT_STATUSES.has(job.status)) {
        await completeImportJob(job);
        return;
      }
      state.importPollTimer = setTimeout(() => pollImportJob(importId), 850);
    } catch (error) {
      state.importPollFailures += 1;
      elements.importProgressMessage.textContent =
        state.importPollFailures > 2
          ? `Connection interrupted: ${error.message}. Retrying automatically…`
          : "Refreshing import progress…";
      state.importPollTimer = setTimeout(
        () => pollImportJob(importId),
        Math.min(1500 + state.importPollFailures * 500, 5000),
      );
    }
  }

  function startImportPolling(importId) {
    stopImportPolling();
    state.activeImportId = importId;
    state.lastImportId = importId;
    state.importPollTimer = setTimeout(() => pollImportJob(importId), 250);
  }

  function uploadProductImport(formData, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", API.productImport, true);
      xhr.responseType = "json";
      xhr.withCredentials = true;
      xhr.setRequestHeader("Accept", "application/json");

      xhr.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable) return;
        onProgress?.(Math.round((event.loaded / event.total) * 10));
      });

      xhr.addEventListener("load", () => {
        const payload = xhr.response || {};
        if (xhr.status === 401) {
          window.location.assign("/");
          reject(new Error("Your session has expired."));
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(
            new Error(
              payload.message || `Upload failed with status ${xhr.status}.`,
            ),
          );
          return;
        }
        resolve(payload?.data || payload);
      });

      xhr.addEventListener("error", () =>
        reject(
          new Error(
            "The product file could not be uploaded. Check your connection and try again.",
          ),
        ),
      );
      xhr.addEventListener("abort", () =>
        reject(new Error("The product upload was cancelled.")),
      );
      xhr.send(formData);
    });
  }

  async function submitProductImport(event) {
    event.preventDefault();
    if (state.importInProgress) return;
    const file = elements.importFile.files?.[0];
    if (!file) {
      showToast("Select an Excel or CSV file to import.", "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast("The import file cannot exceed 10 MB.", "error");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("duplicateMode", elements.importDuplicateMode.value);
    setImportControls(true);
    elements.importResult.hidden = true;
    elements.importErrorsWrap.hidden = true;
    state.importErrors = [];

    renderImportProgress({
      status: "uploading",
      progressPercent: 0,
      processedRows: 0,
      totalRows: 0,
      fileName: file.name,
      message: "Uploading the product file securely…",
    });

    try {
      const data = await uploadProductImport(formData, (uploadPercent) => {
        renderImportProgress({
          status: "uploading",
          progressPercent: uploadPercent,
          processedRows: 0,
          totalRows: 0,
          fileName: file.name,
          message: `Uploading ${number.format(uploadPercent * 10)}% of the file…`,
        });
      });
      const job = data.job || data;
      if (!job?.id)
        throw new Error("The server did not return an import job ID.");
      renderImportProgress(job);
      showToast(data.message || "Product import started.");
      startImportPolling(job.id);
      await loadImportHistory();
    } catch (error) {
      stopImportPolling();
      state.activeImportId = null;
      setImportControls(false);
      showToast(error.message, "error");
      renderImportProgress({
        status: "failed",
        progressPercent: 0,
        processedRows: 0,
        totalRows: 0,
        fileName: file.name,
        message: error.message,
      });
      elements.importResult.hidden = false;
      elements.importResultTitle.textContent = "Import failed";
      elements.importResultMessage.textContent = error.message;
    }
  }

  function downloadImportErrorReport() {
    if (state.lastImportId) {
      const link = document.createElement("a");
      link.href = API.productImportErrors(state.lastImportId);
      link.download = "";
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }
    if (!state.importErrors.length) return;
  }

  function resumeImportFromHistory(event) {
    const button = event.target.closest("[data-import-job-id]");
    if (!button) return;
    const job = state.importHistory.find(
      (item) => String(item.id) === String(button.dataset.importJobId),
    );
    if (!job) return;
    state.lastImportId = job.id;
    renderImportProgress(job);
    if (ACTIVE_IMPORT_STATUSES.has(job.status)) {
      setImportControls(true);
      startImportPolling(job.id);
    } else {
      request(API.productImportStatus(job.id))
        .then((data) => {
          const current = data.job || data;
          renderImportProgress(current);
          renderImportResult(current, current.errorMessage || current.message);
        })
        .catch((error) => showToast(error.message, "error"));
    }
  }

  function printProducts() {
    const rows = state.products
      .map(
        (product) =>
          `<tr><td>${escapeHtml(product.name)}</td><td>${escapeHtml(product.sku)}</td><td>${escapeHtml(product.category)}</td><td>${money(product.costPrice)}</td><td>${money(product.sellingPrice)}</td><td>${number.format(product.quantityInStock)}</td><td>${number.format(product.reservedQuantity)}</td><td>${number.format(product.availableQuantity)}</td><td>${product.isActive ? "Active" : "Inactive"}</td></tr>`,
      )
      .join("");
    printDocument(
      "Filtered product catalogue",
      `<table><thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Cost</th><th>Selling</th><th>Physical</th><th>Reserved</th><th>Available</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="9">No products</td></tr>'}</tbody></table>`,
    );
  }

  function printProductDetails() {
    if (!state.selectedProduct) return;
    printDocument(
      `Product details: ${state.selectedProduct.name}`,
      elements.detailsBody.innerHTML,
    );
  }

  function printHistory() {
    if (!state.historyProduct) return;
    const rows = state.historyRows
      .map(
        (movement) =>
          `<tr><td>${formatDate(movement.createdAt)}</td><td>${escapeHtml(movement.location?.name || "")}</td><td>${escapeHtml(movementName(movement.type))}</td><td>${number.format(movement.quantityChange)}</td><td>${number.format(movement.quantityBefore)}</td><td>${number.format(movement.quantityAfter)}</td><td>${escapeHtml(movement.referenceNumber || "")}</td><td>${escapeHtml(movement.reason || "")}</td></tr>`,
      )
      .join("");
    printDocument(
      `${state.historyProduct.name} stock history`,
      `<table><thead><tr><th>Date</th><th>Location</th><th>Movement</th><th>Change</th><th>Before</th><th>After</th><th>Reference</th><th>Reason</th></tr></thead><tbody>${rows || '<tr><td colspan="8">No movements</td></tr>'}</tbody></table>`,
    );
  }

  async function performProductAction(action, id) {
    try {
      if (action === "view") await openProductDetails(id);
      else if (action === "edit") await openEditProduct(id);
      else if (action === "adjust") await openAdjustment(id);
      else if (action === "history") await openHistory(id);
      else if (action === "delete") await toggleProduct(id, false);
      else if (action === "restore") await toggleProduct(id, true);
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function handleTableAction(event) {
    const trigger = event.target.closest("[data-product-menu-trigger]");
    if (!trigger) return;

    event.stopPropagation();
    const product = state.products.find(
      (item) => String(item._id) === String(trigger.dataset.productId),
    );
    if (!product) return;
    openProductActionMenu(trigger, product);
  }

  function bindEvents() {
    elements.addProduct.addEventListener("click", openCreateProduct);
    elements.printProducts.addEventListener("click", printProducts);
    elements.importProducts.addEventListener("click", openImportProducts);
    elements.exportProductsXlsx.addEventListener("click", () =>
      exportProducts("xlsx"),
    );
    elements.exportProductsCsv.addEventListener("click", () =>
      exportProducts("csv"),
    );
    elements.importForm.addEventListener("submit", submitProductImport);
    elements.downloadImportErrors.addEventListener(
      "click",
      downloadImportErrorReport,
    );
    elements.refreshImportHistory.addEventListener("click", loadImportHistory);
    elements.importHistoryBody.addEventListener(
      "click",
      resumeImportFromHistory,
    );
    elements.importFile.addEventListener("change", () => {
      const file = elements.importFile.files?.[0];
      if (file && !state.importInProgress) {
        elements.importProgressFile.textContent = file.name;
      }
    });
    elements.productForm.addEventListener("submit", submitProduct);
    elements.adjustmentForm.addEventListener("submit", submitAdjustment);
    elements.adjustmentLocation.addEventListener(
      "change",
      updateAdjustmentStockDefaults,
    );
    elements.tableBody.addEventListener("click", handleTableAction);

    document.addEventListener("click", async (event) => {
      const button = event.target.closest(
        ".inventory-actions__menu--floating[data-product-menu] [data-product-action]",
      );
      if (button) {
        const action = button.dataset.productAction;
        const productId = button.dataset.productId;
        closeProductActionMenu();
        await performProductAction(action, productId);
        return;
      }

      if (
        !event.target.closest("[data-product-menu-trigger]") &&
        !event.target.closest(
          ".inventory-actions__menu--floating[data-product-menu]",
        )
      ) {
        closeProductActionMenu();
      }
    });

    window.addEventListener("scroll", closeProductActionMenu, true);
    window.addEventListener("resize", closeProductActionMenu);

    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () => {
        const modal = document.getElementById(button.dataset.closeModal);
        if (modal) closeModal(modal);
      });
    });

    document.querySelectorAll(".inventory-modal").forEach((modal) => {
      modal.addEventListener("click", (event) => {
        if (event.target === modal) closeModal(modal);
      });
    });

    elements.search.addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        state.page = 1;
        loadProducts();
      }, 220);
    });

    [
      elements.location,
      elements.category,
      elements.status,
      elements.stockState,
    ].forEach((element) => {
      element.addEventListener("change", () => {
        state.page = 1;
        loadProducts();
      });
    });

    elements.pageSize.addEventListener("change", () => {
      const value = elements.pageSize.value;
      if (value === "all") {
        if (state.limit !== "all")
          state.previousLimit = Number(state.limit) || 20;
        state.limit = "all";
      } else {
        state.limit = Number(value) || 20;
        state.previousLimit = state.limit;
      }
      state.page = 1;
      loadProducts();
    });

    elements.viewAll.addEventListener("click", () => {
      if (state.limit === "all" || state.pagination.viewAll) {
        state.limit = state.previousLimit || 20;
        elements.pageSize.value = String(state.limit);
      } else {
        state.previousLimit = Number(state.limit) || 20;
        state.limit = "all";
        elements.pageSize.value = "all";
      }
      state.page = 1;
      loadProducts();
    });

    elements.previous.addEventListener("click", () => {
      if (state.pagination.hasPreviousPage) {
        state.page -= 1;
        loadProducts();
      }
    });
    elements.next.addEventListener("click", () => {
      if (state.pagination.hasNextPage) {
        state.page += 1;
        loadProducts();
      }
    });

    elements.resetFilters.addEventListener("click", () => {
      elements.filterForm.reset();
      elements.status.value = "active";
      elements.stockState.value = "all";
      elements.pageSize.value = "20";
      state.limit = 20;
      state.previousLimit = 20;
      state.page = 1;
      if (state.locations.length === 1) {
        elements.location.value = String(state.locations[0]._id);
      }
      loadProducts();
    });

    [
      elements.historyLocation,
      elements.historyType,
      elements.historyDateFrom,
      elements.historyDateTo,
    ].forEach((element) => element.addEventListener("change", loadHistory));

    elements.printProductDetails.addEventListener("click", printProductDetails);
    elements.printHistory.addEventListener("click", printHistory);

    elements.logoutButton.addEventListener("click", async () => {
      try {
        await request(API.logout, { method: "POST" });
      } catch (_) {
        // Redirect even when the session cookie is already invalid.
      }
      window.location.assign("/");
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeProductActionMenu();
        document
          .querySelectorAll(".inventory-modal:not([hidden])")
          .forEach(closeModal);
      }
    });
  }

  async function initialise() {
    setupSidebar();
    setCurrentDate();
    bindEvents();

    try {
      await loadMeta();
      await loadProducts();
    } catch (error) {
      showError(error.message);
    }
  }

  initialise();
})();
