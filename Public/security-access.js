(() => {
  "use strict";

  const PAGE_PERMISSION = Object.freeze({
    "/dashboard": "dashboard.view",
    "/pos": "pos.use",
    "/sales-history": "sales.view",
    "/products": "inventory.manage",
    "/price-labels": "inventory.manage",
    "/unit-conversions": "inventory.manage",
    "/stock-movements": "inventory.manage",
    "/purchase-invoices": "purchases.manage",
    "/expenses": "expenses.manage",
    "/reports": "reports.view",
    "/stock-report": "reports.view",
    "/user-management": "users.manage",
    "/human-resource": "hr.manage",
    "/chat": "chat.use",
  });

  const normalise = (value) => {
    try { return new URL(value, location.origin).pathname.replace(/\/$/, "") || "/"; }
    catch { return String(value || "").replace(/\/$/, "") || "/"; }
  };

  function roleLabel(role) {
    return ({ director:"Director",manager:"Manager",supervisor:"Supervisor",cashier:"Cashier" })[role] || "User";
  }

  function applyNavigation(session) {
    const permissions = new Set(session.permissions || []);
    const user = session.user || {};
    document.documentElement.dataset.userRole = user.role || "";
    document.documentElement.dataset.securityReady = "true";

    document.querySelectorAll("a[href]").forEach((link) => {
      const required = PAGE_PERMISSION[normalise(link.getAttribute("href"))];
      if (required) link.hidden = !permissions.has(required);
    });

    document.querySelectorAll("[data-admin-navigation]").forEach((element) => {
      element.hidden = !permissions.has("users.manage");
    });

    document.querySelectorAll(".nav-group").forEach((group) => {
      const visibleLinks = [...group.querySelectorAll("a[href]")].some((link) => !link.hidden);
      if (group.querySelector("a[href]")) group.hidden = !visibleLinks;
    });

    const roleElements = document.querySelectorAll("#sidebar-user-role, [data-current-user-role]");
    roleElements.forEach((element) => { element.textContent = roleLabel(user.role); });
  }

  async function initialise() {
    if (normalise(location.pathname) === "/") return;
    try {
      const response = await fetch("/security-api/session", { credentials:"include", headers:{Accept:"application/json"} });
      if (response.status === 401) {
        location.replace("/");
        return;
      }
      const payload = await response.json();
      if (!response.ok || !payload?.data) throw new Error(payload?.message || "Unable to load access permissions.");
      const session = payload.data;
      window.SambethelSecurity = Object.freeze(session);
      applyNavigation(session);

      const currentPermission = PAGE_PERMISSION[normalise(location.pathname)];
      if (currentPermission && !new Set(session.permissions || []).has(currentPermission)) {
        location.replace(session.defaultRoute || "/");
        return;
      }

      const observer = new MutationObserver(() => applyNavigation(session));
      document.querySelectorAll(".sidebar__nav").forEach((navigation) => observer.observe(navigation, { childList:true,subtree:true,attributes:true,attributeFilter:["hidden"] }));
    } catch (error) {
      console.error("Security access initialization failed:", error);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialise, { once:true });
  else initialise();
})();
