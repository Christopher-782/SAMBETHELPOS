(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    meta: null,
    staff: [],
    page: 1,
    limit: 20,
    pagination: {},
    editingId: null,
    detail: null,
  };

  const E = {
    filterForm: document.getElementById("hr-filter-form"),
    search: document.getElementById("hr-search"),
    locationFilter: document.getElementById("hr-location-filter"),
    departmentFilter: document.getElementById("hr-department-filter"),
    statusFilter: document.getElementById("hr-status-filter"),
    pageSize: document.getElementById("hr-page-size"),
    body: document.getElementById("hr-table-body"),
    resultLabel: document.getElementById("hr-result-label"),
    paginationLabel: document.getElementById("hr-pagination-label"),
    previous: document.getElementById("hr-previous"),
    next: document.getElementById("hr-next"),
    activeStaff: document.getElementById("hr-active-staff"),
    onLeave: document.getElementById("hr-on-leave"),
    departments: document.getElementById("hr-departments"),
    totalStaff: document.getElementById("hr-total-staff"),
    newButton: document.getElementById("new-staff-button"),
    printList: document.getElementById("print-staff-list"),
    form: document.getElementById("staff-form"),
    formTitle: document.getElementById("staff-form-title"),
    staffNumber: document.getElementById("staff-number"),
    firstName: document.getElementById("staff-first-name"),
    middleName: document.getElementById("staff-middle-name"),
    lastName: document.getElementById("staff-last-name"),
    gender: document.getElementById("staff-gender"),
    dateOfBirth: document.getElementById("staff-date-of-birth"),
    phone: document.getElementById("staff-phone"),
    email: document.getElementById("staff-email"),
    address: document.getElementById("staff-address"),
    passport: document.getElementById("staff-passport"),
    department: document.getElementById("staff-department"),
    departmentOptions: document.getElementById("staff-department-options"),
    jobTitle: document.getElementById("staff-job-title"),
    location: document.getElementById("staff-location"),
    employmentType: document.getElementById("staff-employment-type"),
    employmentStatus: document.getElementById("staff-employment-status"),
    hireDate: document.getElementById("staff-hire-date"),
    terminationDate: document.getElementById("staff-termination-date"),
    monthlySalary: document.getElementById("staff-monthly-salary"),
    userAccount: document.getElementById("staff-user-account"),
    supervisor: document.getElementById("staff-supervisor"),
    nationalId: document.getElementById("staff-national-id"),
    bankName: document.getElementById("staff-bank-name"),
    bankAccountName: document.getElementById("staff-bank-account-name"),
    bankAccountNumber: document.getElementById("staff-bank-account-number"),
    nextOfKinName: document.getElementById("staff-next-of-kin-name"),
    nextOfKinRelationship: document.getElementById(
      "staff-next-of-kin-relationship",
    ),
    nextOfKinPhone: document.getElementById("staff-next-of-kin-phone"),
    notes: document.getElementById("staff-notes"),
    detailTitle: document.getElementById("staff-detail-title"),
    detailBody: document.getElementById("staff-detail-body"),
    printDetail: document.getElementById("print-staff-detail"),
    pageLocationLabel: document.getElementById("page-location-label"),
  };

  function titleCase(value) {
    return String(value || "")
      .replaceAll("_", " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }

  function options(items, labeler = titleCase, includeBlank = false) {
    return [
      ...(includeBlank ? ['<option value="">All</option>'] : []),
      ...items.map(
        (item) =>
          `<option value="${A.escapeHtml(item._id || item)}">${A.escapeHtml(
            labeler(item),
          )}</option>`,
      ),
    ].join("");
  }

  function userName(user) {
    return (
      [user?.firstName, user?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      user?.username ||
      ""
    );
  }

  async function loadMeta() {
    const data = await A.request("/hr-api/meta");
    state.meta = data;
    A.initialiseShell(data.user);
    E.pageLocationLabel.textContent = "Director / Admin only";

    E.locationFilter.innerHTML = [
      '<option value="">All locations</option>',
      ...data.locations.map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}</option>`,
      ),
    ].join("");
    E.location.innerHTML = data.locations
      .map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}</option>`,
      )
      .join("");
    E.departmentFilter.innerHTML = [
      '<option value="">All departments</option>',
      ...data.departments.map(
        (department) =>
          `<option value="${A.escapeHtml(department)}">${A.escapeHtml(
            department,
          )}</option>`,
      ),
    ].join("");
    E.departmentOptions.innerHTML = data.departments
      .map(
        (department) =>
          `<option value="${A.escapeHtml(department)}"></option>`,
      )
      .join("");
    E.statusFilter.innerHTML = [
      '<option value="">All statuses</option>',
      ...data.employmentStatuses.map(
        (status) =>
          `<option value="${A.escapeHtml(status)}">${A.escapeHtml(
            titleCase(status),
          )}</option>`,
      ),
    ].join("");
    E.gender.innerHTML = options(data.genders);
    E.employmentType.innerHTML = options(data.employmentTypes);
    E.employmentStatus.innerHTML = options(data.employmentStatuses);
    E.userAccount.innerHTML = [
      '<option value="">No linked account</option>',
      ...data.users.map(
        (user) =>
          `<option value="${A.escapeHtml(user._id)}">${A.escapeHtml(
            `${userName(user)} · ${A.roleLabel(user.role)}`,
          )}</option>`,
      ),
    ].join("");
    E.supervisor.innerHTML = [
      '<option value="">No supervisor selected</option>',
      ...data.users.map(
        (user) =>
          `<option value="${A.escapeHtml(user._id)}">${A.escapeHtml(
            `${userName(user)} · ${A.roleLabel(user.role)}`,
          )}</option>`,
      ),
    ].join("");
  }

  function queryString() {
    return A.queryString({
      page: state.page,
      limit: state.limit,
      q: E.search.value.trim(),
      locationId: E.locationFilter.value,
      department: E.departmentFilter.value,
      status: E.statusFilter.value,
    });
  }

  async function loadStaff() {
    E.body.innerHTML =
      '<tr><td colspan="11" class="accounting-loading">Loading staff…</td></tr>';

    try {
      const data = await A.request(`/hr-api/staff?${queryString()}`);
      state.staff = data.staff || [];
      state.pagination = data.pagination || {};
      renderSummary(data.summary || {});
      renderRows();
      renderPagination();
    } catch (error) {
      E.body.innerHTML = `<tr><td colspan="11" class="accounting-empty">${A.escapeHtml(
        error.message,
      )}</td></tr>`;
      A.showToast(error.message, "error");
    }
  }

  function renderSummary(summary) {
    E.activeStaff.textContent = A.number(summary.activeStaff);
    E.onLeave.textContent = A.number(summary.onLeaveStaff);
    E.departments.textContent = A.number(summary.departments);
    E.totalStaff.textContent = A.number(summary.totalStaff);
  }

  function initials(person) {
    return `${String(person.firstName || "").charAt(0)}${String(
      person.lastName || "",
    ).charAt(0)}`.toUpperCase();
  }

  function passportMarkup(person, className = "hr-passport-thumb") {
    if (person.passportUrl) {
      return `<div class="${className}"><img src="${A.escapeHtml(
        person.passportUrl,
      )}" alt="Passport photograph of ${A.escapeHtml(
        `${person.firstName} ${person.lastName}`,
      )}"></div>`;
    }

    return `<div class="${className}"><span class="hr-passport-placeholder">${A.escapeHtml(
      initials(person),
    )}</span></div>`;
  }

  function renderRows() {
    if (!state.staff.length) {
      E.body.innerHTML =
        '<tr><td colspan="11" class="accounting-empty">No staff match the selected filters.</td></tr>';
      E.resultLabel.textContent = "No staff records found.";
      return;
    }

    E.body.innerHTML = state.staff
      .map(
        (person) => `
          <tr>
            <td><button class="accounting-action-button" type="button" data-staff-menu="${person._id}">Actions ▾</button></td>
            <td>${passportMarkup(person)}</td>
            <td><button class="hr-name-button" type="button" data-view-staff="${
              person._id
            }"><strong>${A.escapeHtml(
              `${person.firstName} ${person.middleName || ""} ${
                person.lastName
              }`.replace(/\s+/g, " "),
            )}</strong><small>${A.escapeHtml(person.email || "")}</small></button></td>
            <td>${A.escapeHtml(person.staffNumber)}</td>
            <td>${A.escapeHtml(person.department)}</td>
            <td>${A.escapeHtml(person.jobTitle)}</td>
            <td>${A.escapeHtml(person.location?.name || "—")}</td>
            <td>${A.escapeHtml(titleCase(person.employmentType))}</td>
            <td><span class="accounting-badge ${
              person.employmentStatus === "active"
                ? "posted"
                : person.employmentStatus === "terminated"
                  ? "voided"
                  : "draft"
            }">${A.escapeHtml(titleCase(person.employmentStatus))}</span></td>
            <td>${A.escapeHtml(person.phone)}</td>
            <td>${A.date(person.hireDate)}</td>
          </tr>`,
      )
      .join("");

    E.resultLabel.textContent = state.pagination.viewAll
      ? `Viewing all ${A.number(state.pagination.totalRecords)} staff`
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

  function clearForm() {
    state.editingId = null;
    E.form.reset();
    E.formTitle.textContent = "Add staff";
    E.hireDate.value = A.todayInputValue();
    E.monthlySalary.value = "0";
    E.gender.value = "prefer_not_to_say";
    E.employmentType.value = "permanent";
    E.employmentStatus.value = "active";
    if (state.meta?.locations?.length === 1) {
      E.location.value = String(state.meta.locations[0]._id);
    }
  }

  function openCreate() {
    clearForm();
    A.openModal("staff-form-modal");
    setTimeout(() => E.staffNumber.focus(), 50);
  }

  function setSelectValue(element, value) {
    element.value = value ? String(value._id || value) : "";
  }

  async function openEdit(id) {
    try {
      const data = await A.request(`/hr-api/staff/${id}`);
      const person = data.staff;
      clearForm();
      state.editingId = person._id;
      E.formTitle.textContent = `Edit ${person.firstName} ${person.lastName}`;
      E.staffNumber.value = person.staffNumber || "";
      E.firstName.value = person.firstName || "";
      E.middleName.value = person.middleName || "";
      E.lastName.value = person.lastName || "";
      E.gender.value = person.gender || "prefer_not_to_say";
      E.dateOfBirth.value = A.dateInputValue(person.dateOfBirth);
      E.phone.value = person.phone || "";
      E.email.value = person.email || "";
      E.address.value = person.address || "";
      E.department.value = person.department || "";
      E.jobTitle.value = person.jobTitle || "";
      setSelectValue(E.location, person.location);
      E.employmentType.value = person.employmentType || "permanent";
      E.employmentStatus.value = person.employmentStatus || "active";
      E.hireDate.value = A.dateInputValue(person.hireDate);
      E.terminationDate.value = A.dateInputValue(person.terminationDate);
      E.monthlySalary.value = Number(person.monthlySalary) || 0;
      setSelectValue(E.userAccount, person.userAccount);
      setSelectValue(E.supervisor, person.supervisor);
      E.nationalId.value = person.nationalIdNumber || "";
      E.bankName.value = person.bankName || "";
      E.bankAccountName.value = person.bankAccountName || "";
      E.bankAccountNumber.value = person.bankAccountNumber || "";
      E.nextOfKinName.value = person.nextOfKinName || "";
      E.nextOfKinRelationship.value =
        person.nextOfKinRelationship || "";
      E.nextOfKinPhone.value = person.nextOfKinPhone || "";
      E.notes.value = person.notes || "";
      A.openModal("staff-form-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function buildFormData() {
    const formData = new FormData();
    const values = {
      staffNumber: E.staffNumber.value.trim(),
      firstName: E.firstName.value.trim(),
      middleName: E.middleName.value.trim(),
      lastName: E.lastName.value.trim(),
      gender: E.gender.value,
      dateOfBirth: E.dateOfBirth.value,
      phone: E.phone.value.trim(),
      email: E.email.value.trim(),
      address: E.address.value.trim(),
      department: E.department.value.trim(),
      jobTitle: E.jobTitle.value.trim(),
      location: E.location.value,
      employmentType: E.employmentType.value,
      employmentStatus: E.employmentStatus.value,
      hireDate: E.hireDate.value,
      terminationDate: E.terminationDate.value,
      monthlySalary: E.monthlySalary.value || "0",
      userAccount: E.userAccount.value,
      supervisor: E.supervisor.value,
      nationalIdNumber: E.nationalId.value.trim(),
      bankName: E.bankName.value.trim(),
      bankAccountName: E.bankAccountName.value.trim(),
      bankAccountNumber: E.bankAccountNumber.value.trim(),
      nextOfKinName: E.nextOfKinName.value.trim(),
      nextOfKinRelationship: E.nextOfKinRelationship.value.trim(),
      nextOfKinPhone: E.nextOfKinPhone.value.trim(),
      notes: E.notes.value.trim(),
    };

    Object.entries(values).forEach(([key, value]) => {
      formData.append(key, value);
    });

    if (E.passport.files[0]) {
      formData.append("passport", E.passport.files[0]);
    }

    return formData;
  }

  async function saveStaff(event) {
    event.preventDefault();
    const submit = E.form.querySelector('button[type="submit"]');
    submit.disabled = true;

    try {
      const response = await fetch(
        state.editingId
          ? `/hr-api/staff/${state.editingId}`
          : "/hr-api/staff",
        {
          method: state.editingId ? "PATCH" : "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
          body: buildFormData(),
        },
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.message || "Unable to save staff record.");
      }

      A.closeModal("staff-form-modal");
      A.showToast(
        state.editingId
          ? "Staff record updated."
          : "Staff record created.",
      );
      await loadMeta();
      await loadStaff();
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      submit.disabled = false;
    }
  }

  function detailItem(label, value) {
    return `<div class="management-detail-item"><span>${A.escapeHtml(
      label,
    )}</span><strong>${A.escapeHtml(value || "—")}</strong></div>`;
  }

  async function showDetails(id) {
    try {
      const data = await A.request(`/hr-api/staff/${id}`);
      const person = data.staff;
      state.detail = person;
      E.detailTitle.textContent = `${person.firstName} ${person.lastName}`;

      E.detailBody.innerHTML = `
        <div class="hr-profile-header">
          ${passportMarkup(person, "hr-profile-passport")}
          <div class="hr-profile-name">
            <h3>${A.escapeHtml(
              `${person.firstName} ${person.middleName || ""} ${
                person.lastName
              }`.replace(/\s+/g, " "),
            )}</h3>
            <p><strong>${A.escapeHtml(person.staffNumber)}</strong></p>
            <p>${A.escapeHtml(person.jobTitle)} · ${A.escapeHtml(
              person.department,
            )}</p>
            <p>${A.escapeHtml(person.location?.name || "—")}</p>
            <span class="accounting-badge ${
              person.employmentStatus === "active"
                ? "posted"
                : person.employmentStatus === "terminated"
                  ? "voided"
                  : "draft"
            }">${A.escapeHtml(titleCase(person.employmentStatus))}</span>
          </div>
        </div>
        <section class="hr-detail-section"><h4>Personal information</h4><div class="management-detail-grid">
          ${detailItem("Gender", titleCase(person.gender))}
          ${detailItem("Date of birth", A.date(person.dateOfBirth))}
          ${detailItem("Phone", person.phone)}
          ${detailItem("Email", person.email)}
          <div class="management-detail-item" style="grid-column:1/-1"><span>Address</span><p>${A.escapeHtml(
            person.address || "—",
          )}</p></div>
        </div></section>
        <section class="hr-detail-section"><h4>Employment information</h4><div class="management-detail-grid">
          ${detailItem("Department", person.department)}
          ${detailItem("Job title", person.jobTitle)}
          ${detailItem("Employment type", titleCase(person.employmentType))}
          ${detailItem("Employment status", titleCase(person.employmentStatus))}
          ${detailItem("Hire date", A.date(person.hireDate))}
          ${detailItem("Termination date", A.date(person.terminationDate))}
          ${detailItem("Supervisor", userName(person.supervisor))}
          ${detailItem("Linked user account", userName(person.userAccount))}
          ${detailItem("National ID", person.nationalIdNumber)}
        </div></section>
        <section class="hr-detail-section hr-sensitive"><h4>Payroll and bank information</h4><div class="management-detail-grid" style="padding:14px">
          ${detailItem("Monthly salary", A.money(person.monthlySalary))}
          ${detailItem("Bank name", person.bankName)}
          ${detailItem("Account name", person.bankAccountName)}
          ${detailItem("Account number", person.bankAccountNumber)}
        </div></section>
        <section class="hr-detail-section"><h4>Next of kin</h4><div class="management-detail-grid">
          ${detailItem("Name", person.nextOfKinName)}
          ${detailItem("Relationship", person.nextOfKinRelationship)}
          ${detailItem("Phone", person.nextOfKinPhone)}
        </div></section>
        ${
          person.notes
            ? `<section class="hr-detail-section"><h4>Notes</h4><div class="management-detail-item"><p>${A.escapeHtml(
                person.notes,
              )}</p></div></section>`
            : ""
        }`;
      A.openModal("staff-detail-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function printProfile() {
    const person = state.detail;
    if (!person) return;
    const win = window.open("", "_blank", "width=900,height=760");
    if (!win) {
      A.showToast("Allow pop-ups to print the staff profile.", "error");
      return;
    }

    win.document.write(`<!doctype html><html><head><title>${A.escapeHtml(
      person.staffNumber,
    )}</title><style>body{font-family:Arial,sans-serif;padding:30px;color:#111}h1{color:#076832}.head{display:flex;gap:22px;align-items:start}.photo{width:120px;height:145px;object-fit:cover;border:1px solid #ccc}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px}.item{padding:9px;border:1px solid #ddd}.item span{display:block;color:#666;font-size:11px}.item b{display:block;margin-top:4px}</style></head><body><h1>Sambethel Superstore</h1><h2>Staff Profile</h2><div class="head">${
      person.passportUrl
        ? `<img class="photo" src="${A.escapeHtml(person.passportUrl)}">`
        : ""
    }<div><h2>${A.escapeHtml(
      `${person.firstName} ${person.lastName}`,
    )}</h2><p>${A.escapeHtml(person.staffNumber)}</p><p>${A.escapeHtml(
      person.jobTitle,
    )} · ${A.escapeHtml(person.department)}</p></div></div><div class="grid">
    <div class="item"><span>Location</span><b>${A.escapeHtml(
      person.location?.name || "—",
    )}</b></div><div class="item"><span>Status</span><b>${A.escapeHtml(
      titleCase(person.employmentStatus),
    )}</b></div><div class="item"><span>Phone</span><b>${A.escapeHtml(
      person.phone,
    )}</b></div><div class="item"><span>Email</span><b>${A.escapeHtml(
      person.email || "—",
    )}</b></div><div class="item"><span>Hire date</span><b>${A.date(
      person.hireDate,
    )}</b></div><div class="item"><span>Employment type</span><b>${A.escapeHtml(
      titleCase(person.employmentType),
    )}</b></div></div><script>window.onload=()=>window.print()</script></body></html>`);
    win.document.close();
  }

  function showActions(button, person) {
    A.actionMenu(button, [
      { label: "View staff details", onClick: () => showDetails(person._id) },
      { label: "Edit staff", onClick: () => openEdit(person._id) },
      {
        label: "Archive staff",
        danger: true,
        onClick: async () => {
          if (
            !confirm(
              `Archive ${person.firstName} ${person.lastName}'s staff record?`,
            )
          ) {
            return;
          }

          try {
            await A.request(`/hr-api/staff/${person._id}`, {
              method: "DELETE",
            });
            A.showToast("Staff record archived.");
            loadStaff();
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      },
    ]);
  }

  function bindEvents() {
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () =>
        A.closeModal(button.dataset.closeModal),
      );
    });

    E.newButton.addEventListener("click", openCreate);
    E.printList.addEventListener("click", () => window.print());
    E.form.addEventListener("submit", saveStaff);
    E.printDetail.addEventListener("click", printProfile);

    E.filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      state.page = 1;
      state.limit = E.pageSize.value;
      loadStaff();
    });
    E.pageSize.addEventListener("change", () => {
      state.page = 1;
      state.limit = E.pageSize.value;
      loadStaff();
    });
    E.previous.addEventListener("click", () => {
      state.page -= 1;
      loadStaff();
    });
    E.next.addEventListener("click", () => {
      state.page += 1;
      loadStaff();
    });

    E.body.addEventListener("click", (event) => {
      const viewButton = event.target.closest("[data-view-staff]");
      if (viewButton) {
        showDetails(viewButton.dataset.viewStaff);
        return;
      }

      const menuButton = event.target.closest("[data-staff-menu]");
      if (!menuButton) return;
      const person = state.staff.find(
        (item) => String(item._id) === menuButton.dataset.staffMenu,
      );
      if (person) showActions(menuButton, person);
    });
  }

  async function initialise() {
    bindEvents();
    try {
      await loadMeta();
      await loadStaff();
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
