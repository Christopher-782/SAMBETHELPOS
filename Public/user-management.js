(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    meta: null,
    users: [],
    locations: [],
    userPage: 1,
    userLimit: 20,
    userPagination: {},
    locationPage: 1,
    locationLimit: 20,
    locationPagination: {},
    editingUserId: null,
    editingLocationId: null,
  };

  const E = {
    userFilterForm: document.getElementById("user-filter-form"),
    userSearch: document.getElementById("user-search"),
    userRoleFilter: document.getElementById("user-role-filter"),
    userLocationFilter: document.getElementById("user-location-filter"),
    userActiveFilter: document.getElementById("user-active-filter"),
    userPageSize: document.getElementById("user-page-size"),
    userBody: document.getElementById("user-table-body"),
    userResultLabel: document.getElementById("user-result-label"),
    userPaginationLabel: document.getElementById("user-pagination-label"),
    userPrevious: document.getElementById("user-previous"),
    userNext: document.getElementById("user-next"),

    locationFilterForm: document.getElementById("location-filter-form"),
    locationSearch: document.getElementById("location-search"),
    locationTypeFilter: document.getElementById("location-type-filter"),
    locationActiveFilter: document.getElementById("location-active-filter"),
    locationPageSize: document.getElementById("location-page-size"),
    locationBody: document.getElementById("location-table-body"),
    locationResultLabel: document.getElementById("location-result-label"),
    locationPaginationLabel: document.getElementById(
      "location-pagination-label",
    ),
    locationPrevious: document.getElementById("location-previous"),
    locationNext: document.getElementById("location-next"),

    summaryActiveUsers: document.getElementById("summary-active-users"),
    summaryInactiveUsers: document.getElementById(
      "summary-inactive-users",
    ),
    summaryActiveLocations: document.getElementById(
      "summary-active-locations",
    ),
    summaryTotalLocations: document.getElementById(
      "summary-total-locations",
    ),

    usersPanel: document.getElementById("users-panel"),
    locationsPanel: document.getElementById("locations-panel"),

    newUserButton: document.getElementById("new-user-button"),
    newLocationButton: document.getElementById("new-location-button"),

    userForm: document.getElementById("user-form"),
    userFormTitle: document.getElementById("user-form-title"),
    userFirstName: document.getElementById("user-first-name"),
    userLastName: document.getElementById("user-last-name"),
    userUsername: document.getElementById("user-username"),
    userEmail: document.getElementById("user-email"),
    userRole: document.getElementById("user-role"),
    userPasswordField: document.getElementById("user-password-field"),
    userPassword: document.getElementById("user-password"),
    userAllLocations: document.getElementById("user-all-locations"),
    userLocations: document.getElementById("user-locations"),
    userActive: document.getElementById("user-active"),

    locationForm: document.getElementById("location-form"),
    locationFormTitle: document.getElementById("location-form-title"),
    locationName: document.getElementById("location-name"),
    locationCode: document.getElementById("location-code"),
    locationType: document.getElementById("location-type"),
    locationRegion: document.getElementById("location-region"),
    locationAddress: document.getElementById("location-address"),
    locationActive: document.getElementById("location-active"),

    detailTitle: document.getElementById("management-detail-title"),
    detailBody: document.getElementById("management-detail-body"),
    pageLocationLabel: document.getElementById("page-location-label"),
  };

  function roleLabel(role) {
    return A.roleLabel(role);
  }

  function locationOptions(includeAll = false) {
    return [
      ...(includeAll ? ['<option value="">All locations</option>'] : []),
      ...(state.meta?.locations || []).map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}${location.code ? ` (${A.escapeHtml(location.code)})` : ""}${
            location.isActive ? "" : " — inactive"
          }</option>`,
      ),
    ].join("");
  }

  async function loadMeta() {
    const data = await A.request("/admin-api/meta");
    state.meta = data;
    A.initialiseShell(data.user);
    E.pageLocationLabel.textContent = "Director / Admin only";

    E.userRoleFilter.innerHTML = [
      '<option value="">All roles</option>',
      ...data.roles.map(
        (role) =>
          `<option value="${A.escapeHtml(role)}">${A.escapeHtml(
            roleLabel(role),
          )}</option>`,
      ),
    ].join("");
    E.userRole.innerHTML = data.roles
      .map(
        (role) =>
          `<option value="${A.escapeHtml(role)}">${A.escapeHtml(
            roleLabel(role),
          )}</option>`,
      )
      .join("");
    E.userLocationFilter.innerHTML = locationOptions(true);
    E.userLocations.innerHTML = locationOptions(false);
    E.locationTypeFilter.innerHTML = [
      '<option value="">All types</option>',
      ...data.locationTypes.map(
        (type) =>
          `<option value="${A.escapeHtml(type)}">${A.escapeHtml(
            type,
          )}</option>`,
      ),
    ].join("");
    E.locationType.innerHTML = data.locationTypes
      .map(
        (type) =>
          `<option value="${A.escapeHtml(type)}">${A.escapeHtml(
            type,
          )}</option>`,
      )
      .join("");
  }

  function userQuery() {
    return A.queryString({
      page: state.userPage,
      limit: state.userLimit,
      q: E.userSearch.value.trim(),
      role: E.userRoleFilter.value,
      locationId: E.userLocationFilter.value,
      active: E.userActiveFilter.value,
    });
  }

  function locationQuery() {
    return A.queryString({
      page: state.locationPage,
      limit: state.locationLimit,
      q: E.locationSearch.value.trim(),
      type: E.locationTypeFilter.value,
      active: E.locationActiveFilter.value,
    });
  }

  async function loadUsers() {
    E.userBody.innerHTML =
      '<tr><td colspan="8" class="accounting-loading">Loading users…</td></tr>';

    try {
      const data = await A.request(`/admin-api/users?${userQuery()}`);
      state.users = data.users || [];
      state.userPagination = data.pagination || {};
      renderUserSummary(data.summary || {});
      renderUsers();
      renderUserPagination();
    } catch (error) {
      E.userBody.innerHTML = `<tr><td colspan="8" class="accounting-empty">${A.escapeHtml(
        error.message,
      )}</td></tr>`;
      A.showToast(error.message, "error");
    }
  }

  async function loadLocations() {
    E.locationBody.innerHTML =
      '<tr><td colspan="8" class="accounting-loading">Loading locations…</td></tr>';

    try {
      const data = await A.request(
        `/admin-api/locations?${locationQuery()}`,
      );
      state.locations = data.locations || [];
      state.locationPagination = data.pagination || {};
      renderLocationSummary(data.summary || {});
      renderLocations();
      renderLocationPagination();
    } catch (error) {
      E.locationBody.innerHTML = `<tr><td colspan="8" class="accounting-empty">${A.escapeHtml(
        error.message,
      )}</td></tr>`;
      A.showToast(error.message, "error");
    }
  }

  function renderUserSummary(summary) {
    E.summaryActiveUsers.textContent = A.number(summary.activeUsers);
    E.summaryInactiveUsers.textContent = A.number(summary.inactiveUsers);
  }

  function renderLocationSummary(summary) {
    E.summaryActiveLocations.textContent = A.number(
      summary.activeLocations,
    );
    E.summaryTotalLocations.textContent = A.number(
      summary.totalLocations,
    );
  }

  function accessLabel(user) {
    if (user.hasAllLocationAccess) {
      return '<span class="management-location-tag">All locations</span>';
    }

    const locations = user.locationAccess || [];
    if (!locations.length) return "No locations";

    return `<div class="management-location-tags">${locations
      .map(
        (location) =>
          `<span class="management-location-tag">${A.escapeHtml(
            location.name || location,
          )}</span>`,
      )
      .join("")}</div>`;
  }

  function renderUsers() {
    if (!state.users.length) {
      E.userBody.innerHTML =
        '<tr><td colspan="8" class="accounting-empty">No users match the selected filters.</td></tr>';
      E.userResultLabel.textContent = "No users found.";
      return;
    }

    E.userBody.innerHTML = state.users
      .map(
        (user) => `
          <tr>
            <td><button class="accounting-action-button" type="button" data-user-menu="${user._id}">Actions ▾</button></td>
            <td><strong>${A.escapeHtml(
              `${user.firstName} ${user.lastName}`,
            )}</strong><small>${A.escapeHtml(user.email)}</small></td>
            <td>${A.escapeHtml(user.username)}</td>
            <td><span class="accounting-badge">${A.escapeHtml(
              roleLabel(user.role),
            )}</span></td>
            <td>${accessLabel(user)}</td>
            <td><span class="accounting-badge ${
              user.isActive ? "posted" : "voided"
            }">${user.isActive ? "Active" : "Inactive"}</span></td>
            <td>${A.dateTime(user.lastLoginAt)}</td>
            <td>${A.date(user.createdAt)}</td>
          </tr>`,
      )
      .join("");

    E.userResultLabel.textContent = state.userPagination.viewAll
      ? `Viewing all ${A.number(
          state.userPagination.totalRecords,
        )} users`
      : `Page ${A.number(state.userPagination.page)} of ${A.number(
          state.userPagination.totalPages,
        )}`;
  }

  function renderLocations() {
    if (!state.locations.length) {
      E.locationBody.innerHTML =
        '<tr><td colspan="8" class="accounting-empty">No locations match the selected filters.</td></tr>';
      E.locationResultLabel.textContent = "No locations found.";
      return;
    }

    E.locationBody.innerHTML = state.locations
      .map(
        (location) => `
          <tr>
            <td><button class="accounting-action-button" type="button" data-location-menu="${location._id}">Actions ▾</button></td>
            <td><strong>${A.escapeHtml(location.name)}</strong></td>
            <td>${A.escapeHtml(location.code)}</td>
            <td>${A.escapeHtml(location.type)}</td>
            <td>${A.escapeHtml(location.region)}</td>
            <td>${A.escapeHtml(location.address)}</td>
            <td class="numeric">${A.number(
              location.assignedActiveUsers,
            )}</td>
            <td><span class="accounting-badge ${
              location.isActive ? "posted" : "voided"
            }">${location.isActive ? "Active" : "Inactive"}</span></td>
          </tr>`,
      )
      .join("");

    E.locationResultLabel.textContent = state.locationPagination.viewAll
      ? `Viewing all ${A.number(
          state.locationPagination.totalRecords,
        )} locations`
      : `Page ${A.number(
          state.locationPagination.page,
        )} of ${A.number(state.locationPagination.totalPages)}`;
  }

  function renderUserPagination() {
    E.userPaginationLabel.textContent = state.userPagination.viewAll
      ? `Viewing all ${A.number(
          state.userPagination.totalRecords,
        )} records`
      : `Page ${A.number(
          state.userPagination.page || 1,
        )} of ${A.number(state.userPagination.totalPages || 1)}`;
    E.userPrevious.disabled = !state.userPagination.hasPreviousPage;
    E.userNext.disabled = !state.userPagination.hasNextPage;
    E.userPrevious.hidden = Boolean(state.userPagination.viewAll);
    E.userNext.hidden = Boolean(state.userPagination.viewAll);
  }

  function renderLocationPagination() {
    E.locationPaginationLabel.textContent =
      state.locationPagination.viewAll
        ? `Viewing all ${A.number(
            state.locationPagination.totalRecords,
          )} records`
        : `Page ${A.number(
            state.locationPagination.page || 1,
          )} of ${A.number(
            state.locationPagination.totalPages || 1,
          )}`;
    E.locationPrevious.disabled =
      !state.locationPagination.hasPreviousPage;
    E.locationNext.disabled = !state.locationPagination.hasNextPage;
    E.locationPrevious.hidden = Boolean(
      state.locationPagination.viewAll,
    );
    E.locationNext.hidden = Boolean(
      state.locationPagination.viewAll,
    );
  }

  function selectedLocationIds() {
    return [...E.userLocations.selectedOptions].map(
      (option) => option.value,
    );
  }

  function updateUserAccessControls() {
    const globalRole = ["director", "admin", "manager1"].includes(
      E.userRole.value,
    );
    E.userAllLocations.disabled = !globalRole;

    if (!globalRole) {
      E.userAllLocations.checked = false;
    }

    E.userLocations.disabled = E.userAllLocations.checked;
  }

  function clearUserForm() {
    state.editingUserId = null;
    E.userForm.reset();
    E.userFormTitle.textContent = "Create user";
    E.userPasswordField.hidden = false;
    E.userPassword.required = true;
    E.userActive.checked = true;
    E.userRole.value = "sales_associate";
    [...E.userLocations.options].forEach((option) => {
      option.selected = false;
    });
    updateUserAccessControls();
  }

  function openNewUser() {
    clearUserForm();
    A.openModal("user-form-modal");
    setTimeout(() => E.userFirstName.focus(), 50);
  }

  async function openEditUser(id) {
    try {
      const data = await A.request(`/admin-api/users/${id}`);
      const user = data.user;
      clearUserForm();
      state.editingUserId = user._id;
      E.userFormTitle.textContent = `Edit ${user.firstName} ${user.lastName}`;
      E.userFirstName.value = user.firstName || "";
      E.userLastName.value = user.lastName || "";
      E.userUsername.value = user.username || "";
      E.userEmail.value = user.email || "";
      E.userRole.value = user.role;
      E.userAllLocations.checked = Boolean(
        user.hasAllLocationAccess,
      );
      E.userActive.checked = Boolean(user.isActive);
      E.userPasswordField.hidden = true;
      E.userPassword.required = false;

      const ids = new Set(
        (user.locationAccess || []).map((location) =>
          String(location._id || location),
        ),
      );
      [...E.userLocations.options].forEach((option) => {
        option.selected = ids.has(option.value);
      });

      updateUserAccessControls();
      A.openModal("user-form-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  async function saveUser(event) {
    event.preventDefault();

    const payload = {
      firstName: E.userFirstName.value.trim(),
      lastName: E.userLastName.value.trim(),
      username: E.userUsername.value.trim(),
      email: E.userEmail.value.trim(),
      role: E.userRole.value,
      hasAllLocationAccess: E.userAllLocations.checked,
      locationAccess: selectedLocationIds(),
      isActive: E.userActive.checked,
    };

    if (!state.editingUserId) {
      payload.password = E.userPassword.value;
    }

    try {
      await A.request(
        state.editingUserId
          ? `/admin-api/users/${state.editingUserId}`
          : "/admin-api/users",
        {
          method: state.editingUserId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      A.closeModal("user-form-modal");
      A.showToast(
        state.editingUserId
          ? "User account updated."
          : "User account created.",
      );
      await loadMeta();
      await Promise.all([loadUsers(), loadLocations()]);
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  async function showUserDetails(id) {
    try {
      const data = await A.request(`/admin-api/users/${id}`);
      const user = data.user;
      E.detailTitle.textContent = `${user.firstName} ${user.lastName}`;
      E.detailBody.innerHTML = `
        <div class="management-detail-grid">
          <div class="management-detail-item"><span>Username</span><strong>${A.escapeHtml(
            user.username,
          )}</strong></div>
          <div class="management-detail-item"><span>Email</span><strong>${A.escapeHtml(
            user.email,
          )}</strong></div>
          <div class="management-detail-item"><span>Role</span><strong>${A.escapeHtml(
            roleLabel(user.role),
          )}</strong></div>
          <div class="management-detail-item"><span>Status</span><strong>${
            user.isActive ? "Active" : "Inactive"
          }</strong></div>
          <div class="management-detail-item"><span>Last login</span><strong>${A.dateTime(
            user.lastLoginAt,
          )}</strong></div>
          <div class="management-detail-item"><span>Created</span><strong>${A.dateTime(
            user.createdAt,
          )}</strong></div>
          <div class="management-detail-item" style="grid-column:1/-1"><span>Location access</span>${
            user.hasAllLocationAccess
              ? '<div class="management-location-tags"><span class="management-location-tag">All locations</span></div>'
              : accessLabel(user)
          }</div>
          ${
            data.staffProfile
              ? `<div class="management-detail-item" style="grid-column:1/-1"><span>Linked staff profile</span><strong>${A.escapeHtml(
                  data.staffProfile.staffNumber,
                )} · ${A.escapeHtml(
                  data.staffProfile.department,
                )} · ${A.escapeHtml(
                  data.staffProfile.jobTitle,
                )}</strong></div>`
              : ""
          }
        </div>`;
      A.openModal("management-detail-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function userActions(button, user) {
    const actions = [
      { label: "View details", onClick: () => showUserDetails(user._id) },
      { label: "Edit user", onClick: () => openEditUser(user._id) },
      {
        label: "Reset password",
        onClick: async () => {
          const password = prompt(
            `Enter a new password for ${user.username} (minimum 6 characters with uppercase, lowercase, number and special character):`,
          );
          if (!password) return;
          try {
            await A.request(
              `/admin-api/users/${user._id}/reset-password`,
              {
                method: "POST",
                body: JSON.stringify({ password }),
              },
            );
            A.showToast("Password reset successfully.");
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      },
    ];

    if (user.isActive) {
      actions.push({
        label: "Deactivate user",
        danger: true,
        onClick: async () => {
          if (
            !confirm(
              `Deactivate ${user.firstName} ${user.lastName}?`,
            )
          ) {
            return;
          }

          try {
            await A.request(`/admin-api/users/${user._id}`, {
              method: "DELETE",
            });
            A.showToast("User account deactivated.");
            loadUsers();
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      });
    } else {
      actions.push({
        label: "Activate user",
        onClick: async () => {
          try {
            await A.request(
              `/admin-api/users/${user._id}/activate`,
              {
                method: "POST",
                body: JSON.stringify({}),
              },
            );
            A.showToast("User account activated.");
            loadUsers();
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      });
    }

    A.actionMenu(button, actions);
  }

  function clearLocationForm() {
    state.editingLocationId = null;
    E.locationForm.reset();
    E.locationFormTitle.textContent = "Create location";
    E.locationRegion.value = "Lagos";
    E.locationActive.checked = true;
  }

  function openNewLocation() {
    clearLocationForm();
    A.openModal("location-form-modal");
    setTimeout(() => E.locationName.focus(), 50);
  }

  async function openEditLocation(id) {
    try {
      const data = await A.request(`/admin-api/locations/${id}`);
      const location = data.location;
      clearLocationForm();
      state.editingLocationId = location._id;
      E.locationFormTitle.textContent = `Edit ${location.name}`;
      E.locationName.value = location.name || "";
      E.locationCode.value = location.code || "";
      E.locationType.value = location.type;
      E.locationRegion.value = location.region || "Lagos";
      E.locationAddress.value = location.address || "";
      E.locationActive.checked = Boolean(location.isActive);
      A.openModal("location-form-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  async function saveLocation(event) {
    event.preventDefault();

    const payload = {
      name: E.locationName.value.trim(),
      code: E.locationCode.value.trim(),
      type: E.locationType.value,
      region: E.locationRegion.value.trim(),
      address: E.locationAddress.value.trim(),
      isActive: E.locationActive.checked,
    };

    try {
      await A.request(
        state.editingLocationId
          ? `/admin-api/locations/${state.editingLocationId}`
          : "/admin-api/locations",
        {
          method: state.editingLocationId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      A.closeModal("location-form-modal");
      A.showToast(
        state.editingLocationId
          ? "Location updated."
          : "Location created.",
      );
      await loadMeta();
      await Promise.all([loadUsers(), loadLocations()]);
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  async function showLocationDetails(id) {
    try {
      const data = await A.request(`/admin-api/locations/${id}`);
      const location = data.location;
      E.detailTitle.textContent = location.name;
      E.detailBody.innerHTML = `
        <div class="management-detail-grid">
          <div class="management-detail-item"><span>Code</span><strong>${A.escapeHtml(
            location.code,
          )}</strong></div>
          <div class="management-detail-item"><span>Type</span><strong>${A.escapeHtml(
            location.type,
          )}</strong></div>
          <div class="management-detail-item"><span>Region</span><strong>${A.escapeHtml(
            location.region,
          )}</strong></div>
          <div class="management-detail-item"><span>Status</span><strong>${
            location.isActive ? "Active" : "Inactive"
          }</strong></div>
          <div class="management-detail-item" style="grid-column:1/-1"><span>Address</span><p>${A.escapeHtml(
            location.address,
          )}</p></div>
          <div class="management-detail-item" style="grid-column:1/-1"><span>Active assigned users</span>${
            data.users?.length
              ? `<div class="management-location-tags">${data.users
                  .map(
                    (user) =>
                      `<span class="management-location-tag">${A.escapeHtml(
                        `${user.firstName} ${user.lastName} · ${roleLabel(
                          user.role,
                        )}`,
                      )}</span>`,
                  )
                  .join("")}</div>`
              : "<p>No active users are assigned directly to this location.</p>"
          }</div>
        </div>`;
      A.openModal("management-detail-modal");
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  function locationActions(button, location) {
    const actions = [
      {
        label: "View details",
        onClick: () => showLocationDetails(location._id),
      },
      {
        label: "Edit location",
        onClick: () => openEditLocation(location._id),
      },
    ];

    if (location.isActive) {
      actions.push({
        label: "Deactivate location",
        danger: true,
        onClick: async () => {
          if (!confirm(`Deactivate ${location.name}?`)) return;
          try {
            await A.request(
              `/admin-api/locations/${location._id}`,
              { method: "DELETE" },
            );
            A.showToast("Location deactivated.");
            await loadMeta();
            await Promise.all([loadUsers(), loadLocations()]);
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      });
    } else {
      actions.push({
        label: "Activate location",
        onClick: async () => {
          try {
            await A.request(
              `/admin-api/locations/${location._id}/activate`,
              {
                method: "POST",
                body: JSON.stringify({}),
              },
            );
            A.showToast("Location activated.");
            await loadMeta();
            await Promise.all([loadUsers(), loadLocations()]);
          } catch (error) {
            A.showToast(error.message, "error");
          }
        },
      });
    }

    A.actionMenu(button, actions);
  }

  function switchTab(tab) {
    document
      .querySelectorAll("[data-management-tab]")
      .forEach((button) => {
        button.classList.toggle(
          "active",
          button.dataset.managementTab === tab,
        );
      });

    E.usersPanel.hidden = tab !== "users";
    E.locationsPanel.hidden = tab !== "locations";
  }

  function bindEvents() {
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () =>
        A.closeModal(button.dataset.closeModal),
      );
    });

    document
      .querySelectorAll("[data-management-tab]")
      .forEach((button) =>
        button.addEventListener("click", () =>
          switchTab(button.dataset.managementTab),
        ),
      );

    E.newUserButton.addEventListener("click", openNewUser);
    E.newLocationButton.addEventListener("click", openNewLocation);
    E.userRole.addEventListener("change", updateUserAccessControls);
    E.userAllLocations.addEventListener(
      "change",
      updateUserAccessControls,
    );
    E.userForm.addEventListener("submit", saveUser);
    E.locationForm.addEventListener("submit", saveLocation);

    E.userFilterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      state.userPage = 1;
      state.userLimit = E.userPageSize.value;
      loadUsers();
    });
    E.userPageSize.addEventListener("change", () => {
      state.userPage = 1;
      state.userLimit = E.userPageSize.value;
      loadUsers();
    });
    E.userPrevious.addEventListener("click", () => {
      state.userPage -= 1;
      loadUsers();
    });
    E.userNext.addEventListener("click", () => {
      state.userPage += 1;
      loadUsers();
    });

    E.locationFilterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      state.locationPage = 1;
      state.locationLimit = E.locationPageSize.value;
      loadLocations();
    });
    E.locationPageSize.addEventListener("change", () => {
      state.locationPage = 1;
      state.locationLimit = E.locationPageSize.value;
      loadLocations();
    });
    E.locationPrevious.addEventListener("click", () => {
      state.locationPage -= 1;
      loadLocations();
    });
    E.locationNext.addEventListener("click", () => {
      state.locationPage += 1;
      loadLocations();
    });

    E.userBody.addEventListener("click", (event) => {
      const button = event.target.closest("[data-user-menu]");
      if (!button) return;
      const user = state.users.find(
        (item) => String(item._id) === button.dataset.userMenu,
      );
      if (user) userActions(button, user);
    });

    E.locationBody.addEventListener("click", (event) => {
      const button = event.target.closest("[data-location-menu]");
      if (!button) return;
      const location = state.locations.find(
        (item) =>
          String(item._id) === button.dataset.locationMenu,
      );
      if (location) locationActions(button, location);
    });
  }

  async function initialise() {
    bindEvents();
    try {
      await loadMeta();
      await Promise.all([loadUsers(), loadLocations()]);
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
