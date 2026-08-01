(function () {
  "use strict";

  const moneyFormatter = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const numberFormatter = new Intl.NumberFormat("en-NG");
  const dateFormatter = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeZone: "Africa/Lagos",
  });
  const dateTimeFormatter = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  });

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: "include",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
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
        payload.message ||
          `Request failed with status ${response.status}.`,
      );
    }

    return payload?.data || payload;
  }

  function showToast(message, type = "success") {
    const toast = document.getElementById("accounting-toast");
    if (!toast) return;

    toast.textContent = message;
    toast.className = `accounting-toast ${type}`;
    toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      toast.hidden = true;
    }, 4500);
  }

  function roleLabel(role) {
    const labels = {
      director: "Director",
      manager: "Manager",
      supervisor: "Supervisor",
      cashier: "Cashier",
    };
    return labels[String(role || "").toLowerCase()] || String(role || "User");
  }

  function initialiseShell(user) {
    document.querySelectorAll(".nav-group__trigger").forEach((button) => {
      button.addEventListener("click", () => {
        const group = button.closest(".nav-group");
        const open = group?.classList.toggle("is-open") || false;
        button.setAttribute("aria-expanded", String(open));
      });
    });

    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("sidebar-overlay");
    const openButton = document.getElementById("open-sidebar");
    const closeButton = document.getElementById("close-sidebar");

    const closeSidebar = () => {
      sidebar?.classList.remove("is-open");
      if (overlay) overlay.hidden = true;
      document.body.style.overflow = "";
    };

    openButton?.addEventListener("click", () => {
      sidebar?.classList.add("is-open");
      if (overlay) overlay.hidden = false;
      document.body.style.overflow = "hidden";
    });
    closeButton?.addEventListener("click", closeSidebar);
    overlay?.addEventListener("click", closeSidebar);

    document.getElementById("logout-button")?.addEventListener("click", async () => {
      try {
        await request("/logout", { method: "POST" });
      } catch (_) {
        // Redirect even if the server already cleared the session.
      }
      window.location.assign("/");
    });

    const dateNode = document.getElementById("current-date");
    if (dateNode) {
      dateNode.textContent = new Intl.DateTimeFormat("en-NG", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Africa/Lagos",
      }).format(new Date());
    }

    if (user) {
      const firstName = user.firstName || "User";
      const lastName = user.lastName || "";
      const fullName = `${firstName} ${lastName}`.trim();
      const initials =
        `${firstName.charAt(0)}${lastName.charAt(0) || ""}`.toUpperCase();

      const name = document.getElementById("sidebar-user-name");
      const role = document.getElementById("sidebar-user-role");
      const avatar = document.getElementById("sidebar-avatar");
      if (name) name.textContent = fullName;
      if (role) role.textContent = roleLabel(user.role);
      if (avatar) avatar.textContent = initials || "SB";
    }
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = true;
    const anotherModalIsOpen = Boolean(
      document.querySelector(".accounting-modal:not([hidden])"),
    );
    document.body.style.overflow = anotherModalIsOpen ? "hidden" : "";
  }

  function dateInputValue(value) {
    if (!value) return "";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(value));
    const values = Object.fromEntries(
      parts
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]),
    );
    return `${values.year}-${values.month}-${values.day}`;
  }

  function todayInputValue() {
    return dateInputValue(new Date());
  }

  function queryString(values) {
    const query = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        query.set(key, String(value));
      }
    });
    return query.toString();
  }

  function actionMenu(button, actions) {
    document.querySelectorAll(".accounting-action-list").forEach((menu) => {
      menu.remove();
    });

    const menu = document.createElement("div");
    menu.className = "accounting-action-list";
    actions.forEach((action) => {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = action.label;
      if (action.danger) item.classList.add("danger");
      item.addEventListener("click", () => {
        menu.remove();
        action.onClick();
      });
      menu.appendChild(item);
    });

    document.body.appendChild(menu);
    const rect = button.getBoundingClientRect();
    const menuWidth = 180;
    const left = Math.min(
      Math.max(rect.left, 8),
      window.innerWidth - menuWidth - 8,
    );
    const top =
      rect.bottom + 6 + menu.offsetHeight > window.innerHeight
        ? Math.max(rect.top - menu.offsetHeight - 6, 8)
        : rect.bottom + 6;

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    setTimeout(() => {
      const close = (event) => {
        if (!menu.contains(event.target) && event.target !== button) {
          menu.remove();
          document.removeEventListener("click", close);
        }
      };
      document.addEventListener("click", close);
    }, 0);
  }

  window.AccountingApp = {
    request,
    money: (value) => moneyFormatter.format(Number(value) || 0),
    number: (value) => numberFormatter.format(Number(value) || 0),
    date: (value) => (value ? dateFormatter.format(new Date(value)) : "—"),
    dateTime: (value) =>
      value ? dateTimeFormatter.format(new Date(value)) : "—",
    dateInputValue,
    todayInputValue,
    escapeHtml,
    showToast,
    roleLabel,
    initialiseShell,
    openModal,
    closeModal,
    queryString,
    actionMenu,
  };
})();
