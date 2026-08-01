(function () {
  "use strict";

  const API = Object.freeze({
    meta: "/inventory/meta",
    products: "/inventory/products",
    categoryProducts: "/inventory/products/label-category",
    logout: "/logout",
  });

  const currency = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat("en-NG");
  const shortDate = new Intl.DateTimeFormat("en-NG", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const state = {
    user: null,
    locations: [],
    categories: [],
    selected: new Map(),
    searchTimer: null,
    searchController: null,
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
    error: document.getElementById("labels-error"),
    toast: document.getElementById("inventory-toast"),
    form: document.getElementById("label-search-form"),
    location: document.getElementById("label-location"),
    category: document.getElementById("label-category"),
    categoryQuantity: document.getElementById("label-category-quantity"),
    addCategory: document.getElementById("add-label-category"),
    clearSelected: document.getElementById("clear-label-products"),
    search: document.getElementById("label-product-search"),
    results: document.getElementById("label-search-results"),
    linesBody: document.getElementById("label-lines-body"),
    linesEmpty: document.getElementById("label-lines-empty"),
    previewWrap: document.getElementById("label-preview-wrap"),
    preview: document.getElementById("preview-labels"),
    print: document.getElementById("print-labels"),
    countSummary: document.getElementById("label-count-summary"),
    businessName: document.getElementById("label-business-name"),
    priceMode: document.getElementById("label-price-mode"),
    showProductName: document.getElementById("show-product-name"),
    showBusinessName: document.getElementById("show-business-name"),
    showProductPrice: document.getElementById("show-product-price"),
    showPackingDate: document.getElementById("show-packing-date"),
    showExpiryDate: document.getElementById("show-expiry-date"),
    showBarcode: document.getElementById("show-barcode"),
    sizeProductName: document.getElementById("size-product-name"),
    sizeBusinessName: document.getElementById("size-business-name"),
    sizeProductPrice: document.getElementById("size-product-price"),
    sizePackingDate: document.getElementById("size-packing-date"),
    sizeExpiryDate: document.getElementById("size-expiry-date"),
    sizeBarcode: document.getElementById("size-barcode"),
  };

  const code128Patterns = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213",
    "122312", "132212", "221213", "221312", "231212", "112232", "122132",
    "122231", "113222", "123122", "123221", "223211", "221132", "221231",
    "213212", "223112", "312131", "311222", "321122", "321221", "312212",
    "322112", "322211", "212123", "212321", "232121", "111323", "131123",
    "131321", "112313", "132113", "132311", "211313", "231113", "231311",
    "112133", "112331", "132131", "113123", "113321", "133121", "313121",
    "211331", "231131", "213113", "213311", "213131", "311123", "311321",
    "331121", "312113", "312311", "332111", "314111", "221411", "431111",
    "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114",
    "413111", "241112", "134111", "111242", "121142", "121241", "114212",
    "124112", "124211", "411212", "421112", "421211", "212141", "214121",
    "412121", "111143", "111341", "131141", "114113", "114311", "411113",
    "411311", "113141", "114131", "311141", "411131", "211412", "211214",
    "211232", "2331112",
  ];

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
    return String(user?.username || "SB").slice(0, 2).toUpperCase();
  }

  function money(value) {
    return currency.format(Number(value) || 0).replace("NGN", "").trim();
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
    }, 3800);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: "include",
      headers: { Accept: "application/json", ...(options.headers || {}) },
      ...options,
    });

    if (response.status === 401) {
      window.location.assign("/");
      throw new Error("Your session has expired.");
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.message || `Request failed with status ${response.status}.`);
    }
    return payload?.data || payload;
  }

  function setupSidebar() {
    document.querySelectorAll(".nav-group__trigger").forEach((button) => {
      button.addEventListener("click", () => {
        const group = button.closest(".nav-group");
        const isOpen = group?.classList.toggle("is-open") || false;
        button.setAttribute("aria-expanded", String(isOpen));
      });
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

  function optionMarkup(items, blankLabel) {
    return [
      `<option value="">${escapeHtml(blankLabel)}</option>`,
      ...items.map(
        (item) =>
          `<option value="${escapeHtml(item._id)}">${escapeHtml(item.name)}${item.code ? ` (${escapeHtml(item.code)})` : ""}</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await request(API.meta);
    state.user = data.user;
    state.locations = Array.isArray(data.locations) ? data.locations : [];
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    renderUser();
    elements.location.innerHTML = optionMarkup(
      state.locations,
      "All accessible locations",
    );
    elements.category.innerHTML = [
      '<option value="">Select a category</option>',
      ...state.categories.map(
        (category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`,
      ),
    ].join("");
    if (state.locations.length === 1) {
      elements.location.value = String(state.locations[0]._id);
      elements.activeLocationLabel.textContent = state.locations[0].name;
    } else {
      elements.activeLocationLabel.textContent = "All accessible locations";
    }
  }

  function selectedLocationName() {
    if (!elements.location.value) return "All accessible locations";
    const location = state.locations.find(
      (item) => String(item._id) === String(elements.location.value),
    );
    return location?.name || "Selected location";
  }

  function updateLocationLabel() {
    elements.activeLocationLabel.textContent = selectedLocationName();
  }

  function firstBarcode(product) {
    return product.barcodes?.[0] || product.barcode || product.sku || "";
  }

  async function searchProducts() {
    const q = elements.search.value.trim();
    if (!q) {
      elements.results.hidden = true;
      elements.results.innerHTML = "";
      return;
    }

    state.searchController?.abort();
    state.searchController = new AbortController();
    const params = new URLSearchParams({
      q,
      limit: "20",
      status: "active",
      stockState: elements.location.value ? "available" : "all",
    });
    if (elements.location.value) params.set("locationId", elements.location.value);

    try {
      const data = await request(`${API.products}?${params}`, {
        signal: state.searchController.signal,
      });
      const products = Array.isArray(data.products) ? data.products : [];
      renderSearchResults(products);
    } catch (error) {
      if (error.name !== "AbortError") showToast(error.message, "error");
    }
  }

  function renderSearchResults(products) {
    elements.results.hidden = false;
    elements.results.innerHTML = products.length
      ? products
          .map(
            (product) => `<div class="label-search-result">
              <div>
                <strong>${escapeHtml(product.name)}</strong>
                <span>${escapeHtml(product.sku)} · ${money(product.sellingPrice)} · ${number.format(Number(product.availableQuantity) || 0)} available</span>
              </div>
              <button class="inventory-button inventory-button--secondary" type="button" data-add-label-product="${escapeHtml(product._id)}">Add</button>
            </div>`,
          )
          .join("")
      : '<div class="inventory-empty-state"><strong>No products found</strong><span>Try another name, SKU or barcode.</span></div>';

    products.forEach((product) => {
      const button = elements.results.querySelector(
        `[data-add-label-product="${CSS.escape(String(product._id))}"]`,
      );
      button?.addEventListener("click", () => addProduct(product));
    });
  }

  function addProduct(product) {
    const id = String(product._id);
    const existing = state.selected.get(id);
    if (existing) {
      existing.quantity += 1;
      state.selected.set(id, existing);
    } else {
      state.selected.set(id, {
        product,
        quantity: 1,
        expiryDate: "",
        packingDate: "",
        barcode: firstBarcode(product),
      });
    }
    elements.search.value = "";
    elements.results.hidden = true;
    elements.results.innerHTML = "";
    renderLines();
    renderPreview();
  }

  function categoryLabelQuantity() {
    const value = Number.parseInt(elements.categoryQuantity.value, 10);
    const quantity = Math.min(Math.max(Number.isFinite(value) ? value : 1, 1), 500);
    elements.categoryQuantity.value = String(quantity);
    return quantity;
  }

  async function addEntireCategory() {
    const category = elements.category.value.trim();
    if (!category) {
      showToast("Select a category first.", "error");
      elements.category.focus();
      return;
    }

    const quantity = categoryLabelQuantity();
    const params = new URLSearchParams({ category });
    if (elements.location.value) params.set("locationId", elements.location.value);

    const originalText = elements.addCategory.textContent;
    elements.addCategory.disabled = true;
    elements.addCategory.textContent = "Loading category...";

    try {
      const data = await request(`${API.categoryProducts}?${params}`);
      const products = Array.isArray(data.products) ? data.products : [];

      if (!products.length) {
        showToast(
          elements.location.value
            ? "No active products with available stock were found in this category at the selected location."
            : "No active products were found in this category.",
          "error",
        );
        return;
      }

      products.forEach((product) => {
        const id = String(product._id);
        const existing = state.selected.get(id);
        state.selected.set(id, {
          product,
          quantity,
          expiryDate: existing?.expiryDate || "",
          packingDate: existing?.packingDate || "",
          barcode: existing?.barcode || firstBarcode(product),
        });
      });

      renderLines();
      renderPreview();
      const categoryName = elements.category.options[elements.category.selectedIndex]?.text || category;
      showToast(
        `${number.format(products.length)} ${categoryName} product${products.length === 1 ? "" : "s"} prepared with ${number.format(quantity)} label${quantity === 1 ? "" : "s"} each.`,
      );
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.addCategory.disabled = false;
      elements.addCategory.textContent = originalText;
    }
  }

  function clearSelectedProducts() {
    if (!state.selected.size) {
      showToast("There are no prepared labels to clear.", "error");
      return;
    }

    state.selected.clear();
    renderLines();
    renderPreview();
    showToast("All prepared labels were cleared.");
  }

  function totalLabelCount() {
    return Array.from(state.selected.values()).reduce(
      (sum, item) => sum + Math.max(Number.parseInt(item.quantity, 10) || 0, 0),
      0,
    );
  }

  function updateCountSummary() {
    const count = totalLabelCount();
    const sheets = Math.max(Math.ceil(count / 20), count ? 1 : 0);
    elements.countSummary.textContent = `${number.format(count)} labels prepared${count ? ` across ${number.format(sheets)} A4 sheet${sheets === 1 ? "" : "s"}` : ""}`;
  }

  function renderLines() {
    const rows = Array.from(state.selected, ([id, item]) => ({ id, ...item }));
    elements.linesEmpty.hidden = rows.length > 0;
    elements.linesBody.hidden = rows.length === 0;
    elements.linesBody.innerHTML = rows
      .map(
        (item) => `<tr>
          <td><div class="label-line-product"><strong>${escapeHtml(item.product.name)}</strong><span>${escapeHtml(item.product.sku)} · ${money(item.product.sellingPrice)}</span></div></td>
          <td><input type="number" min="1" max="500" step="1" value="${escapeHtml(item.quantity)}" data-label-field="quantity" data-label-id="${escapeHtml(item.id)}" /></td>
          <td><input type="date" value="${escapeHtml(item.expiryDate)}" data-label-field="expiryDate" data-label-id="${escapeHtml(item.id)}" /></td>
          <td><input type="date" value="${escapeHtml(item.packingDate)}" data-label-field="packingDate" data-label-id="${escapeHtml(item.id)}" /></td>
          <td><input maxlength="100" value="${escapeHtml(item.barcode)}" data-label-field="barcode" data-label-id="${escapeHtml(item.id)}" /></td>
          <td><button class="label-remove-line" type="button" data-remove-label-product="${escapeHtml(item.id)}">Remove</button></td>
        </tr>`,
      )
      .join("");
    updateCountSummary();
  }

  function updateLine(event) {
    const input = event.target.closest("[data-label-field]");
    if (!input) return;
    const item = state.selected.get(input.dataset.labelId);
    if (!item) return;
    if (input.dataset.labelField === "quantity") {
      item.quantity = Math.min(Math.max(Number.parseInt(input.value, 10) || 1, 1), 500);
      input.value = String(item.quantity);
    } else {
      item[input.dataset.labelField] = input.value;
    }
    state.selected.set(input.dataset.labelId, item);
    renderPreview();
    updateCountSummary();
  }

  function removeLine(event) {
    const button = event.target.closest("[data-remove-label-product]");
    if (!button) return;
    state.selected.delete(button.dataset.removeLabelProduct);
    renderLines();
    renderPreview();
  }

  function safeFontSize(element, fallback) {
    const value = Number.parseInt(element.value, 10);
    return Number.isFinite(value) ? Math.min(Math.max(value, 6), 34) : fallback;
  }

  function settings() {
    return {
      businessName: elements.businessName.value.trim() || "Sambethel Superstore",
      priceMode: elements.priceMode.value,
      showProductName: elements.showProductName.checked,
      showBusinessName: elements.showBusinessName.checked,
      showProductPrice: elements.showProductPrice.checked,
      showPackingDate: elements.showPackingDate.checked,
      showExpiryDate: elements.showExpiryDate.checked,
      showBarcode: elements.showBarcode.checked,
      sizeProductName: safeFontSize(elements.sizeProductName, 9),
      sizeBusinessName: safeFontSize(elements.sizeBusinessName, 8),
      sizeProductPrice: safeFontSize(elements.sizeProductPrice, 11),
      sizePackingDate: safeFontSize(elements.sizePackingDate, 7),
      sizeExpiryDate: safeFontSize(elements.sizeExpiryDate, 7),
      sizeBarcode: safeFontSize(elements.sizeBarcode, 20),
    };
  }

  function displayDate(value) {
    if (!value) return "";
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? "" : shortDate.format(date);
  }

  function code128Svg(value, height) {
    const text = String(value || "").replace(/[^\x20-\x7e]/g, "").slice(0, 80);
    if (!text) return "";
    const codes = [104, ...Array.from(text, (char) => char.charCodeAt(0) - 32)];
    const checksum = codes.reduce(
      (sum, code, index) => sum + (index === 0 ? code : code * index),
      0,
    ) % 103;
    codes.push(checksum, 106);

    let x = 0;
    const rects = [];
    codes.forEach((code) => {
      const pattern = code128Patterns[code];
      Array.from(pattern).forEach((width, index) => {
        const moduleWidth = Number(width);
        if (index % 2 === 0) {
          rects.push(`<rect x="${x}" y="0" width="${moduleWidth}" height="${height}" />`);
        }
        x += moduleWidth;
      });
    });

    return `<svg class="price-label__barcode" viewBox="0 0 ${x} ${height}" preserveAspectRatio="none" aria-label="${escapeHtml(text)}">${rects.join("")}</svg>`;
  }

  function labelHtml(item) {
    const config = settings();
    const product = item.product;
    const dates = [
      config.showPackingDate && item.packingDate
        ? `<span style="font-size:${config.sizePackingDate}px">PKD: ${escapeHtml(displayDate(item.packingDate))}</span>`
        : "",
      config.showExpiryDate && item.expiryDate
        ? `<span style="font-size:${config.sizeExpiryDate}px">EXP: ${escapeHtml(displayDate(item.expiryDate))}</span>`
        : "",
    ].filter(Boolean).join("");

    return `<article class="price-label">
      ${config.showBusinessName ? `<div class="price-label__business" style="font-size:${config.sizeBusinessName}px">${escapeHtml(config.businessName)}</div>` : ""}
      ${config.showProductName ? `<div class="price-label__name" style="font-size:${config.sizeProductName}px">${escapeHtml(product.name)}</div>` : ""}
      ${config.showProductPrice && config.priceMode !== "none" ? `<div class="price-label__price" style="font-size:${config.sizeProductPrice}px">Price: ${escapeHtml(money(product.sellingPrice))}</div>` : ""}
      ${dates ? `<div class="price-label__dates">${dates}</div>` : ""}
      ${config.showBarcode ? code128Svg(item.barcode || product.sku, config.sizeBarcode) : ""}
      ${config.showBarcode ? `<div class="price-label__code">${escapeHtml(item.barcode || product.sku || "")}</div>` : ""}
    </article>`;
  }

  function expandedLabels() {
    const labels = [];
    state.selected.forEach((item) => {
      const quantity = Math.min(Math.max(Number.parseInt(item.quantity, 10) || 1, 1), 500);
      for (let index = 0; index < quantity; index += 1) {
        labels.push(item);
      }
    });
    return labels;
  }

  function pagesHtml(labels) {
    const pages = [];
    for (let index = 0; index < labels.length; index += 20) {
      const slice = labels.slice(index, index + 20);
      const blanks = Array.from({ length: Math.max(20 - slice.length, 0) }, () =>
        '<article class="price-label"></article>',
      );
      pages.push(`<section class="price-label-page">${slice.map(labelHtml).join("")}${blanks.join("")}</section>`);
    }
    return pages.join("");
  }

  function renderPreview() {
    const labels = expandedLabels();
    if (!labels.length) {
      elements.previewWrap.innerHTML = '<div class="label-preview-empty">Add products to preview labels.</div>';
      updateCountSummary();
      return;
    }
    elements.previewWrap.innerHTML = pagesHtml(labels.slice(0, 20));
    updateCountSummary();
  }

  function printLabels() {
    const labels = expandedLabels();
    if (!labels.length) {
      showToast("Add at least one product before printing labels.", "error");
      return;
    }

    const popup = window.open("", "_blank", "width=1100,height=780");
    if (!popup) {
      showToast("Allow pop-ups to print price labels.", "error");
      return;
    }

    popup.document.write(`<!doctype html><html><head><title>Sambethel Price Labels</title><link rel="stylesheet" href="/price-labels.css" /><style>@page{size:A4;margin:5mm}body{margin:0;background:#fff;font-family:Arial,sans-serif}.price-label-page{box-shadow:none;page-break-after:always}.price-label-page:last-child{page-break-after:auto}</style></head><body>${pagesHtml(labels)}</body></html>`);
    popup.document.close();
    popup.focus();
    setTimeout(() => popup.print(), 250);
  }

  function bindEvents() {
    elements.form.addEventListener("submit", (event) => {
      event.preventDefault();
      searchProducts();
    });
    elements.search.addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(searchProducts, 240);
    });
    elements.location.addEventListener("change", () => {
      updateLocationLabel();
      searchProducts();
    });
    elements.linesBody.addEventListener("input", updateLine);
    elements.linesBody.addEventListener("click", removeLine);
    elements.preview.addEventListener("click", renderPreview);
    elements.print.addEventListener("click", printLabels);
    elements.addCategory.addEventListener("click", addEntireCategory);
    elements.clearSelected.addEventListener("click", clearSelectedProducts);
    elements.categoryQuantity.addEventListener("change", categoryLabelQuantity);

    [
      elements.businessName,
      elements.priceMode,
      elements.showProductName,
      elements.showBusinessName,
      elements.showProductPrice,
      elements.showPackingDate,
      elements.showExpiryDate,
      elements.showBarcode,
      elements.sizeProductName,
      elements.sizeBusinessName,
      elements.sizeProductPrice,
      elements.sizePackingDate,
      elements.sizeExpiryDate,
      elements.sizeBarcode,
    ].forEach((element) => element.addEventListener("input", renderPreview));

    elements.logoutButton.addEventListener("click", async () => {
      try {
        await request(API.logout, { method: "POST" });
      } catch (_) {
        // Redirect even when the session cookie is already invalid.
      }
      window.location.assign("/");
    });
  }

  async function initialise() {
    setupSidebar();
    setCurrentDate();
    bindEvents();
    renderLines();
    renderPreview();

    try {
      await loadMeta();
    } catch (error) {
      showError(error.message);
    }
  }

  initialise();
})();
