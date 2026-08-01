(function () {
  "use strict";

  const state = {
    socket: null,
    queue: [],
    active: null,
    seen: new Set(),
    user: null,
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: "include",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};

    if (!response.ok) {
      throw new Error(payload.message || "Request failed.");
    }

    return payload?.data || payload;
  }

  function senderName(message) {
    const sender = message?.sender;
    return (
      [sender?.firstName, sender?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      sender?.username ||
      "Management"
    );
  }

  function injectLayer() {
    if (document.getElementById("sambethel-announcement-layer")) return;

    const layer = document.createElement("div");
    layer.id = "sambethel-announcement-layer";
    layer.className = "sambethel-announcement-layer";
    layer.hidden = true;
    layer.innerHTML = `
      <article class="sambethel-announcement-card" id="sambethel-announcement-card" data-priority="important" role="alertdialog" aria-modal="true" aria-labelledby="sambethel-announcement-title">
        <div class="sambethel-announcement-head">
          <div>
            <p class="sambethel-announcement-kicker" id="sambethel-announcement-kicker">Management announcement</p>
            <h2 class="sambethel-announcement-title" id="sambethel-announcement-title"></h2>
          </div>
          <button class="sambethel-announcement-close" id="sambethel-announcement-close" type="button" aria-label="Dismiss announcement">×</button>
        </div>
        <div class="sambethel-announcement-body" id="sambethel-announcement-body"></div>
        <div class="sambethel-announcement-meta" id="sambethel-announcement-meta"></div>
        <div class="sambethel-announcement-actions">
          <button class="sambethel-announcement-button" id="sambethel-announcement-dismiss" type="button">Dismiss</button>
          <button class="sambethel-announcement-button primary" id="sambethel-announcement-chat" type="button">Open chat</button>
        </div>
      </article>`;
    document.body.appendChild(layer);

    document
      .getElementById("sambethel-announcement-close")
      .addEventListener("click", dismissActive);
    document
      .getElementById("sambethel-announcement-dismiss")
      .addEventListener("click", dismissActive);
    document
      .getElementById("sambethel-announcement-chat")
      .addEventListener("click", async () => {
        await markRead(state.active?._id);
        window.location.assign("/chat");
      });
  }

  function queueAnnouncement(message) {
    const id = String(message?._id || "");
    if (!id || state.seen.has(id)) return;

    state.seen.add(id);
    state.queue.push(message);
    showNext();
  }

  function showNext() {
    if (state.active || !state.queue.length) return;
    injectLayer();

    state.active = state.queue.shift();
    const message = state.active;
    const layer = document.getElementById("sambethel-announcement-layer");
    const card = document.getElementById("sambethel-announcement-card");
    const title = document.getElementById("sambethel-announcement-title");
    const kicker = document.getElementById("sambethel-announcement-kicker");
    const body = document.getElementById("sambethel-announcement-body");
    const meta = document.getElementById("sambethel-announcement-meta");

    card.dataset.priority = message.priority || "important";
    kicker.textContent =
      message.priority === "urgent"
        ? "Urgent management announcement"
        : "Management announcement";
    title.textContent = message.title || "Management announcement";
    body.textContent = message.body || "";
    meta.innerHTML = `
      <span>From: ${escapeHtml(senderName(message))}</span>
      <span>${escapeHtml(
        new Intl.DateTimeFormat("en-NG", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Africa/Lagos",
        }).format(new Date(message.createdAt || Date.now())),
      )}</span>`;
    layer.hidden = false;
    document.body.style.overflow = "hidden";
    document
      .getElementById("sambethel-announcement-dismiss")
      .focus();
  }

  async function markRead(id) {
    if (!id) return;
    try {
      await api(`/chat-api/messages/${id}/read`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    } catch (_) {
      // The popup should still close when the connection is interrupted.
    }
  }

  async function dismissActive() {
    const message = state.active;
    if (!message) return;

    await markRead(message._id);
    document.getElementById("sambethel-announcement-layer").hidden = true;
    document.body.style.overflow = "";
    state.active = null;
    showNext();
  }

  function applyRoleNavigation(meta) {
    state.user = meta.user || null;
    const role = String(state.user?.role || "").toLowerCase();
    const canManage = role === "director" || role === "manager";
    const isSalesAssociate = role === "cashier";

    document
      .querySelectorAll("[data-admin-navigation]")
      .forEach((element) => {
        element.hidden = !canManage;
      });

    ["inventory-navigation", "expense-navigation", "financial-navigation"]
      .map((id) => document.getElementById(id))
      .filter(Boolean)
      .forEach((element) => {
        element.hidden = isSalesAssociate;
      });

    document
      .querySelectorAll("[data-broadcast-control]")
      .forEach((element) => {
        element.hidden = !meta.canBroadcast;
      });
  }

  async function loadMetaAndUnread() {
    try {
      const meta = await api("/chat-api/meta");
      applyRoleNavigation(meta);

      const unread = await api("/chat-api/announcements/unread");
      (unread.announcements || []).forEach(queueAnnouncement);
      return meta;
    } catch (_) {
      return null;
    }
  }

  function connectSocket() {
    if (typeof window.io !== "function") return null;

    const socket = window.io({
      withCredentials: true,
      transports: ["websocket", "polling"],
    });

    socket.on("announcement", queueAnnouncement);
    socket.on("connect_error", () => {
      // Normal page functions continue even if real-time delivery is offline.
    });

    state.socket = socket;
    return socket;
  }

  async function initialise() {
    injectLayer();
    const metaPromise = loadMetaAndUnread();
    const socket = connectSocket();

    window.SambethelRealtime = {
      socket,
      state,
      queueAnnouncement,
      refreshMeta: loadMetaAndUnread,
    };

    await metaPromise;
    document.dispatchEvent(
      new CustomEvent("sambethel:realtime-ready", {
        detail: window.SambethelRealtime,
      }),
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialise, {
      once: true,
    });
  } else {
    initialise();
  }
})();
