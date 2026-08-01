/* Sambethel Superstore — safe, dependency-free UI enhancements. */
(() => {
  "use strict";

  const ready = (callback) => {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", callback, { once: true });
    } else {
      callback();
    }
  };

  const isVisible = (element) => {
    if (!element || element.hidden) return false;
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
  };

  const normalisePath = (value) => {
    try {
      const url = new URL(value, window.location.origin);
      return url.pathname.replace(/\/$/, "") || "/";
    } catch {
      return String(value || "").replace(/\/$/, "") || "/";
    }
  };

  const pageClassFromPath = () => {
    const path = normalisePath(window.location.pathname);
    if (path === "/" || path === "/login") return "page-login";
    if (path === "/pos") return "page-pos";
    const slug = path.split("/").filter(Boolean).pop() || "dashboard";
    return `page-${slug.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}`;
  };

  const createProgressBar = () => {
    if (document.querySelector(".ui-progress")) return;
    const progress = document.createElement("div");
    progress.className = "ui-progress";
    progress.setAttribute("aria-hidden", "true");
    progress.innerHTML = '<div class="ui-progress__bar"></div>';
    document.body.appendChild(progress);

    const bar = progress.firstElementChild;
    let ticking = false;
    const update = () => {
      const root = document.documentElement;
      const distance = Math.max(1, root.scrollHeight - root.clientHeight);
      const value = Math.min(100, Math.max(0, (root.scrollTop / distance) * 100));
      bar.style.width = `${value}%`;
      ticking = false;
    };

    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          window.requestAnimationFrame(update);
          ticking = true;
        }
      },
      { passive: true },
    );
    window.addEventListener("resize", update, { passive: true });
    update();
  };

  const createScrollButton = () => {
    if (document.body.classList.contains("page-login")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ui-scroll-top";
    button.setAttribute("aria-label", "Scroll to top");
    button.title = "Back to top";
    button.innerHTML = "↑";
    document.body.appendChild(button);

    const update = () => {
      button.classList.toggle("is-visible", window.scrollY > 420);
    };
    window.addEventListener("scroll", update, { passive: true });
    button.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    update();
  };

  let toastTimer = null;
  const showToast = (message, tone = "success") => {
    let toast = document.querySelector(".ui-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "ui-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    toast.dataset.tone = tone;
    toast.textContent = message;
    window.clearTimeout(toastTimer);
    window.requestAnimationFrame(() => toast.classList.add("is-visible"));
    toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 3600);
  };

  const setupConnectivityNotice = () => {
    window.addEventListener("offline", () => {
      showToast("You are offline. Some live data may be unavailable.", "warning");
    });
    window.addEventListener("online", () => {
      showToast("Connection restored. Live data is available again.", "success");
    });
  };

  const markActiveNavigation = () => {
    const currentPath = normalisePath(window.location.pathname);
    const links = document.querySelectorAll(".sidebar a[href], .sidebar__nav a[href]");
    links.forEach((link) => {
      const linkPath = normalisePath(link.getAttribute("href"));
      const active = linkPath === currentPath;
      link.classList.toggle("is-active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
        const group = link.closest(".nav-group");
        const trigger = group?.querySelector(".nav-group__trigger");
        const menu = group?.querySelector(".nav-group__menu");
        group?.classList.add("is-open");
        trigger?.setAttribute("aria-expanded", "true");
        if (menu) menu.hidden = false;
      } else if (link.getAttribute("aria-current") === "page") {
        link.removeAttribute("aria-current");
      }
    });
  };

  const setupRevealAnimations = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const selectors = [
      ".summary-card",
      ".inventory-summary-card",
      ".accounting-summary-card",
      ".history-summary-card",
      ".panel",
      ".inventory-panel",
      ".accounting-panel",
      ".history-panel",
      ".history-filter-panel",
      ".history-table-panel",
      ".label-builder-panel",
      ".label-settings-panel",
      ".label-preview-panel",
    ];
    const targets = [...document.querySelectorAll(selectors.join(","))].slice(0, 80);
    if (!targets.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.06, rootMargin: "0px 0px -20px" },
    );

    targets.forEach((target, index) => {
      target.classList.add("ui-reveal");
      target.style.transitionDelay = `${Math.min(index % 6, 5) * 42}ms`;
      observer.observe(target);
    });
  };

  const setupRipples = () => {
    const selector = [
      "button:not(.ui-scroll-top)",
      ".inventory-button",
      ".accounting-button",
      ".history-button",
      ".primary-button",
      ".secondary-button",
      ".dashboard-link",
    ].join(",");

    document.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const host = event.target.closest(selector);
      if (!host || host.disabled || host.getAttribute("aria-disabled") === "true") return;
      const rect = host.getBoundingClientRect();
      const diameter = Math.max(rect.width, rect.height) * 2.1;
      const ripple = document.createElement("span");
      ripple.className = "ui-ripple";
      ripple.style.width = `${diameter}px`;
      ripple.style.height = `${diameter}px`;
      ripple.style.left = `${event.clientX - rect.left}px`;
      ripple.style.top = `${event.clientY - rect.top}px`;
      host.classList.add("ui-ripple-host");
      host.appendChild(ripple);
      ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
    });
  };

  const setupTableScrolling = () => {
    document.querySelectorAll("table").forEach((table) => {
      if (
        table.closest(
          ".inventory-table-wrap, .accounting-table-wrap, .history-table-wrap, .cart-table-shell, .label-preview-wrap, .price-label-page, .ui-table-scroll",
        )
      ) {
        return;
      }
      const wrapper = document.createElement("div");
      wrapper.className = "ui-table-scroll";
      table.parentNode?.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });
  };

  const findSearchInput = () => {
    const candidates = [
      'input[type="search"]',
      'input[id*="search" i]',
      'input[placeholder*="search" i]',
      'input[placeholder*="product" i]',
    ];
    for (const selector of candidates) {
      const match = [...document.querySelectorAll(selector)].find(
        (element) => !element.disabled && isVisible(element),
      );
      if (match) return match;
    }
    return null;
  };

  const setupSearchShortcut = () => {
    document.addEventListener("keydown", (event) => {
      const target = event.target;
      const editing = target?.matches?.("input, textarea, select, [contenteditable='true']");
      const shortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !editing;
      if (!shortcut && !slash) return;
      const input = findSearchInput();
      if (!input) return;
      event.preventDefault();
      input.focus({ preventScroll: false });
      if (typeof input.select === "function") input.select();
    });
  };

  const setupLiveClock = () => {
    if (document.body.classList.contains("page-login") || document.body.classList.contains("page-pos")) return;
    const actions = document.querySelector(".topbar__actions");
    if (!actions || actions.querySelector(".ui-live-clock")) return;
    const clock = document.createElement("div");
    clock.className = "ui-live-clock";
    clock.setAttribute("aria-label", "Current date and time");
    clock.innerHTML = '<span class="ui-live-clock__date"></span><strong class="ui-live-clock__time"></strong>';
    actions.insertBefore(clock, actions.firstChild);

    const dateElement = clock.querySelector(".ui-live-clock__date");
    const timeElement = clock.querySelector(".ui-live-clock__time");
    const update = () => {
      const now = new Date();
      dateElement.textContent = new Intl.DateTimeFormat(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }).format(now);
      timeElement.textContent = new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(now);
    };
    update();
    window.setInterval(update, 30000);
  };

  const improveIconAccessibility = () => {
    document.querySelectorAll("button").forEach((button) => {
      const hasText = button.textContent.trim().length > 0;
      const hasLabel = button.hasAttribute("aria-label") || button.hasAttribute("title");
      if (!hasText && !hasLabel) button.setAttribute("aria-label", "Action");
    });
  };

  ready(() => {
    document.body.classList.add(pageClassFromPath(), "ui-enhanced");
    markActiveNavigation();
    createProgressBar();
    createScrollButton();
    setupConnectivityNotice();
    setupRevealAnimations();
    setupRipples();
    setupTableScrolling();
    setupSearchShortcut();
    setupLiveClock();
    improveIconAccessibility();
  });
})();
