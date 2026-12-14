(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    user: null,
    locations: [],
    categories: [],
    productUnits: [],
    invoices: [],
    page: 1,
    limit: 20,
    pagination: {},
    editingId: null,
    lines: new Map(),
    detail: null,
    searchTimer: null,
    searchController: null,
    supplierSearchTimer: null,
    supplierSearchController: null,
    selectedSupplier: null,
    supplierResults: [],
    supplierActiveIndex: -1,
    productResults: [],
    productActiveIndex: -1,
    dirty: false,
    saving: false,
    pendingInvoiceKey: null,
    autosaveTimer: null,
    lastAutosaveAt: null,
    previousLocationId: "",
    restoredDraft: false,
  };

  const elements = {
    filterForm: document.getElementById("purchase-filter-form"),
    search: document.getElementById("purchase-search"),
    locationFilter: document.getElementById("purchase-location-filter"),
    statusFilter: document.getElementById("purchase-status-filter"),
    dateFrom: document.getElementById("purchase-date-from"),
    dateTo: document.getElementById("purchase-date-to"),
    pageSize: document.getElementById("purchase-page-size"),
    body: document.getElementById("purchase-table-body"),
    resultLabel: document.getElementById("purchase-result-label"),
    paginationLabel: document.getElementById("purchase-pagination-label"),
    previous: document.getElementById("purchase-previous"),
    next: document.getElementById("purchase-next"),
    total: document.getElementById("purchase-total"),
    balance: document.getElementById("purchase-balance"),
    drafts: document.getElementById("purchase-drafts"),
    count: document.getElementById("purchase-count"),
    newButton: document.getElementById("new-purchase-button"),
    printList: document.getElementById("print-purchase-list"),
    form: document.getElementById("purchase-form"),
    formTitle: document.getElementById("purchase-form-title"),
    supplierId: document.getElementById("supplier-id"),
    supplierName: document.getElementById("supplier-name"),
    supplierPhone: document.getElementById("supplier-phone"),
    supplierEmail: document.getElementById("supplier-email"),
    supplierContactPerson: document.getElementById("supplier-contact-person"),
    supplierAddress: document.getElementById("supplier-address"),
    supplierInvoiceNumber: document.getElementById("supplier-invoice-number"),
    supplierResults: document.getElementById("supplier-results"),
    supplierStatus: document.getElementById("supplier-selection-status"),
    newSupplierButton: document.getElementById("new-supplier-button"),
    supplierForm: document.getElementById("supplier-form"),
    newSupplierName: document.getElementById("new-supplier-name"),
    newSupplierPhone: document.getElementById("new-supplier-phone"),
    newSupplierEmail: document.getElementById("new-supplier-email"),
    newSupplierContact: document.getElementById("new-supplier-contact"),
    newSupplierAddress: document.getElementById("new-supplier-address"),
    newSupplierTaxId: document.getElementById("new-supplier-tax-id"),
    newSupplierNotes: document.getElementById("new-supplier-notes"),
    saveSupplier: document.getElementById("save-supplier-button"),
    location: document.getElementById("purchase-location"),
    purchaseDate: document.getElementById("purchase-date"),
    dueDate: document.getElementById("purchase-due-date"),
    paymentTerm: document.getElementById("purchase-payment-term"),
    paymentDuration: document.getElementById("purchase-payment-duration"),
    paymentPeriod: document.getElementById("purchase-payment-period"),
    termHelp: document.getElementById("purchase-term-help"),
    liveStatus: document.getElementById("invoice-live-status"),
    paymentMethod: document.getElementById("purchase-payment-method"),
    amountPaid: document.getElementById("purchase-amount-paid"),
    paymentReference: document.getElementById("purchase-payment-reference"),
    discount: document.getElementById("purchase-discount"),
    tax: document.getElementById("purchase-tax"),
    notes: document.getElementById("purchase-notes"),
    productSearch: document.getElementById("purchase-product-search"),
    productResults: document.getElementById("purchase-product-results"),
    newProductButton: document.getElementById("new-invoice-product-button"),
    quickProductForm: document.getElementById("invoice-product-form"),
    quickProductLocationName: document.getElementById("quick-product-location-name"),
    quickProductName: document.getElementById("quick-product-name"),
    quickProductSku: document.getElementById("quick-product-sku"),
    quickProductBarcode: document.getElementById("quick-product-barcode"),
    quickProductCategory: document.getElementById("quick-product-category"),
    quickProductCategories: document.getElementById("quick-product-categories"),
    quickProductBrand: document.getElementById("quick-product-brand"),
    quickProductUnit: document.getElementById("quick-product-unit"),
    quickProductCost: document.getElementById("quick-product-cost"),
    quickProductSelling: document.getElementById("quick-product-selling"),
    quickProductReorder: document.getElementById("quick-product-reorder"),
    quickProductDescription: document.getElementById("quick-product-description"),
    saveQuickProduct: document.getElementById("save-quick-product-button"),
    linesBody: document.getElementById("purchase-lines-body"),
    lineCount: document.getElementById("purchase-line-count"),
    unitCount: document.getElementById("purchase-unit-count"),
    paidTotal: document.getElementById("purchase-paid-total"),
    balanceTotal: document.getElementById("purchase-balance-total"),
    paymentState: document.getElementById("purchase-payment-state"),
    markPaid: document.getElementById("mark-invoice-paid"),
    productSearchStatus: document.getElementById("product-search-status"),
    formStatus: document.getElementById("invoice-form-status"),
    completionFill: document.getElementById("invoice-completion-fill"),
    completionLabel: document.getElementById("invoice-completion-label"),
    autosaveStatus: document.getElementById("invoice-autosave-status"),
    draftBanner: document.getElementById("invoice-draft-banner"),
    draftTime: document.getElementById("invoice-draft-time"),
    restoreDraft: document.getElementById("restore-invoice-draft"),
    discardDraft: document.getElementById("discard-invoice-draft"),
    clearFormButton: document.getElementById("clear-purchase-form"),
    footerMessage: document.getElementById("invoice-footer-message"),
    unsavedDot: document.getElementById("invoice-unsaved-dot"),
    supplierSectionState: document.getElementById("supplier-section-state"),
    deliverySectionState: document.getElementById("delivery-section-state"),
    productsSectionState: document.getElementById("products-section-state"),
    checkSupplier: document.getElementById("invoice-check-supplier"),
    checkLocation: document.getElementById("invoice-check-location"),
    checkDate: document.getElementById("invoice-check-date"),
    checkItems: document.getElementById("invoice-check-items"),
    checkPayment: document.getElementById("invoice-check-payment"),
    submitOverlay: document.getElementById("invoice-submit-overlay"),
    submitTitle: document.getElementById("invoice-submit-title"),
    submitMessage: document.getElementById("invoice-submit-message"),
    submitProgress: document.getElementById("invoice-submit-progress"),
    submitPercent: document.getElementById("invoice-submit-percent"),
    subtotal: document.getElementById("purchase-subtotal"),
    discountTotal: document.getElementById("purchase-discount-total"),
    taxTotal: document.getElementById("purchase-tax-total"),
    grandTotal: document.getElementById("purchase-grand-total"),
    savePost: document.getElementById("save-post-purchase"),
    detailTitle: document.getElementById("purchase-detail-title"),
    detailBody: document.getElementById("purchase-detail-body"),
    printDetail: document.getElementById("print-purchase-detail"),
    locationLabel: document.getElementById("page-location-label"),
  };

  function options(locations, includeAll = false) {
    return [
      ...(includeAll ? ['<option value="">All locations</option>'] : []),
      ...locations.map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await A.request("/purchases/meta");
    state.user = data.user;
    document.getElementById("supplier-forecast").hidden = !["director","manager"].includes(String(state.user?.role||"").toLowerCase());
    state.locations = data.locations || [];
    state.categories = data.categories || [];
    state.productUnits = data.productUnits || ["piece"];
    A.initialiseShell(state.user);
    elements.locationFilter.innerHTML = options(state.locations, true);
    elements.location.innerHTML = options(state.locations, false);
    elements.quickProductCategories.innerHTML = state.categories
      .map((category) => `<option value="${A.escapeHtml(category)}"></option>`)
      .join("");
    elements.quickProductUnit.innerHTML = state.productUnits
      .map((unit) => `<option value="${A.escapeHtml(unit)}">${A.escapeHtml(unit)}</option>`)
      .join("");
    if (state.locations.length === 1) {
      elements.locationFilter.value = String(state.locations[0]._id);
      elements.location.value = String(state.locations[0]._id);
      elements.locationLabel.textContent = state.locations[0].name;
    }
  }

  function buildListQuery() {
    return A.queryString({
      compact: "1",
      page: state.page,
      limit: state.limit,
      q: elements.search.value.trim(),
      locationId: elements.locationFilter.value,
      status: elements.statusFilter.value,
      dateFrom: elements.dateFrom.value,
      dateTo: elements.dateTo.value,
    });
  }

  let listRequest = 0;
  let listController = null;
  let listBusy = false;
  async function loadInvoices(quiet = false) {
    if(quiet&&listBusy)return;
    const request = ++listRequest;
    listController?.abort();
    const controller=new AbortController();
    listController=controller;
    listBusy=true;
    if (!quiet) elements.body.innerHTML =
      '<tr><td colspan="11" class="accounting-loading">Loading purchase invoices…</td></tr>';

    try {
      const data = await A.request(`/purchases?${buildListQuery()}`,{signal:controller.signal});
      if(request !== listRequest) return;
      state.invoices = data.invoices || [];
      state.pagination = data.pagination || {};
      renderSummary(data.summary || {});
      renderInvoices();
      renderPagination();
      elements.liveStatus.textContent = `Sales tracking · Updated ${new Date().toLocaleTimeString("en-NG", {timeZone:"Africa/Lagos"})}`;
    } catch (error) {
      if(request !== listRequest) return;
      elements.liveStatus.textContent = "Sales tracking unavailable — refresh to retry.";
      if(quiet) return;
      elements.body.innerHTML = `<tr><td colspan="11" class="accounting-empty">${A.escapeHtml(
        error.message,
      )}</td></tr>`;
      A.showToast(error.message, "error");
    } finally {
      if(request===listRequest){listBusy=false;listController=null;}
    }
  }

  function renderSummary(summary) {
    elements.total.textContent = A.money(summary.postedPurchases);
    elements.balance.textContent = A.money(summary.unpaidBalance);
    elements.drafts.textContent = A.number(summary.draftCount);
    elements.count.textContent = A.number(summary.totalInvoices);
  }

  const termLabels = {sales70:"70% Payment Plan",delivery:"Payment on Delivery",timeline:"Agreed Timeline",sor90:"SOR — 90%",legacy:"Legacy — review required"};
  const eligibilityLabels = {awaiting_delivery:"Awaiting delivery",not_due:"Not yet due",due:"Due for payment",overdue:"Overdue",paid:"Paid",legacy_review:"Legacy — review required",tracking_review:"Tracking review required",voided:"Voided"};
  function termLabel(invoice) { return invoice.paymentTerm === "timeline" ? `Agreed: ${invoice.paymentDuration} ${invoice.paymentPeriod}` : (termLabels[invoice.paymentTerm] || termLabels.legacy); }
  function progressHtml(invoice) {
    const m=invoice.monitoring||{};
    const pct=m.sales_percent==null?null:Math.max(0,Math.min(100,Number(m.sales_percent)));
    const cls=m.eligibility==="due"||m.eligibility==="paid"?"paid":m.eligibility==="overdue"?"unpaid":"draft";
    return `<small>${A.escapeHtml(termLabel(invoice))}</small><span class="accounting-badge ${cls}">${A.escapeHtml(eligibilityLabels[m.eligibility]||"Unavailable")}</span>${pct===null?'<small>Sales progress not verified</small>':`<div class="invoice-sale-progress"><progress max="100" value="${pct}"></progress><small>${(Math.floor(pct*100)/100).toFixed(2)}% sold</small></div>`}${m.due_date&&invoice.paymentTerm!=="legacy"?`<small>Due: ${A.date(m.due_date)}</small>`:""}`;
  }
  function renderInvoices() {
    if (!state.invoices.length) {
      elements.body.innerHTML =
        '<tr><td colspan="11" class="accounting-empty">No purchase invoices match the selected filters.</td></tr>';
      elements.resultLabel.textContent = "No purchase invoices found.";
      return;
    }

    elements.body.innerHTML = state.invoices
      .map((invoice) => {
        const balance = Math.max(
          Number(invoice.totalAmount || 0) - Number(invoice.amountPaid || 0),
          0,
        );
        return `
          <tr>
            <td><button class="accounting-action-button" type="button" data-action-menu="${invoice._id}">Actions ▾</button></td>
            <td><strong>${A.escapeHtml(invoice.invoiceNumber)}</strong><small>${A.escapeHtml(invoice.supplierInvoiceNumber || "No supplier reference")}</small></td>
            <td>${A.date(invoice.purchaseDate)}</td>
            <td><strong>${A.escapeHtml(invoice.supplierName)}</strong><small>${A.escapeHtml(invoice.supplierPhone || "")}</small></td>
            <td>${A.escapeHtml(invoice.location?.name || "—")}</td>
            <td><span class="accounting-badge ${A.escapeHtml(invoice.status)}">${A.escapeHtml(invoice.status)}</span></td>
            <td><span class="accounting-badge ${A.escapeHtml(invoice.paymentStatus)}">${A.escapeHtml(invoice.paymentStatus)}</span><small>${A.escapeHtml(String(invoice.paymentMethod || "").replaceAll("_", " "))}</small>${progressHtml(invoice)}</td>
            <td class="numeric">${A.number(invoice.itemCount ?? invoice.items?.length ?? 0)}</td>
            <td class="numeric"><strong>${A.money(invoice.totalAmount)}</strong></td>
            <td class="numeric">${A.money(invoice.amountPaid)}</td>
            <td class="numeric">${A.money(balance)}</td>
          </tr>`;
      })
      .join("");

    elements.resultLabel.textContent = state.pagination.viewAll
      ? `Viewing all ${A.number(state.pagination.totalRecords)} invoices`
      : `Showing page ${A.number(state.pagination.page)} of ${A.number(
          state.pagination.totalPages,
        )}`;
  }

  function renderPagination() {
    elements.paginationLabel.textContent = state.pagination.viewAll
      ? `Viewing all ${A.number(state.pagination.totalRecords)} records`
      : `Page ${A.number(state.pagination.page || 1)} of ${A.number(
          state.pagination.totalPages || 1,
        )}`;
    elements.previous.disabled = !state.pagination.hasPreviousPage;
    elements.next.disabled = !state.pagination.hasNextPage;
    elements.previous.hidden = Boolean(state.pagination.viewAll);
    elements.next.hidden = Boolean(state.pagination.viewAll);
  }


  const LOCAL_DRAFT_KEY = "sambethel.purchaseInvoiceDraft.v2";
  const AUTOSAVE_DELAY_MS = 650;

  function modalIsOpen() {
    return !document.getElementById("purchase-form-modal")?.hidden;
  }

  function normalNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function datePlusDays(value, days) {
    const date = value ? new Date(`${value}T12:00:00`) : new Date();
    if (Number.isNaN(date.getTime())) return "";
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function setCheck(element, valid) {
    if (!element) return;
    element.classList.toggle("is-valid", Boolean(valid));
    element.classList.toggle("is-invalid", !valid);
  }

  function validationState() {
    const totals = calculateTotals();
    const supplier = Boolean(elements.supplierName.value.trim());
    const location = Boolean(elements.location.value);
    const purchaseDate = elements.purchaseDate.value;
    const dueDate = elements.dueDate.value;
    const term=elements.paymentTerm.value;
    const duration=Number(elements.paymentDuration.value);
    const dates = Boolean(purchaseDate) && Boolean(term) && (term!=="legacy" || !dueDate || dueDate>=purchaseDate) && (term!=="timeline" || (Number.isInteger(duration)&&duration>=1&&duration<=3650));
    const lines = [...state.lines.values()];
    const items = lines.length > 0 && lines.every((line) =>
      normalNumber(line.quantity) > 0 && normalNumber(line.unitCost) >= 0 &&
      normalNumber(line.lineDiscount) >= 0 &&
      normalNumber(line.lineDiscount) <= normalNumber(line.quantity) * normalNumber(line.unitCost)
    );
    const amountPaid = Math.max(normalNumber(elements.amountPaid.value), 0);
    const payment = amountPaid <= totals.total + 0.005 && (term === "legacy" || amountPaid === 0);
    return { supplier, location, dates, items, payment, totals, amountPaid };
  }

  function updateDynamicSummary() {
    const check = validationState();
    const totalUnits = [...state.lines.values()].reduce((sum, line) => sum + normalNumber(line.quantity), 0);
    const balance = Math.max(check.totals.total - check.amountPaid, 0);
    const validCount = [check.supplier, check.location, check.dates, check.items, check.payment].filter(Boolean).length;
    const completion = Math.round((validCount / 5) * 100);

    elements.lineCount.textContent = `${state.lines.size} product${state.lines.size === 1 ? "" : "s"}`;
    elements.unitCount.textContent = `${A.number(totalUnits)} total unit${totalUnits === 1 ? "" : "s"}`;
    elements.paidTotal.textContent = A.money(check.amountPaid);
    elements.balanceTotal.textContent = A.money(balance);
    elements.completionFill.style.width = `${completion}%`;
    elements.completionLabel.textContent = `${completion}% complete`;

    let paymentLabel = "Unpaid";
    let paymentClass = "unpaid";
    if (check.totals.total > 0 && balance <= 0.005) {
      paymentLabel = "Paid";
      paymentClass = "paid";
    } else if (check.amountPaid > 0) {
      paymentLabel = "Part-paid";
      paymentClass = "part-paid";
    }
    elements.paymentState.textContent = paymentLabel;
    elements.paymentState.className = `invoice-payment-chip ${paymentClass}`;

    setCheck(elements.checkSupplier, check.supplier);
    setCheck(elements.checkLocation, check.location);
    setCheck(elements.checkDate, check.dates);
    setCheck(elements.checkItems, check.items);
    setCheck(elements.checkPayment, check.payment);

    elements.supplierSectionState.textContent = check.supplier ? "Complete" : "Required";
    elements.supplierSectionState.classList.toggle("complete", check.supplier);
    elements.deliverySectionState.textContent = check.location && check.dates ? "Complete" : "Required";
    elements.deliverySectionState.classList.toggle("complete", check.location && check.dates);
    elements.productsSectionState.textContent = state.lines.size ? `${state.lines.size} added` : "No items";
    elements.productsSectionState.classList.toggle("complete", check.items);

    const canSave = check.supplier && check.location && check.dates && check.items && check.payment;
    const draftButton = elements.form.querySelector('button[type="submit"]');
    if (!state.saving) {
      draftButton.disabled = !canSave;
      elements.savePost.disabled = !canSave;
    }
    elements.markPaid.disabled = elements.paymentTerm.value!=="legacy" || check.totals.total <= 0 || balance <= 0.005;
  }

  function setDirty(value = true) {
    state.dirty = Boolean(value);
    elements.unsavedDot.classList.toggle("active", state.dirty);
    elements.footerMessage.textContent = state.dirty ? "Unsaved changes" : "No unsaved changes";
    if (state.dirty) scheduleAutosave();
  }

  function draftPayload() {
    return {
      version: 2,
      savedAt: new Date().toISOString(),
      fields: {
        supplierId: elements.supplierId.value,
        supplierName: elements.supplierName.value,
        supplierPhone: elements.supplierPhone.value,
        supplierEmail: elements.supplierEmail.value,
        supplierContactPerson: elements.supplierContactPerson.value,
        supplierAddress: elements.supplierAddress.value,
        supplierInvoiceNumber: elements.supplierInvoiceNumber.value,
        location: elements.location.value,
        purchaseDate: elements.purchaseDate.value,
        dueDate: elements.dueDate.value,
        paymentTerm: elements.paymentTerm.value, paymentDuration: elements.paymentDuration.value, paymentPeriod: elements.paymentPeriod.value,
        paymentMethod: elements.paymentMethod.value,
        amountPaid: elements.amountPaid.value,
        paymentReference: elements.paymentReference.value,
        discount: elements.discount.value,
        tax: elements.tax.value,
        notes: elements.notes.value,
      },
      supplier: state.selectedSupplier,
      lines: [...state.lines.values()],
    };
  }

  function scheduleAutosave() {
    if (state.editingId || state.saving || !modalIsOpen()) return;
    clearTimeout(state.autosaveTimer);
    elements.autosaveStatus.textContent = "Saving locally…";
    state.autosaveTimer = setTimeout(() => {
      try {
        const draft = draftPayload();
        localStorage.setItem(LOCAL_DRAFT_KEY, JSON.stringify(draft));
        state.lastAutosaveAt = new Date();
        elements.autosaveStatus.textContent = `Saved locally at ${state.lastAutosaveAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      } catch (_) {
        elements.autosaveStatus.textContent = "Local autosave unavailable";
      }
    }, AUTOSAVE_DELAY_MS);
  }

  function readLocalDraft() {
    try {
      const raw = localStorage.getItem(LOCAL_DRAFT_KEY);
      if (!raw) return null;
      const draft = JSON.parse(raw);
      const savedAt = new Date(draft.savedAt);
      if (!draft || draft.version !== 2 || Number.isNaN(savedAt.getTime())) return null;
      if (Date.now() - savedAt.getTime() > 7 * 24 * 60 * 60 * 1000) {
        localStorage.removeItem(LOCAL_DRAFT_KEY);
        return null;
      }
      return draft;
    } catch (_) {
      return null;
    }
  }

  function clearLocalDraft() {
    clearTimeout(state.autosaveTimer);
    localStorage.removeItem(LOCAL_DRAFT_KEY);
    state.lastAutosaveAt = null;
    elements.autosaveStatus.textContent = "Not saved locally";
    elements.draftBanner.hidden = true;
  }

  function showDraftBanner() {
    const draft = readLocalDraft();
    if (!draft || state.editingId) {
      elements.draftBanner.hidden = true;
      return;
    }
    const savedAt = new Date(draft.savedAt);
    elements.draftTime.textContent = `Saved ${savedAt.toLocaleString()}. Restore it or discard it.`;
    elements.draftBanner.hidden = false;
  }

  function restoreLocalDraft() {
    const draft = readLocalDraft();
    if (!draft) {
      elements.draftBanner.hidden = true;
      return;
    }
    const fields = draft.fields || {};
    Object.entries({
      supplierId: elements.supplierId,
      supplierName: elements.supplierName,
      supplierPhone: elements.supplierPhone,
      supplierEmail: elements.supplierEmail,
      supplierContactPerson: elements.supplierContactPerson,
      supplierAddress: elements.supplierAddress,
      supplierInvoiceNumber: elements.supplierInvoiceNumber,
      location: elements.location,
      purchaseDate: elements.purchaseDate,
      dueDate: elements.dueDate,
      paymentTerm: elements.paymentTerm, paymentDuration: elements.paymentDuration, paymentPeriod: elements.paymentPeriod,
      paymentMethod: elements.paymentMethod,
      amountPaid: elements.amountPaid,
      paymentReference: elements.paymentReference,
      discount: elements.discount,
      tax: elements.tax,
      notes: elements.notes,
    }).forEach(([key, element]) => {
      if (element && fields[key] != null) element.value = fields[key];
    });
    state.selectedSupplier = draft.supplier || null;
    state.lines.clear();
    (draft.lines || []).forEach((line) => {
      if (line?.productId) state.lines.set(String(line.productId), { ...line });
    });
    state.previousLocationId = elements.location.value;
    elements.supplierStatus.textContent = state.selectedSupplier
      ? `Selected ${state.selectedSupplier.supplierCode || "saved supplier"}`
      : "Restored manually entered supplier details.";
    elements.supplierStatus.classList.toggle("selected", Boolean(state.selectedSupplier));
    elements.draftBanner.hidden = true;
    state.restoredDraft = true;
    if(elements.paymentTerm.value==="legacy" && !state.editingId) elements.paymentTerm.value="";
    applyPaymentTerm();
    renderLines();
    updateDateRules();
    setDirty(true);
    A.showToast("Local purchase invoice draft restored.");
  }

  function updateDateRules() {
    elements.dueDate.min = elements.purchaseDate.value || "";
    if (elements.dueDate.value && elements.purchaseDate.value && elements.dueDate.value < elements.purchaseDate.value) {
      elements.dueDate.value = elements.purchaseDate.value;
    }
  }

  function applyPaymentTerm() {
    const term=elements.paymentTerm.value;
    const legacy=term==="legacy";
    document.getElementById("purchase-duration-field").hidden=term!=="timeline";
    document.getElementById("purchase-period-field").hidden=term!=="timeline";
    elements.dueDate.closest("label").hidden=!legacy;
    elements.amountPaid.closest("label").hidden=!legacy;
    elements.paymentReference.closest("label").hidden=!legacy;
    elements.markPaid.hidden=!legacy;
    if(!legacy){elements.dueDate.value="";elements.amountPaid.value="0";elements.paymentReference.value="";}
    elements.termHelp.textContent={sales70:"Full outstanding balance becomes due at 70% net units sold.",sor90:"Full outstanding balance becomes due at 90% net units sold.",delivery:"Payment is due once delivery is confirmed by posting the invoice.",timeline:"The payment deadline is calculated from posting (delivery confirmation).",legacy:"Historical draft: existing terms require manual review."}[term]||"Select the supplier's agreed payment term.";
  }
  function applyPaymentMethodDefaults(force = false) {
    if(elements.paymentTerm.value!=="legacy"){applyPaymentTerm();return;}
    const method = elements.paymentMethod.value;
    const purchaseDate = elements.purchaseDate.value || A.todayInputValue();
    if (method === "credit") {
      if (force || !elements.dueDate.value) elements.dueDate.value = datePlusDays(purchaseDate, 30);
    } else if (force || !elements.dueDate.value) {
      elements.dueDate.value = purchaseDate;
    }
    updateDateRules();
  }

  function setSearchActive(container, index, selector) {
    const items = [...container.querySelectorAll(selector)];
    items.forEach((item, itemIndex) => item.classList.toggle("is-active", itemIndex === index));
    items[index]?.scrollIntoView({ block: "nearest" });
  }

  function showSubmitProgress(percent, title, message) {
    elements.submitOverlay.hidden = false;
    elements.submitProgress.style.width = `${percent}%`;
    elements.submitPercent.textContent = `${percent}%`;
    elements.submitTitle.textContent = title;
    elements.submitMessage.textContent = message;
  }

  function hideSubmitProgress() {
    elements.submitOverlay.hidden = true;
    elements.submitProgress.style.width = "0%";
  }

  function cancelProductSearch() {
    clearTimeout(state.searchTimer);
    state.searchController?.abort();
    state.searchController = null;
    state.productResults = [];
    state.productActiveIndex = -1;
  }

  function clearForm(options = {}) {
    cancelProductSearch();
    const preserveLocalDraft = options.preserveLocalDraft !== false;
    state.editingId = null;
    state.lines.clear();
    state.selectedSupplier = null;
    state.productResults = [];
    state.supplierResults = [];
    state.productActiveIndex = -1;
    state.supplierActiveIndex = -1;
    state.restoredDraft = false;
    elements.form.reset();
    elements.formTitle.textContent = "New purchase invoice";
    elements.formStatus.textContent = "New draft";
    elements.formStatus.className = "invoice-status-chip draft";
    elements.supplierId.value = "";
    elements.supplierResults.hidden = true;
    elements.supplierResults.innerHTML = "";
    elements.supplierStatus.textContent = "Select a saved supplier to fill contact details automatically.";
    elements.supplierStatus.classList.remove("selected");
    elements.productSearch.value = "";
    elements.productResults.hidden = true;
    elements.productResults.innerHTML = "";
    elements.productSearchStatus.textContent = "Ready";
    elements.purchaseDate.value = A.todayInputValue();
    elements.discount.value = "0";
    elements.tax.value = "0";
    elements.amountPaid.value = "0";
    elements.paymentMethod.value = "credit";
    elements.paymentTerm.value=""; elements.paymentDuration.value="30"; elements.paymentPeriod.value="days";
    applyPaymentTerm();
    if (state.locations.length === 1) elements.location.value = String(state.locations[0]._id);
    state.previousLocationId = elements.location.value;
    applyPaymentMethodDefaults(true);
    renderLines();
    setDirty(false);
    if (!preserveLocalDraft) clearLocalDraft();
    else elements.autosaveStatus.textContent = "Not saved locally";
  }

  function openCreateForm() {
    clearForm({ preserveLocalDraft: true });
    A.openModal("purchase-form-modal");
    showDraftBanner();
    setTimeout(() => elements.supplierName.focus(), 80);
  }

  async function openEditForm(id) {
    try {
      const data = await A.request(`/purchases/${id}`);
      const invoice = data.invoice;
      if (invoice.status !== "draft") {
        throw new Error("Only draft invoices can be edited.");
      }

      clearForm();
      state.editingId = invoice._id;
      elements.formTitle.textContent = `Edit ${invoice.invoiceNumber}`;
      const savedSupplier = invoice.supplier && typeof invoice.supplier === "object"
        ? invoice.supplier
        : null;
      state.selectedSupplier = savedSupplier;
      elements.supplierId.value = String(savedSupplier?._id || invoice.supplier || "");
      elements.supplierName.value = invoice.supplierName || savedSupplier?.name || "";
      elements.supplierPhone.value = invoice.supplierPhone || savedSupplier?.phone || "";
      elements.supplierEmail.value = invoice.supplierEmail || savedSupplier?.email || "";
      elements.supplierContactPerson.value =
        invoice.supplierContactPerson || savedSupplier?.contactPerson || "";
      elements.supplierAddress.value = invoice.supplierAddress || savedSupplier?.address || "";
      elements.supplierStatus.textContent = savedSupplier
        ? `Selected ${savedSupplier.supplierCode || "saved supplier"}`
        : "This invoice uses manually entered supplier details.";
      elements.supplierStatus.classList.toggle("selected", Boolean(savedSupplier));
      elements.supplierInvoiceNumber.value =
        invoice.supplierInvoiceNumber || "";
      elements.location.value = String(invoice.location?._id || invoice.location);
      elements.purchaseDate.value = A.dateInputValue(invoice.purchaseDate);
      elements.dueDate.value = A.dateInputValue(invoice.dueDate);
      elements.paymentMethod.value = invoice.paymentMethod || "credit";
      elements.paymentTerm.value=invoice.paymentTerm||"legacy"; elements.paymentDuration.value=invoice.paymentDuration||30; elements.paymentPeriod.value=invoice.paymentPeriod||"days";
      elements.amountPaid.value = Number(invoice.amountPaid) || 0;
      elements.paymentReference.value = invoice.paymentReference || "";
      elements.discount.value = Number(invoice.discountAmount) || 0;
      elements.tax.value = Number(invoice.taxAmount) || 0;
      elements.notes.value = invoice.notes || "";
      applyPaymentTerm();

      (invoice.items || []).forEach((item) => {
        const product = item.product || {};
        state.lines.set(String(product._id || item.product), {
          productId: String(product._id || item.product),
          name: item.productName || product.name,
          sku: item.sku || product.sku,
          category: item.category || product.category || "",
          unit: item.unit || product.unit || "piece",
          quantityInStock: 0,
          quantity: Number(item.quantity) || 1,
          unitCost: Number(item.unitCost) || 0,
          lineDiscount: Number(item.lineDiscount) || 0,
        });
      });

      state.previousLocationId = elements.location.value;
      elements.formStatus.textContent = "Editing draft";
      elements.formStatus.className = "invoice-status-chip editing";
      updateDateRules();
      renderLines();
      setDirty(false);
      elements.draftBanner.hidden = true;
      A.openModal("purchase-form-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function selectSupplier(supplier) {
    state.selectedSupplier = supplier;
    elements.supplierId.value = String(supplier._id || "");
    elements.supplierName.value = supplier.name || "";
    elements.supplierPhone.value = supplier.phone || "";
    elements.supplierEmail.value = supplier.email || "";
    elements.supplierContactPerson.value = supplier.contactPerson || "";
    elements.supplierAddress.value = supplier.address || "";
    elements.supplierResults.hidden = true;
    elements.supplierStatus.textContent = `Selected ${supplier.supplierCode || "saved supplier"}`;
    elements.supplierStatus.classList.add("selected");
    state.supplierActiveIndex = -1;
    setDirty(true);
    updateDynamicSummary();
    elements.supplierInvoiceNumber.focus();
  }

  function clearSelectedSupplier(clearContactDetails = false) {
    state.selectedSupplier = null;
    elements.supplierId.value = "";
    elements.supplierStatus.textContent =
      "No saved supplier selected. Search again or save a new supplier.";
    elements.supplierStatus.classList.remove("selected");
    if (clearContactDetails) {
      elements.supplierPhone.value = "";
      elements.supplierEmail.value = "";
      elements.supplierContactPerson.value = "";
      elements.supplierAddress.value = "";
    }
  }

  async function searchSuppliers() {
    const query = elements.supplierName.value.trim();
    state.supplierSearchController?.abort();
    state.supplierSearchController = new AbortController();
    elements.supplierResults.innerHTML = '<div class="invoice-search-loading"><span></span>Searching suppliers…</div>';
    elements.supplierResults.hidden = false;

    try {
      const data = await A.request(
        `/purchases/suppliers/search?${A.queryString({ q: query, limit: 20 })}`,
        { signal: state.supplierSearchController.signal },
      );
      const suppliers = data.suppliers || [];
      state.supplierResults = suppliers;
      state.supplierActiveIndex = suppliers.length ? 0 : -1;
      elements.supplierResults.innerHTML = suppliers.length
        ? suppliers.map((supplier, index) => `
            <button class="supplier-search-result${index === 0 ? " is-active" : ""}" type="button" role="option" data-supplier-result="${A.escapeHtml(supplier._id)}">
              <span><strong>${A.escapeHtml(supplier.name)}</strong><small>${A.escapeHtml(supplier.supplierCode || "")} ${supplier.contactPerson ? `· ${A.escapeHtml(supplier.contactPerson)}` : ""}</small></span>
              <span><strong>${A.escapeHtml(supplier.phone || "No phone")}</strong><small>${A.escapeHtml(supplier.email || supplier.address || "No additional details")}</small></span>
            </button>`).join("")
        : '<div class="accounting-empty">No saved supplier found. Use “Save new supplier”.</div>';
      elements.supplierResults.hidden = false;
      elements.supplierResults.querySelectorAll("[data-supplier-result]").forEach((button) => {
        button.addEventListener("click", () => {
          const supplier = suppliers.find((item) => String(item._id) === button.dataset.supplierResult);
          if (supplier) selectSupplier(supplier);
        });
      });
    } catch (error) {
      if (error.name !== "AbortError") {
        state.supplierResults = [];
        elements.supplierResults.innerHTML = `<div class="accounting-empty">${A.escapeHtml(error.message)}</div>`;
        elements.supplierResults.hidden = false;
      }
    }
  }

  function openSupplierForm() {
    elements.supplierForm.reset();
    elements.newSupplierName.value = elements.supplierName.value.trim();
    A.openModal("supplier-form-modal");
    setTimeout(() => elements.newSupplierName.focus(), 50);
  }

  async function saveSupplier(event) {
    event.preventDefault();
    elements.saveSupplier.disabled = true;
    try {
      const data = await A.request("/purchases/suppliers", {
        method: "POST",
        body: JSON.stringify({
          name: elements.newSupplierName.value.trim(),
          phone: elements.newSupplierPhone.value.trim(),
          email: elements.newSupplierEmail.value.trim(),
          contactPerson: elements.newSupplierContact.value.trim(),
          address: elements.newSupplierAddress.value.trim(),
          taxId: elements.newSupplierTaxId.value.trim(),
          notes: elements.newSupplierNotes.value.trim(),
        }),
      });
      selectSupplier(data.supplier);
      A.closeModal("supplier-form-modal");
      A.showToast("Supplier saved and selected.");
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      elements.saveSupplier.disabled = false;
    }
  }

  function selectedLocation() {
    return state.locations.find(
      (location) => String(location._id) === String(elements.location.value),
    );
  }

  function openQuickProductForm() {
    const location = selectedLocation();
    if (!location) {
      A.showToast("Select a receiving location before adding a product.", "error");
      elements.location.focus();
      return;
    }

    elements.quickProductForm.reset();
    elements.quickProductLocationName.textContent = `${location.name}${location.code ? ` (${location.code})` : ""}`;
    elements.quickProductUnit.value = state.productUnits.includes("piece")
      ? "piece"
      : state.productUnits[0] || "piece";
    elements.quickProductReorder.value = "5";
    A.openModal("invoice-product-form-modal");
    setTimeout(() => elements.quickProductName.focus(), 50);
  }

  async function saveQuickProduct(event) {
    event.preventDefault();
    const costPrice = Number(elements.quickProductCost.value);
    const sellingPrice = Number(elements.quickProductSelling.value);
    if (sellingPrice < costPrice) {
      A.showToast("Selling price cannot be lower than cost price.", "error");
      return;
    }

    elements.saveQuickProduct.disabled = true;
    try {
      const data = await A.request("/purchases/products/quick-create", {
        method: "POST",
        body: JSON.stringify({
          locationId: elements.location.value,
          name: elements.quickProductName.value.trim(),
          sku: elements.quickProductSku.value.trim(),
          barcode: elements.quickProductBarcode.value.trim(),
          category: elements.quickProductCategory.value.trim(),
          brand: elements.quickProductBrand.value.trim(),
          unit: elements.quickProductUnit.value,
          costPrice,
          sellingPrice,
          reorderLevel: Number(elements.quickProductReorder.value) || 0,
          description: elements.quickProductDescription.value.trim(),
        }),
      });
      addProduct(data.product);
      A.closeModal("invoice-product-form-modal");
      A.showToast("Product created for this location and added to the invoice.");
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      elements.saveQuickProduct.disabled = false;
    }
  }

  function calculateTotals() {
    let subtotal = 0;
    state.lines.forEach((line) => {
      subtotal += Math.max(
        normalNumber(line.quantity) * normalNumber(line.unitCost) - normalNumber(line.lineDiscount),
        0,
      );
    });
    const discount = Math.min(Math.max(normalNumber(elements.discount.value), 0), subtotal);
    const tax = Math.max(normalNumber(elements.tax.value), 0);
    return { subtotal, discount, tax, total: Math.max(subtotal - discount + tax, 0) };
  }

  function updateTotalsOnly() {
    const totals = calculateTotals();
    elements.subtotal.textContent = A.money(totals.subtotal);
    elements.discountTotal.textContent = A.money(totals.discount);
    elements.taxTotal.textContent = A.money(totals.tax);
    elements.grandTotal.textContent = A.money(totals.total);
    updateDynamicSummary();
  }

  function renderLines(highlightId = "") {
    if (!state.lines.size) {
      elements.linesBody.innerHTML = '<tr><td colspan="9" class="accounting-empty invoice-empty-lines"><strong>No products added yet.</strong><span>Use the search above or press F2 to begin.</span></td></tr>';
    } else {
      elements.linesBody.innerHTML = [...state.lines.values()].map((line, index) => {
        const total = Math.max(normalNumber(line.quantity) * normalNumber(line.unitCost) - normalNumber(line.lineDiscount), 0);
        return `
          <tr data-line="${A.escapeHtml(line.productId)}" class="${String(line.productId) === String(highlightId) ? "invoice-line-highlight" : ""}">
            <td class="invoice-line-number">${index + 1}</td>
            <td><strong>${A.escapeHtml(line.name)}</strong><small>${A.escapeHtml(line.category || "")} · ${A.escapeHtml(line.unit || "piece")}</small></td>
            <td>${A.escapeHtml(line.sku)}</td>
            <td class="numeric"><span class="invoice-stock-value">${A.number(line.quantityInStock || 0)}</span></td>
            <td class="numeric"><input data-line-field="quantity" aria-label="Quantity for ${A.escapeHtml(line.name)}" type="number" min="1" step="1" value="${normalNumber(line.quantity) || 1}" /></td>
            <td class="numeric"><input data-line-field="unitCost" aria-label="Unit cost for ${A.escapeHtml(line.name)}" type="number" min="0" step="0.01" value="${normalNumber(line.unitCost)}" /></td>
            <td class="numeric"><input data-line-field="lineDiscount" aria-label="Line discount for ${A.escapeHtml(line.name)}" type="number" min="0" step="0.01" value="${normalNumber(line.lineDiscount)}" /></td>
            <td class="numeric"><strong data-line-total>${A.money(total)}</strong></td>
            <td><button class="accounting-button danger compact" type="button" data-remove-line="${A.escapeHtml(line.productId)}" aria-label="Remove ${A.escapeHtml(line.name)}">Remove</button></td>
          </tr>`;
      }).join("");
    }
    updateTotalsOnly();
    if (highlightId) setTimeout(() => elements.linesBody.querySelector(`[data-line="${CSS.escape(String(highlightId))}"]`)?.classList.remove("invoice-line-highlight"), 1200);
  }

  function addProduct(product) {
    const id = String(product.productId || product._id);
    if (!id) return;
    if (state.lines.has(id)) {
      const existing = state.lines.get(id);
      existing.quantity = Math.max(normalNumber(existing.quantity), 0) + 1;
      if (!normalNumber(existing.unitCost)) {
        existing.unitCost = normalNumber(product.lastPurchasePrice) || normalNumber(product.averageCost) || normalNumber(product.costPrice);
      }
      state.lines.set(id, existing);
      A.showToast(`${existing.name} quantity increased to ${existing.quantity}.`);
    } else {
      state.lines.set(id, {
        productId: id,
        name: product.name,
        sku: product.sku,
        category: product.category || "",
        unit: product.unit || "piece",
        quantityInStock: normalNumber(product.quantityInStock),
        quantity: 1,
        unitCost: normalNumber(product.lastPurchasePrice) || normalNumber(product.averageCost) || normalNumber(product.costPrice),
        lineDiscount: 0,
      });
    }
    cancelProductSearch();
    elements.productSearch.value = "";
    elements.productResults.hidden = true;
    elements.productResults.innerHTML = "";
    elements.productSearchStatus.textContent = "Added";
    renderLines(id);
    setDirty(true);
    elements.productSearch.focus();
    setTimeout(() => { if (!elements.productSearch.value) elements.productSearchStatus.textContent = "Ready"; }, 900);
  }

  async function searchProducts({ selectExact = false } = {}) {
    cancelProductSearch();
    const query = elements.productSearch.value.trim();
    const locationId = elements.location.value;
    state.productActiveIndex = -1;

    if (!query) {
      state.productResults = [];
      elements.productResults.hidden = true;
      elements.productSearchStatus.textContent = "Ready";
      return;
    }
    if (!locationId) {
      elements.productResults.innerHTML = '<div class="accounting-empty">Select a receiving location first.</div>';
      elements.productResults.hidden = false;
      elements.productSearchStatus.textContent = "Location required";
      return;
    }

    const controller = new AbortController();
    state.searchController = controller;
    const isCurrent = () => state.searchController === controller && !controller.signal.aborted && elements.location.value === locationId && elements.productSearch.value.trim() === query;
    elements.productSearchStatus.textContent = "Searching…";
    elements.productResults.innerHTML = '<div class="invoice-search-loading"><span></span>Searching products…</div>';
    elements.productResults.hidden = false;

    try {
      const data = await A.request(`/purchases/products/search?${A.queryString({ q: query, locationId })}`, { signal: controller.signal });
      if (!isCurrent()) return;
      const products = data.products || [];
      if (selectExact) {
        const exact = products.find(p => p.exactCode && p.exactCodeCount === 1);
        if (exact) { addProduct(exact); return; }
      }
      state.productResults = products;
      state.productActiveIndex = -1;
      elements.productSearchStatus.textContent = `${products.length} result${products.length === 1 ? "" : "s"}`;
      elements.productResults.innerHTML = products.length
        ? products.map((product, index) => `
            <button class="product-search-result" type="button" role="option" data-product-result="${A.escapeHtml(product.productId)}">
              <span><strong>${A.escapeHtml(product.name)}</strong><small>${A.escapeHtml(product.sku)} · ${A.escapeHtml(product.category || "Uncategorised")} ${product.brand ? `· ${A.escapeHtml(product.brand)}` : ""}</small></span>
              <span><strong>${A.money(product.lastPurchasePrice ?? product.averageCost ?? product.costPrice)}</strong><small>${A.number(product.quantityInStock)} in stock · ${A.escapeHtml(product.unit || "piece")}</small></span>
            </button>`).join("")
        : '<div class="accounting-empty">No matching product found. Create it with “Add new product”.</div>';
      elements.productResults.hidden = false;
      elements.productResults.querySelectorAll("[data-product-result]").forEach((button) => {
        button.addEventListener("click", () => {
          const product = products.find((item) => String(item.productId) === button.dataset.productResult);
          if (product) addProduct(product);
        });
      });
    } catch (error) {
      if (error.name !== "AbortError" && isCurrent()) {
        state.productResults = [];
        elements.productSearchStatus.textContent = "Search failed";
        elements.productResults.innerHTML = `<div class="accounting-empty">${A.escapeHtml(error.message)}</div>`;
        elements.productResults.hidden = false;
      }
    }
  }

  function formPayload(postNow = false) {
    const check = validationState();
    if (!check.supplier) throw new Error("Enter or select a supplier.");
    if (!check.location) throw new Error("Select the receiving location.");
    if (!check.dates) throw new Error("Select valid payment terms, purchase date and timeline.");
    if (!check.items) throw new Error("Add at least one valid product line.");
    if (!check.payment) throw new Error("Record payments after posting and payment eligibility.");

    return {
      supplier: elements.supplierId.value || undefined,
      supplierName: elements.supplierName.value.trim(),
      supplierPhone: elements.supplierPhone.value.trim(),
      supplierEmail: elements.supplierEmail.value.trim(),
      supplierContactPerson: elements.supplierContactPerson.value.trim(),
      supplierAddress: elements.supplierAddress.value.trim(),
      supplierInvoiceNumber: elements.supplierInvoiceNumber.value.trim(),
      location: elements.location.value,
      purchaseDate: elements.purchaseDate.value,
      dueDate: elements.dueDate.value || undefined,
      paymentTerm: elements.paymentTerm.value, paymentDuration: elements.paymentDuration.value, paymentPeriod: elements.paymentPeriod.value,
      paymentMethod: elements.paymentMethod.value,
      amountPaid: Math.max(normalNumber(elements.amountPaid.value), 0),
      paymentReference: elements.paymentReference.value.trim(),
      discountAmount: Math.max(normalNumber(elements.discount.value), 0),
      taxAmount: Math.max(normalNumber(elements.tax.value), 0),
      notes: elements.notes.value.trim(),
      postNow,
      idempotencyKey: state.editingId
        ? undefined
        : (state.pendingInvoiceKey ||= (globalThis.crypto?.randomUUID?.() || `purchase-${Date.now()}-${Math.random().toString(16).slice(2)}`)),
      items: [...state.lines.values()].map((line) => ({
        product: line.productId,
        quantity: normalNumber(line.quantity),
        unitCost: normalNumber(line.unitCost),
        lineDiscount: Math.max(normalNumber(line.lineDiscount), 0),
      })),
    };
  }

  async function savePurchase(postNow = false) {
    if (state.saving) return;
    let payload;
    try {
      payload = formPayload(postNow);
    } catch (error) {
      A.showToast(error.message, "error");
      updateDynamicSummary();
      return;
    }

    if (postNow) {
      const totals = calculateTotals();
      const confirmed = confirm(`Post this purchase invoice for ${A.money(totals.total)} and update stock at the selected location?`);
      if (!confirmed) return;
    }

    state.saving = true;
    const draftButton = elements.form.querySelector('button[type="submit"]');
    draftButton.disabled = true;
    elements.savePost.disabled = true;
    elements.clearFormButton.disabled = true;
    showSubmitProgress(12, postNow ? "Posting purchase invoice" : "Saving purchase draft", "Validating supplier, products and totals…");

    const stageTimer = setTimeout(() => showSubmitProgress(48, postNow ? "Updating purchase and stock" : "Saving invoice lines", postNow ? "Saving the invoice and updating location stock safely…" : "Saving supplier details and invoice items…"), 450);

    try {
      if (state.editingId) {
        await A.request(`/purchases/${state.editingId}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": payload.idempotencyKey || "" },
          body: JSON.stringify({ ...payload, postNow: undefined }),
        });
        showSubmitProgress(postNow ? 72 : 82, postNow ? "Draft saved" : "Finalizing draft", postNow ? "Posting stock movements…" : "Refreshing invoice register…");
        if (postNow) {
          await A.request(`/purchases/${state.editingId}/post`, { method: "POST", body: JSON.stringify({}) });
        }
      } else {
        await A.request("/purchases", {
          method: "POST",
          headers: { "Idempotency-Key": payload.idempotencyKey || "" },
          body: JSON.stringify(payload),
        });
        showSubmitProgress(86, postNow ? "Stock updated" : "Draft saved", "Refreshing the purchase invoice register…");
      }
      clearTimeout(stageTimer);
      showSubmitProgress(100, postNow ? "Purchase invoice posted" : "Purchase draft saved", postNow ? "Invoice completed and stock quantities updated." : "Invoice saved successfully as a draft.");
      clearLocalDraft();
      state.pendingInvoiceKey = null;
      setDirty(false);
      await new Promise((resolve) => setTimeout(resolve, 420));
      A.closeModal("purchase-form-modal");
      A.showToast(postNow ? "Purchase posted and stock quantities updated." : "Purchase invoice saved as draft.");
      await loadInvoices();
    } catch (error) {
      clearTimeout(stageTimer);
      showSubmitProgress(100, "Purchase invoice not saved", error.message || "The operation failed.");
      elements.submitProgress.classList.add("failed");
      A.showToast(error.message, "error");
      await new Promise((resolve) => setTimeout(resolve, 850));
    } finally {
      elements.submitProgress.classList.remove("failed");
      hideSubmitProgress();
      state.saving = false;
      elements.clearFormButton.disabled = false;
      updateDynamicSummary();
    }
  }

  function performancePanel(invoice) {
    const m=invoice.monitoring||{};
    const tracked=invoice.status==="posted"&&m.sales_percent!=null;
    const canPay=canAmend()&&invoice.status==="posted"&&["due","overdue"].includes(m.eligibility)&&Number(invoice.balance)>0;
    const rows=(invoice.items||[]).map(item=>{
      const p=item.performance||{};const verified=tracked&&p.tracked;
      const sold=Number(p.sold_quantity||0), received=Number(item.quantity||0), pct=received?Math.min(100,sold/received*100):0;
      return `<tr><td>${A.escapeHtml(item.productName)}<small>${A.escapeHtml(item.unit||"")}</small></td><td>${A.number(received)}</td><td>${verified?A.number(sold):"—"}</td><td>${verified?A.number(p.remaining_quantity):"—"}</td><td>${verified?`<progress max="100" value="${pct}"></progress> ${(Math.floor(pct*100)/100).toFixed(2)}%`:"Unverified"}</td><td>${verified?A.money(p.sales_revenue):"—"}</td><td>${verified&&p.last_sale_at?A.date(p.last_sale_at):"—"}</td></tr>`;
    }).join("");
    return `<section class="invoice-monitor-panel"><h3>Invoice sales performance</h3><div class="invoice-monitor-header">${progressHtml(invoice)}<strong>Outstanding: ${A.money(invoice.balance)}</strong></div><p class="field-help">FIFO allocation in original invoiced units. Opening stock is excluded; transfers, conversions and losses are not sales. Revenue is before sale-level discount and tax allocation.</p><div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>Product</th><th>Received</th><th>Net sold</th><th>On hand</th><th>Sell-through</th><th>Line revenue</th><th>Last sale</th></tr></thead><tbody>${rows}</tbody></table></div><h3>Original supplier payment records</h3><p class="field-help">For reversals and net paid balance, use Supplier Finance.</p><div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th>Amount</th></tr></thead><tbody>${(invoice.payments||[]).map(p=>`<tr><td>${A.date(p.recorded_at)}</td><td>${A.escapeHtml(p.method)}</td><td>${A.escapeHtml(p.reference)}</td><td>${A.money(p.amount)}</td></tr>`).join("")||'<tr><td colspan="4">No recorded payments.</td></tr>'}</tbody></table></div>${canPay?`<form id="supplier-payment-form" class="accounting-form-grid"><label class="accounting-field"><span>Amount actually paid</span><input name="amount" type="number" min="0.01" step="0.01" max="${Number(invoice.balance)}" value="${(Math.floor(Number(invoice.balance)*100+0.000001)/100).toFixed(2)}" required></label><label class="accounting-field"><span>Method</span><select name="method"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option></select></label><label class="accounting-field"><span>Transaction reference</span><input name="reference" required maxlength="150"></label><button class="accounting-button primary" type="submit">Mark as paid / record payment</button></form><p class="field-help">Only record a payment that has actually been made. This does not transfer money.</p>`:''}</section>`;
  }
  async function showDetails(id, quiet=false) {
    try {
      const data = await A.request(`/purchases/${id}`);
      if(quiet && (document.getElementById("purchase-detail-modal").hidden || state.detail?._id!==id || (document.getElementById("supplier-payment-form")?.matches(":focus-within") || Array.from(document.getElementById("supplier-payment-form")?.elements||[]).some(e=>e.name!=="method"&&e.name&&e.value!==e.defaultValue)) || state.recordingPayment)) return;
      state.detail = data.invoice;
      const invoice = state.detail;
      const balance = Math.max(invoice.totalAmount - invoice.amountPaid, 0);

      elements.detailTitle.textContent = invoice.invoiceNumber;
      elements.detailBody.innerHTML = `
        <div class="accounting-form-grid">
          <div class="accounting-field"><span>Supplier</span><strong>${A.escapeHtml(invoice.supplierName)}</strong><small>${A.escapeHtml(invoice.supplier?.supplierCode || "")}</small></div>
          <div class="accounting-field"><span>Supplier contact</span><strong>${A.escapeHtml(invoice.supplierPhone || invoice.supplierEmail || "—")}</strong><small>${A.escapeHtml(invoice.supplierContactPerson || invoice.supplierAddress || "")}</small></div>
          <div class="accounting-field"><span>Supplier invoice</span><strong>${A.escapeHtml(invoice.supplierInvoiceNumber || "—")}</strong></div>
          <div class="accounting-field"><span>Location</span><strong>${A.escapeHtml(invoice.location?.name || "—")}</strong></div>
          <div class="accounting-field"><span>Purchase date</span><strong>${A.date(invoice.purchaseDate)}</strong></div>
          <div class="accounting-field"><span>Status</span><strong>${A.escapeHtml(invoice.status)}</strong></div>
          <div class="accounting-field"><span>Payment</span><strong>${A.escapeHtml(invoice.paymentStatus)} · ${A.escapeHtml(String(invoice.paymentMethod).replaceAll("_", " "))}</strong></div>
        </div>
        <div class="accounting-table-wrap" style="margin-top:16px">
          <table class="accounting-table"><thead><tr><th>Product</th><th>SKU</th><th class="numeric">Qty</th><th class="numeric">Unit cost</th><th class="numeric">Discount</th><th class="numeric">Line total</th></tr></thead>
          <tbody>${(invoice.items || []).map((item) => `<tr><td>${A.escapeHtml(item.productName)}</td><td>${A.escapeHtml(item.sku)}</td><td class="numeric">${A.number(item.quantity)}</td><td class="numeric">${A.money(item.unitCost)}</td><td class="numeric">${A.money(item.lineDiscount)}</td><td class="numeric">${A.money(item.lineTotal)}</td></tr>`).join("")}</tbody></table>
        </div>
        <div class="purchase-total-box">
          <div><span>Subtotal</span><strong>${A.money(invoice.subtotal)}</strong></div>
          <div><span>Discount</span><strong>${A.money(invoice.discountAmount)}</strong></div>
          <div><span>Tax</span><strong>${A.money(invoice.taxAmount)}</strong></div>
          <div><span>Supplier notes (net)</span><strong>${A.money(invoice.supplierAdjustment||0)}</strong></div><div><span>Paid</span><strong>${A.money(invoice.amountPaid)}</strong></div>
          <div><span>Balance</span><strong>${A.money(balance)}</strong></div>
          <div class="total"><span>Total</span><strong>${A.money(invoice.totalAmount)}</strong></div>
        </div>
        ${performancePanel(invoice)}
        ${invoice.status==="posted"&&canAmend()?`<p><button type="button" class="accounting-button primary" data-finance-open>Supplier Finance</button> <button type="button" class="accounting-button" data-finance-statement>Supplier Statement</button></p>`:""}
        ${invoice.notes ? `<p style="margin-top:16px;color:#667085">${A.escapeHtml(invoice.notes)}</p>` : ""}
        ${invoice.voidReason ? `<p style="margin-top:16px;color:#b42318"><strong>Void reason:</strong> ${A.escapeHtml(invoice.voidReason)}</p>` : ""}`;
      if(!quiet) A.openModal("purchase-detail-modal");
    } catch (error) {
      if(!quiet) A.showToast(error.message, "error");
      else elements.liveStatus.textContent="Invoice detail refresh failed — retrying.";
    }
  }

  elements.detailBody.addEventListener("submit",async event=>{
    if(event.target.id!=="supplier-payment-form") return;
    event.preventDefault();if(state.recordingPayment)return;
    const id=state.detail?._id;const form=event.target;const values=Object.fromEntries(new FormData(form));
    if(!id||!confirm(`Record supplier payment of ${A.money(values.amount)}? Confirm funds have already been paid.`))return;
    state.recordingPayment=true;form.querySelector('button[type="submit"]').disabled=true;
    try{await A.request(`/purchases/${id}/payments`,{method:"POST",body:JSON.stringify(values)});A.showToast("Supplier payment recorded.");await showDetails(id);await loadInvoices(true);}catch(error){A.showToast(error.message,"error");}finally{state.recordingPayment=false;const button=form.querySelector('button[type="submit"]');if(button)button.disabled=false;}
  });
  function printInvoice(invoice = state.detail) {
    if (!invoice) return;
    const win = window.open("", "_blank", "width=960,height=760");
    if (!win) {
      A.showToast("Allow pop-ups to print the invoice.", "error");
      return;
    }

    win.document.write(`<!doctype html><html><head><title>${A.escapeHtml(invoice.invoiceNumber)}</title><style>
      body{font-family:Arial,sans-serif;color:#111;padding:28px}h1{color:#076832;margin:0}.meta{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:18px 0}table{width:100%;border-collapse:collapse}th,td{padding:9px;border:1px solid #ddd;text-align:left}th{background:#076832;color:#fff}.num{text-align:right}.totals{margin:18px 0 0 auto;width:340px}.totals div{display:flex;justify-content:space-between;padding:6px}.grand{font-weight:bold;border-top:2px solid #111;font-size:18px}@media print{button{display:none}}</style></head><body>
      <h1>Supermarket</h1><h2>Purchase Invoice ${A.escapeHtml(invoice.invoiceNumber)}</h2>
      <div class="meta"><div><b>Supplier:</b> ${A.escapeHtml(invoice.supplierName)}</div><div><b>Supplier contact:</b> ${A.escapeHtml(invoice.supplierPhone || invoice.supplierEmail || "—")}</div><div><b>Location:</b> ${A.escapeHtml(invoice.location?.name || "")}</div><div><b>Date:</b> ${A.date(invoice.purchaseDate)}</div><div><b>Status:</b> ${A.escapeHtml(invoice.status)}</div><div><b>Supplier reference:</b> ${A.escapeHtml(invoice.supplierInvoiceNumber || "—")}</div><div><b>Payment:</b> ${A.escapeHtml(invoice.paymentStatus)}</div></div>
      <table><thead><tr><th>Product</th><th>SKU</th><th class="num">Qty</th><th class="num">Unit Cost</th><th class="num">Discount</th><th class="num">Total</th></tr></thead><tbody>${(invoice.items || []).map((item) => `<tr><td>${A.escapeHtml(item.productName)}</td><td>${A.escapeHtml(item.sku)}</td><td class="num">${A.number(item.quantity)}</td><td class="num">${A.money(item.unitCost)}</td><td class="num">${A.money(item.lineDiscount)}</td><td class="num">${A.money(item.lineTotal)}</td></tr>`).join("")}</tbody></table>
      <div class="totals"><div><span>Subtotal</span><b>${A.money(invoice.subtotal)}</b></div><div><span>Discount</span><b>${A.money(invoice.discountAmount)}</b></div><div><span>Tax</span><b>${A.money(invoice.taxAmount)}</b></div><div><span>Supplier notes (net)</span><b>${A.money(invoice.supplierAdjustment||0)}</b></div><div class="grand"><span>Total</span><b>${A.money(invoice.totalAmount)}</b></div></div>
      <script>window.onload=()=>window.print()</script></body></html>`);
    win.document.close();
  }

  // Deliberately separate from draft autosave and post actions.
  const byId=id=>document.getElementById(id);
  const esc=A.escapeHtml;
  const canAmend=()=>["director","manager"].includes(String(state.user?.role||"").toLowerCase());
  const uuid=()=>{
    if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
    const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  };
  let amendment=null,amendmentBusy=false,amendmentRequest=null;
  function syncAmendmentControls(){
    const form=byId("posted-amendment-form");
    const timeline=form.elements.paymentTerm?.value==="timeline";
    byId("amend-timeline").hidden=!timeline;
    const financial=!!form.elements.financial?.checked;
    byId("amend-financial-fields").hidden=!financial;
    byId("amend-financial-fields").querySelectorAll("input").forEach(el=>{el.disabled=!financial;});
  }
  async function openPostedAmendment(id){
    if(amendmentBusy)return;
    try{
      const data=await A.request(`/purchases/${id}`);const inv=data.invoice;
      if(inv.status!=="posted")throw Error("Only posted invoices can be amended.");
      amendment=inv;amendmentRequest=null;
      const unpaid=Number(inv.amountPaid)===0&&!(inv.payments||[]).length;
      const financial=unpaid&&inv.paymentTerm!=="legacy"&&inv.monitoring?.sales_percent!=null;
      byId("posted-amendment-title").textContent=`Edit ${inv.invoiceNumber}`;
      byId("posted-amendment-body").innerHTML=`<p class="field-help">Supplier: ${esc(inv.supplierName)} · Branch: ${esc(inv.location?.name||"")} · Original delivery and invoice number are retained.</p>
      <div class="accounting-form-grid"><label class="accounting-field"><span>Supplier invoice reference</span><input name="supplierInvoiceNumber" maxlength="100" value="${esc(inv.supplierInvoiceNumber)}"></label><label class="accounting-field"><span>Notes</span><textarea name="notes" maxlength="1000">${esc(inv.notes)}</textarea></label>
      <label class="accounting-field"><span>Agreed payment term</span><select name="paymentTerm" ${unpaid?"":"disabled"}>${Object.entries(termLabels).filter(([k])=>k!=="legacy"||inv.paymentTerm==="legacy").map(([k,v])=>`<option value="${k}" ${k===inv.paymentTerm?"selected":""}>${esc(v)}</option>`).join("")}</select></label></div>
      <div id="amend-timeline" class="accounting-form-grid"><label class="accounting-field"><span>Duration from original delivery</span><input name="paymentDuration" type="number" min="1" max="3650" step="1" value="${Number(inv.paymentDuration)||30}" ${unpaid?"":"disabled"}></label><label class="accounting-field"><span>Period</span><select name="paymentPeriod" ${unpaid?"":"disabled"}>${["days","weeks","months"].map(v=>`<option ${v===inv.paymentPeriod?"selected":""}>${v}</option>`).join("")}</select></label></div>
      <p class="field-help">${unpaid?"Change payment terms only with the supplier's agreement. Sales-based terms require verified tracking.":"Payments already exist. Payment terms and financial amounts are locked."}</p>
      <label class="accounting-field"><span><input type="checkbox" name="financial" ${financial?"":"disabled"}> Correct existing product quantities, costs, discount or tax</span></label><p class="field-help">Mixed stock from other receipts is allowed. Changed product lines must be unpaid, intact and free of reservations or subsequent stock consumption, transfers or conversions. Unchanged lines will not block edits. Discounts affecting multiple lines are checked on each affected line. Product additions/removals require a separate correction workflow.</p>
      <div id="amend-financial-fields" hidden><div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>Product</th><th>Quantity</th><th>Unit cost</th><th>Line discount</th></tr></thead><tbody>${(inv.items||[]).map((item,i)=>`<tr><td>${esc(item.productName)}<small>${esc(item.sku)}</small></td>${[["quantity",item.quantity],["unitCost",item.unitCost],["lineDiscount",item.lineDiscount]].map(([k,v])=>`<td><input aria-label="${esc(item.productName+' '+k)}" type="number" name="${k}-${i}" min="${k==='quantity'?'0.0001':'0'}" step="0.0001" value="${Number(v)}" required style="width:110px"></td>`).join("")}</tr>`).join("")}</tbody></table></div><div class="accounting-form-grid"><label class="accounting-field"><span>Invoice discount</span><input name="discountAmount" type="number" min="0" step="0.0001" value="${Number(inv.discountAmount)}" required></label><label class="accounting-field"><span>Tax</span><input name="taxAmount" type="number" min="0" step="0.0001" value="${Number(inv.taxAmount)}" required></label></div></div>
      <label class="accounting-field"><span>Reason for amendment (required)</span><textarea name="reason" minlength="5" maxlength="500" required placeholder="Explain the correction and supplier agreement if applicable"></textarea></label><p id="amendment-message" class="field-help" role="status"></p>`;
      syncAmendmentControls();A.openModal("posted-amendment-modal");
    }catch(error){A.showToast(error.message,"error");}
  }
  byId("posted-amendment-form").addEventListener("change",syncAmendmentControls);
  byId("posted-amendment-form").addEventListener("submit",async event=>{
    event.preventDefault();if(amendmentBusy||!amendment)return;
    const form=event.target;const f=form.elements;const inv=amendment;
    const patch={supplierInvoiceNumber:f.supplierInvoiceNumber.value,notes:f.notes.value};
    if(!f.paymentTerm.disabled){patch.paymentTerm=f.paymentTerm.value;patch.paymentDuration=patch.paymentTerm==="timeline"?Number(f.paymentDuration.value):null;patch.paymentPeriod=patch.paymentTerm==="timeline"?f.paymentPeriod.value:null;}
    if(f.financial.checked&&!f.financial.disabled){patch.items=inv.items.map((item,i)=>({id:item.id,quantity:f[`quantity-${i}`].value,unitCost:f[`unitCost-${i}`].value,lineDiscount:f[`lineDiscount-${i}`].value}));patch.discountAmount=f.discountAmount.value;patch.taxAmount=f.taxAmount.value;}
    const reason=f.reason.value.trim();if(reason.length<5){byId("amendment-message").textContent="Enter at least five characters for the reason.";return;}
    const fingerprint=JSON.stringify({patch,reason});if(amendmentRequest?.fingerprint!==fingerprint)amendmentRequest={fingerprint,id:uuid()};
    if(!confirm("Save audited changes to this posted invoice?"))return;
    amendmentBusy=true;const submit=form.querySelector('button[type="submit"]');submit.disabled=true;byId("amendment-message").textContent="Saving amendment…";
    // Prevent edits to the payload while the request is outstanding.
    const enabled=Array.from(form.elements).filter(el=>!el.disabled&&el!==submit);enabled.forEach(el=>el.disabled=true);
    try{await A.request(`/purchases/${inv.id}/amendments`,{method:"POST",body:JSON.stringify({requestId:amendmentRequest.id,expectedUpdatedAt:inv.updatedAt,reason,patch})});A.closeModal("posted-amendment-modal");amendment=null;amendmentRequest=null;A.showToast("Posted invoice amended successfully.");await loadInvoices(true);}
    catch(error){byId("amendment-message").textContent=error.message;A.showToast(error.message,"error");}
    finally{amendmentBusy=false;submit.disabled=false;enabled.forEach(el=>el.disabled=false);syncAmendmentControls();}
  });
  let historyId=null,historyPage=1,historySeq=0;
  async function openHistory(id,page=1){
    historyId=id;historyPage=page;const seq=++historySeq;
    const body=byId("invoice-amendment-history-body");body.textContent="Loading audit trail…";A.openModal("invoice-amendment-history-modal");
    try{const data=await A.request(`/purchases/${id}/amendments?page=${page}&limit=10`);if(seq!==historySeq)return;
      body.innerHTML=(data.amendments||[]).map(a=>{const b=a.before_state||{},c=a.after_state||{};const bh=b.header||{},ch=c.header||{};const fields=["supplier_invoice_number","notes","payment_term","payment_duration","payment_period","due_date","subtotal","discount_amount","tax_amount","total_amount"];const changes=fields.filter(k=>String(bh[k]??"")!==String(ch[k]??"")).map(k=>`<li>${esc(k.replaceAll("_"," "))}: ${esc(bh[k]??"—")} → ${esc(ch[k]??"—")}</li>`);for(const line of c.items||[]){const old=(b.items||[]).find(x=>x.id===line.id);if(old&&["quantity","unit_cost","line_discount","effective_unit_cost"].some(k=>String(old[k])!==String(line[k])))changes.push(`<li>${esc(line.product_name)}: quantity ${esc(old.quantity)} → ${esc(line.quantity)}; unit cost ${A.money(old.unit_cost)} → ${A.money(line.unit_cost)}; line discount ${A.money(old.line_discount)} → ${A.money(line.line_discount)}</li>`);}
      for(const row of c.stockValuation||[]){const old=(b.stockValuation||[]).find(x=>x.productId===row.productId);if(old){const item=(c.items||[]).find(x=>x.product_id===row.productId);changes.push(`<li>${esc(item?.product_name||row.productId)} branch stock: ${A.number(old.quantity)} → ${A.number(row.quantity)}; average cost: ${A.money(old.averageCost)} → ${A.money(row.averageCost)}; stock valuation: ${A.money(old.stockValue)} → ${A.money(row.stockValue)}</li>`);}}
      return `<section class="invoice-monitor-panel"><h3>${esc(A.dateTime(a.amended_at))}</h3><p>${esc(a.reason)}</p><small>Actor ID: ${esc(a.actor_id)} · Amendment: ${esc(a.id)}</small><ul>${changes.join("")||"<li>No displayed financial or reference fields changed.</li>"}</ul></section>`;}).join("")||"No amendments recorded.";
      byId("history-previous").disabled=!data.pagination.hasPreviousPage;byId("history-next").disabled=!data.pagination.hasNextPage;
    }catch(error){if(seq===historySeq)body.textContent=error.message;}
  }
  byId("history-previous").addEventListener("click",()=>openHistory(historyId,Math.max(1,historyPage-1)));
  byId("history-next").addEventListener("click",()=>openHistory(historyId,historyPage+1));
  let queuePage=1,queueSeq=0,queueBusy=false;
  async function loadPaymentCentre(page=1){
    if(queueBusy)return;queueBusy=true;queuePage=page;const seq=++queueSeq;
    const body=byId("payment-centre-body");body.textContent="Loading supplier obligations…";
    try{const data=await A.request(`/purchases/payment-centre?${A.queryString({page,limit:20,locationId:byId("payment-centre-location").value,eligibility:byId("payment-centre-eligibility").value})}`);if(seq!==queueSeq)return;
      const m=data.summary||{};const cards=[["Outstanding",m.outstanding],["Due",m.due],["Overdue",m.overdue],["Not yet due",m.notDue],["Requires review",m.review],["Recorded paid",m.paid]];
      body.innerHTML=`<div class="accounting-summary-grid">${cards.map(([label,v])=>`<article class="accounting-summary-card"><span>${label}</span><strong>${A.money(v)}</strong></article>`).join("")}</div><p class="field-help">Summary includes all posted invoices in the selected branch, regardless of status filter. Sales-based eligibility follows current net sales. Review items are excluded from due totals.</p><div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>Invoice</th><th>Supplier / Branch</th><th>Term</th><th>Progress</th><th>Status / Deadline</th><th>Balance</th><th>Action</th></tr></thead><tbody>${(data.rows||[]).map(r=>`<tr><td>${esc(r.invoice_number)}</td><td>${esc(r.supplier_name)}<small>${esc(r.location_name)}</small></td><td>${esc(termLabels[r.payment_term]||r.payment_term)}</td><td>${r.sales_percent==null?"Unverified":Number(r.sales_percent).toFixed(2)+"%"}</td><td>${esc(eligibilityLabels[r.eligibility]||r.eligibility)}<small>${r.due_date?esc(A.date(r.due_date)):"—"}</small></td><td>${A.money(r.balance)}</td><td><button type="button" class="accounting-button" data-payment-invoice="${esc(r.id)}">View invoice</button></td></tr>`).join("")||'<tr><td colspan="7">No invoices in this filter.</td></tr>'}</tbody></table></div>`;
      byId("payment-centre-page").textContent=`Page ${data.pagination.page} of ${data.pagination.totalPages}`;byId("payment-centre-previous").disabled=!data.pagination.hasPreviousPage;byId("payment-centre-next").disabled=!data.pagination.hasNextPage;
    }catch(error){if(seq===queueSeq)body.textContent=error.message;}
    finally{queueBusy=false;}
  }
  byId("supplier-payment-centre").addEventListener("click",()=>{byId("payment-centre-location").innerHTML=options(state.locations,true);byId("payment-centre-location").value=elements.locationFilter.value;A.openModal("supplier-payment-centre-modal");loadPaymentCentre(1);});
  byId("payment-centre-filter").addEventListener("submit",e=>{e.preventDefault();loadPaymentCentre(1);});
  byId("payment-centre-previous").addEventListener("click",()=>loadPaymentCentre(Math.max(1,queuePage-1)));
  byId("payment-centre-next").addEventListener("click",()=>loadPaymentCentre(queuePage+1));
  byId("payment-centre-body").addEventListener("click",e=>{const button=e.target.closest("[data-payment-invoice]");if(button){A.closeModal("supplier-payment-centre-modal");showDetails(button.dataset.paymentInvoice);}});

  let financeMode="invoice", financeInvoice=null, financePage=1, financeBusy=false, financeSeq=0, financeRetry=null;
  const financeBody=byId("supplier-finance-body");
  const financeTable=(headers,rows)=>`<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr>${headers.map(x=>`<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tr>`).join(""):`<tr><td colspan="${headers.length}">No records.</td></tr>`}</tbody></table></div>`;
  const financeButton=(action,id,label)=>`<button class="accounting-button" type="button" data-fin-action="${esc(action)}" data-fin-id="${esc(id)}">${esc(label)}</button>`;
  function financeFields(){return `<label class="accounting-field"><span>Reason (min. 5 characters)</span><input name="reason" minlength="5" maxlength="500" required></label>`;}
  function noteForm(inv){return `<details><summary>Supplier return / credit / debit note</summary><form data-fin-form="note" class="accounting-form-grid"><label class="accounting-field"><span>Type</span><select name="kind"><option value="credit">Credit note — reduce payable</option><option value="debit">Debit note — increase payable</option><option value="return">Physical supplier return</option></select></label><label class="accounting-field"><span>Supplier document reference</span><input name="reference" required maxlength="150"></label><label class="accounting-field"><span>Agreed amount (₦)</span><input name="amount" type="number" min="0.01" step="0.01" required></label><label class="accounting-field"><span>Product (returns only)</span><select name="itemId"><option value="">Select original product</option>${(inv.items||[]).map(i=>`<option value="${esc(i.id)}">${esc(i.productName)} — ${esc(i.performance?.remaining_quantity??"unverified")} original units on hand</option>`).join("")}</select></label><label class="accounting-field"><span>Return quantity (returns only)</span><input name="quantity" type="number" min="0.0001" step="0.0001"></label>${financeFields()}<button type="submit" class="accounting-button primary">Post supplier note</button></form><p class="field-help">Only confirm a physical return once goods have actually been returned. Return does not count as a sale or reduce the original sales threshold denominator. Credit cannot exceed unpaid balance.</p></details>`;}
  function additionForm(){return `<details><summary>Add omitted product to posted invoice</summary><form data-fin-form="add-line" class="accounting-form-grid"><label class="accounting-field"><span>Find product</span><input id="finance-product-query" type="search" autocomplete="off" placeholder="Name, SKU or barcode"></label><button class="accounting-button" type="button" data-fin-search>Search</button><label class="accounting-field"><span>Product</span><select name="productId" required><option value="">Search first</option></select></label><label class="accounting-field"><span>Quantity</span><input name="quantity" type="number" min="0.0001" step="0.0001" required></label><label class="accounting-field"><span>Unit cost (₦)</span><input name="unitCost" type="number" min="0" step="0.0001" required></label>${financeFields()}<button class="accounting-button primary" type="submit">Add received product</button></form><p class="field-help">Use only for physically received stock not already counted. Existing products use amendments. Eligible unpaid invoices only, without tax, header discounts or supplier notes.</p></details>`;}
  async function openFinance(mode,inv=null,page=1){
    if(financeBusy)return;financeMode=mode;financeInvoice=inv;financePage=page;const seq=++financeSeq;financeBusy=true;financeBody.textContent="Loading…";byId("supplier-finance-title").textContent=mode==="invoice"?`Supplier Finance — ${inv.invoiceNumber}`:mode==="statement"?`Supplier Statement — ${inv.supplierName}`:"Supplier Cash Forecast";A.openModal("supplier-finance-modal");
    try{
      let data;
      if(mode==="invoice"){
        data=await A.request(`/purchases/${inv.id}/finance?${A.queryString({page,limit:25})}`);if(seq!==financeSeq)return;
        const director=String(state.user?.role||"").toLowerCase()==="director";
        const due=["due","overdue"].includes(inv.monitoring?.eligibility);
        const reversed=new Set((data.reversals||[]).map(r=>r.payment_id));
        financeBody.innerHTML=`<p><strong>Outstanding: ${A.money(inv.balance)}</strong> · Net notes: ${A.money(inv.supplierAdjustment||0)}</p>${noteForm(inv)}${additionForm()}<h3>Supplier notes</h3>${financeTable(["Type / reference","Amount","Quantity","Stock value removed","Reason"],(data.notes||[]).map(n=>[esc(n.kind)+" / "+esc(n.reference),A.money(n.amount),esc(n.quantity??"—"),n.stock_value==null?"—":A.money(n.stock_value),esc(n.reason)]))}<h3>Record supplier payment</h3><p><button type="button" class="accounting-button" data-fin-statement>View supplier statement</button></p>${due&&Number(inv.balance)>0?`<form data-fin-form="direct-payment" class="accounting-form-grid"><label class="accounting-field"><span>Amount actually paid (₦)</span><input name="amount" type="number" min="0.01" max="${Number(inv.balance)}" step="0.01" value="${(Math.floor(Number(inv.balance)*100+0.000001)/100).toFixed(2)}" required></label><label class="accounting-field"><span>Method</span><select name="method"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option></select></label><label class="accounting-field"><span>Payment reference / receipt number</span><input name="reference" maxlength="150" required></label><button type="submit" class="accounting-button primary">Mark as paid / record payment</button></form>`:"<p>No eligible outstanding payment. Check payment terms and remaining balance.</p>"}<h3>Recorded payments</h3>${financeTable(["Date","Reference","Amount","Action"],(data.payments||[]).map(p=>[A.date(p.recorded_at),esc(p.reference),A.money(p.amount),reversed.has(p.id)?"Reversed":director?financeButton("reverse",p.id,"Reverse record"):"—"]))}<h3>Payment reversals</h3>${financeTable(["Date","Reference","Reason"],(data.reversals||[]).map(r=>[A.date(r.created_at),esc(r.reference),esc(r.reason)]))}<p class="field-help">No payment request or approval is required. Payment recording confirms funds already paid; reversing a record does not send or recover money. History sections are independently paginated.</p>`;
      }else{
        const query={page,limit:25,locationId:elements.locationFilter.value};
        if(mode==="statement"){query.supplierId=inv.supplier?.id||inv.supplier?._id||(typeof inv.supplier==="string"?inv.supplier:"");query.supplierName=inv.supplierName;}
        data=await A.request(`/purchases/finance/report/${mode}?${A.queryString(query)}`);if(seq!==financeSeq)return;
        const labels=mode==="statement"?{original:"Base invoice value",adjustments:"Net notes",netInvoices:"Net purchases",paid:"Net paid",balance:"Balance"}:{dueNow:"Due now",within7:"Within 7 days",within30:"Within 30 days",within90:"Within 90 days",unknown:"Unforecastable",outstanding:"Outstanding"};
        const cards=Object.entries(labels).map(([k,label])=>`<article class="accounting-summary-card"><span>${esc(label)}</span><strong>${A.money(data.summary?.[k]||0)}</strong></article>`).join("");
        financeBody.innerHTML=`<div class="accounting-summary-grid">${cards}</div>`+(mode==="statement"?financeTable(["Invoice","Branch","Base","Notes","Net paid","Balance"],(data.rows||[]).map(r=>[esc(r.invoice_number),esc(r.location_name),A.money(r.original_total),A.money(r.supplier_adjustment),A.money(r.amount_paid),A.money(r.balance)])):financeTable(["Invoice","Supplier","Sales %","Eligibility","Estimated due","Balance"],(data.rows||[]).map(r=>[esc(r.invoice_number),esc(r.supplier_name),r.sales_percent==null?"Unverified":esc(r.sales_percent)+"%",esc(r.eligibility),r.expected_at?A.date(r.expected_at):"Unknown",A.money(r.balance)])))+`<p class="field-help">${mode==="statement"?"Current posted-invoice account snapshot, not a historical bank ledger. Scope: selected authorized branches.":"Cumulative horizons include amounts due now. Sales forecasts extrapolate lifetime net sell-through after three days with sales; unknown dates are excluded. Estimates are not guaranteed payment dates."}</p>`;
      }
      byId("supplier-finance-page").textContent=`Page ${data.pagination.page} of ${data.pagination.totalPages}`;byId("supplier-finance-prev").disabled=!data.pagination.hasPreviousPage;byId("supplier-finance-next").disabled=!data.pagination.hasNextPage;
    }catch(e){financeBody.textContent=e.message;}finally{financeBusy=false;}
  }
  async function submitFinance(action,details,id=null){if(financeBusy||!financeInvoice)return;const inv=financeInvoice;const signature=JSON.stringify([inv.id,action,details]);const requestId=id||(financeRetry?.signature===signature?financeRetry.id:uuid());financeRetry={signature,id:requestId};financeBusy=true;
    try{await A.request(action==="direct-payment"?`/purchases/${inv.id}/payments`:`/purchases/${inv.id}/finance`,{method:"POST",body:JSON.stringify(action==="direct-payment"?details:{action,requestId,expectedUpdatedAt:inv.updatedAt,details})});financeRetry=null;A.showToast(action==="direct-payment"?"Supplier payment recorded.":"Supplier finance action saved.");}catch(e){A.showToast(e.message,"error");return;}finally{financeBusy=false;}
    try{const data=await A.request(`/purchases/${inv.id}`);await openFinance("invoice",data.invoice,1);await loadInvoices(true);}catch(e){A.showToast(e.message,"error");}
  }
  financeBody.addEventListener("submit",e=>{const f=e.target.closest("[data-fin-form]");if(!f)return;e.preventDefault();if(financeBusy)return;const action=f.dataset.finForm,details=Object.fromEntries(new FormData(f));if(action==="note"&&details.kind!=="return"){delete details.quantity;delete details.itemId;}if(action==="note"&&details.kind==="return"&&(!details.quantity||!details.itemId)){A.showToast("Select product and return quantity.","error");return;}if(confirm(action==="direct-payment"?`Confirm ${A.money(details.amount)} has already been paid to the supplier?`:"Confirm this audited financial or inventory action?"))submitFinance(action,details);});
  financeBody.addEventListener("click",async e=>{if(e.target.closest("[data-fin-statement]")){if(!financeBusy&&financeInvoice)await openFinance("statement",financeInvoice);return;}const search=e.target.closest("[data-fin-search]");if(search){const form=search.closest("form"),q=byId("finance-product-query").value.trim();if(!q||financeBusy)return;search.disabled=true;try{const locationId=financeInvoice.location?.id||financeInvoice.location?._id||financeInvoice.location;const d=await A.request(`/purchases/products/search?${A.queryString({q,locationId})}`);form.elements.productId.innerHTML='<option value="">Choose product</option>'+d.products.map(p=>`<option value="${esc(p.productId)}">${esc(p.name)} · ${esc(p.sku)}</option>`).join("");}catch(err){A.showToast(err.message,"error");}finally{search.disabled=false;}return;}
    const b=e.target.closest("[data-fin-action]");if(!b||financeBusy)return;const action=b.dataset.finAction,details={};if(action!=="reverse")return;details.reason=prompt("Enter reason (at least 5 characters)");if(!details.reason||details.reason.trim().length<5)return;details.reference=prompt("Evidence or refund transaction reference");if(!details.reference||!confirm("Reverse this accounting record? This does not move money."))return;await submitFinance(action,details,b.dataset.finId);
  });
  byId("supplier-finance-prev").addEventListener("click",()=>openFinance(financeMode,financeInvoice,Math.max(1,financePage-1)));
  byId("supplier-finance-next").addEventListener("click",()=>openFinance(financeMode,financeInvoice,financePage+1));
  byId("supplier-forecast").addEventListener("click",()=>openFinance("forecast"));
  elements.detailBody.addEventListener("click",e=>{if(e.target.closest("[data-finance-open]")){const inv=state.detail;A.closeModal("purchase-detail-modal");openFinance("invoice",inv);}else if(e.target.closest("[data-finance-statement]")){const inv=state.detail;A.closeModal("purchase-detail-modal");openFinance("statement",inv);}});
  function actionForInvoice(button, invoice) {
    const actions = [
      { label: "View details", onClick: () => showDetails(invoice._id) },
      { label: "Print invoice", onClick: async () => {
          const data = await A.request(`/purchases/${invoice._id}`);
          printInvoice(data.invoice);
        } },
    ];

    if (invoice.status === "draft") {
      actions.push(
        { label: "Edit draft", onClick: () => openEditForm(invoice._id) },
        {
          label: "Post and update stock",
          onClick: async () => {
            if (!confirm(`Post ${invoice.invoiceNumber} and increase stock?`)) return;
            try {
              await A.request(`/purchases/${invoice._id}/post`, {
                method: "POST",
                body: JSON.stringify({}),
              });
              A.showToast("Purchase posted and stock updated.");
              loadInvoices();
            } catch (error) {
              A.showToast(error.message, "error");
            }
          },
        },
        {
          label: "Delete draft",
          danger: true,
          onClick: async () => {
            if (!confirm(`Delete draft ${invoice.invoiceNumber}?`)) return;
            try {
              await A.request(`/purchases/${invoice._id}`, { method: "DELETE" });
              A.showToast("Draft invoice deleted.");
              loadInvoices();
            } catch (error) {
              A.showToast(error.message, "error");
            }
          },
        },
      );
    }

    if (invoice.status === "posted") {
      if(canAmend())actions.push({label:"Edit posted invoice",onClick:()=>openPostedAmendment(invoice._id)});
      if(canAmend()&&["due","overdue"].includes(invoice.monitoring?.eligibility)&&Number(invoice.balance)>0)actions.push({label:"Mark as paid / record payment",onClick:async()=>{try{const data=await A.request(`/purchases/${invoice._id}`);await openFinance("invoice",data.invoice);}catch(e){A.showToast(e.message,"error");}}});
      actions.push({
        label: "Void and reverse stock",
        danger: true,
        onClick: async () => {
          const reason = prompt("Enter the reason for voiding this posted purchase:");
          if (!reason) return;
          try {
            await A.request(`/purchases/${invoice._id}/void`, {
              method: "POST",
              body: JSON.stringify({ reason }),
            });
            A.showToast("Purchase voided and stock reversed.");
            loadInvoices();
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      });
    }

    if(canAmend()&&invoice.status!=="draft")actions.push({label:"Amendment history",onClick:()=>openHistory(invoice._id)});
    A.actionMenu(button, actions);
  }

  function bindEvents() {
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () => {
        if(button.dataset.closeModal==="posted-amendment-modal"&&amendmentBusy)return;
        if (button.dataset.closeModal === "purchase-form-modal" && state.dirty && !state.saving) {
          if (!confirm("Close this invoice? Your changes are saved locally and can be restored later.")) return;
        }
        A.closeModal(button.dataset.closeModal);
      });
    });

    elements.newButton.addEventListener("click", openCreateForm);
    elements.filterForm.addEventListener("submit", (event) => { event.preventDefault(); state.page = 1; state.limit = elements.pageSize.value; loadInvoices(); });
    elements.pageSize.addEventListener("change", () => { state.page = 1; state.limit = elements.pageSize.value; loadInvoices(); });
    elements.previous.addEventListener("click", () => { state.page -= 1; loadInvoices(); });
    elements.next.addEventListener("click", () => { state.page += 1; loadInvoices(); });
    elements.printList.addEventListener("click", () => window.print());
    elements.form.addEventListener("submit", (event) => { event.preventDefault(); savePurchase(false); });
    elements.savePost.addEventListener("click", () => savePurchase(true));
    elements.printDetail.addEventListener("click", () => printInvoice());

    elements.restoreDraft.addEventListener("click", restoreLocalDraft);
    elements.discardDraft.addEventListener("click", () => { clearLocalDraft(); elements.draftBanner.hidden = true; A.showToast("Local invoice draft discarded."); });
    elements.clearFormButton.addEventListener("click", () => {
      if (state.dirty && !confirm("Clear all supplier details and product lines from this invoice?")) return;
      clearForm({ preserveLocalDraft: false });
      elements.supplierName.focus();
    });
    elements.markPaid.addEventListener("click", () => {
      if(elements.paymentTerm.value!=="legacy") return;
      const totals = calculateTotals();
      elements.amountPaid.value = totals.total.toFixed(2);
      if (elements.paymentMethod.value === "credit") elements.paymentMethod.value = "cash";
      setDirty(true);
      updateDynamicSummary();
    });

    [elements.discount, elements.tax, elements.amountPaid].forEach((input) => input.addEventListener("input", () => { setDirty(true); updateTotalsOnly(); }));
    elements.purchaseDate.addEventListener("change", () => { updateDateRules(); applyPaymentMethodDefaults(false); setDirty(true); updateDynamicSummary(); });
    elements.dueDate.addEventListener("change", () => { updateDateRules(); setDirty(true); updateDynamicSummary(); });
    [elements.paymentTerm,elements.paymentDuration,elements.paymentPeriod].forEach(el=>el.addEventListener("change",()=>{applyPaymentTerm();setDirty(true);updateDynamicSummary();}));
    elements.paymentMethod.addEventListener("change", () => { applyPaymentMethodDefaults(false); setDirty(true); updateDynamicSummary(); });

    elements.linesBody.addEventListener("input", (event) => {
      const input = event.target.closest("[data-line-field]");
      if (!input) return;
      const row = input.closest("[data-line]");
      const line = state.lines.get(row.dataset.line);
      if (!line) return;
      const field = input.dataset.lineField;
      let value = normalNumber(input.value);
      if (field === "quantity") value = Math.max(Math.trunc(value), 1);
      if (field === "unitCost") value = Math.max(value, 0);
      if (field === "lineDiscount") value = Math.min(Math.max(value, 0), normalNumber(line.quantity) * normalNumber(line.unitCost));
      line[field] = value;
      state.lines.set(row.dataset.line, line);
      const lineTotal = Math.max(normalNumber(line.quantity) * normalNumber(line.unitCost) - normalNumber(line.lineDiscount), 0);
      row.querySelector("[data-line-total]").textContent = A.money(lineTotal);
      setDirty(true);
      updateTotalsOnly();
    });

    elements.linesBody.addEventListener("keydown", (event) => {
      const input = event.target.closest("[data-line-field]");
      if (!input || event.key !== "Enter") return;
      event.preventDefault();
      const inputs = [...elements.linesBody.querySelectorAll("[data-line-field]")];
      const next = inputs[inputs.indexOf(input) + 1];
      (next || elements.productSearch).focus();
      (next || elements.productSearch).select?.();
    });

    elements.linesBody.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-line]");
      if (!button) return;
      const line = state.lines.get(button.dataset.removeLine);
      state.lines.delete(button.dataset.removeLine);
      renderLines();
      setDirty(true);
      if (line) A.showToast(`${line.name} removed from the invoice.`);
    });

    elements.productSearch.addEventListener("input", () => {
      cancelProductSearch();
      elements.productResults.innerHTML = "";
      elements.productResults.hidden = true;
      elements.productSearchStatus.textContent = elements.productSearch.value.trim() ? "Searching…" : "Ready";
      state.searchTimer = setTimeout(searchProducts, 120);
    });
    elements.productSearch.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!state.productResults.length) return;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        state.productActiveIndex = state.productActiveIndex < 0 ? (delta > 0 ? 0 : state.productResults.length - 1) : (state.productActiveIndex + delta + state.productResults.length) % state.productResults.length;
        setSearchActive(elements.productResults, state.productActiveIndex, "[data-product-result]");
      } else if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        if (event.repeat) return;
        if (state.productResults.length && !elements.productResults.hidden) {
          const selected = state.productActiveIndex >= 0 ? state.productResults[state.productActiveIndex] : state.productResults.find(p => p.exactCode && p.exactCodeCount === 1);
          if (selected) addProduct(selected);
        } else if (elements.productSearch.value.trim()) searchProducts({ selectExact: true });
      } else if (event.key === "Escape") {
        cancelProductSearch();
        elements.productResults.hidden = true;
      }
    });

    elements.supplierName.addEventListener("input", () => {
      if (state.selectedSupplier && elements.supplierName.value.trim() !== state.selectedSupplier.name) clearSelectedSupplier(true);
      setDirty(true);
      updateDynamicSummary();
      clearTimeout(state.supplierSearchTimer);
      state.supplierSearchTimer = setTimeout(searchSuppliers, 180);
    });
    elements.supplierName.addEventListener("focus", () => { clearTimeout(state.supplierSearchTimer); state.supplierSearchTimer = setTimeout(searchSuppliers, 80); });
    elements.supplierName.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!state.supplierResults.length) return;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        state.supplierActiveIndex = (state.supplierActiveIndex + delta + state.supplierResults.length) % state.supplierResults.length;
        setSearchActive(elements.supplierResults, state.supplierActiveIndex, "[data-supplier-result]");
      } else if (event.key === "Enter" && state.supplierResults.length && !elements.supplierResults.hidden) {
        event.preventDefault();
        selectSupplier(state.supplierResults[Math.max(state.supplierActiveIndex, 0)]);
      } else if (event.key === "Escape") {
        elements.supplierResults.hidden = true;
      }
    });

    elements.newSupplierButton.addEventListener("click", openSupplierForm);
    elements.supplierForm.addEventListener("submit", saveSupplier);
    elements.newProductButton.addEventListener("click", openQuickProductForm);
    elements.quickProductForm.addEventListener("submit", saveQuickProduct);

    elements.location.addEventListener("change", () => {
      const nextLocation = elements.location.value;
      if (state.lines.size && state.previousLocationId && nextLocation !== state.previousLocationId) {
        if (!confirm("Changing location will remove all invoice product lines because stock is location-specific. Continue?")) {
          elements.location.value = state.previousLocationId;
          return;
        }
        state.lines.clear();
        renderLines();
      }
      state.previousLocationId = elements.location.value;
      cancelProductSearch();
      elements.productSearch.value = "";
      elements.productResults.hidden = true;
      elements.productResults.innerHTML = "";
      setDirty(true);
      updateDynamicSummary();
    });

    elements.form.addEventListener("input", (event) => {
      if (event.target.closest("[data-line-field]") || event.target === elements.supplierName || [elements.discount, elements.tax, elements.amountPaid].includes(event.target)) return;
      setDirty(true);
      updateDynamicSummary();
    });

    document.addEventListener("keydown", (event) => {
      if (!modalIsOpen() || state.saving) return;
      if (event.key === "F2") { event.preventDefault(); elements.productSearch.focus(); elements.productSearch.select(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); savePurchase(false); }
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); savePurchase(true); }
    });

    window.addEventListener("beforeunload", (event) => {
      if (!state.dirty || state.saving) return;
      event.preventDefault();
      event.returnValue = "";
    });

    document.addEventListener("click", (event) => {
      if (!event.target.closest(".supplier-picker")) elements.supplierResults.hidden = true;
      if (!event.target.closest(".product-search-box")) { cancelProductSearch(); elements.productResults.hidden = true; }
    });

    elements.body.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action-menu]");
      if (!button) return;
      const invoice = state.invoices.find((item) => String(item._id) === button.dataset.actionMenu);
      if (invoice) actionForInvoice(button, invoice);
    });
  }

  async function initialise() {
    bindEvents();
    try {
      await loadMeta();
      updateDynamicSummary();
      await loadInvoices();
      let refreshing=false, pending=false, timer=null, lastStart=0;
      const MIN_REFRESH_MS=3000, FALLBACK_MS=30000;
      function detailPaymentDirty(){
        const form=document.getElementById("supplier-payment-form");
        return !!form&&(form.matches(":focus-within")||Array.from(form.elements).some(e=>e.name!=="method"&&e.name&&e.value!==e.defaultValue));
      }
      function scheduleMonitoringRefresh(){
        pending=true;
        if(timer!==null||refreshing||document.hidden)return;
        timer=setTimeout(()=>{timer=null;void refreshMonitoring();},Math.max(400,MIN_REFRESH_MS-(Date.now()-lastStart)));
      }
      async function refreshMonitoring(){
        if(!pending||document.hidden||refreshing)return;
        if(listBusy||state.saving||state.recordingPayment||amendmentBusy||modalIsOpen()||!byId("posted-amendment-modal").hidden||!byId("supplier-payment-centre-modal").hidden||!byId("invoice-amendment-history-modal").hidden||!byId("supplier-finance-modal").hidden){
          timer=setTimeout(()=>{timer=null;void refreshMonitoring();},MIN_REFRESH_MS);return;
        }
        pending=false;refreshing=true;lastStart=Date.now();
        try{
          await loadInvoices(true);
          const modal=document.getElementById("purchase-detail-modal");
          if(!modal.hidden&&state.detail&&!detailPaymentDirty())await showDetails(state.detail._id,true);
        }finally{refreshing=false;if(pending)scheduleMonitoringRefresh();}
      }
      function connectMonitoringSocket(){
        const socket=window.SambethelRealtime?.socket;
        if(!socket)return;
        socket.off("invoice-monitoring:changed",scheduleMonitoringRefresh);
        socket.on("invoice-monitoring:changed",scheduleMonitoringRefresh);
        socket.off("connect",scheduleMonitoringRefresh);
        socket.on("connect",scheduleMonitoringRefresh);
      }
      connectMonitoringSocket();document.addEventListener("sambethel:realtime-ready",connectMonitoringSocket,{once:true});
      document.addEventListener("visibilitychange",()=>{if(!document.hidden)scheduleMonitoringRefresh();});
      setInterval(()=>{if(!document.hidden)scheduleMonitoringRefresh();},FALLBACK_MS);
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
