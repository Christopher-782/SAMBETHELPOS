(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    user: null,
    locations: [],
    categories: [],
    expenses: [],
    page: 1,
    limit: 20,
    pagination: {},
    editingId: null,
    detail: null,
  };

  const E = {
    filterForm: document.getElementById("expense-filter-form"),
    search: document.getElementById("expense-search"),
    locationFilter: document.getElementById("expense-location-filter"),
    categoryFilter: document.getElementById("expense-category-filter"),
    statusFilter: document.getElementById("expense-status-filter"),
    dateFrom: document.getElementById("expense-date-from"),
    dateTo: document.getElementById("expense-date-to"),
    pageSize: document.getElementById("expense-page-size"),
    body: document.getElementById("expense-table-body"),
    resultLabel: document.getElementById("expense-result-label"),
    paginationLabel: document.getElementById("expense-pagination-label"),
    previous: document.getElementById("expense-previous"),
    next: document.getElementById("expense-next"),
    total: document.getElementById("expense-total"),
    postedCount: document.getElementById("expense-posted-count"),
    voidedCount: document.getElementById("expense-voided-count"),
    topCategory: document.getElementById("expense-top-category"),
    topCategoryTotal: document.getElementById("expense-top-category-total"),
    newButton: document.getElementById("new-expense-button"),
    printList: document.getElementById("print-expense-list"),
    form: document.getElementById("expense-form"),
    formTitle: document.getElementById("expense-form-title"),
    location: document.getElementById("expense-location"),
    date: document.getElementById("expense-date"),
    category: document.getElementById("expense-category"),
    categoryOptions: document.getElementById("expense-category-options"),
    description: document.getElementById("expense-description"),
    vendor: document.getElementById("expense-vendor"),
    amount: document.getElementById("expense-amount"),
    tax: document.getElementById("expense-tax"),
    paymentMethod: document.getElementById("expense-payment-method"),
    paymentReference: document.getElementById("expense-payment-reference"),
    receiptNumber: document.getElementById("expense-receipt-number"),
    notes: document.getElementById("expense-notes"),
    editReasonField: document.getElementById("expense-edit-reason-field"),
    editReason: document.getElementById("expense-edit-reason"),
    formTotal: document.getElementById("expense-form-total"),
    detailTitle: document.getElementById("expense-detail-title"),
    detailBody: document.getElementById("expense-detail-body"),
    printDetail: document.getElementById("print-expense-detail"),
    locationLabel: document.getElementById("page-location-label"),
  };

  function locationOptions(includeAll = false) {
    return [
      ...(includeAll ? ['<option value="">All locations</option>'] : []),
      ...state.locations.map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await A.request("/expenses-api/meta");
    state.user = data.user;
    state.locations = data.locations || [];
    state.categories = data.categories || [];
    A.initialiseShell(state.user);

    E.locationFilter.innerHTML = locationOptions(true);
    E.location.innerHTML = locationOptions(false);
    E.categoryFilter.innerHTML = [
      '<option value="">All categories</option>',
      ...state.categories.map(
        (category) =>
          `<option value="${A.escapeHtml(category)}">${A.escapeHtml(
            category,
          )}</option>`,
      ),
    ].join("");
    E.categoryOptions.innerHTML = state.categories
      .map(
        (category) =>
          `<option value="${A.escapeHtml(category)}"></option>`,
      )
      .join("");

    if (state.locations.length === 1) {
      E.locationFilter.value = String(state.locations[0]._id);
      E.location.value = String(state.locations[0]._id);
      E.locationLabel.textContent = state.locations[0].name;
    }
  }

  function query() {
    return A.queryString({
      page: state.page,
      limit: state.limit,
      q: E.search.value.trim(),
      locationId: E.locationFilter.value,
      category: E.categoryFilter.value,
      status: E.statusFilter.value,
      dateFrom: E.dateFrom.value,
      dateTo: E.dateTo.value,
    });
  }

  async function loadExpenses() {
    E.body.innerHTML =
      '<tr><td colspan="10" class="accounting-loading">Loading expenses…</td></tr>';

    try {
      const data = await A.request(`/expenses-api?${query()}`);
      state.expenses = data.expenses || [];
      state.pagination = data.pagination || {};
      renderSummary(data.summary || {});
      renderRows();
      renderPagination();
    } catch (error) {
      E.body.innerHTML = `<tr><td colspan="10" class="accounting-empty">${A.escapeHtml(
        error.message,
      )}</td></tr>`;
      A.showToast(error.message, "error");
    }
  }

  function renderSummary(summary) {
    E.total.textContent = A.money(summary.postedTotal);
    E.postedCount.textContent = A.number(summary.postedCount);
    E.voidedCount.textContent = A.number(summary.voidedCount);

    if (summary.topCategory) {
      E.topCategory.textContent = summary.topCategory._id || "Uncategorised";
      E.topCategoryTotal.textContent = A.money(summary.topCategory.total);
    } else {
      E.topCategory.textContent = "—";
      E.topCategoryTotal.textContent = "No posted expenses.";
    }
  }

  function renderRows() {
    if (!state.expenses.length) {
      E.body.innerHTML =
        '<tr><td colspan="10" class="accounting-empty">No expenses match the selected filters.</td></tr>';
      E.resultLabel.textContent = "No expense records found.";
      return;
    }

    E.body.innerHTML = state.expenses
      .map(
        (expense) => `
          <tr>
            <td><button class="accounting-action-button" type="button" data-expense-menu="${expense._id}">Actions ▾</button></td>
            <td><strong>${A.escapeHtml(expense.expenseNumber)}</strong><small>${A.escapeHtml(expense.receiptNumber || "No receipt reference")}</small></td>
            <td>${A.date(expense.expenseDate)}</td>
            <td>${A.escapeHtml(expense.category)}</td>
            <td><strong>${A.escapeHtml(expense.description)}</strong><small>${A.escapeHtml(expense.notes || "")}</small></td>
            <td>${A.escapeHtml(expense.vendor || "—")}</td>
            <td>${A.escapeHtml(expense.location?.name || "—")}</td>
            <td>${A.escapeHtml(String(expense.paymentMethod || "").replaceAll("_", " "))}<small>${A.escapeHtml(expense.paymentReference || "")}</small></td>
            <td><span class="accounting-badge ${A.escapeHtml(expense.status)}">${A.escapeHtml(expense.status)}</span></td>
            <td class="numeric"><strong>${A.money(expense.totalAmount)}</strong></td>
          </tr>`,
      )
      .join("");

    E.resultLabel.textContent = state.pagination.viewAll
      ? `Viewing all ${A.number(state.pagination.totalRecords)} expenses`
      : `Page ${A.number(state.pagination.page)} of ${A.number(
          state.pagination.totalPages,
        )}`;
  }

  function renderPagination() {
    E.paginationLabel.textContent = state.pagination.viewAll
      ? `Viewing all ${A.number(state.pagination.totalRecords)} records`
      : `Page ${A.number(state.pagination.page || 1)} of ${A.number(
          state.pagination.totalPages || 1,
        )}`;
    E.previous.disabled = !state.pagination.hasPreviousPage;
    E.next.disabled = !state.pagination.hasNextPage;
    E.previous.hidden = Boolean(state.pagination.viewAll);
    E.next.hidden = Boolean(state.pagination.viewAll);
  }

  function updateFormTotal() {
    E.formTotal.textContent = A.money(
      (Number(E.amount.value) || 0) + (Number(E.tax.value) || 0),
    );
  }

  function clearForm() {
    state.editingId = null;
    E.form.reset();
    E.formTitle.textContent = "Record expense";
    E.date.value = A.todayInputValue();
    E.tax.value = "0";
    E.editReasonField.hidden = true;
    E.editReason.value = "";
    if (state.locations.length === 1) {
      E.location.value = String(state.locations[0]._id);
    }
    updateFormTotal();
  }

  function openCreate() {
    clearForm();
    A.openModal("expense-form-modal");
    setTimeout(() => E.category.focus(), 50);
  }

  async function openEdit(id) {
    try {
      const data = await A.request(`/expenses-api/${id}`);
      const expense = data.expense;

      if (expense.status !== "posted") {
        throw new Error("Voided expenses cannot be edited.");
      }

      clearForm();
      state.editingId = expense._id;
      E.formTitle.textContent = `Edit ${expense.expenseNumber}`;
      E.location.value = String(expense.location?._id || expense.location);
      E.date.value = A.dateInputValue(expense.expenseDate);
      E.category.value = expense.category || "";
      E.description.value = expense.description || "";
      E.vendor.value = expense.vendor || "";
      E.amount.value = Number(expense.amount) || 0;
      E.tax.value = Number(expense.taxAmount) || 0;
      E.paymentMethod.value = expense.paymentMethod || "cash";
      E.paymentReference.value = expense.paymentReference || "";
      E.receiptNumber.value = expense.receiptNumber || "";
      E.notes.value = expense.notes || "";
      E.editReasonField.hidden = false;
      updateFormTotal();
      A.openModal("expense-form-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function payload() {
    const data = {
      location: E.location.value,
      expenseDate: E.date.value,
      category: E.category.value.trim(),
      description: E.description.value.trim(),
      vendor: E.vendor.value.trim(),
      amount: Number(E.amount.value),
      taxAmount: Number(E.tax.value) || 0,
      paymentMethod: E.paymentMethod.value,
      paymentReference: E.paymentReference.value.trim(),
      receiptNumber: E.receiptNumber.value.trim(),
      notes: E.notes.value.trim(),
    };

    if (state.editingId) {
      data.reason = E.editReason.value.trim();
    }

    return data;
  }

  async function saveExpense(event) {
    event.preventDefault();

    try {
      const data = payload();

      if (state.editingId && data.reason.length < 3) {
        throw new Error("Enter a clear reason for editing this expense.");
      }

      await A.request(
        state.editingId
          ? `/expenses-api/${state.editingId}`
          : "/expenses-api",
        {
          method: state.editingId ? "PATCH" : "POST",
          body: JSON.stringify(data),
        },
      );

      A.closeModal("expense-form-modal");
      A.showToast(
        state.editingId
          ? "Expense updated and audit history recorded."
          : "Expense recorded successfully.",
      );
      await loadMeta();
      await loadExpenses();
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  async function showDetails(id) {
    try {
      const data = await A.request(`/expenses-api/${id}`);
      state.detail = data.expense;
      const expense = state.detail;

      E.detailTitle.textContent = expense.expenseNumber;
      E.detailBody.innerHTML = `
        <div class="statement-lines">
          <div class="statement-line"><span>Date</span><span>${A.date(expense.expenseDate)}</span></div>
          <div class="statement-line"><span>Location</span><span>${A.escapeHtml(expense.location?.name || "—")}</span></div>
          <div class="statement-line"><span>Category</span><span>${A.escapeHtml(expense.category)}</span></div>
          <div class="statement-line"><span>Description</span><span>${A.escapeHtml(expense.description)}</span></div>
          <div class="statement-line"><span>Vendor / payee</span><span>${A.escapeHtml(expense.vendor || "—")}</span></div>
          <div class="statement-line"><span>Payment method</span><span>${A.escapeHtml(String(expense.paymentMethod).replaceAll("_", " "))}</span></div>
          <div class="statement-line"><span>Payment reference</span><span>${A.escapeHtml(expense.paymentReference || "—")}</span></div>
          <div class="statement-line"><span>Receipt number</span><span>${A.escapeHtml(expense.receiptNumber || "—")}</span></div>
          <div class="statement-line"><span>Amount</span><span>${A.money(expense.amount)}</span></div>
          <div class="statement-line"><span>Tax</span><span>${A.money(expense.taxAmount)}</span></div>
          <div class="statement-line final"><span>Total expense</span><span>${A.money(expense.totalAmount)}</span></div>
        </div>
        ${expense.notes ? `<p style="margin-top:16px;color:#667085">${A.escapeHtml(expense.notes)}</p>` : ""}
        ${expense.voidReason ? `<p style="margin-top:16px;color:#b42318"><strong>Void reason:</strong> ${A.escapeHtml(expense.voidReason)}</p>` : ""}`;
      A.openModal("expense-detail-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function printExpense(expense = state.detail) {
    if (!expense) return;
    const win = window.open("", "_blank", "width=760,height=720");
    if (!win) {
      A.showToast("Allow pop-ups to print the expense.", "error");
      return;
    }

    win.document.write(`<!doctype html><html><head><title>${A.escapeHtml(
      expense.expenseNumber,
    )}</title><style>body{font-family:Arial,sans-serif;padding:30px;color:#111}h1{color:#076832}.row{display:flex;justify-content:space-between;padding:9px;border-bottom:1px solid #ddd}.total{font-size:20px;font-weight:bold;background:#eaf8f0}</style></head><body><h1>Sambethel Superstore</h1><h2>Expense Record ${A.escapeHtml(
      expense.expenseNumber,
    )}</h2><div class="row"><span>Date</span><b>${A.date(
      expense.expenseDate,
    )}</b></div><div class="row"><span>Location</span><b>${A.escapeHtml(
      expense.location?.name || "",
    )}</b></div><div class="row"><span>Category</span><b>${A.escapeHtml(
      expense.category,
    )}</b></div><div class="row"><span>Description</span><b>${A.escapeHtml(
      expense.description,
    )}</b></div><div class="row"><span>Vendor</span><b>${A.escapeHtml(
      expense.vendor || "—",
    )}</b></div><div class="row"><span>Amount</span><b>${A.money(
      expense.amount,
    )}</b></div><div class="row"><span>Tax</span><b>${A.money(
      expense.taxAmount,
    )}</b></div><div class="row total"><span>Total</span><b>${A.money(
      expense.totalAmount,
    )}</b></div><script>window.onload=()=>window.print()</script></body></html>`);
    win.document.close();
  }

  function showActions(button, expense) {
    const actions = [
      { label: "View details", onClick: () => showDetails(expense._id) },
      {
        label: "Print expense",
        onClick: async () => {
          const data = await A.request(`/expenses-api/${expense._id}`);
          printExpense(data.expense);
        },
      },
    ];

    if (expense.status === "posted") {
      actions.push(
        { label: "Edit expense", onClick: () => openEdit(expense._id) },
        {
          label: "Void expense",
          danger: true,
          onClick: async () => {
            const reason = prompt(
              "Enter the reason for voiding this expense:",
            );
            if (!reason) return;

            try {
              await A.request(`/expenses-api/${expense._id}/void`, {
                method: "POST",
                body: JSON.stringify({ reason }),
              });
              A.showToast("Expense voided and excluded from P&L.");
              loadExpenses();
            } catch (error) {
              A.showToast(error.message, "error");
            }
          },
        },
      );
    }

    A.actionMenu(button, actions);
  }

  function bindEvents() {
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () =>
        A.closeModal(button.dataset.closeModal),
      );
    });

    E.newButton.addEventListener("click", openCreate);
    E.printList.addEventListener("click", () => window.print());
    E.form.addEventListener("submit", saveExpense);
    E.amount.addEventListener("input", updateFormTotal);
    E.tax.addEventListener("input", updateFormTotal);
    E.printDetail.addEventListener("click", () => printExpense());

    E.filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      state.page = 1;
      state.limit = E.pageSize.value;
      loadExpenses();
    });
    E.pageSize.addEventListener("change", () => {
      state.page = 1;
      state.limit = E.pageSize.value;
      loadExpenses();
    });
    E.previous.addEventListener("click", () => {
      state.page -= 1;
      loadExpenses();
    });
    E.next.addEventListener("click", () => {
      state.page += 1;
      loadExpenses();
    });

    E.body.addEventListener("click", (event) => {
      const button = event.target.closest("[data-expense-menu]");
      if (!button) return;
      const expense = state.expenses.find(
        (item) => String(item._id) === button.dataset.expenseMenu,
      );
      if (expense) showActions(button, expense);
    });
  }

  async function initialise() {
    bindEvents();
    try {
      await loadMeta();
      await loadExpenses();
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
