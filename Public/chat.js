(function () {
  "use strict";

  const A = window.AccountingApp;
  const state = {
    meta: null,
    active: {
      scope: "general",
      targetId: "",
      title: "Company general",
      description: "Messages visible to all active users.",
      kicker: "Company",
    },
    messages: [],
    messageIds: new Set(),
    socket: null,
  };

  const E = {
    refresh: document.getElementById("refresh-chat"),
    announcementButton: document.getElementById(
      "new-announcement-button",
    ),
    userSearch: document.getElementById("chat-user-search"),
    locationChannels: document.getElementById(
      "chat-location-channels",
    ),
    directChannels: document.getElementById("chat-direct-channels"),
    activeKicker: document.getElementById("chat-active-kicker"),
    activeTitle: document.getElementById("chat-active-title"),
    activeDescription: document.getElementById(
      "chat-active-description",
    ),
    messages: document.getElementById("chat-messages"),
    composer: document.getElementById("chat-composer"),
    input: document.getElementById("chat-message-input"),
    pageLocationLabel: document.getElementById("page-location-label"),

    announcementForm: document.getElementById("announcement-form"),
    announcementTitle: document.getElementById("announcement-title"),
    announcementPriority: document.getElementById(
      "announcement-priority",
    ),
    announcementTargetType: document.getElementById(
      "announcement-target-type",
    ),
    announcementLocationField: document.getElementById(
      "announcement-location-field",
    ),
    announcementRoleField: document.getElementById(
      "announcement-role-field",
    ),
    announcementUserField: document.getElementById(
      "announcement-user-field",
    ),
    announcementLocation: document.getElementById(
      "announcement-location",
    ),
    announcementRole: document.getElementById("announcement-role"),
    announcementUser: document.getElementById("announcement-user"),
    announcementBody: document.getElementById("announcement-body"),
  };

  function userName(user) {
    return (
      [user?.firstName, user?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      user?.username ||
      "User"
    );
  }

  function initials(user) {
    const name = userName(user);
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join("")
      .toUpperCase();
  }

  async function loadMeta() {
    const data = await A.request("/chat-api/meta");
    state.meta = data;
    A.initialiseShell(data.user);
    E.pageLocationLabel.textContent = "Real-time communication";
    renderChannels();
    renderAnnouncementOptions();
    E.announcementButton.hidden = !data.canBroadcast;
  }

  function renderChannels() {
    E.locationChannels.innerHTML = (state.meta.locations || [])
      .map(
        (location) => `
          <button class="chat-channel location" type="button" data-chat-scope="location" data-chat-target="${A.escapeHtml(
            location._id,
          )}" data-chat-title="${A.escapeHtml(
            location.name,
          )}" data-chat-description="Location team conversation">
            <span class="chat-channel-icon">${A.escapeHtml(
              String(location.code || "L").slice(0, 2),
            )}</span>
            <span><strong>${A.escapeHtml(
              location.name,
            )}</strong><small>${A.escapeHtml(
              location.code || "Location channel",
            )}</small></span>
          </button>`,
      )
      .join("");

    renderDirectChannels();
  }

  function renderDirectChannels() {
    const query = E.userSearch.value.trim().toLowerCase();
    const currentId = String(state.meta.user._id);
    const users = (state.meta.users || []).filter((user) => {
      if (String(user._id) === currentId) return false;
      if (!query) return true;
      return [
        user.firstName,
        user.lastName,
        user.username,
        user.email,
        user.role,
      ].some((value) =>
        String(value || "").toLowerCase().includes(query),
      );
    });

    E.directChannels.innerHTML = users.length
      ? users
          .map(
            (user) => `
              <button class="chat-channel" type="button" data-chat-scope="direct" data-chat-target="${A.escapeHtml(
                user._id,
              )}" data-chat-title="${A.escapeHtml(
                userName(user),
              )}" data-chat-description="${A.escapeHtml(
                A.roleLabel(user.role),
              )}">
                <span class="chat-channel-icon">${A.escapeHtml(
                  initials(user),
                )}</span>
                <span><strong>${A.escapeHtml(
                  userName(user),
                )}</strong><small>${A.escapeHtml(
                  A.roleLabel(user.role),
                )}</small></span>
              </button>`,
          )
          .join("")
      : '<div class="chat-empty" style="min-height:80px">No matching active user.</div>';
  }

  function renderAnnouncementOptions() {
    E.announcementLocation.innerHTML = (state.meta.locations || [])
      .map(
        (location) =>
          `<option value="${A.escapeHtml(location._id)}">${A.escapeHtml(
            location.name,
          )}</option>`,
      )
      .join("");
    E.announcementRole.innerHTML = (state.meta.roles || [])
      .map(
        (role) =>
          `<option value="${A.escapeHtml(role)}">${A.escapeHtml(
            A.roleLabel(role),
          )}</option>`,
      )
      .join("");
    E.announcementUser.innerHTML = (state.meta.users || [])
      .map(
        (user) =>
          `<option value="${A.escapeHtml(user._id)}">${A.escapeHtml(
            `${userName(user)} · ${A.roleLabel(user.role)}`,
          )}</option>`,
      )
      .join("");
  }

  function updateAnnouncementTarget() {
    const type = E.announcementTargetType.value;
    E.announcementLocationField.hidden = type !== "location";
    E.announcementRoleField.hidden = type !== "role";
    E.announcementUserField.hidden = type !== "user";
  }

  function setActiveConversation(button) {
    document.querySelectorAll("[data-chat-scope]").forEach((item) => {
      item.classList.toggle("active", item === button);
    });

    const scope = button.dataset.chatScope;
    const targetId = button.dataset.chatTarget || "";
    const title =
      button.dataset.chatTitle ||
      (scope === "general" ? "Company general" : "Conversation");
    const description =
      button.dataset.chatDescription ||
      (scope === "general"
        ? "Messages visible to all active users."
        : "");
    const kicker =
      scope === "location"
        ? "Location"
        : scope === "direct"
          ? "Direct message"
          : "Company";

    state.active = {
      scope,
      targetId,
      title,
      description,
      kicker,
    };

    E.activeKicker.textContent = kicker;
    E.activeTitle.textContent = title;
    E.activeDescription.textContent = description;
    loadMessages();
  }

  function activeQuery() {
    return A.queryString({
      scope: state.active.scope,
      targetId: state.active.targetId,
      limit: 100,
    });
  }

  async function loadMessages() {
    E.messages.innerHTML =
      '<div class="chat-empty">Loading conversation…</div>';

    try {
      const data = await A.request(
        `/chat-api/messages?${activeQuery()}`,
      );
      state.messages = data.messages || [];
      state.messageIds = new Set(
        state.messages.map((message) => String(message._id)),
      );
      renderMessages();
    } catch (error) {
      E.messages.innerHTML = `<div class="chat-empty">${A.escapeHtml(
        error.message,
      )}</div>`;
      A.showToast(error.message, "error");
    }
  }

  function matchesActive(message) {
    if (message.messageType !== "chat") return false;

    if (state.active.scope === "general") {
      return message.scope === "general";
    }

    if (state.active.scope === "location") {
      return (
        message.scope === "location" &&
        String(message.location?._id || message.location) ===
          String(state.active.targetId)
      );
    }

    if (state.active.scope === "direct") {
      if (message.scope !== "direct") return false;
      const currentId = String(state.meta.user._id);
      const targetId = String(state.active.targetId);
      const senderId = String(message.sender?._id || message.sender);
      const recipientId = String(
        message.recipientUser?._id || message.recipientUser,
      );

      return (
        (senderId === currentId && recipientId === targetId) ||
        (senderId === targetId && recipientId === currentId)
      );
    }

    return false;
  }

  function appendMessage(message) {
    const id = String(message?._id || "");
    if (!id || state.messageIds.has(id) || !matchesActive(message)) {
      return;
    }

    state.messageIds.add(id);
    state.messages.push(message);
    renderMessages(true);
  }

  function renderMessages(scrollToEnd = true) {
    if (!state.messages.length) {
      E.messages.innerHTML =
        '<div class="chat-empty">No messages yet. Start the conversation.</div>';
      return;
    }

    const currentId = String(state.meta.user._id);
    E.messages.innerHTML = state.messages
      .map((message) => {
        const mine =
          String(message.sender?._id || message.sender) === currentId;
        const sender = userName(message.sender);
        return `
          <article class="chat-message ${mine ? "mine" : ""}">
            ${
              mine
                ? ""
                : `<span class="chat-message-avatar">${A.escapeHtml(
                    initials(message.sender),
                  )}</span>`
            }
            <div class="chat-message-card">
              <div class="chat-message-meta"><span>${A.escapeHtml(
                mine ? "You" : sender,
              )}</span><time>${A.escapeHtml(
                A.dateTime(message.createdAt),
              )}</time></div>
              <div class="chat-message-body">${A.escapeHtml(
                message.body,
              )}</div>
            </div>
          </article>`;
      })
      .join("");

    if (scrollToEnd) {
      E.messages.scrollTop = E.messages.scrollHeight;
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const body = E.input.value.trim();
    if (!body) return;

    const button = E.composer.querySelector('button[type="submit"]');
    button.disabled = true;

    try {
      const data = await A.request("/chat-api/messages", {
        method: "POST",
        body: JSON.stringify({
          scope: state.active.scope,
          targetId: state.active.targetId,
          body,
        }),
      });
      E.input.value = "";
      appendMessage(data.message);
      E.input.focus();
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }

  async function sendAnnouncement(event) {
    event.preventDefault();
    const targetType = E.announcementTargetType.value;
    const payload = {
      targetType,
      title: E.announcementTitle.value.trim(),
      priority: E.announcementPriority.value,
      body: E.announcementBody.value.trim(),
    };

    if (targetType === "location") {
      payload.targetId = E.announcementLocation.value;
    }
    if (targetType === "user") {
      payload.targetId = E.announcementUser.value;
    }
    if (targetType === "role") {
      payload.targetRole = E.announcementRole.value;
    }

    const button = E.announcementForm.querySelector(
      'button[type="submit"]',
    );
    button.disabled = true;

    try {
      await A.request("/chat-api/announcements", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      A.closeModal("announcement-form-modal");
      E.announcementBody.value = "";
      A.showToast(
        "Announcement sent. It will pop up immediately for connected recipients.",
      );
    } catch (error) {
      A.showToast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }

  function attachSocket(socket) {
    if (!socket || state.socket === socket) return;
    state.socket = socket;
    socket.on("chat:message", appendMessage);
  }

  function bindEvents() {
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () =>
        A.closeModal(button.dataset.closeModal),
      );
    });

    document.addEventListener("click", (event) => {
      const channel = event.target.closest("[data-chat-scope]");
      if (channel) setActiveConversation(channel);
    });

    E.userSearch.addEventListener("input", renderDirectChannels);
    E.refresh.addEventListener("click", loadMessages);
    E.composer.addEventListener("submit", sendMessage);
    E.input.addEventListener("keydown", (event) => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        E.composer.requestSubmit();
      }
    });

    E.announcementButton.addEventListener("click", () => {
      E.announcementForm.reset();
      E.announcementTitle.value = "Management announcement";
      E.announcementPriority.value = "important";
      E.announcementTargetType.value = "all";
      updateAnnouncementTarget();
      A.openModal("announcement-form-modal");
      setTimeout(() => E.announcementBody.focus(), 50);
    });
    E.announcementTargetType.addEventListener(
      "change",
      updateAnnouncementTarget,
    );
    E.announcementForm.addEventListener("submit", sendAnnouncement);

    if (window.SambethelRealtime?.socket) {
      attachSocket(window.SambethelRealtime.socket);
    } else {
      document.addEventListener(
        "sambethel:realtime-ready",
        (event) => attachSocket(event.detail?.socket),
        { once: true },
      );
    }
  }

  async function initialise() {
    bindEvents();
    try {
      await loadMeta();
      await loadMessages();
    } catch (error) {
      A.showToast(error.message, "error");
    }
  }

  initialise();
})();
