(function () {
  "use strict";

  const API = Object.freeze({
    meta: "/inventory/conversions/meta",
    products: "/inventory/conversions/products",
    rules: "/inventory/conversions/rules",
    conversions: "/inventory/conversions",
    history: "/inventory/conversions/history",
    logout: "/logout",
  });

  const numberFormatter = new Intl.NumberFormat("en-NG", {
    maximumFractionDigits: 3,
  });
  const dateTimeFormatter = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const state = {
    user: null,
    locations: [],
    rules: [],
    selectedCartonProduct: null,
    selectedPieceProduct: null,
    historyPage: 1,
    historyPagination: null,
    searchTimers: { carton: null, piece: null },
    searchControllers: { carton: null, piece: null },
    loadingMeta: false,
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
    error: document.getElementById("conversion-error"),
    toast: document.getElementById("conversion-toast"),
    location: document.getElementById("conversion-location"),
    ruleForm: document.getElementById("conversion-rule-form"),
    cartonSearch: document.getElementById("carton-product-search"),
    pieceSearch: document.getElementById("piece-product-search"),
    cartonResults: document.getElementById("carton-product-results"),
    pieceResults: document.getElementById("piece-product-results"),
    selectedCarton: document.getElementById("selected-carton-product"),
    selectedPiece: document.getElementById("selected-piece-product"),
    piecesPerCarton: document.getElementById("pieces-per-carton"),
    rulePreview: document.getElementById("conversion-rule-preview"),
    saveRule: document.getElementById("save-conversion-rule"),
    conversionForm: document.getElementById("stock-conversion-form"),
    conversionRule: document.getElementById("conversion-rule"),
    cartonQuantity: document.getElementById("conversion-carton-quantity"),
    reason: document.getElementById("conversion-reason"),
    cartonAvailable: document.getElementById("carton-available"),
    pieceAvailable: document.getElementById("piece-available"),
    cartonStockLabel: document.getElementById("carton-stock-label"),
    pieceStockLabel: document.getElementById("piece-stock-label"),
    calculation: document.getElementById("conversion-calculation"),
    submitConversion: document.getElementById("submit-conversion"),
    refresh: document.getElementById("refresh-conversions"),
    rulesBody: document.getElementById("conversion-rules-body"),
    historyFilter: document.getElementById("conversion-history-filter"),
    historySearch: document.getElementById("history-search"),
    historyDirection: document.getElementById("history-direction"),
    historyDateFrom: document.getElementById("history-date-from"),
    historyDateTo: document.getElementById("history-date-to"),
    historyBody: document.getElementById("conversion-history-body"),
    pagination: document.getElementById("conversion-pagination"),
    previous: document.getElementById("history-previous"),
    next: document.getElementById("history-next"),
    pageLabel: document.getElementById("history-page-label"),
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
    const names = [user?.firstName, user?.lastName].filter(Boolean);
    if (names.length) {
      return names
        .slice(0, 2)
        .map((name) => String(name).charAt(0))
        .join("")
        .toUpperCase();
    }
    return String(user?.username || "SB").slice(0, 2).toUpperCase();
  }

  function formatNumber(value) {
    return numberFormatter.format(Number(value) || 0);
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "—"
      : dateTimeFormatter.format(date);
  }

  function showError(message) {
    elements.error.textContent = message;
    elements.error.hidden = false;
    elements.error.scrollIntoView({ behavior: "smooth", block: "center" });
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
    }, 4500);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      ...options,
    });

    if (response.status === 401) {
      window.location.href = "/";
      throw new Error("Your session has expired.");
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw new Error(
        payload?.message || `The request failed with status ${response.status}.`,
      );
    }
    if (payload?.data && typeof payload.data === "object") {
      return { ...payload.data, message: payload.message || "" };
    }
    return payload;
  }

  function setupNavigation() {
    document.querySelectorAll(".nav-group__trigger").forEach((trigger) => {
      trigger.addEventListener("click", () => {
        const group = trigger.closest(".nav-group");
        const isOpen = group.classList.toggle("is-open");
        trigger.setAttribute("aria-expanded", String(isOpen));
      });
    });

    const openSidebar = () => {
      elements.sidebar?.classList.add("is-open");
      if (elements.sidebarOverlay) elements.sidebarOverlay.hidden = false;
      document.body.style.overflow = "hidden";
    };
    const closeSidebar = () => {
      elements.sidebar?.classList.remove("is-open");
      if (elements.sidebarOverlay) elements.sidebarOverlay.hidden = true;
      document.body.style.overflow = "";
    };

    elements.openSidebar?.addEventListener("click", openSidebar);
    elements.closeSidebar?.addEventListener("click", closeSidebar);
    elements.sidebarOverlay?.addEventListener("click", closeSidebar);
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

    const canSeeAdmin = ["director", "admin"].includes(user.role);
    document.querySelectorAll("[data-admin-navigation]").forEach((item) => {
      item.hidden = !canSeeAdmin;
    });
  }

  function selectedLocationId() {
    return String(elements.location.value || "").trim();
  }

  function currentDirection() {
    return (
      document.querySelector('input[name="conversion-direction"]:checked')
        ?.value || "carton_to_pieces"
    );
  }

  function selectedRule() {
    return state.rules.find(
      (rule) => String(rule._id) === String(elements.conversionRule.value),
    );
  }

  function renderLocations(selectedId = "") {
    const previous = String(selectedId || elements.location.value || "");
    elements.location.innerHTML = [
      '<option value="">Select location</option>',
      ...state.locations.map(
        (location) =>
          `<option value="${escapeHtml(location._id)}"${String(location._id) === previous ? " selected" : ""}>${escapeHtml(location.name)}${location.code ? ` (${escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");

    const location = state.locations.find(
      (item) => String(item._id) === String(elements.location.value),
    );
    elements.activeLocationLabel.textContent = location
      ? location.name
      : "Select location";
  }

  function renderRuleOptions(keepRuleId = "") {
    const selected = String(keepRuleId || elements.conversionRule.value || "");
    elements.conversionRule.innerHTML = [
      '<option value="">Select conversion rule</option>',
      ...state.rules.map(
        (rule) =>
          `<option value="${escapeHtml(rule._id)}"${String(rule._id) === selected ? " selected" : ""}>${escapeHtml(rule.cartonProduct.name)} → ${escapeHtml(rule.pieceProduct.name)} (1:${formatNumber(rule.piecesPerCarton)})</option>`,
      ),
    ].join("");
    if (!state.rules.some((rule) => String(rule._id) === selected)) {
      elements.conversionRule.value = "";
    }
    updateConversionPreview();
  }

  function productCell(product) {
    return `<div class="conversion-product-cell"><strong>${escapeHtml(product?.name || "Unavailable product")}</strong><span>${escapeHtml(product?.sku || "No SKU")} · ${escapeHtml(product?.category || "Uncategorised")}</span><small>Unit: ${escapeHtml(product?.unit || "—")}</small></div>`;
  }

  function renderRules() {
    if (!state.rules.length) {
      elements.rulesBody.innerHTML =
        '<tr><td colspan="6" class="conversion-empty">No active conversion rule yet. Create the first rule above.</td></tr>';
      return;
    }

    elements.rulesBody.innerHTML = state.rules
      .map(
        (rule) => `<tr>
          <td>${productCell(rule.cartonProduct)}</td>
          <td>${productCell(rule.pieceProduct)}</td>
          <td><span class="conversion-ratio-badge">1 carton = ${formatNumber(rule.piecesPerCarton)} pieces</span></td>
          <td><div class="conversion-stock-pair"><span>${formatNumber(rule.cartonProduct.availableQuantity)} cartons available</span><span>${formatNumber(rule.pieceProduct.availableQuantity)} pieces available</span><small>${rule.cartonProduct.hasStockRecord || rule.pieceProduct.hasStockRecord ? "Selected location" : "No stock records at selected location"}</small></div></td>
          <td>${formatDate(rule.updatedAt || rule.createdAt)}</td>
          <td><div class="conversion-rule-actions"><button class="conversion-mini-button" type="button" data-rule-action="use" data-rule-id="${escapeHtml(rule._id)}">Use</button><button class="conversion-mini-button" type="button" data-rule-action="edit" data-rule-id="${escapeHtml(rule._id)}">Edit ratio</button><button class="conversion-mini-button is-danger" type="button" data-rule-action="archive" data-rule-id="${escapeHtml(rule._id)}">Archive</button></div></td>
        </tr>`,
      )
      .join("");
  }

  async function loadMeta(options = {}) {
    if (state.loadingMeta) return;
    state.loadingMeta = true;
    hideError();
    const requestedLocationId = String(
      options.locationId ?? selectedLocationId(),
    );
    const keepRuleId = String(
      options.keepRuleId ?? elements.conversionRule.value ?? "",
    );

    try {
      const query = new URLSearchParams();
      if (requestedLocationId) query.set("locationId", requestedLocationId);
      const data = await request(
        `${API.meta}${query.toString() ? `?${query}` : ""}`,
      );
      state.user = data.user;
      state.locations = Array.isArray(data.locations) ? data.locations : [];
      state.rules = Array.isArray(data.rules) ? data.rules : [];
      renderUser();

      const resolvedLocationId =
        data.selectedLocation?._id ||
        requestedLocationId ||
        (state.locations.length === 1 ? state.locations[0]._id : "");
      renderLocations(resolvedLocationId);
      renderRuleOptions(keepRuleId);
      renderRules();
    } catch (error) {
      showError(error.message);
    } finally {
      state.loadingMeta = false;
    }
  }

  function productSearchMarkup(product) {
    return `<button class="conversion-search-result" type="button" data-product-id="${escapeHtml(product._id)}"><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.sku)} · ${escapeHtml(product.category || "Uncategorised")} · ${escapeHtml(product.unit || "unit")}</span><small>${formatNumber(product.availableQuantity)} available at this location${product.hasStockRecord ? "" : " · no stock record yet"}</small></button>`;
  }

  function resultElements(type) {
    return type === "carton"
      ? {
          input: elements.cartonSearch,
          results: elements.cartonResults,
        }
      : {
          input: elements.pieceSearch,
          results: elements.pieceResults,
        };
  }

  function cancelConversionSearch(type) {
    clearTimeout(state.searchTimers[type]);
    state.searchControllers[type]?.abort();
    state.searchControllers[type] = null;
  }

  async function runProductSearch(type) {
    cancelConversionSearch(type);
    const { input, results } = resultElements(type);
    const q = String(input.value || "").trim();
    const locationId = selectedLocationId();

    if (!locationId) {
      results.innerHTML =
        '<div class="conversion-search-message">Select a stock location before searching.</div>';
      results.hidden = false;
      return;
    }
    if (!q) {
      results.hidden = true;
      results.innerHTML = "";
      return;
    }

    const controller = new AbortController();
    state.searchControllers[type] = controller;
    const isCurrent = () => state.searchControllers[type] === controller && !controller.signal.aborted && selectedLocationId() === locationId && String(input.value || "").trim() === q;
    results.innerHTML =
      '<div class="conversion-search-message">Searching products…</div>';
    results.hidden = false;

    try {
      const params = new URLSearchParams({ locationId, q });
      const data = await request(`${API.products}?${params}`, {
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      const products = Array.isArray(data.products) ? data.products : [];
      if (!products.length) {
        results.innerHTML =
          '<div class="conversion-search-message">No matching active product was found.</div>';
        return;
      }
      results.innerHTML = products.map(productSearchMarkup).join("");
      results.querySelectorAll("[data-product-id]").forEach((button) => {
        button.addEventListener("click", () => {
          const product = products.find(
            (item) => String(item._id) === button.dataset.productId,
          );
          selectProduct(type, product);
        });
      });
    } catch (error) {
      if (error.name === "AbortError" || !isCurrent()) return;
      results.innerHTML = `<div class="conversion-search-message">${escapeHtml(error.message)}</div>`;
    }
  }

  function scheduleProductSearch(type) {
    cancelConversionSearch(type);
    const { results } = resultElements(type);
    results.hidden = true;
    results.innerHTML = "";
    state.searchTimers[type] = setTimeout(() => runProductSearch(type), 120);
  }

  function selectedProductMarkup(product, type) {
    return `<strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.sku)} · ${escapeHtml(product.category || "Uncategorised")} · ${escapeHtml(product.unit || "unit")}</span><small>${formatNumber(product.availableQuantity)} available at selected location</small><button type="button" data-clear-product="${type}">Change product</button>`;
  }

  function selectProduct(type, product) {
    if (!product) return;
    cancelConversionSearch(type);
    if (type === "carton") {
      state.selectedCartonProduct = product;
      elements.selectedCarton.innerHTML = selectedProductMarkup(product, type);
      elements.selectedCarton.hidden = false;
      elements.cartonSearch.value = "";
      elements.cartonResults.hidden = true;
      elements.cartonResults.innerHTML = "";
    } else {
      state.selectedPieceProduct = product;
      elements.selectedPiece.innerHTML = selectedProductMarkup(product, type);
      elements.selectedPiece.hidden = false;
      elements.pieceSearch.value = "";
      elements.pieceResults.hidden = true;
      elements.pieceResults.innerHTML = "";
    }
    document
      .querySelector(`[data-clear-product="${type}"]`)
      ?.addEventListener("click", () => clearSelectedProduct(type));
    updateRulePreview();
  }

  function clearSelectedProduct(type) {
    if (type === "carton") {
      state.selectedCartonProduct = null;
      elements.selectedCarton.hidden = true;
      elements.selectedCarton.innerHTML = "";
      elements.cartonSearch.focus();
    } else {
      state.selectedPieceProduct = null;
      elements.selectedPiece.hidden = true;
      elements.selectedPiece.innerHTML = "";
      elements.pieceSearch.focus();
    }
    updateRulePreview();
  }

  function resetRuleForm() {
    cancelConversionSearch("carton");
    cancelConversionSearch("piece");
    state.selectedCartonProduct = null;
    state.selectedPieceProduct = null;
    elements.ruleForm.reset();
    elements.selectedCarton.hidden = true;
    elements.selectedPiece.hidden = true;
    elements.selectedCarton.innerHTML = "";
    elements.selectedPiece.innerHTML = "";
    elements.cartonResults.hidden = true;
    elements.pieceResults.hidden = true;
    updateRulePreview();
  }

  function updateRulePreview() {
    const factor = Number(elements.piecesPerCarton.value);
    const carton = state.selectedCartonProduct;
    const piece = state.selectedPieceProduct;
    if (!carton || !piece || !Number.isInteger(factor) || factor < 2) {
      elements.rulePreview.textContent =
        "Select two products and enter the number of pieces per carton.";
      return;
    }
    elements.rulePreview.innerHTML = `<strong>Rule preview:</strong> 1 × ${escapeHtml(carton.name)} will equal ${formatNumber(factor)} × ${escapeHtml(piece.name)}.`;
  }

  async function saveRule(event) {
    event.preventDefault();
    hideError();
    const carton = state.selectedCartonProduct;
    const piece = state.selectedPieceProduct;
    const piecesPerCarton = Number(elements.piecesPerCarton.value);

    if (!selectedLocationId()) {
      showError("Select a stock location first.");
      return;
    }
    if (!carton || !piece) {
      showError("Select both the carton product and the piece product.");
      return;
    }
    if (String(carton._id) === String(piece._id)) {
      showError("Carton product and piece product must be different products.");
      return;
    }
    if (!Number.isInteger(piecesPerCarton) || piecesPerCarton < 2) {
      showError("Pieces per carton must be a whole number of at least 2.");
      return;
    }

    elements.saveRule.disabled = true;
    elements.saveRule.textContent = "Saving rule…";
    try {
      const data = await request(API.rules, {
        method: "POST",
        body: JSON.stringify({
          cartonProductId: carton._id,
          pieceProductId: piece._id,
          piecesPerCarton,
        }),
      });
      showToast(data?.message || "Conversion rule saved.");
      const newRuleId = data?.rule?._id || "";
      resetRuleForm();
      await loadMeta({
        locationId: selectedLocationId(),
        keepRuleId: newRuleId,
      });
    } catch (error) {
      showError(error.message);
    } finally {
      elements.saveRule.disabled = false;
      elements.saveRule.textContent = "Save conversion rule";
    }
  }

  function updateConversionPreview() {
    const rule = selectedRule();
    const cartonQuantity = Math.max(
      Number.parseInt(elements.cartonQuantity.value, 10) || 0,
      0,
    );
    const direction = currentDirection();

    if (!rule) {
      elements.cartonAvailable.textContent = "—";
      elements.pieceAvailable.textContent = "—";
      elements.cartonStockLabel.textContent = "Select a rule";
      elements.pieceStockLabel.textContent = "Select a rule";
      elements.calculation.textContent =
        "Select a rule to calculate the conversion.";
      return;
    }

    const pieces = cartonQuantity * Number(rule.piecesPerCarton || 0);
    elements.cartonAvailable.textContent = formatNumber(
      rule.cartonProduct.availableQuantity,
    );
    elements.pieceAvailable.textContent = formatNumber(
      rule.pieceProduct.availableQuantity,
    );
    elements.cartonStockLabel.textContent = rule.cartonProduct.name;
    elements.pieceStockLabel.textContent = rule.pieceProduct.name;

    if (!cartonQuantity) {
      elements.calculation.textContent =
        "Enter the number of cartons to break or produce.";
      return;
    }

    if (direction === "carton_to_pieces") {
      const sufficient =
        Number(rule.cartonProduct.availableQuantity) >= cartonQuantity;
      elements.calculation.innerHTML = `<strong>${formatNumber(cartonQuantity)} carton(s)</strong> of ${escapeHtml(rule.cartonProduct.name)} will be removed and <strong>${formatNumber(pieces)} pieces</strong> of ${escapeHtml(rule.pieceProduct.name)} will be added.${sufficient ? "" : ' <span class="conversion-warning">Insufficient carton stock.</span>'}`;
    } else {
      const sufficient = Number(rule.pieceProduct.availableQuantity) >= pieces;
      elements.calculation.innerHTML = `<strong>${formatNumber(pieces)} pieces</strong> of ${escapeHtml(rule.pieceProduct.name)} will be removed and <strong>${formatNumber(cartonQuantity)} carton(s)</strong> of ${escapeHtml(rule.cartonProduct.name)} will be added.${sufficient ? "" : ' <span class="conversion-warning">Insufficient piece stock.</span>'}`;
    }
  }

  async function submitConversion(event) {
    event.preventDefault();
    hideError();
    const locationId = selectedLocationId();
    const rule = selectedRule();
    const direction = currentDirection();
    const cartonQuantity = Number(elements.cartonQuantity.value);
    const reason = String(elements.reason.value || "").trim();

    if (!locationId) {
      showError("Select the stock location where the conversion will occur.");
      return;
    }
    if (!rule) {
      showError("Select a conversion rule.");
      return;
    }
    if (!Number.isInteger(cartonQuantity) || cartonQuantity < 1) {
      showError("Carton quantity must be a whole number of at least 1.");
      return;
    }
    if (!reason) {
      showError("Enter a reason for the stock conversion.");
      return;
    }

    const pieceQuantity = cartonQuantity * Number(rule.piecesPerCarton);
    const sourceAvailable =
      direction === "carton_to_pieces"
        ? Number(rule.cartonProduct.availableQuantity || 0)
        : Number(rule.pieceProduct.availableQuantity || 0);
    const sourceRequired =
      direction === "carton_to_pieces" ? cartonQuantity : pieceQuantity;
    if (sourceAvailable < sourceRequired) {
      showError(
        direction === "carton_to_pieces"
          ? `Insufficient carton stock. ${formatNumber(sourceAvailable)} available; ${formatNumber(sourceRequired)} required.`
          : `Insufficient piece stock. ${formatNumber(sourceAvailable)} available; ${formatNumber(sourceRequired)} required.`,
      );
      return;
    }

    const description =
      direction === "carton_to_pieces"
        ? `${cartonQuantity} carton(s) into ${pieceQuantity} pieces`
        : `${pieceQuantity} pieces into ${cartonQuantity} carton(s)`;
    if (
      !window.confirm(
        `Confirm conversion of ${description} at the selected location? This will update stock immediately.`,
      )
    ) {
      return;
    }

    elements.submitConversion.disabled = true;
    elements.submitConversion.textContent = "Posting conversion…";
    try {
      const data = await request(API.conversions, {
        method: "POST",
        body: JSON.stringify({
          ruleId: rule._id,
          locationId,
          direction,
          cartonQuantity,
          reason,
        }),
      });
      showToast(data?.message || "Stock conversion posted successfully.");
      elements.cartonQuantity.value = "1";
      state.historyPage = 1;
      await Promise.all([
        loadMeta({ locationId, keepRuleId: rule._id }),
        loadHistory(),
      ]);
    } catch (error) {
      showError(error.message);
    } finally {
      elements.submitConversion.disabled = false;
      elements.submitConversion.textContent = "Post stock conversion";
    }
  }

  async function handleRuleAction(event) {
    const button = event.target.closest("[data-rule-action]");
    if (!button) return;
    const rule = state.rules.find(
      (item) => String(item._id) === String(button.dataset.ruleId),
    );
    if (!rule) return;
    const action = button.dataset.ruleAction;

    if (action === "use") {
      elements.conversionRule.value = rule._id;
      updateConversionPreview();
      elements.conversionRule.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return;
    }

    if (action === "edit") {
      const value = window.prompt(
        `Enter the number of pieces in one carton of ${rule.cartonProduct.name}:`,
        String(rule.piecesPerCarton),
      );
      if (value === null) return;
      const piecesPerCarton = Number(value);
      if (!Number.isInteger(piecesPerCarton) || piecesPerCarton < 2) {
        showError("Pieces per carton must be a whole number of at least 2.");
        return;
      }
      try {
        const data = await request(`${API.rules}/${rule._id}`, {
          method: "PATCH",
          body: JSON.stringify({ piecesPerCarton }),
        });
        showToast(data?.message || "Conversion ratio updated.");
        await loadMeta({
          locationId: selectedLocationId(),
          keepRuleId: rule._id,
        });
      } catch (error) {
        showError(error.message);
      }
      return;
    }

    if (action === "archive") {
      if (
        !window.confirm(
          `Archive the conversion rule for ${rule.cartonProduct.name} and ${rule.pieceProduct.name}? Existing conversion history will remain available.`,
        )
      ) {
        return;
      }
      try {
        const data = await request(`${API.rules}/${rule._id}`, {
          method: "DELETE",
        });
        showToast(data?.message || "Conversion rule archived.");
        await loadMeta({ locationId: selectedLocationId() });
      } catch (error) {
        showError(error.message);
      }
    }
  }

  function historyDirectionLabel(direction) {
    return direction === "pieces_to_carton"
      ? "Pieces → Carton"
      : "Carton → Pieces";
  }

  function performedByLabel(user) {
    return (
      [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
      user?.username ||
      "Unknown user"
    );
  }

  function renderHistory(conversions) {
    if (!conversions.length) {
      elements.historyBody.innerHTML =
        '<tr><td colspan="7" class="conversion-empty">No stock conversion matches the selected filters.</td></tr>';
      return;
    }

    elements.historyBody.innerHTML = conversions
      .map((conversion) => {
        const reverse = conversion.direction === "pieces_to_carton";
        const conversionText = reverse
          ? `${formatNumber(conversion.pieceQuantity)} pieces → ${formatNumber(conversion.cartonQuantity)} carton(s)`
          : `${formatNumber(conversion.cartonQuantity)} carton(s) → ${formatNumber(conversion.pieceQuantity)} pieces`;
        return `<tr>
          <td><strong>${escapeHtml(conversion.conversionNumber)}</strong><br /><small>${escapeHtml(conversion.reason)}</small></td>
          <td>${formatDate(conversion.createdAt)}</td>
          <td>${escapeHtml(conversion.location?.name || "—")}<br /><small>${escapeHtml(conversion.location?.code || "")}</small></td>
          <td><span class="conversion-direction-badge${reverse ? " is-reverse" : ""}">${historyDirectionLabel(conversion.direction)}</span></td>
          <td>${productCell(conversion.cartonProduct)}<div class="conversion-ratio-badge">${conversionText}</div>${productCell(conversion.pieceProduct)}</td>
          <td><div class="conversion-stock-pair"><span>Cartons: ${formatNumber(conversion.cartonQuantityBefore)} → ${formatNumber(conversion.cartonQuantityAfter)}</span><span>Pieces: ${formatNumber(conversion.pieceQuantityBefore)} → ${formatNumber(conversion.pieceQuantityAfter)}</span><small>Ratio 1:${formatNumber(conversion.piecesPerCarton)}</small></div></td>
          <td>${escapeHtml(performedByLabel(conversion.performedBy))}<br /><small>${escapeHtml(roleLabel(conversion.performedBy?.role))}</small></td>
        </tr>`;
      })
      .join("");
  }

  function renderHistoryPagination() {
    const pagination = state.historyPagination;
    if (!pagination || pagination.totalRecords === 0) {
      elements.pagination.hidden = true;
      return;
    }
    elements.pagination.hidden = false;
    elements.pageLabel.textContent = `Page ${pagination.page} of ${pagination.totalPages} · ${formatNumber(pagination.totalRecords)} records`;
    elements.previous.disabled = !pagination.hasPreviousPage;
    elements.next.disabled = !pagination.hasNextPage;
  }

  async function loadHistory() {
    const params = new URLSearchParams({
      page: String(state.historyPage),
      limit: "20",
    });
    const locationId = selectedLocationId();
    if (locationId) params.set("locationId", locationId);
    if (elements.historySearch.value.trim()) {
      params.set("q", elements.historySearch.value.trim());
    }
    if (elements.historyDirection.value) {
      params.set("direction", elements.historyDirection.value);
    }
    if (elements.historyDateFrom.value) {
      params.set("dateFrom", elements.historyDateFrom.value);
    }
    if (elements.historyDateTo.value) {
      params.set("dateTo", elements.historyDateTo.value);
    }

    elements.historyBody.innerHTML =
      '<tr><td colspan="7" class="conversion-empty">Loading conversion history…</td></tr>';
    try {
      const data = await request(`${API.history}?${params}`);
      state.historyPagination = data.pagination;
      renderHistory(Array.isArray(data.conversions) ? data.conversions : []);
      renderHistoryPagination();
    } catch (error) {
      elements.historyBody.innerHTML = `<tr><td colspan="7" class="conversion-empty">${escapeHtml(error.message)}</td></tr>`;
    }
  }

  async function handleLocationChange() {
    cancelConversionSearch("carton");
    cancelConversionSearch("piece");
    hideError();
    state.selectedCartonProduct = null;
    state.selectedPieceProduct = null;
    elements.selectedCarton.hidden = true;
    elements.selectedPiece.hidden = true;
    elements.cartonResults.hidden = true;
    elements.pieceResults.hidden = true;
    elements.cartonSearch.value = "";
    elements.pieceSearch.value = "";
    const locationId = selectedLocationId();
    const location = state.locations.find(
      (item) => String(item._id) === locationId,
    );
    elements.activeLocationLabel.textContent = location
      ? location.name
      : "Select location";
    state.historyPage = 1;
    await Promise.all([
      loadMeta({ locationId, keepRuleId: elements.conversionRule.value }),
      loadHistory(),
    ]);
  }

  function bindEvents() {
    elements.location.addEventListener("change", handleLocationChange);
    elements.cartonSearch.addEventListener("input", () =>
      scheduleProductSearch("carton"),
    );
    elements.pieceSearch.addEventListener("input", () =>
      scheduleProductSearch("piece"),
    );
    elements.piecesPerCarton.addEventListener("input", updateRulePreview);
    elements.ruleForm.addEventListener("submit", saveRule);
    elements.conversionRule.addEventListener("change", updateConversionPreview);
    elements.cartonQuantity.addEventListener("input", updateConversionPreview);
    document
      .querySelectorAll('input[name="conversion-direction"]')
      .forEach((input) =>
        input.addEventListener("change", updateConversionPreview),
      );
    elements.conversionForm.addEventListener("submit", submitConversion);
    elements.rulesBody.addEventListener("click", handleRuleAction);
    elements.refresh.addEventListener("click", async () => {
      await Promise.all([
        loadMeta({
          locationId: selectedLocationId(),
          keepRuleId: elements.conversionRule.value,
        }),
        loadHistory(),
      ]);
      showToast("Conversion stock and history refreshed.");
    });
    elements.historyFilter.addEventListener("submit", (event) => {
      event.preventDefault();
      state.historyPage = 1;
      loadHistory();
    });
    elements.previous.addEventListener("click", () => {
      if (!state.historyPagination?.hasPreviousPage) return;
      state.historyPage -= 1;
      loadHistory();
    });
    elements.next.addEventListener("click", () => {
      if (!state.historyPagination?.hasNextPage) return;
      state.historyPage += 1;
      loadHistory();
    });
    elements.logoutButton.addEventListener("click", async () => {
      elements.logoutButton.disabled = true;
      try {
        await request(API.logout, { method: "POST" });
      } catch {
        // Redirect even when the server has already cleared the session.
      }
      window.location.href = "/";
    });

    document.addEventListener("click", (event) => {
      if (!event.target.closest('[data-picker="carton"]')) {
        elements.cartonResults.hidden = true;
      }
      if (!event.target.closest('[data-picker="piece"]')) {
        elements.pieceResults.hidden = true;
      }
    });
  }

  async function initialise() {
    setupNavigation();
    bindEvents();
    elements.currentDate.textContent = new Intl.DateTimeFormat("en-NG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date());
    await loadMeta();
    await loadHistory();
  }

  initialise();
})();
