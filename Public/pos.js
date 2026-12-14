"use strict";

const API = Object.freeze({
  session: "/pos/session",
  locations: "/locations",
  catalog: "/pos/catalog",
  sales: "/sales",
});

const BRAND_LOGO_URL =
  "https://res.cloudinary.com/deoqw88yb/image/upload/v1785073768/cropped-Sambethel-favicon-180x180_lctk8f.png";

const PAYMENT_METHODS = Object.freeze({
  CASH: "cash",
  TRANSFER: "transfer",
  CARD: "card",
});

const DISCOUNT_AUTHORISED_ROLES = new Set([
  "director",
  "manager",
  "supervisor",
]);

const state = {
  locations: [],
  products: [],
  cart: new Map(),
  locationId: "",
  category: "all",
  paymentMethod: PAYMENT_METHODS.CASH,
  completedSale: null,
  currentUser: null,
  pendingSaleKey: null,
};

const elements = {};
let searchTimer = null;
let catalogAbortController = null;
let catalogRequestNumber = 0;

const SEARCH_DELAY_MS = 120;

const currencyFormatter = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 2,
});

function money(value) {
  return currencyFormatter.format(Number(value) || 0);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function numberValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function paymentMethodLabel(method) {
  const labels = {
    cash: "Cash",
    transfer: "Transfer",
    card: "Card",
  };

  return labels[method] || "Payment";
}


const ROLE_ALIASES = Object.freeze({
  administrator: "manager",
  director_admin: "director",
  admin: "manager",
  manager1: "manager",
  manager2: "manager",
  "director/admin": "director",
  salesassociate: "cashier",
  "sales associate": "cashier",
  sales_associate: "cashier",
});

const ROLE_LABELS = Object.freeze({
  director: "Director",
  manager: "Manager",
  supervisor: "Supervisor",
  cashier: "Cashier",
});

function normaliseRole(value) {
  const rawRole = String(value || "")
    .trim()
    .toLowerCase()
    .replaceAll("-", "_");

  return ROLE_ALIASES[rawRole] || rawRole;
}

function roleLabel(value) {
  const role = normaliseRole(value);
  return ROLE_LABELS[role] || String(value || "Authenticated user").replaceAll("_", " ");
}

function userInitials(user) {
  const parts = [user?.firstName, user?.lastName].filter(Boolean);

  if (parts.length > 0) {
    return parts
      .slice(0, 2)
      .map((part) => String(part).trim().charAt(0))
      .join("")
      .toUpperCase();
  }

  const username = String(user?.username || user?.email || "User").trim();
  return username.slice(0, 2).toUpperCase();
}

function renderCurrentUser() {
  const user = state.currentUser;

  if (!user) {
    if (elements.operatorAvatar) elements.operatorAvatar.textContent = "··";
    if (elements.operatorName) elements.operatorName.textContent = "User unavailable";
    if (elements.operatorRole) elements.operatorRole.textContent = "Access not loaded";
    document.documentElement.removeAttribute("data-user-role");
    applyDiscountAccess();
    return;
  }

  const fullName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.username ||
    user.email ||
    "Authenticated user";

  if (elements.operatorName) {
    elements.operatorName.textContent = fullName;
  }

  if (elements.operatorRole) {
    elements.operatorRole.textContent = roleLabel(user.role);
  }

  if (elements.operatorAvatar) {
    elements.operatorAvatar.textContent = userInitials(user);
  }

  document.documentElement.dataset.userRole = normaliseRole(user.role);
  applyDiscountAccess();
}

function extractUser(payload) {
  return (
    payload?.data?.user ||
    payload?.user ||
    payload?.data?.currentUser ||
    payload?.currentUser ||
    null
  );
}

async function loadCurrentUser() {
  const payload = await request(API.session);
  const user = extractUser(payload);

  if (!user || !user.role) {
    throw new Error("The POS could not load the role of the signed-in user.");
  }

  state.currentUser = {
    ...user,
    role: normaliseRole(user.role),
  };

  renderCurrentUser();
}

function canCurrentUserApplyDiscount() {
  const role = normaliseRole(state.currentUser?.role);
  return DISCOUNT_AUTHORISED_ROLES.has(role);
}

function applyDiscountAccess() {
  const input = elements.discountInput;

  if (!input) {
    return;
  }

  const isAllowed = canCurrentUserApplyDiscount();
  const discountLine = input.closest(".discount-line");
  const discountLabel = discountLine?.querySelector(":scope > span");

  input.disabled = !isAllowed;
  input.readOnly = !isAllowed;
  input.setAttribute("aria-disabled", String(!isAllowed));
  input.title = isAllowed
    ? "Enter the discount amount."
    : "Only supervisors, managers, administrators and directors can apply discounts.";

  if (!isAllowed) {
    input.value = "0";
  }

  discountLine?.classList.toggle("discount-restricted", !isAllowed);

  if (discountLabel) {
    discountLabel.textContent = isAllowed ? "Discount" : "Discount (restricted)";
  }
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

  let payload = null;

  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.status === 401) {
    window.location.assign("/");
    throw new Error("Your session has expired. Please sign in again.");
  }

  if (!response.ok) {
    throw new Error(payload?.message || `Request failed with status ${response.status}.`);
  }

  return payload;
}

function cacheElements() {
  Object.assign(elements, {
    locationSelect: document.querySelector("#locationSelect"),
    operatorAvatar: document.querySelector("#operatorAvatar"),
    operatorName: document.querySelector("#operatorName"),
    operatorRole: document.querySelector("#operatorRole"),
    productSearch: document.querySelector("#productSearch"),
    refreshProductsButton: document.querySelector("#refreshProductsButton"),
    categoryStrip: document.querySelector("#categoryStrip"),
    catalogState: document.querySelector("#catalogState"),
    productGrid: document.querySelector("#productGrid"),
    productCount: document.querySelector("#productCount"),
    cartCount: document.querySelector("#cartCount"),
    cartItemsQuantity: document.querySelector("#cartItemsQuantity"),
    cartTableTotal: document.querySelector("#cartTableTotal"),
    emptyCart: document.querySelector("#emptyCart"),
    cartItems: document.querySelector("#cartItems"),
    subtotalValue: document.querySelector("#subtotalValue"),
    discountInput: document.querySelector("#discountInput"),
    grandTotalValue: document.querySelector("#grandTotalValue"),
    paymentMethods: document.querySelector("#paymentMethods"),
    amountPaidField: document.querySelector("#amountPaidField"),
    amountPaidInput: document.querySelector("#amountPaidInput"),
    paymentReferenceField: document.querySelector("#paymentReferenceField"),
    paymentReferenceInput: document.querySelector("#paymentReferenceInput"),
    changeRow: document.querySelector("#changeRow"),
    changeValue: document.querySelector("#changeValue"),
    customerName: document.querySelector("#customerName"),
    customerPhone: document.querySelector("#customerPhone"),
    clearCartButton: document.querySelector("#clearCartButton"),
    completeSaleButton: document.querySelector("#completeSaleButton"),
    completeSaleLabel: document.querySelector("#completeSaleLabel"),
    toastContainer: document.querySelector("#toastContainer"),
    receiptModal: document.querySelector("#receiptModal"),
    receiptSummary: document.querySelector("#receiptSummary"),
    printReceiptButton: document.querySelector("#printReceiptButton"),
    newSaleButton: document.querySelector("#newSaleButton"),
  });
}

function showToast(message, type = "info") {
  if (!elements.toastContainer) {
    const container = document.createElement("div");
    container.id = "toastContainer";
    container.className = "toast-container";
    container.setAttribute("aria-live", "polite");
    document.body.append(container);
    elements.toastContainer = container;
  }

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  elements.toastContainer.append(toast);

  window.setTimeout(() => toast.remove(), 4200);
}

function setCatalogState(
  message = "",
  visible = false,
  { loading = false, hideResults = false } = {},
) {
  if (elements.catalogState) {
    elements.catalogState.classList.toggle("hidden", !visible);
    elements.catalogState.classList.toggle("loading", loading);
    elements.catalogState.innerHTML = visible
      ? `${loading ? '<span class="search-spinner" aria-hidden="true"></span>' : ""}<span>${escapeHtml(message)}</span>`
      : "";
  }

  if (elements.productGrid) {
    elements.productGrid.classList.toggle("hidden", hideResults);
  }
}

function setLoadingProducts(isLoading, message = "Searching for product...") {
  if (elements.refreshProductsButton) {
    elements.refreshProductsButton.disabled = isLoading;
    elements.refreshProductsButton.textContent = isLoading ? "…" : "↻";
  }

  if (isLoading) {
    setCatalogState(message, true, { loading: true, hideResults: true });
  }
}

async function loadLocations() {
  if (!elements.locationSelect) {
    throw new Error("The location selector is missing from pos.html.");
  }

  elements.locationSelect.disabled = true;
  elements.locationSelect.innerHTML = '<option value="">Loading locations...</option>';

  try {
    const payload = await request(API.locations);
    const data = payload?.data ?? payload;
    const locations = Array.isArray(data)
      ? data
      : Array.isArray(data?.locations)
        ? data.locations
        : Array.isArray(payload?.locations)
          ? payload.locations
          : [];

    state.locations = locations.filter((location) => location && (location._id || location.id));

    if (state.locations.length === 0) {
      throw new Error("No active selling location is available for your account.");
    }

    const previousLocationId = state.locationId;

    elements.locationSelect.innerHTML = state.locations
      .map((location) => {
        const id = location._id || location.id;
        const label = [location.name, location.code ? `(${location.code})` : ""]
          .filter(Boolean)
          .join(" ");
        return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
      })
      .join("");

    const previousStillExists = state.locations.some(
      (location) => String(location._id || location.id) === String(previousLocationId),
    );

    state.locationId = previousStillExists
      ? previousLocationId
      : String(state.locations[0]._id || state.locations[0].id);

    elements.locationSelect.value = state.locationId;
    const responseUser = extractUser(payload);

    // Compatibility with a /locations response that also includes the user.
    // Never overwrite a user already loaded from /pos/session with null.
    if (responseUser?.role) {
      state.currentUser = {
        ...responseUser,
        role: normaliseRole(responseUser.role),
      };
      renderCurrentUser();
    }
  } finally {
    elements.locationSelect.disabled = false;
  }
}

async function loadCatalog({ autoAddExactCode = false } = {}) {
  if (!state.locationId || !elements.productSearch) {
    return;
  }

  const query = elements.productSearch.value.trim();

  if (!query) {
    if (catalogAbortController) {
      catalogAbortController.abort();
      catalogAbortController = null;
    }
    catalogRequestNumber += 1;
    setLoadingProducts(false);

    state.products = [];
    state.category = "all";
    renderProducts();
    return;
  }

  if (catalogAbortController) {
    catalogAbortController.abort();
  }

  catalogAbortController = new AbortController();
  const requestNumber = ++catalogRequestNumber;
  setLoadingProducts(true, "Searching for product...");

  try {
    const params = new URLSearchParams({
      locationId: state.locationId,
      q: query,
    });

    const payload = await request(`${API.catalog}?${params.toString()}`, {
      signal: catalogAbortController.signal,
    });

    if (requestNumber !== catalogRequestNumber) {
      return;
    }

    const data = payload?.data ?? payload;
    state.products = Array.isArray(data)
      ? data
      : Array.isArray(data?.products)
        ? data.products
        : [];

    renderCategories();
    renderProducts();

    if (autoAddExactCode) {
      // Only explicit Enter (scanner terminator) can auto-add an unambiguous code.
      const exactProduct = state.products.find(product => product.exactCode && product.exactCodeCount === 1);
      if (state.products.some(product => product.exactCodeCount > 1)) {
        showToast("Multiple products share this code. Select the correct product.", "error");
      }

      if (exactProduct) {
        if (numberValue(exactProduct.quantityInStock) <= 0) {
          setCatalogState("Out of stock.", true, { hideResults: false });
          showToast("Out of stock.", "error");
        } else {
          selectProductAndReset(exactProduct.productId);
        }
      }
    }
  } catch (error) {
    if (error?.name === "AbortError" || requestNumber !== catalogRequestNumber) {
      return;
    }

    state.products = [];
    renderProducts();
    setCatalogState(error.message, true, { hideResults: true });
    showToast(error.message, "error");
  } finally {
    if (requestNumber === catalogRequestNumber) {
      setLoadingProducts(false);
    }
  }
}

function renderCategories() {
  if (!elements.categoryStrip) {
    state.category = "all";
    return;
  }

  const categories = [...new Set(
    state.products
      .map((product) => product.category)
      .filter(Boolean),
  )].sort((a, b) => a.localeCompare(b));

  if (state.category !== "all" && !categories.includes(state.category)) {
    state.category = "all";
  }

  elements.categoryStrip.innerHTML = ["all", ...categories]
    .map((category) => {
      const label = category === "all" ? "All products" : category;
      const active = category === state.category ? "active" : "";

      return `<button class="category-chip ${active}" type="button" data-category="${escapeHtml(category)}">${escapeHtml(label)}</button>`;
    })
    .join("");
}

function getVisibleProducts() {
  if (state.category === "all") {
    return state.products;
  }

  return state.products.filter((product) => product.category === state.category);
}

function getProductInitials(name) {
  return String(name || "PR")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function resetProductSearch({ focus = true } = {}) {
  window.clearTimeout(searchTimer);
  searchTimer = null;

  if (catalogAbortController) {
    catalogAbortController.abort();
    catalogAbortController = null;
  }

  // Invalidate any request that may finish after the user has selected a product.
  catalogRequestNumber += 1;

  if (elements.productSearch) {
    elements.productSearch.value = "";
  }

  state.products = [];
  state.category = "all";
  renderCategories();
  renderProducts();
  setCatalogState("", false, { hideResults: true });
  setLoadingProducts(false);

  if (focus) {
    window.requestAnimationFrame(() => {
      elements.productSearch?.focus({ preventScroll: true });
    });
  }
}

function selectProductAndReset(productId) {
  const product = addToCart(productId, { render: false });

  if (!product) {
    return false;
  }

  // Clear the search before rendering the cart. This guarantees that the
  // filter resets even if another UI enhancement throws while cart HTML is
  // being refreshed.
  resetProductSearch({ focus: false });

  try {
    renderCart();
  } catch (error) {
    console.error("Unable to render the POS cart:", error);
    showToast("The product was selected, but the cart display could not refresh.", "error");
    return false;
  }

  showToast(`${product.name} added to cart.`, "success");
  window.requestAnimationFrame(() => {
    elements.productSearch?.focus({ preventScroll: true });
  });
  return true;
}

function bindProductResultActions() {
  if (!elements.productGrid) {
    return;
  }

  elements.productGrid
    .querySelectorAll("[data-add-product]")
    .forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (button.disabled || button.getAttribute("aria-disabled") === "true") {
          return;
        }

        selectProductAndReset(button.dataset.addProduct);
      });
    });
}

function renderProducts() {
  if (!elements.productGrid) {
    return;
  }

  const query = elements.productSearch?.value.trim() || "";
  const products = getVisibleProducts();

  if (elements.productCount) {
    elements.productCount.textContent = query
      ? `${products.length} result${products.length === 1 ? "" : "s"}`
      : "Type or scan to search";
  }

  if (!query) {
    elements.productGrid.innerHTML = "";
    setCatalogState("", false, { hideResults: true });
    return;
  }

  if (products.length === 0) {
    elements.productGrid.innerHTML = "";
    setCatalogState("Product not available.", true, { hideResults: true });
    return;
  }

  elements.productGrid.innerHTML = products
    .slice(0, 30)
    .map((product) => {
      const quantity = numberValue(product.quantityInStock);
      const reorderLevel = numberValue(product.reorderLevel);
      const outOfStock = quantity <= 0;
      const lowStock = !outOfStock && reorderLevel > 0 && quantity <= reorderLevel;
      const stockClass = outOfStock ? "empty" : lowStock ? "low" : "";
      const stockText = outOfStock
        ? "Out of stock"
        : lowStock
          ? `Only ${quantity} remaining`
          : `${quantity} available`;

      const imageMarkup = product.imageUrl
        ? `<img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" />`
        : escapeHtml(getProductInitials(product.name));

      const productCode = product.sku || product.barcode || "No code";

      return `
        <button
          class="product-result"
          type="button"
          data-add-product="${escapeHtml(product.productId)}"
          ${outOfStock ? "disabled" : ""}
          aria-disabled="${outOfStock ? "true" : "false"}"
          aria-label="${outOfStock ? "Out of stock: " : "Add "}${escapeHtml(product.name)}${outOfStock ? "" : " to cart"}"
        >
          <span class="product-result-image">${imageMarkup}</span>
          <span class="product-result-copy">
            <strong class="product-result-name">${escapeHtml(product.name)}</strong>
            <small class="product-result-meta">${escapeHtml(productCode)} · ${escapeHtml(product.category || "Uncategorised")}</small>
          </span>
          <span class="product-result-price">
            ${money(product.sellingPrice)}
            <small class="${stockClass}">${escapeHtml(stockText)}</small>
          </span>
        </button>`;
    })
    .join("");

  bindProductResultActions();

  const allOutOfStock = products.every(
    (product) => numberValue(product.quantityInStock) <= 0,
  );

  setCatalogState(
    allOutOfStock ? "Out of stock." : "",
    allOutOfStock,
    { hideResults: false },
  );
}

function addToCart(productId, { render = true } = {}) {
  const product = state.products.find(
    (item) => String(item.productId) === String(productId),
  );

  if (!product) {
    showToast("This product is no longer available. Search again and retry.", "error");
    return null;
  }

  const available = numberValue(product.quantityInStock);
  const current = state.cart.get(String(productId));
  const nextQuantity = (current?.quantity || 0) + 1;

  if (nextQuantity > available) {
    showToast(`Only ${available} unit${available === 1 ? " is" : "s are"} available.`, "error");
    return null;
  }

  state.cart.set(String(productId), {
    ...product,
    quantity: nextQuantity,
  });

  if (render) {
    renderCart();
  }

  return product;
}

function updateCartQuantity(productId, direction) {
  const key = String(productId);
  const item = state.cart.get(key);

  if (!item) {
    return;
  }

  const nextQuantity = item.quantity + direction;

  if (nextQuantity <= 0) {
    state.cart.delete(key);
    renderCart();
    return;
  }

  if (nextQuantity > numberValue(item.quantityInStock)) {
    showToast(`Only ${item.quantityInStock} unit${item.quantityInStock === 1 ? " is" : "s are"} available.`, "error");
    return;
  }

  item.quantity = nextQuantity;
  state.cart.set(key, item);
  renderCart();
}

function removeCartItem(productId) {
  state.cart.delete(String(productId));
  renderCart();
}

function getTotals() {
  const subtotal = [...state.cart.values()].reduce(
    (sum, item) => sum + numberValue(item.sellingPrice) * item.quantity,
    0,
  );

  const requestedDiscount = canCurrentUserApplyDiscount()
    ? Math.max(numberValue(elements.discountInput?.value), 0)
    : 0;
  const discount = Math.min(requestedDiscount, subtotal);
  const grandTotal = Math.max(subtotal - discount, 0);
  const amountPaid = Math.max(numberValue(elements.amountPaidInput.value), 0);
  const change = state.paymentMethod === PAYMENT_METHODS.CASH
    ? Math.max(amountPaid - grandTotal, 0)
    : 0;

  return {
    subtotal,
    discount,
    grandTotal,
    amountPaid,
    change,
  };
}

function renderCart() {
  const items = [...state.cart.values()];
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);

  elements.cartCount.textContent = `${totalQuantity} item${totalQuantity === 1 ? "" : "s"}`;
  elements.cartItemsQuantity.textContent = String(totalQuantity);
  elements.emptyCart.classList.toggle("hidden", items.length > 0);
  elements.cartItems.classList.toggle("hidden", items.length === 0);
  elements.clearCartButton.disabled = items.length === 0;

  elements.cartItems.innerHTML = items
    .map((item) => {
      const productCode = item.sku || item.barcode || "";
      const category = item.category || "Product";

      return `
        <article class="cart-row">
          <div class="cart-cell">
            <strong class="cart-product-name">${escapeHtml(item.name)}</strong>
            <div class="cart-product-meta">
              ${productCode ? `<span>${escapeHtml(productCode)}</span>` : ""}
              <span>${escapeHtml(category)}</span>
              <span>${money(item.sellingPrice)} each</span>
            </div>
            <span class="cart-product-stock">${item.quantityInStock} available at this location</span>
          </div>

          <div class="cart-cell quantity-cell">
            <div class="quantity-control" aria-label="Quantity controls for ${escapeHtml(item.name)}">
              <button
                type="button"
                data-quantity-product="${escapeHtml(item.productId)}"
                data-direction="-1"
                aria-label="Reduce quantity"
              >−</button>
              <span>${item.quantity}</span>
              <button
                type="button"
                data-quantity-product="${escapeHtml(item.productId)}"
                data-direction="1"
                aria-label="Increase quantity"
              >+</button>
            </div>
            <span class="unit-label">Pieces</span>
          </div>

          <div class="cart-cell subtotal-cell">
            <strong>${money(item.sellingPrice * item.quantity)}</strong>
            <small>${item.quantity} × ${money(item.sellingPrice)}</small>
          </div>

          <div class="cart-cell remove-cell">
            <button
              class="remove-item"
              type="button"
              data-remove-product="${escapeHtml(item.productId)}"
              aria-label="Remove ${escapeHtml(item.name)} from cart"
              title="Remove product"
            >×</button>
          </div>
        </article>`;
    })
    .join("");

  renderTotals();
}

function renderTotals() {
  if (!canCurrentUserApplyDiscount() && elements.discountInput) {
    elements.discountInput.value = "0";
  }

  const totals = getTotals();

  if (numberValue(elements.discountInput?.value) > totals.subtotal) {
    elements.discountInput.value = String(totals.discount);
  }

  elements.subtotalValue.textContent = money(totals.subtotal);
  elements.grandTotalValue.textContent = money(totals.grandTotal);
  elements.cartTableTotal.textContent = money(totals.grandTotal);
  elements.changeValue.textContent = money(totals.change);

  if (state.paymentMethod !== PAYMENT_METHODS.CASH && state.cart.size > 0) {
    elements.amountPaidInput.value = totals.grandTotal.toFixed(2);
  }

  const hasCart = state.cart.size > 0;
  const cashIsSufficient = state.paymentMethod !== PAYMENT_METHODS.CASH || totals.amountPaid >= totals.grandTotal;

  elements.completeSaleButton.disabled = !hasCart || !cashIsSufficient;
}

function setPaymentMethod(method) {
  if (!Object.values(PAYMENT_METHODS).includes(method)) {
    return;
  }

  state.paymentMethod = method;

  elements.paymentMethods.querySelectorAll("[data-method]").forEach((button) => {
    button.classList.toggle("active", button.dataset.method === method);
  });

  const isCash = method === PAYMENT_METHODS.CASH;
  elements.amountPaidField.firstChild.textContent = isCash ? "Amount received" : "Amount paid";
  elements.paymentReferenceField.classList.toggle("hidden", isCash);
  elements.changeRow.classList.toggle("hidden", !isCash);

  if (!isCash) {
    elements.amountPaidInput.value = getTotals().grandTotal.toFixed(2);
  }

  renderTotals();
}

function clearCart({ preserveFeedback = false } = {}) {
  state.cart.clear();
  state.pendingSaleKey = null;
  elements.discountInput.value = "0";
  elements.amountPaidInput.value = "";
  elements.paymentReferenceInput.value = "";
  elements.customerName.value = "";
  elements.customerPhone.value = "";
  setPaymentMethod(PAYMENT_METHODS.CASH);
  renderCart();

  if (!preserveFeedback) {
    showToast("Cart cleared.");
  }
}

function reconcileCartWithStock() {
  const currentProducts = new Map(
    state.products.map((product) => [String(product.productId), product]),
  );

  let changed = false;

  for (const [productId, cartItem] of state.cart.entries()) {
    const latestProduct = currentProducts.get(productId);

    if (!latestProduct) {
      continue;
    }

    if (numberValue(latestProduct.quantityInStock) <= 0) {
      state.cart.delete(productId);
      changed = true;
      continue;
    }

    const quantity = Math.min(cartItem.quantity, numberValue(latestProduct.quantityInStock));

    state.cart.set(productId, {
      ...cartItem,
      ...latestProduct,
      quantity,
    });

    if (quantity !== cartItem.quantity) {
      changed = true;
    }
  }

  if (changed) {
    showToast("The cart was adjusted to match current stock.");
  }

  renderCart();
}

function validateSale() {
  const totals = getTotals();

  if (!state.locationId) {
    throw new Error("Select a selling location.");
  }

  if (state.cart.size === 0) {
    throw new Error("Add at least one product to the cart.");
  }

  if (state.paymentMethod === PAYMENT_METHODS.CASH && totals.amountPaid < totals.grandTotal) {
    throw new Error("The amount received is less than the sale total.");
  }

  if (
    state.paymentMethod !== PAYMENT_METHODS.CASH &&
    !elements.paymentReferenceInput.value.trim()
  ) {
    throw new Error("Enter the transfer or card payment reference.");
  }

  return totals;
}

async function completeSale() {
  let totals;

  try {
    totals = validateSale();
  } catch (error) {
    showToast(error.message, "error");
    return;
  }

  const originalLabel = elements.completeSaleLabel.textContent;
  elements.completeSaleButton.disabled = true;
  elements.completeSaleLabel.textContent = "Processing…";

  // Reuse the same key when a network timeout causes the cashier to retry.
  state.pendingSaleKey = state.pendingSaleKey ||
    (window.crypto?.randomUUID?.() || `sale-${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const body = {
    location: state.locationId,
    idempotencyKey: state.pendingSaleKey,
    items: [...state.cart.values()].map((item) => ({
      product: item.productId,
      quantity: item.quantity,
      discountAmount: 0,
    })),
    discountAmount: totals.discount,
    taxAmount: 0,
    paymentMethod: state.paymentMethod,
    paymentReference: elements.paymentReferenceInput.value.trim() || undefined,
    amountPaid:
      state.paymentMethod === PAYMENT_METHODS.CASH
        ? totals.amountPaid
        : totals.grandTotal,
    customerName: elements.customerName.value.trim() || undefined,
    customerPhone: elements.customerPhone.value.trim() || undefined,
  };

  try {
    const payload = await request(API.sales, {
      method: "POST",
      headers: { "Idempotency-Key": state.pendingSaleKey },
      body: JSON.stringify(body),
    });

    const data = payload?.data || payload;
    const savedSale = data?.sale || null;

    state.completedSale = savedSale
      ? {
          ...savedSale,
          paymentMethod: savedSale.paymentMethod || state.paymentMethod,
        }
      : null;

    showReceipt(state.completedSale, totals);
    clearCart({ preserveFeedback: true });
    await loadCatalog();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.completeSaleLabel.textContent = originalLabel;
    renderTotals();
  }
}

function showReceipt(sale, fallbackTotals) {
  const location = sale?.location?.name || state.locations.find((item) => String(item._id) === String(state.locationId))?.name || "Supermarket";
  const total = sale?.grandTotal ?? fallbackTotals.grandTotal;
  const paid = sale?.amountPaid ?? fallbackTotals.amountPaid;
  const change = sale?.changeDue ?? fallbackTotals.change;
  const saleNumber = sale?.saleNumber || "Saved transaction";

  elements.receiptSummary.innerHTML = `
    <div class="receipt-row"><span>Sale number</span><strong>${escapeHtml(saleNumber)}</strong></div>
    <div class="receipt-row"><span>Location</span><strong>${escapeHtml(location)}</strong></div>
    <div class="receipt-row"><span>Payment</span><strong>${escapeHtml(paymentMethodLabel(sale?.paymentMethod || state.paymentMethod))}</strong></div>
    <div class="receipt-row"><span>Amount paid</span><strong>${money(paid)}</strong></div>
    <div class="receipt-row"><span>Change</span><strong>${money(change)}</strong></div>
    <div class="receipt-row total"><span>Total</span><strong>${money(total)}</strong></div>`;

  elements.receiptModal.classList.remove("hidden");
}

function closeReceiptModal() {
  elements.receiptModal.classList.add("hidden");
}

function printReceipt() {
  const sale = state.completedSale;

  if (!sale) {
    showToast("Receipt information is unavailable.", "error");
    return;
  }

  const receiptWindow = window.open("", "_blank", "width=420,height=760");

  if (!receiptWindow) {
    showToast("Allow pop-ups to print the receipt.", "error");
    return;
  }

  const locationName = sale.location?.name || "Supermarket";
  const locationAddress = sale.location?.address || "";
  const items = Array.isArray(sale.items) ? sale.items : [];
  const cashier = sale.addedBy
    ? `${sale.addedBy.firstName || ""} ${sale.addedBy.lastName || ""}`.trim() || sale.addedBy.username
    : "";
  const customerName = sale.customerName || "Walk-in customer";
  const paymentMethod = paymentMethodLabel(sale.paymentMethod);
  const transactionDate = sale.createdAt
    ? new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(sale.createdAt))
    : new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date());

  receiptWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>${escapeHtml(sale.saleNumber || "Receipt")}</title>
        <style>
          @page { size: 80mm auto; margin: 4mm; }
          * { box-sizing: border-box; }
          body {
            width: 72mm;
            margin: 0 auto;
            padding: 3mm;
            font-family: Arial, Helvetica, sans-serif;
            color: #111;
            background: #fff;
            font-size: 11px;
            line-height: 1.35;
          }
          .logo { width: 54px; height: 54px; object-fit: contain; display: block; margin: 0 auto 5px; }
          h1, p { margin: 0; text-align: center; }
          h1 { font-size: 17px; margin-bottom: 3px; }
          .muted { color: #555; font-size: 10px; }
          .rule { border-top: 1px dashed #777; margin: 10px 0; }
          .row { display: flex; justify-content: space-between; gap: 10px; margin: 4px 0; }
          .row span:first-child { text-align: left; }
          .row strong { text-align: right; }
          .item { margin: 7px 0; }
          .item-name { font-weight: 700; }
          .total { font-size: 14px; font-weight: 800; }
          .meta { text-align: left; margin-top: 7px; }
          .meta div { margin: 2px 0; }
          .thank-you { margin-top: 8px; font-weight: 700; }
          @media print {
            body { width: auto; padding: 0; }
          }
        </style>
      </head>
      <body>
        <img class="logo" src="${escapeHtml(BRAND_LOGO_URL)}" alt="Supermarket logo" />
        <h1>Supermarket</h1>
        <p>${escapeHtml(locationName)}</p>
        ${locationAddress ? `<p class="muted">${escapeHtml(locationAddress)}</p>` : ""}

        <div class="rule"></div>
        <div class="meta">
          <div><strong>Receipt:</strong> ${escapeHtml(sale.saleNumber || "")}</div>
          <div><strong>Date:</strong> ${escapeHtml(transactionDate)}</div>
          ${cashier ? `<div><strong>Cashier:</strong> ${escapeHtml(cashier)}</div>` : ""}
          <div><strong>Customer:</strong> ${escapeHtml(customerName)}</div>
          <div><strong>Payment:</strong> ${escapeHtml(paymentMethod)}</div>
          ${sale.paymentReference ? `<div><strong>Reference:</strong> ${escapeHtml(sale.paymentReference)}</div>` : ""}
        </div>

        <div class="rule"></div>
        ${items
          .map((item) => {
            const name = item.productName || item.product?.name || "Product";
            return `<div class="item">
              <div class="item-name">${escapeHtml(name)}</div>
              <div class="row">
                <span>${item.quantity} × ${money(item.unitPrice)}</span>
                <strong>${money(item.lineTotal)}</strong>
              </div>
            </div>`;
          })
          .join("")}

        <div class="rule"></div>
        <div class="row"><span>Subtotal</span><strong>${money(sale.subtotal)}</strong></div>
        <div class="row"><span>Discount</span><strong>${money(sale.discountAmount)}</strong></div>
        <div class="row total"><span>Total</span><strong>${money(sale.grandTotal)}</strong></div>
        <div class="row"><span>Paid</span><strong>${money(sale.amountPaid)}</strong></div>
        <div class="row"><span>Change</span><strong>${money(sale.changeDue)}</strong></div>
        <div class="rule"></div>
        <p class="thank-you">Thank you for shopping with us.</p>
        <p class="muted">Shopping and Smiling</p>
        <script>
          window.addEventListener("load", () => {
            window.setTimeout(() => window.print(), 250);
          });
        <\/script>
      </body>
    </html>`);

  receiptWindow.document.close();
}

function bindEvents() {
  const on = (element, eventName, handler, options) => {
    if (element) {
      element.addEventListener(eventName, handler, options);
    }
  };

  on(elements.locationSelect, "change", async (event) => {
    const nextLocationId = event.target.value;

    if (!nextLocationId || nextLocationId === state.locationId) {
      return;
    }

    if (state.cart.size > 0) {
      const confirmed = window.confirm("Changing location will clear the current cart. Continue?");

      if (!confirmed) {
        event.target.value = state.locationId;
        return;
      }

      clearCart({ preserveFeedback: true });
    }

    window.clearTimeout(searchTimer);
    state.locationId = nextLocationId;
    state.category = "all";
    state.products = [];
    await loadCatalog();
  });

  on(elements.refreshProductsButton, "click", () => {
    loadCatalog({ autoAddExactCode: false });
  });

  on(elements.productSearch, "input", (event) => {
    window.clearTimeout(searchTimer);

    if (catalogAbortController) {
      catalogAbortController.abort();
      catalogAbortController = null;
    }

    catalogRequestNumber += 1;
    const query = event.currentTarget.value.trim();

    state.products = [];
    state.category = "all";
    if (!query) {
      setLoadingProducts(false);
      renderProducts();
      return;
    }

    setCatalogState("Searching for product...", true, {
      loading: true,
      hideResults: true,
    });

    searchTimer = window.setTimeout(() => {
      loadCatalog();
    }, SEARCH_DELAY_MS);
  });

  on(elements.productSearch, "keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.repeat) return;
    event.preventDefault();
    window.clearTimeout(searchTimer);
    loadCatalog({ autoAddExactCode: true });
  });

  on(elements.categoryStrip, "click", (event) => {
    const button = event.target.closest("[data-category]");

    if (!button) {
      return;
    }

    state.category = button.dataset.category;
    renderCategories();
    renderProducts();
  });

  on(elements.cartItems, "click", (event) => {
    const quantityButton = event.target.closest("[data-quantity-product]");
    const removeButton = event.target.closest("[data-remove-product]");

    if (quantityButton) {
      updateCartQuantity(
        quantityButton.dataset.quantityProduct,
        Number(quantityButton.dataset.direction),
      );
    }

    if (removeButton) {
      removeCartItem(removeButton.dataset.removeProduct);
    }
  });

  on(elements.discountInput, "input", () => {
    if (!canCurrentUserApplyDiscount()) {
      elements.discountInput.value = "0";
      showToast("Only supervisors and higher roles can apply a discount.", "error");
    }

    renderTotals();
  });
  on(elements.amountPaidInput, "input", renderTotals);

  on(elements.paymentMethods, "click", (event) => {
    const button = event.target.closest("[data-method]");

    if (button) {
      setPaymentMethod(button.dataset.method);
    }
  });

  on(elements.clearCartButton, "click", () => {
    if (state.cart.size > 0 && window.confirm("Clear every item from this sale?")) {
      clearCart();
    }
  });

  on(elements.completeSaleButton, "click", completeSale);
  on(elements.printReceiptButton, "click", printReceipt);
  on(elements.newSaleButton, "click", closeReceiptModal);

  document.querySelectorAll("[data-close-modal]").forEach((element) => {
    on(element, "click", closeReceiptModal);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "F2") {
      event.preventDefault();
      elements.productSearch?.focus();
      elements.productSearch?.select();
    }

    if (event.key === "F4") {
      event.preventDefault();
      if (elements.completeSaleButton && !elements.completeSaleButton.disabled) {
        completeSale();
      }
    }

    if (event.key === "Escape") {
      closeReceiptModal();
    }
  });
}

async function initialise() {
  cacheElements();
  bindEvents();
  renderCart();
  renderProducts();

  try {
    await loadCurrentUser();
    await loadLocations();

    if (elements.productSearch?.value.trim()) {
      await loadCatalog();
    }

    elements.productSearch?.focus();
  } catch (error) {
    setCatalogState(error.message, true, { hideResults: true });
    showToast(error.message, "error");

    if (elements.locationSelect) {
      elements.locationSelect.innerHTML = '<option value="">Locations unavailable</option>';
      elements.locationSelect.disabled = true;
    }
  }
}

document.addEventListener("DOMContentLoaded", initialise);

