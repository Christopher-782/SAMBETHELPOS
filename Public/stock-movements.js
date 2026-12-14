(function () {
  "use strict";

  const API = Object.freeze({
    meta: "/inventory/meta",
    transfers: "/inventory/transfers",
    movements: "/inventory/movements",
    productSearch: "/inventory/products/search",
    logout: "/logout",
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
    destinations: [],
    movementTypes: [],
    activeTab: "transfers",
    transfers: [],
    transferPage: 1,
    transferLimit: 20,
    transferPreviousLimit: 20,
    transferPagination: {
      page: 1,
      totalPages: 1,
      totalRecords: 0,
      viewAll: false,
      hasPreviousPage: false,
      hasNextPage: false,
    },
    transferSummary: {},
    movements: [],
    ledgerPage: 1,
    ledgerLimit: 30,
    ledgerPreviousLimit: 30,
    ledgerPagination: {
      page: 1,
      totalPages: 1,
      totalRecords: 0,
      viewAll: false,
      hasPreviousPage: false,
      hasNextPage: false,
    },
    transferCart: new Map(),
    selectedTransfer: null,
    searchTimer: null,
    transferTimer: null,
    ledgerTimer: null,
    productSearchController: null,
    transferController: null,
    ledgerController: null,
  };

  const elements = {
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    openSidebar: document.getElementById("open-sidebar"),
    closeSidebar: document.getElementById("close-sidebar"),
    logout: document.getElementById("logout-button"),
    sidebarAvatar: document.getElementById("sidebar-avatar"),
    sidebarUserName: document.getElementById("sidebar-user-name"),
    sidebarUserRole: document.getElementById("sidebar-user-role"),
    currentDate: document.getElementById("current-date"),
    activeLocationLabel: document.getElementById("active-location-label"),
    error: document.getElementById("movement-error"),
    toast: document.getElementById("inventory-toast"),
    newTransfer: document.getElementById("new-transfer"),
    printCurrentView: document.getElementById("print-current-view"),
    tabs: document.querySelectorAll("[data-inventory-tab]"),
    transfersPanel: document.getElementById("transfers-panel"),
    ledgerPanel: document.getElementById("ledger-panel"),
    summaryPending: document.getElementById("summary-pending"),
    summaryAccepted: document.getElementById("summary-accepted"),
    summaryRejected: document.getElementById("summary-rejected"),
    summaryCancelled: document.getElementById("summary-cancelled"),
    transferSearch: document.getElementById("transfer-search"),
    transferLocation: document.getElementById("transfer-location"),
    transferDirection: document.getElementById("transfer-direction"),
    transferStatus: document.getElementById("transfer-status"),
    transferDateFrom: document.getElementById("transfer-date-from"),
    transferDateTo: document.getElementById("transfer-date-to"),
    resetTransferFilters: document.getElementById("reset-transfer-filters"),
    transferPageSize: document.getElementById("transfer-page-size"),
    transferResultLabel: document.getElementById("transfer-result-label"),
    transferTableBody: document.getElementById("transfers-table-body"),
    transferLoading: document.getElementById("transfers-loading"),
    transferEmpty: document.getElementById("transfers-empty"),
    transferPaginationLabel: document.getElementById("transfer-pagination-label"),
    transferViewAll: document.getElementById("transfer-view-all"),
    transferPrevious: document.getElementById("transfer-previous"),
    transferNext: document.getElementById("transfer-next"),
    ledgerSearch: document.getElementById("ledger-search"),
    ledgerLocation: document.getElementById("ledger-location"),
    ledgerType: document.getElementById("ledger-type"),
    ledgerDateFrom: document.getElementById("ledger-date-from"),
    ledgerDateTo: document.getElementById("ledger-date-to"),
    resetLedgerFilters: document.getElementById("reset-ledger-filters"),
    ledgerPageSize: document.getElementById("ledger-page-size"),
    ledgerResultLabel: document.getElementById("ledger-result-label"),
    ledgerTableBody: document.getElementById("ledger-table-body"),
    ledgerLoading: document.getElementById("ledger-loading"),
    ledgerEmpty: document.getElementById("ledger-empty"),
    ledgerPaginationLabel: document.getElementById("ledger-pagination-label"),
    ledgerViewAll: document.getElementById("ledger-view-all"),
    ledgerPrevious: document.getElementById("ledger-previous"),
    ledgerNext: document.getElementById("ledger-next"),
    transferModal: document.getElementById("transfer-modal"),
    transferModalTitle: document.getElementById("transfer-modal-title"),
    transferForm: document.getElementById("transfer-form"),
    transferId: document.getElementById("transfer-id"),
    transferSource: document.getElementById("transfer-source"),
    transferDestination: document.getElementById("transfer-destination"),
    transferNotes: document.getElementById("transfer-notes"),
    transferProductSearch: document.getElementById("transfer-product-search"),
    transferProductResults: document.getElementById("transfer-product-results"),
    transferProductLoading: document.getElementById("transfer-product-loading"),
    transferLinesBody: document.getElementById("transfer-lines-body"),
    transferLinesEmpty: document.getElementById("transfer-lines-empty"),
    sendTransfer: document.getElementById("send-transfer"),
    detailsModal: document.getElementById("transfer-details-modal"),
    detailsTitle: document.getElementById("transfer-details-title"),
    detailsBody: document.getElementById("transfer-details-body"),
    detailsActions: document.getElementById("transfer-details-actions"),
    printTransferDetails: document.getElementById("print-transfer-details"),
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date);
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
    return String(user?.username || "IN").slice(0, 2).toUpperCase();
  }

  function personName(user) {
    if (!user) return "—";
    return (
      [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      user.username ||
      "User"
    );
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
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};

    if (!response.ok) {
      throw new Error(payload.message || `Request failed with status ${response.status}.`);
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

    const closeSidebar = () => {
      elements.sidebar.classList.remove("is-open");
      elements.sidebarOverlay.hidden = true;
      document.body.style.overflow = "";
    };

    elements.openSidebar?.addEventListener("click", () => {
      elements.sidebar.classList.add("is-open");
      elements.sidebarOverlay.hidden = false;
      document.body.style.overflow = "hidden";
    });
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
    elements.sidebarUserName.textContent = personName(user);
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
    state.destinations = Array.isArray(data.transferDestinations)
      ? data.transferDestinations
      : [];
    state.movementTypes = Array.isArray(data.movementTypes)
      ? data.movementTypes
      : [];

    renderUser();

    const accessibleOptions = optionMarkup(
      state.locations,
      "All accessible locations",
    );
    elements.transferLocation.innerHTML = accessibleOptions;
    elements.ledgerLocation.innerHTML = accessibleOptions;
    elements.transferSource.innerHTML = optionMarkup(
      state.locations,
      "Select sending location",
    );
    elements.transferDestination.innerHTML = optionMarkup(
      state.destinations,
      "Select receiving location",
    );
    elements.ledgerType.innerHTML = [
      '<option value="">All movement types</option>',
      ...state.movementTypes.map(
        (item) =>
          `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`,
      ),
    ].join("");

    if (state.locations.length === 1) {
      const only = state.locations[0];
      elements.transferLocation.value = String(only._id);
      elements.ledgerLocation.value = String(only._id);
      elements.transferSource.value = String(only._id);
      elements.activeLocationLabel.textContent = only.name;
      removeSourceFromDestinations();
    } else {
      elements.activeLocationLabel.textContent = "All accessible locations";
    }
  }

  function removeSourceFromDestinations(selectedDestination = "") {
    const sourceId = elements.transferSource.value;
    const destinations = state.destinations.filter(
      (location) => String(location._id) !== String(sourceId),
    );
    elements.transferDestination.innerHTML = optionMarkup(
      destinations,
      "Select receiving location",
      selectedDestination,
    );
  }

  function transferQuery() {
    const params = new URLSearchParams({
      page: String(state.transferPage),
      limit: String(state.transferLimit),
      direction: elements.transferDirection.value,
    });
    [
      ["q", elements.transferSearch.value.trim()],
      ["locationId", elements.transferLocation.value],
      ["status", elements.transferStatus.value],
      ["dateFrom", elements.transferDateFrom.value],
      ["dateTo", elements.transferDateTo.value],
    ].forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params;
  }

  function setTransferLoading(isLoading) {
    elements.transferLoading.hidden = !isLoading;
    elements.transferTableBody.hidden = isLoading;
    elements.transferPrevious.disabled =
      isLoading || !state.transferPagination.hasPreviousPage;
    elements.transferNext.disabled =
      isLoading || !state.transferPagination.hasNextPage;
    elements.transferViewAll.disabled = isLoading;
  }

  async function loadTransfers() {
    state.transferController?.abort();
    state.transferController = new AbortController();
    hideError();
    setTransferLoading(true);

    try {
      const data = await request(`${API.transfers}?${transferQuery()}`, {
        signal: state.transferController.signal,
      });
      state.transfers = Array.isArray(data.transfers) ? data.transfers : [];
      state.transferSummary = data.summary || {};
      state.transferPagination = {
        page: Number(data.pagination?.page) || 1,
        totalPages: Number(data.pagination?.totalPages) || 1,
        totalRecords: Number(data.pagination?.totalRecords) || 0,
        viewAll: Boolean(data.pagination?.viewAll),
        hasPreviousPage: Boolean(data.pagination?.hasPreviousPage),
        hasNextPage: Boolean(data.pagination?.hasNextPage),
      };
      renderTransferSummary();
      renderTransfers();
      renderTransferPagination();
      updateLocationLabel(data.selectedLocation);
    } catch (error) {
      if (error.name !== "AbortError") {
        showError(error.message);
        state.transfers = [];
        renderTransfers();
      }
    } finally {
      setTransferLoading(false);
    }
  }

  function updateLocationLabel(selectedLocation) {
    if (selectedLocation?.name) {
      elements.activeLocationLabel.textContent = selectedLocation.name;
      return;
    }
    const id =
      state.activeTab === "transfers"
        ? elements.transferLocation.value
        : elements.ledgerLocation.value;
    const location = state.locations.find(
      (item) => String(item._id) === String(id),
    );
    elements.activeLocationLabel.textContent = location?.name || "All accessible locations";
  }

  function renderTransferSummary() {
    elements.summaryPending.textContent = number.format(
      Number(state.transferSummary.pending) || 0,
    );
    elements.summaryAccepted.textContent = number.format(
      Number(state.transferSummary.accepted) || 0,
    );
    elements.summaryRejected.textContent = number.format(
      Number(state.transferSummary.rejected) || 0,
    );
    elements.summaryCancelled.textContent = number.format(
      Number(state.transferSummary.cancelled) || 0,
    );
  }

  function statusBadge(status) {
    const className = ["accepted", "pending", "rejected", "cancelled"].includes(status)
      ? status
      : "neutral";
    return `<span class="inventory-badge inventory-badge--${className}">${escapeHtml(status || "unknown")}</span>`;
  }

  function transferActionButtons(transfer) {
    const actions = transfer.actions || {};
    return `
      <button type="button" data-transfer-action="view" data-transfer-id="${escapeHtml(transfer._id)}">View details</button>
      ${actions.canEdit ? `<button type="button" data-transfer-action="edit" data-transfer-id="${escapeHtml(transfer._id)}">Edit pending transfer</button>` : ""}
      <button type="button" data-transfer-action="print" data-transfer-id="${escapeHtml(transfer._id)}">Print transfer</button>
      ${actions.canAccept ? `<button type="button" data-transfer-action="accept" data-transfer-id="${escapeHtml(transfer._id)}">Accept incoming stock</button>` : ""}
      ${actions.canReject ? `<button type="button" data-transfer-action="reject" data-transfer-id="${escapeHtml(transfer._id)}" class="is-danger">Reject incoming stock</button>` : ""}
      ${actions.canCancel ? `<button type="button" data-transfer-action="cancel" data-transfer-id="${escapeHtml(transfer._id)}" class="is-danger">Cancel transfer</button>` : ""}`;
  }

  function transferActions(transfer) {
    return `
      <div class="inventory-actions">
        <button
          type="button"
          class="inventory-actions__trigger"
          data-transfer-menu-trigger
          data-transfer-id="${escapeHtml(transfer._id)}"
          aria-haspopup="menu"
          aria-expanded="false"
        >Actions⌄</button>
      </div>`;
  }

  function closeTransferActionMenu() {
    document.querySelectorAll("[data-transfer-menu-trigger][aria-expanded='true']").forEach((trigger) => {
      trigger.setAttribute("aria-expanded", "false");
    });
    document.querySelector(".inventory-actions__menu--floating")?.remove();
  }

  function positionTransferActionMenu(menu, trigger) {
    const gap = 6;
    const edge = 8;
    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const menuWidth = menuRect.width || 185;
    const menuHeight = menuRect.height || 120;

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

  function openTransferActionMenu(trigger, transfer) {
    const existing = document.querySelector(".inventory-actions__menu--floating");
    const sameTransfer = existing?.dataset.transferId === String(transfer._id);
    closeTransferActionMenu();
    if (sameTransfer) return;

    const menu = document.createElement("div");
    menu.className = "inventory-actions__menu inventory-actions__menu--floating";
    menu.dataset.transferId = String(transfer._id);
    menu.setAttribute("role", "menu");
    menu.innerHTML = transferActionButtons(transfer);
    document.body.appendChild(menu);
    trigger.setAttribute("aria-expanded", "true");
    positionTransferActionMenu(menu, trigger);
  }

  function renderTransfers() {
    closeTransferActionMenu();
    elements.transferEmpty.hidden = state.transfers.length > 0;
    elements.transferTableBody.hidden = state.transfers.length === 0;
    elements.transferTableBody.innerHTML = state.transfers
      .map((transfer) => {
        const items = Array.isArray(transfer.items) ? transfer.items : [];
        const totalUnits = items.reduce(
          (total, item) => total + (Number(item.quantity) || 0),
          0,
        );
        const preview = items
          .slice(0, 2)
          .map((item) => item.productName)
          .join(", ");
        return `<tr>
          <td>${transferActions(transfer)}</td>
          <td class="inventory-stacked-cell"><strong>${escapeHtml(transfer.transferNumber)}</strong><span>${escapeHtml(transfer.notes || "No notes")}</span></td>
          <td>${formatDate(transfer.sentAt || transfer.createdAt)}</td>
          <td class="inventory-stacked-cell"><strong>${escapeHtml(transfer.sourceLocation?.name || "—")}</strong><span>${escapeHtml(transfer.sourceLocation?.code || "")}</span></td>
          <td class="inventory-stacked-cell"><strong>${escapeHtml(transfer.destinationLocation?.name || "—")}</strong><span>${escapeHtml(transfer.destinationLocation?.code || "")}</span></td>
          <td class="inventory-stacked-cell"><strong>${number.format(items.length)} product${items.length === 1 ? "" : "s"}</strong><span>${escapeHtml(preview)}${items.length > 2 ? ` +${items.length - 2}` : ""}</span></td>
          <td><strong>${number.format(totalUnits)}</strong></td>
          <td>${statusBadge(transfer.status)}</td>
          <td>${escapeHtml(personName(transfer.sentBy))}</td>
          <td>${escapeHtml(personName(transfer.acceptedBy))}</td>
        </tr>`;
      })
      .join("");

    if (state.transferPagination.viewAll) {
      elements.transferResultLabel.textContent = `Showing all ${number.format(state.transferPagination.totalRecords)} transfers`;
    } else if (state.transferPagination.totalRecords === 0) {
      elements.transferResultLabel.textContent = "No transfers found";
    } else {
      const start =
        (state.transferPagination.page - 1) * Number(state.transferLimit) + 1;
      const end = Math.min(
        start + state.transfers.length - 1,
        state.transferPagination.totalRecords,
      );
      elements.transferResultLabel.textContent = `Showing ${number.format(start)}–${number.format(end)} of ${number.format(state.transferPagination.totalRecords)} transfers`;
    }
  }

  function renderTransferPagination() {
    const viewAll = state.transferPagination.viewAll;
    elements.transferPrevious.hidden = viewAll;
    elements.transferNext.hidden = viewAll;
    elements.transferPrevious.disabled =
      viewAll || !state.transferPagination.hasPreviousPage;
    elements.transferNext.disabled =
      viewAll || !state.transferPagination.hasNextPage;
    elements.transferViewAll.textContent = viewAll ? "Use pagination" : "View all";
    elements.transferPaginationLabel.textContent = viewAll
      ? `Viewing all ${number.format(state.transferPagination.totalRecords)} transfers`
      : `Page ${number.format(state.transferPagination.page)} of ${number.format(state.transferPagination.totalPages)}`;
  }

  function ledgerQuery() {
    const params = new URLSearchParams({
      page: String(state.ledgerPage),
      limit: String(state.ledgerLimit),
    });
    [
      ["q", elements.ledgerSearch.value.trim()],
      ["locationId", elements.ledgerLocation.value],
      ["type", elements.ledgerType.value],
      ["dateFrom", elements.ledgerDateFrom.value],
      ["dateTo", elements.ledgerDateTo.value],
    ].forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params;
  }

  async function loadLedger() {
    state.ledgerController?.abort();
    state.ledgerController = new AbortController();
    elements.ledgerLoading.hidden = false;
    elements.ledgerTableBody.hidden = true;
    elements.ledgerEmpty.hidden = true;

    try {
      const data = await request(`${API.movements}?${ledgerQuery()}`, {
        signal: state.ledgerController.signal,
      });
      state.movements = Array.isArray(data.movements) ? data.movements : [];
      state.ledgerPagination = {
        page: Number(data.pagination?.page) || 1,
        totalPages: Number(data.pagination?.totalPages) || 1,
        totalRecords: Number(data.pagination?.totalRecords) || 0,
        viewAll: Boolean(data.pagination?.viewAll),
        hasPreviousPage: Boolean(data.pagination?.hasPreviousPage),
        hasNextPage: Boolean(data.pagination?.hasNextPage),
      };
      renderLedger();
      renderLedgerPagination();
      updateLocationLabel(data.selectedLocation);
    } catch (error) {
      if (error.name !== "AbortError") {
        showToast(error.message, "error");
        state.movements = [];
        renderLedger();
      }
    } finally {
      elements.ledgerLoading.hidden = true;
    }
  }

  function movementLabel(type) {
    return (
      state.movementTypes.find((item) => item.value === type)?.label ||
      String(type || "").replaceAll("_", " ")
    );
  }

  function movementBadge(type) {
    let className = "neutral";
    if (["opening", "receipt", "adjustment_in", "sale_void", "transfer_in"].includes(type)) {
      className = "in";
    } else if (["sale", "adjustment_out", "transfer_out"].includes(type)) {
      className = "outgoing";
    } else if (["transfer_reserved", "transfer_reservation_released"].includes(type)) {
      className = "reserved";
    }
    return `<span class="inventory-badge inventory-badge--${className}">${escapeHtml(movementLabel(type))}</span>`;
  }

  function renderLedger() {
    elements.ledgerEmpty.hidden = state.movements.length > 0;
    elements.ledgerTableBody.hidden = state.movements.length === 0;
    elements.ledgerTableBody.innerHTML = state.movements
      .map((movement) => {
        const change = Number(movement.quantityChange) || 0;
        const changeClass = change > 0
          ? "inventory-number-positive"
          : change < 0
            ? "inventory-number-negative"
            : "inventory-number-neutral";
        return `<tr>
          <td>${formatDate(movement.createdAt)}</td>
          <td>${movementBadge(movement.type)}</td>
          <td class="inventory-stacked-cell"><strong>${escapeHtml(movement.product?.name || "Deleted product")}</strong><span>${escapeHtml(movement.product?.sku || "")}</span></td>
          <td>${escapeHtml(movement.location?.name || "—")}</td>
          <td class="${changeClass}">${change > 0 ? "+" : ""}${number.format(change)}</td>
          <td>${number.format(movement.quantityBefore)}</td>
          <td>${number.format(movement.quantityAfter)}</td>
          <td>${number.format(movement.reservedAfter)}</td>
          <td>${escapeHtml(movement.referenceNumber || movement.movementNumber || "—")}</td>
          <td>${escapeHtml(personName(movement.performedBy))}</td>
          <td>${escapeHtml(movement.reason || "—")}</td>
        </tr>`;
      })
      .join("");

    if (state.ledgerPagination.viewAll) {
      elements.ledgerResultLabel.textContent = `Showing all ${number.format(state.ledgerPagination.totalRecords)} movements`;
    } else if (state.ledgerPagination.totalRecords === 0) {
      elements.ledgerResultLabel.textContent = "No stock movements found";
    } else {
      const start =
        (state.ledgerPagination.page - 1) * Number(state.ledgerLimit) + 1;
      const end = Math.min(
        start + state.movements.length - 1,
        state.ledgerPagination.totalRecords,
      );
      elements.ledgerResultLabel.textContent = `Showing ${number.format(start)}–${number.format(end)} of ${number.format(state.ledgerPagination.totalRecords)} movements`;
    }
  }

  function renderLedgerPagination() {
    const viewAll = state.ledgerPagination.viewAll;
    elements.ledgerPrevious.hidden = viewAll;
    elements.ledgerNext.hidden = viewAll;
    elements.ledgerPrevious.disabled =
      viewAll || !state.ledgerPagination.hasPreviousPage;
    elements.ledgerNext.disabled = viewAll || !state.ledgerPagination.hasNextPage;
    elements.ledgerViewAll.textContent = viewAll ? "Use pagination" : "View all";
    elements.ledgerPaginationLabel.textContent = viewAll
      ? `Viewing all ${number.format(state.ledgerPagination.totalRecords)} movements`
      : `Page ${number.format(state.ledgerPagination.page)} of ${number.format(state.ledgerPagination.totalPages)}`;
  }

  function switchTab(tab) {
    state.activeTab = tab;
    elements.tabs.forEach((button) => {
      const active = button.dataset.inventoryTab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    elements.transfersPanel.hidden = tab !== "transfers";
    elements.ledgerPanel.hidden = tab !== "ledger";
    updateLocationLabel();
    if (tab === "ledger" && state.movements.length === 0) {
      loadLedger();
    }
  }

  function cancelTransferSearch() {
    clearTimeout(state.searchTimer);
    state.productSearchController?.abort();
    state.productSearchController = null;
    elements.transferProductLoading.hidden = true;
  }

  function resetTransferForm() {
    cancelTransferSearch();
    elements.transferForm.reset();
    elements.transferId.value = "";
    elements.transferModalTitle.textContent = "New transfer";
    elements.sendTransfer.textContent = "Send transfer";
    elements.transferSource.disabled = false;
    state.transferCart.clear();
    elements.transferProductResults.innerHTML = "";
    elements.transferProductSearch.value = "";
    if (state.locations.length === 1) {
      elements.transferSource.value = String(state.locations[0]._id);
    }
    removeSourceFromDestinations();
    renderTransferLines();
  }

  function openNewTransfer() {
    resetTransferForm();
    openModal(elements.transferModal);
  }

  async function searchProducts() {
    cancelTransferSearch();
    const sourceId = elements.transferSource.value;
    const query = elements.transferProductSearch.value.trim();
    elements.transferProductResults.innerHTML = "";

    if (!sourceId) {
      if (query) {
        elements.transferProductResults.innerHTML =
          '<div class="inventory-empty-state" style="min-height:90px"><span>Select a sending location first.</span></div>';
      }
      return;
    }
    if (!query) return;

    const controller = new AbortController();
    state.productSearchController = controller;
    const isCurrent = () => state.productSearchController === controller && !controller.signal.aborted && elements.transferSource.value === sourceId && elements.transferProductSearch.value.trim() === query;
    elements.transferProductLoading.hidden = false;

    try {
      const params = new URLSearchParams({ locationId: sourceId, q: query });
      const data = await request(`${API.productSearch}?${params}`, {
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      const products = Array.isArray(data.products) ? data.products : [];
      elements.transferProductResults.innerHTML = products.length
        ? products
            .map(
              (product) => `<div class="inventory-search-result">
                <div><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.sku)} · Available ${number.format(product.availableQuantity)} · ${escapeHtml(product.unit)}</span></div>
                <button type="button" data-add-transfer-product="${escapeHtml(product.productId)}" data-product-json="${escapeHtml(JSON.stringify(product))}">Add</button>
              </div>`,
            )
            .join("")
        : '<div class="inventory-empty-state" style="min-height:90px"><strong>No available product found</strong><span>Try another name, SKU or barcode.</span></div>';
    } catch (error) {
      if (error.name !== "AbortError" && isCurrent()) {
        elements.transferProductResults.innerHTML = `<div class="inventory-empty-state" style="min-height:90px"><span>${escapeHtml(error.message)}</span></div>`;
      }
    } finally {
      if (isCurrent()) elements.transferProductLoading.hidden = true;
    }
  }

  function addTransferProduct(product) {
    const id = String(product.productId || product._id);
    const existing = state.transferCart.get(id);
    if (existing) {
      existing.quantity = Math.min(
        existing.quantity + 1,
        Number(existing.availableQuantity) || existing.quantity + 1,
      );
      state.transferCart.set(id, existing);
    } else {
      state.transferCart.set(id, {
        productId: id,
        name: product.name,
        sku: product.sku,
        unit: product.unit || "piece",
        availableQuantity: Number(product.availableQuantity) || 0,
        quantity: 1,
        serverValidateOnly: false,
      });
    }
    renderTransferLines();
  }

  function renderTransferLines() {
    const items = [...state.transferCart.values()];
    elements.transferLinesEmpty.hidden = items.length > 0;
    elements.transferLinesBody.innerHTML = items
      .map(
        (item) => `<tr>
          <td class="inventory-stacked-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.sku)} · ${escapeHtml(item.unit)}</span></td>
          <td>${item.serverValidateOnly ? "Checked on save" : number.format(item.availableQuantity)}</td>
          <td><input type="number" min="1" ${item.serverValidateOnly ? "" : `max="${escapeHtml(item.availableQuantity)}"`} step="1" value="${escapeHtml(item.quantity)}" data-transfer-quantity="${escapeHtml(item.productId)}" aria-label="Transfer quantity for ${escapeHtml(item.name)}" /></td>
          <td><button class="inventory-line-remove" type="button" data-remove-transfer-product="${escapeHtml(item.productId)}">Remove</button></td>
        </tr>`,
      )
      .join("");
  }

  async function submitTransfer(event) {
    event.preventDefault();
    const id = elements.transferId.value;
    const items = [...state.transferCart.values()].map((item) => ({
      product: item.productId,
      quantity: Number(item.quantity),
    }));

    elements.sendTransfer.disabled = true;
    elements.sendTransfer.textContent = id ? "Updating…" : "Sending…";

    try {
      await request(id ? `${API.transfers}/${id}` : API.transfers, {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify({
          sourceLocation: elements.transferSource.value,
          destinationLocation: elements.transferDestination.value,
          notes: elements.transferNotes.value,
          items,
        }),
      });
      closeModal(elements.transferModal);
      showToast(
        id
          ? "Pending transfer updated successfully."
          : "Transfer sent to the receiving location as pending.",
      );
      await loadTransfers();
      if (state.activeTab === "ledger") await loadLedger();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      elements.sendTransfer.disabled = false;
      elements.sendTransfer.textContent = id ? "Update transfer" : "Send transfer";
    }
  }

  async function fetchTransfer(id) {
    const data = await request(`${API.transfers}/${encodeURIComponent(id)}`);
    return data.transfer;
  }

  async function openEditTransfer(id) {
    const transfer = await fetchTransfer(id);
    state.selectedTransfer = transfer;
    state.transferCart.clear();
    transfer.items.forEach((item) => {
      const product = item.product || {};
      state.transferCart.set(String(product._id || item.product), {
        productId: String(product._id || item.product),
        name: item.productName || product.name,
        sku: item.sku || product.sku,
        unit: item.unit || product.unit || "piece",
        availableQuantity: item.quantity,
        quantity: item.quantity,
        serverValidateOnly: true,
      });
    });
    elements.transferId.value = transfer._id;
    elements.transferModalTitle.textContent = `Edit ${transfer.transferNumber}`;
    elements.transferSource.value = String(transfer.sourceLocation?._id || transfer.sourceLocation);
    elements.transferSource.disabled = true;
    removeSourceFromDestinations(
      String(transfer.destinationLocation?._id || transfer.destinationLocation),
    );
    elements.transferNotes.value = transfer.notes || "";
    elements.transferProductSearch.value = "";
    elements.transferProductResults.innerHTML = "";
    elements.sendTransfer.textContent = "Update transfer";
    renderTransferLines();
    openModal(elements.transferModal);
  }

  function transferDetailsHtml(transfer) {
    const items = Array.isArray(transfer.items) ? transfer.items : [];
    const history = Array.isArray(transfer.history) ? transfer.history : [];
    return `
      <div class="inventory-details-grid">
        <div class="inventory-detail-card"><span>Transfer number</span><strong>${escapeHtml(transfer.transferNumber)}</strong></div>
        <div class="inventory-detail-card"><span>Status</span><strong>${escapeHtml(transfer.status)}</strong></div>
        <div class="inventory-detail-card"><span>Sent</span><strong>${escapeHtml(formatDate(transfer.sentAt || transfer.createdAt))}</strong></div>
        <div class="inventory-detail-card"><span>Sending location</span><strong>${escapeHtml(transfer.sourceLocation?.name || "—")}</strong></div>
        <div class="inventory-detail-card"><span>Receiving location</span><strong>${escapeHtml(transfer.destinationLocation?.name || "—")}</strong></div>
        <div class="inventory-detail-card"><span>Sent by</span><strong>${escapeHtml(personName(transfer.sentBy))}</strong></div>
        <div class="inventory-detail-card" style="grid-column:1/-1"><span>Notes</span><strong>${escapeHtml(transfer.notes || "No notes")}</strong></div>
      </div>
      <h3 style="margin:24px 0 10px">Transferred products</h3>
      <div class="inventory-table-wrap">
        <table class="inventory-table" style="min-width:720px">
          <thead><tr><th>Product</th><th>SKU</th><th>Unit</th><th>Quantity</th></tr></thead>
          <tbody>${items.map((item) => `<tr><td>${escapeHtml(item.productName || item.product?.name)}</td><td>${escapeHtml(item.sku || item.product?.sku)}</td><td>${escapeHtml(item.unit || item.product?.unit)}</td><td><strong>${number.format(item.quantity)}</strong></td></tr>`).join("")}</tbody>
        </table>
      </div>
      <h3 style="margin:24px 0 10px">Transfer timeline</h3>
      <div class="inventory-history">
        ${history.length ? history.map((item) => `<div class="inventory-history__item"><span class="inventory-history__dot"></span><div><strong>${escapeHtml(String(item.event || "event").replaceAll("_", " "))}</strong><span>${escapeHtml(formatDate(item.occurredAt))} · ${escapeHtml(personName(item.performedBy))}</span><p>${escapeHtml(item.note || "")}</p></div></div>`).join("") : '<div class="inventory-empty-state" style="min-height:100px"><span>No timeline entries.</span></div>'}
      </div>`;
  }

  async function openTransferDetails(id) {
    const transfer = await fetchTransfer(id);
    state.selectedTransfer = transfer;
    elements.detailsTitle.textContent = transfer.transferNumber;
    elements.detailsBody.innerHTML = transferDetailsHtml(transfer);
    renderDetailsActions(transfer);
    openModal(elements.detailsModal);
  }

  function renderDetailsActions(transfer) {
    elements.detailsActions.querySelectorAll("[data-detail-action]").forEach((button) => button.remove());
    const closeButton = elements.detailsActions.querySelector("[data-close-modal]");
    const actions = transfer.actions || {};
    const buttons = [];
    if (actions.canEdit) buttons.push(["edit", "Edit", "secondary"]);
    if (actions.canAccept) buttons.push(["accept", "Accept incoming stock", "primary"]);
    if (actions.canReject) buttons.push(["reject", "Reject", "danger"]);
    if (actions.canCancel) buttons.push(["cancel", "Cancel transfer", "danger"]);

    buttons.forEach(([action, label, style]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.detailAction = action;
      button.className = `inventory-button inventory-button--${style}`;
      button.textContent = label;
      elements.detailsActions.insertBefore(button, closeButton);
    });
  }

  async function performTransferAction(action, id) {
    const transfer =
      state.transfers.find((item) => String(item._id) === String(id)) ||
      (await fetchTransfer(id));

    if (action === "view") {
      await openTransferDetails(id);
      return;
    }
    if (action === "edit") {
      await openEditTransfer(id);
      return;
    }
    if (action === "print") {
      const fullTransfer = await fetchTransfer(id);
      printTransfer(fullTransfer);
      return;
    }

    let endpoint;
    let body = {};
    let confirmation;

    if (action === "accept") {
      confirmation = `Accept ${transfer.transferNumber}? Stock will immediately reduce at ${transfer.sourceLocation?.name} and increase at ${transfer.destinationLocation?.name}.`;
      endpoint = `${API.transfers}/${id}/accept`;
      if (!window.confirm(confirmation)) return;
      const note = window.prompt("Optional acceptance note:", "Stock counted and received in good condition.");
      if (note === null) return;
      body = { note };
    } else if (action === "reject") {
      const reason = window.prompt(
        `Reason for rejecting ${transfer.transferNumber}:`,
        "",
      );
      if (reason === null) return;
      endpoint = `${API.transfers}/${id}/reject`;
      body = { reason };
    } else if (action === "cancel") {
      const reason = window.prompt(
        `Reason for cancelling ${transfer.transferNumber}:`,
        "",
      );
      if (reason === null) return;
      endpoint = `${API.transfers}/${id}/cancel`;
      body = { reason };
    } else {
      return;
    }

    try {
      await request(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      });
      closeModal(elements.detailsModal);
      showToast(
        action === "accept"
          ? "Transfer accepted and both location quantities updated."
          : action === "reject"
            ? "Transfer rejected and reserved stock released."
            : "Transfer cancelled and reserved stock released.",
      );
      await loadTransfers();
      if (state.activeTab === "ledger") await loadLedger();
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function printDocument(title, body) {
    const popup = window.open("", "_blank", "width=1100,height=800");
    if (!popup) {
      showToast("Allow pop-ups to print this document.", "error");
      return;
    }
    popup.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
      @page{size:A4;margin:14mm}body{font-family:Arial,sans-serif;color:#111;font-size:11px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:4px 0 16px}.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:14px 0}.meta div{border:1px solid #ddd;padding:8px}.meta span{display:block;color:#666;font-size:9px;text-transform:uppercase;margin-bottom:4px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{padding:8px;border:1px solid #ccc;text-align:left}th{background:#f3f4f6}.footer{margin-top:34px;display:grid;grid-template-columns:1fr 1fr;gap:60px}.signature{border-top:1px solid #111;padding-top:6px;margin-top:40px}@media print{button{display:none}}
    </style></head><body><h1>Supermarket</h1><h2>${escapeHtml(title)}</h2>${body}</body></html>`);
    popup.document.close();
    popup.focus();
    popup.print();
  }

  function printTransfer(transfer) {
    const items = Array.isArray(transfer.items) ? transfer.items : [];
    const total = items.reduce(
      (sum, item) => sum + (Number(item.quantity) || 0),
      0,
    );
    printDocument(
      `Stock Transfer ${transfer.transferNumber}`,
      `<div class="meta">
        <div><span>Status</span><strong>${escapeHtml(transfer.status)}</strong></div>
        <div><span>Sent</span><strong>${escapeHtml(formatDate(transfer.sentAt || transfer.createdAt))}</strong></div>
        <div><span>Sent by</span><strong>${escapeHtml(personName(transfer.sentBy))}</strong></div>
        <div><span>From</span><strong>${escapeHtml(transfer.sourceLocation?.name || "")}</strong></div>
        <div><span>To</span><strong>${escapeHtml(transfer.destinationLocation?.name || "")}</strong></div>
        <div><span>Total units</span><strong>${number.format(total)}</strong></div>
      </div>
      <p><strong>Notes:</strong> ${escapeHtml(transfer.notes || "No notes")}</p>
      <table><thead><tr><th>#</th><th>Product</th><th>SKU</th><th>Unit</th><th>Quantity</th></tr></thead><tbody>${items.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.productName || item.product?.name)}</td><td>${escapeHtml(item.sku || item.product?.sku)}</td><td>${escapeHtml(item.unit || item.product?.unit)}</td><td>${number.format(item.quantity)}</td></tr>`).join("")}</tbody></table>
      <div class="footer"><div class="signature">Sending officer</div><div class="signature">Receiving officer</div></div>`,
    );
  }

  function printCurrentView() {
    if (state.activeTab === "transfers") {
      const rows = state.transfers
        .map((transfer) => `<tr><td>${escapeHtml(transfer.transferNumber)}</td><td>${formatDate(transfer.sentAt)}</td><td>${escapeHtml(transfer.sourceLocation?.name || "")}</td><td>${escapeHtml(transfer.destinationLocation?.name || "")}</td><td>${number.format(transfer.items?.length || 0)}</td><td>${escapeHtml(transfer.status)}</td></tr>`)
        .join("");
      printDocument(
        "Filtered stock transfers",
        `<table><thead><tr><th>Transfer</th><th>Date</th><th>From</th><th>To</th><th>Products</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No transfers</td></tr>'}</tbody></table>`,
      );
    } else {
      const rows = state.movements
        .map((movement) => `<tr><td>${formatDate(movement.createdAt)}</td><td>${escapeHtml(movementLabel(movement.type))}</td><td>${escapeHtml(movement.product?.name || "")}</td><td>${escapeHtml(movement.location?.name || "")}</td><td>${number.format(movement.quantityChange)}</td><td>${number.format(movement.quantityAfter)}</td><td>${escapeHtml(movement.referenceNumber || "")}</td></tr>`)
        .join("");
      printDocument(
        "Filtered stock movement ledger",
        `<table><thead><tr><th>Date</th><th>Movement</th><th>Product</th><th>Location</th><th>Change</th><th>Balance</th><th>Reference</th></tr></thead><tbody>${rows || '<tr><td colspan="7">No movements</td></tr>'}</tbody></table>`,
      );
    }
  }

  function bindEvents() {
    elements.newTransfer.addEventListener("click", openNewTransfer);
    elements.printCurrentView.addEventListener("click", printCurrentView);
    elements.transferForm.addEventListener("submit", submitTransfer);

    elements.tabs.forEach((button) => {
      button.addEventListener("click", () => switchTab(button.dataset.inventoryTab));
    });

    elements.transferSource.addEventListener("change", () => {
      cancelTransferSearch();
      if (!elements.transferId.value) state.transferCart.clear();
      removeSourceFromDestinations();
      renderTransferLines();
      elements.transferProductResults.innerHTML = "";
      if (elements.transferProductSearch.value.trim()) searchProducts();
    });

    elements.transferProductSearch.addEventListener("input", () => {
      cancelTransferSearch();
      elements.transferProductResults.innerHTML = "";
      if (elements.transferProductSearch.value.trim()) {
        elements.transferProductLoading.hidden = false;
      } else {
        elements.transferProductLoading.hidden = true;
      }
      state.searchTimer = setTimeout(searchProducts, 120);
    });

    elements.transferProductResults.addEventListener("click", (event) => {
      const button = event.target.closest("[data-add-transfer-product]");
      if (!button) return;
      try {
        const product = JSON.parse(button.dataset.productJson);
        addTransferProduct(product);
        button.textContent = "Added";
      } catch (_) {
        showToast("Unable to add this product.", "error");
      }
    });

    elements.transferLinesBody.addEventListener("input", (event) => {
      const input = event.target.closest("[data-transfer-quantity]");
      if (!input) return;
      const item = state.transferCart.get(input.dataset.transferQuantity);
      if (!item) return;
      item.quantity = Math.max(Number.parseInt(input.value, 10) || 1, 1);
      state.transferCart.set(item.productId, item);
    });

    elements.transferLinesBody.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-transfer-product]");
      if (!button) return;
      state.transferCart.delete(button.dataset.removeTransferProduct);
      renderTransferLines();
    });

    elements.transferTableBody.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-transfer-menu-trigger]");
      if (!trigger) return;

      event.stopPropagation();
      const transfer = state.transfers.find(
        (item) => String(item._id) === String(trigger.dataset.transferId),
      );
      if (!transfer) return;
      openTransferActionMenu(trigger, transfer);
    });

    document.addEventListener("click", async (event) => {
      const button = event.target.closest(
        ".inventory-actions__menu--floating [data-transfer-action]",
      );
      if (button) {
        const action = button.dataset.transferAction;
        const transferId = button.dataset.transferId;
        closeTransferActionMenu();
        try {
          await performTransferAction(action, transferId);
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      }

      if (
        !event.target.closest("[data-transfer-menu-trigger]") &&
        !event.target.closest(".inventory-actions__menu--floating")
      ) {
        closeTransferActionMenu();
      }
    });

    window.addEventListener("scroll", closeTransferActionMenu, true);
    window.addEventListener("resize", closeTransferActionMenu);

    elements.detailsActions.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-detail-action]");
      if (!button || !state.selectedTransfer) return;
      await performTransferAction(button.dataset.detailAction, state.selectedTransfer._id);
    });

    elements.printTransferDetails.addEventListener("click", () => {
      if (state.selectedTransfer) printTransfer(state.selectedTransfer);
    });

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

    elements.transferSearch.addEventListener("input", () => {
      clearTimeout(state.transferTimer);
      state.transferTimer = setTimeout(() => {
        state.transferPage = 1;
        loadTransfers();
      }, 220);
    });
    [
      elements.transferLocation,
      elements.transferDirection,
      elements.transferStatus,
      elements.transferDateFrom,
      elements.transferDateTo,
    ].forEach((element) =>
      element.addEventListener("change", () => {
        state.transferPage = 1;
        loadTransfers();
      }),
    );

    elements.transferPageSize.addEventListener("change", () => {
      const value = elements.transferPageSize.value;
      if (value === "all") {
        if (state.transferLimit !== "all") {
          state.transferPreviousLimit = Number(state.transferLimit) || 20;
        }
        state.transferLimit = "all";
      } else {
        state.transferLimit = Number(value) || 20;
        state.transferPreviousLimit = state.transferLimit;
      }
      state.transferPage = 1;
      loadTransfers();
    });
    elements.transferViewAll.addEventListener("click", () => {
      if (state.transferLimit === "all" || state.transferPagination.viewAll) {
        state.transferLimit = state.transferPreviousLimit || 20;
        elements.transferPageSize.value = String(state.transferLimit);
      } else {
        state.transferPreviousLimit = Number(state.transferLimit) || 20;
        state.transferLimit = "all";
        elements.transferPageSize.value = "all";
      }
      state.transferPage = 1;
      loadTransfers();
    });
    elements.transferPrevious.addEventListener("click", () => {
      if (state.transferPagination.hasPreviousPage) {
        state.transferPage -= 1;
        loadTransfers();
      }
    });
    elements.transferNext.addEventListener("click", () => {
      if (state.transferPagination.hasNextPage) {
        state.transferPage += 1;
        loadTransfers();
      }
    });
    elements.resetTransferFilters.addEventListener("click", () => {
      elements.transferSearch.value = "";
      elements.transferDirection.value = "all";
      elements.transferStatus.value = "";
      elements.transferDateFrom.value = "";
      elements.transferDateTo.value = "";
      elements.transferPageSize.value = "20";
      state.transferLimit = 20;
      state.transferPreviousLimit = 20;
      state.transferPage = 1;
      if (state.locations.length === 1) {
        elements.transferLocation.value = String(state.locations[0]._id);
      } else {
        elements.transferLocation.value = "";
      }
      loadTransfers();
    });

    elements.ledgerSearch.addEventListener("input", () => {
      clearTimeout(state.ledgerTimer);
      state.ledgerTimer = setTimeout(() => {
        state.ledgerPage = 1;
        loadLedger();
      }, 220);
    });
    [
      elements.ledgerLocation,
      elements.ledgerType,
      elements.ledgerDateFrom,
      elements.ledgerDateTo,
    ].forEach((element) =>
      element.addEventListener("change", () => {
        state.ledgerPage = 1;
        loadLedger();
      }),
    );
    elements.ledgerPageSize.addEventListener("change", () => {
      const value = elements.ledgerPageSize.value;
      if (value === "all") {
        if (state.ledgerLimit !== "all") {
          state.ledgerPreviousLimit = Number(state.ledgerLimit) || 30;
        }
        state.ledgerLimit = "all";
      } else {
        state.ledgerLimit = Number(value) || 30;
        state.ledgerPreviousLimit = state.ledgerLimit;
      }
      state.ledgerPage = 1;
      loadLedger();
    });
    elements.ledgerViewAll.addEventListener("click", () => {
      if (state.ledgerLimit === "all" || state.ledgerPagination.viewAll) {
        state.ledgerLimit = state.ledgerPreviousLimit || 30;
        elements.ledgerPageSize.value = String(state.ledgerLimit);
      } else {
        state.ledgerPreviousLimit = Number(state.ledgerLimit) || 30;
        state.ledgerLimit = "all";
        elements.ledgerPageSize.value = "all";
      }
      state.ledgerPage = 1;
      loadLedger();
    });
    elements.ledgerPrevious.addEventListener("click", () => {
      if (state.ledgerPagination.hasPreviousPage) {
        state.ledgerPage -= 1;
        loadLedger();
      }
    });
    elements.ledgerNext.addEventListener("click", () => {
      if (state.ledgerPagination.hasNextPage) {
        state.ledgerPage += 1;
        loadLedger();
      }
    });
    elements.resetLedgerFilters.addEventListener("click", () => {
      elements.ledgerSearch.value = "";
      elements.ledgerType.value = "";
      elements.ledgerDateFrom.value = "";
      elements.ledgerDateTo.value = "";
      elements.ledgerPageSize.value = "30";
      state.ledgerLimit = 30;
      state.ledgerPreviousLimit = 30;
      state.ledgerPage = 1;
      if (state.locations.length === 1) {
        elements.ledgerLocation.value = String(state.locations[0]._id);
      } else {
        elements.ledgerLocation.value = "";
      }
      loadLedger();
    });

    elements.logout.addEventListener("click", async () => {
      try {
        await request(API.logout, { method: "POST" });
      } catch (_) {
        // Redirect even when already logged out.
      }
      window.location.assign("/");
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeTransferActionMenu();
        document.querySelectorAll(".inventory-modal:not([hidden])").forEach(closeModal);
      }
    });
  }

  async function initialise() {
    setupSidebar();
    setCurrentDate();
    bindEvents();

    try {
      await loadMeta();
      await loadTransfers();
    } catch (error) {
      showError(error.message);
    }
  }

  initialise();
})();
