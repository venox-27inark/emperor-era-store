const state = {
  token: localStorage.getItem("cust_token") || "",
  user: null,
  addresses: [],
  products: [],
  categories: [],
  selectedCategory: "All",
  selectedSubcategory: "",
  cart: { items: [], subtotal: 0, total_items: 0, cod_delivery_charge: 49 },
  pendingAction: null,
  selectedAddressId: null,
  useNewAddress: true,
  paymentMode: "ONLINE",
  codCharge: 49,
  upiId: "hemant279@ptaxis",
  upiQrUrl: "/static/images/upi-qr.jpg",
  whatsappNumber: "9876543210",
  selectedDetailSize: "",
  appliedCoupon: null,
  otpPhone: "",
  allProductsCache: [],
  comboSlotsSchema: [],
  curatedCombos: [],
  custComboSelection: {},
};

let searchTimer = null;

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3000);
}

function openModal(id) {
  document.getElementById(id).classList.add("open");
}

function closeModal(id) {
  document.getElementById(id).classList.remove("open");
}

function formatINR(val) {
  return "₹" + Number(val || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (state.token) {
    headers["Authorization"] = `Bearer ${state.token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Something went wrong");
  }
  return data;
}

async function init() {
  try {
    const cfg = await apiFetch("/api/config");
    state.codCharge = cfg.cod_delivery_charge;
    state.upiId = cfg.upi_id || "hemant279@ptaxis";
    state.upiQrUrl = cfg.upi_qr_url || "/static/images/upi-qr.jpg";
    state.whatsappNumber = cfg.whatsapp_number || "9876543210";
    const waBtn = document.getElementById("whatsappFloatBtn");
    if (waBtn && state.whatsappNumber) {
      const cleanWa = state.whatsappNumber.replace(/\D/g, "");
      const waNum = cleanWa.length === 10 ? `91${cleanWa}` : cleanWa;
      waBtn.href = `https://wa.me/${waNum}?text=${encodeURIComponent("Hi Emperor Era, I need help with an order.")}`;
    }
    document.getElementById("codFeeHint").textContent = state.codCharge;
    document.querySelectorAll(".codFeeText").forEach((el) => (el.textContent = state.codCharge));
  } catch (e) {}

  await loadProducts();
  await loadCoupleCombos();
  if (state.token) {
    await restoreSession();
  }

  const params = new URLSearchParams(window.location.search);
  const trackCode = params.get("track");
  if (trackCode) {
    document.getElementById("trackInput").value = trackCode;
    openTrackModal();
    trackOrderById();
  }
}

async function restoreSession() {
  try {
    const me = await apiFetch("/api/auth/me");
    state.user = me.user;
    state.addresses = me.addresses || [];
    updateAuthUI();
    await loadCart();
  } catch (e) {
    state.token = "";
    state.user = null;
    localStorage.removeItem("cust_token");
    updateAuthUI();
  }
}

function updateAuthUI() {
  const authBtn = document.getElementById("authBtn");
  const myOrdersBtn = document.getElementById("myOrdersBtn");
  if (state.user) {
    authBtn.textContent = `👤 +91-${state.user.phone} (Logout)`;
    authBtn.onclick = logoutUser;
    myOrdersBtn.style.display = "inline-flex";
  } else {
    authBtn.textContent = "📱 Login";
    authBtn.onclick = openOtpModal;
    myOrdersBtn.style.display = "none";
  }
}

async function logoutUser() {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch (e) {}
  state.token = "";
  state.user = null;
  state.addresses = [];
  state.cart = { items: [], subtotal: 0, total_items: 0, cod_delivery_charge: state.codCharge };
  localStorage.removeItem("cust_token");
  updateAuthUI();
  renderCartUI();
  showToast("Logged out");
}

function debouncedLoadProducts() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadProducts, 250);
}

async function loadProducts() {
  const search = document.getElementById("searchInput").value.trim();
  const q = new URLSearchParams();
  if (search) q.set("search", search);
  if (state.selectedCategory && state.selectedCategory !== "All") q.set("category", state.selectedCategory);
  if (state.selectedSubcategory && !state.selectedSubcategory.startsWith("All")) {
    q.set("subcategory", state.selectedSubcategory);
  }

  const data = await apiFetch(`/api/products?${q.toString()}`);
  state.products = data.products;
  if (!search && state.selectedCategory === "All") {
    state.allProductsCache = data.products;
  }
  state.categories = data.categories || [];
  renderCategoryPills();
  renderActiveFilterBar();
  renderProducts();
}

const CATEGORY_ICONS = {
  "All": "🛍️",
  "Men's Clothing": "👔",
  "Women's Clothing": "👗",
  "Accessories": "🕶️",
  "Electronics": "🎧",
  "Home & Kitchen": "🏠",
  "Couple Combo": "💑",
  "Bags & Travel": "🎒",
};

function renderCategoryPills() {
  const wrap = document.getElementById("categoryPills");
  const grid = document.getElementById("categoryGrid");
  const baseCats = ["Men's Clothing", "Women's Clothing", "Accessories", "Electronics", "Home & Kitchen", "Couple Combo"];
  const merged = Array.from(new Set([...baseCats, ...state.categories]));
  const cats = ["All", ...merged];

  wrap.innerHTML = cats
    .map(
      (c) =>
        `<button class="cat-pill ${c === state.selectedCategory ? "active" : ""}" onclick="selectCategory('${c.replace(/'/g, "\\'")}')">${c}</button>`
    )
    .join("");

  if (grid) {
    grid.innerHTML = cats
      .map(
        (c) => `
        <div class="category-card ${c === state.selectedCategory ? "active" : ""}" onclick="selectCategory('${c.replace(/'/g, "\\'")}')">
          <span class="category-icon">${CATEGORY_ICONS[c] || "📦"}</span>
          <span class="category-name">${c}</span>
        </div>
      `
      )
      .join("");
  }
}

const SUBCATEGORIES_BY_CAT = {
  "Men's Clothing": [
    {
      group: "Top Wear",
      items: [
        { name: "Summer T-Shirts", icon: "🎽" },
        { name: "Shirts", icon: "👔" },
        { name: "T-Shirts Combos", icon: "👕" },
      ],
    },
    {
      group: "Bottom Wear",
      items: [
        { name: "Jeans", icon: "👖" },
        { name: "Cargos/Trousers", icon: "🩳" },
        { name: "Dhotis/Lungis", icon: "👘" },
      ],
    },
    {
      group: "Ethnic Wear",
      items: [
        { name: "Kurtas", icon: "🧥" },
        { name: "Kurta Sets", icon: "✨" },
        { name: "Nehru Jacket", icon: "🦺" },
      ],
    },
    {
      group: "Men Footwear",
      items: [
        { name: "Men Footwear", icon: "👞" },
        { name: "Men Casual Shoes", icon: "👟" },
        { name: "Men Sports Shoes", icon: "🏃" },
        { name: "Men Flip Flops", icon: "🩴" },
        { name: "Men Formal Shoes", icon: "👞" },
        { name: "Loafers", icon: "🥿" },
      ],
    },
    {
      group: "Men Accessories",
      items: [
        { name: "Watches", icon: "⌚" },
        { name: "Wallets", icon: "👛" },
        { name: "Belts", icon: "🥋" },
        { name: "Sunglasses & Specs", icon: "🕶️" },
        { name: "Men Jewellery", icon: "📿" },
      ],
    },
  ],
  "Women's Clothing": [
    {
      group: "Top Wear",
      items: [
        { name: "All Topwear", icon: "👚" },
        { name: "Tops & Tunics", icon: "🌸" },
        { name: "Dresses", icon: "👗" },
        { name: "T-shirts", icon: "👕" },
        { name: "Gowns", icon: "💃" },
        { name: "Tops & Bottom Sets", icon: "✨" },
        { name: "Shirts", icon: "👔" },
        { name: "Jumpsuits", icon: "🩱" },
        { name: "New Trends", icon: "🔥" },
      ],
    },
    {
      group: "Bottomwear",
      items: [
        { name: "All Bottomwear", icon: "👖" },
        { name: "Jeans & Jeggings", icon: "👖" },
        { name: "Palazzos", icon: "🩰" },
        { name: "Trousers & Pants", icon: "🩳" },
        { name: "Leggings", icon: "🦵" },
        { name: "Shorts & Skirts", icon: "👗" },
      ],
    },
    {
      group: "Women Footwear",
      items: [
        { name: "Heels", icon: "👠" },
        { name: "Flats & Sandals", icon: "👡" },
        { name: "Women Sneakers", icon: "👟" },
        { name: "Ethnic Juttis", icon: "🥿" },
      ],
    },
    {
      group: "Women Accessories",
      items: [
        { name: "Women Jewellery", icon: "💍" },
        { name: "Bracelets & Bangles", icon: "📿" },
        { name: "Earpins & Nose Pins", icon: "✨" },
        { name: "Handbags & Clutches", icon: "👜" },
        { name: "Watches & Sunglasses", icon: "🕶️" },
      ],
    },
  ],
  "Accessories": [
    {
      group: "Accessories",
      items: [
        { name: "All Accessories", icon: "👜" },
        { name: "Watches", icon: "⌚" },
        { name: "Wallets", icon: "👛" },
        { name: "Jewellery", icon: "📿" },
        { name: "Sunglasses & Specs", icon: "🕶️" },
        { name: "Belts", icon: "🥋" },
      ],
    },
  ],
  "Electronics": [
    {
      group: "Mobile & Studio Accessories",
      items: [
        { name: "Mobile Holders", icon: "📱" },
        { name: "Mobile Chargers", icon: "🔌" },
        { name: "Power Banks", icon: "🔋" },
        { name: "Microphone", icon: "🎤" },
        { name: "Selfie Stick", icon: "🤳" },
        { name: "Tripod & Monopod", icon: "📷" },
        { name: "Extension Cord", icon: "🔌" },
        { name: "Screen Expander", icon: "🖥️" },
        { name: "All Electronics", icon: "🎧" },
      ],
    },
  ],
};

function renderSubcategoryPanel() {
  const panel = document.getElementById("subcatPanel");
  const groups = SUBCATEGORIES_BY_CAT[state.selectedCategory];
  if (!groups) {
    panel.style.display = "none";
    panel.innerHTML = "";
    return;
  }
  panel.style.display = "block";
  panel.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
      <strong>${state.selectedCategory} — Browse by Type</strong>
      ${state.selectedSubcategory ? `<button class="btn btn-outline btn-sm" onclick="selectSubcategory('')">Show All ${state.selectedCategory}</button>` : ""}
    </div>
    ${groups
      .map(
        (grp) => `
        <div class="subcat-group-title">${grp.group}</div>
        <div class="subcat-circle-grid">
          ${grp.items
            .map(
              (it) => `
              <div class="subcat-circle-item ${state.selectedSubcategory === it.name ? "active" : ""}" onclick="selectSubcategory('${it.name.replace(/'/g, "\\'")}')">
                <div class="subcat-circle-icon">${it.icon}</div>
                <div class="subcat-circle-label">${it.name}</div>
              </div>
            `
            )
            .join("")}
        </div>
      `
      )
      .join("")}
  `;
}

function renderActiveFilterBar() {
  const bar = document.getElementById("activeFilterBar");
  const txt = document.getElementById("activeFilterText");
  if (!bar || !txt) return;
  if (state.selectedCategory === "Couple Combo" || (state.selectedCategory === "All" && !state.selectedSubcategory)) {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "flex";
  const subPart = state.selectedSubcategory ? ` → ${state.selectedSubcategory}` : "";
  const cnt = state.products.length;
  txt.textContent = `Showing: ${state.selectedCategory}${subPart} (${cnt} ${cnt === 1 ? "item" : "items"})`;
}

function clearFilters() {
  state.selectedCategory = "All";
  state.selectedSubcategory = "";
  renderSubcategoryPanel();
  document.getElementById("coupleComboSection").style.display = "none";
  document.getElementById("productGrid").style.display = "grid";
  loadProducts();
}

async function selectSubcategory(sub) {
  state.selectedSubcategory = state.selectedSubcategory === sub ? "" : sub;
  renderSubcategoryPanel();
  await loadProducts();
  const bar = document.getElementById("activeFilterBar") || document.getElementById("productGrid");
  if (bar) bar.scrollIntoView({ behavior: "smooth", block: "start" });
}

function selectCategory(cat) {
  state.selectedCategory = cat;
  state.selectedSubcategory = "";
  renderSubcategoryPanel();
  renderActiveFilterBar();
  const comboSec = document.getElementById("coupleComboSection");
  const prodGrid = document.getElementById("productGrid");
  if (cat === "Couple Combo") {
    comboSec.style.display = "block";
    prodGrid.style.display = "none";
    renderCategoryPills();
    renderCoupleComboSection();
  } else {
    comboSec.style.display = "none";
    prodGrid.style.display = "grid";
    loadProducts();
  }
}

async function loadCoupleCombos() {
  try {
    const res = await apiFetch("/api/couple-combos");
    state.comboSlotsSchema = res.slots_schema || [];
    state.curatedCombos = res.combos || [];
    if (!state.allProductsCache.length) {
      const allRes = await apiFetch("/api/products");
      state.allProductsCache = allRes.products || [];
    }
  } catch (e) {}
}

function renderCoupleComboSection() {
  const curatedWrap = document.getElementById("curatedCombosWrap");
  if (state.curatedCombos.length) {
    curatedWrap.innerHTML = `
      <h3 style="margin-bottom:10px;">✨ Ready-Made Couple Combos</h3>
      <div class="product-grid" style="margin-bottom:18px;">
        ${state.curatedCombos
          .map(
            (c) => `
            <article class="product-card" style="padding:14px;">
              <span class="product-cat">💑 Couple Combo</span>
              <h3 style="margin:6px 0;">${c.title}</h3>
              ${c.description ? `<p style="font-size:0.84rem; color:var(--muted); margin-bottom:8px;">${c.description}</p>` : ""}
              <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:10px;">
                ${c.items
                  .map(
                    (it) => `
                    <div style="display:flex; align-items:center; gap:10px; font-size:0.86rem; background:#f8fafc; padding:8px; border-radius:10px; border:1px solid var(--border);">
                      <img src="${it.product.image_url}" style="width:72px; height:72px; border-radius:8px; object-fit:cover; flex-shrink:0; background:#fff;" />
                      <div style="flex:1;">
                        <div style="font-size:0.75rem; color:var(--primary); font-weight:700;">${it.slot_label}</div>
                        <div style="font-weight:700;">${it.product.title}</div>
                        <div style="font-weight:800; margin-top:2px;">${formatINR(it.product.final_price)}</div>
                      </div>
                    </div>
                  `
                  )
                  .join("")}
              </div>
              <div class="price-row" style="margin-bottom:10px;">
                <span class="price-final">${formatINR(c.final_total)}</span>
                ${c.discount_percent > 0 ? `<span class="price-mrp">${formatINR(c.raw_total)}</span> <span class="pill pill-Delivered">${Math.round(c.discount_percent)}% OFF</span>` : ""}
              </div>
              <div class="card-actions">
                <button class="btn btn-outline btn-sm" ${!c.all_in_stock ? "disabled" : ""} onclick="buyCuratedCombo(${c.id}, false)">+ Add Combo</button>
                <button class="btn btn-primary btn-sm" ${!c.all_in_stock ? "disabled" : ""} onclick="buyCuratedCombo(${c.id}, true)">Buy Now</button>
              </div>
            </article>
          `
          )
          .join("")}
      </div>
    `;
  } else {
    curatedWrap.innerHTML = "";
  }

  renderCustComboBuilder();
}

function renderDummySlot(slotKey, label, posClass) {
  const pid = state.custComboSelection[slotKey];
  const prod = state.allProductsCache.find((p) => String(p.id) === String(pid));
  if (prod) {
    return `
      <div class="dummy-slot filled ${posClass}" onclick="focusComboSlot('${slotKey}')" title="${label}: ${prod.title}">
        <img src="${prod.image_url}" alt="${prod.title}" />
        <div class="dummy-slot-text">
          <strong>${label}</strong>
          <span>${formatINR(prod.final_price)}</span>
        </div>
      </div>
    `;
  }
  return `
    <div class="dummy-slot ${posClass}" onclick="focusComboSlot('${slotKey}')" title="Click to choose ${label}">
      <div class="dummy-slot-text">
        <strong>+ ${label}</strong>
        <span style="color:var(--muted);">Tap to add</span>
      </div>
    </div>
  `;
}

function focusComboSlot(slotKey) {
  const card = document.getElementById(`slotCard-${slotKey}`);
  if (card) {
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.style.boxShadow = "0 0 0 3px rgba(79, 70, 229, 0.45)";
    setTimeout(() => (card.style.boxShadow = ""), 1200);
  }
}

function renderCoupleDummyStage() {
  const stage = document.getElementById("coupleDummyStage");
  if (!stage) return;
  stage.innerHTML = `
    <div class="dummy-col">
      <div class="dummy-label">👩 Women's Dummy</div>
      <div class="dummy-figure">
        <svg class="dummy-silhouette" viewBox="0 0 180 340" xmlns="http://www.w3.org/2000/svg">
          <ellipse cx="90" cy="34" rx="18" ry="22" fill="#e2d5c4" stroke="#b8a58d" stroke-width="1.5"/>
          <rect x="83" y="54" width="14" height="16" rx="5" fill="#e2d5c4"/>
          <path d="M54 76 C65 66, 115 66, 126 76 L116 146 L132 252 L48 252 L64 146 Z" fill="#1e293b" opacity="0.16" stroke="#475569" stroke-width="1.5"/>
          <line x1="90" y1="252" x2="90" y2="322" stroke="#64748b" stroke-width="4"/>
          <rect x="64" y="320" width="52" height="8" rx="4" fill="#475569"/>
        </svg>
        ${renderDummySlot("women_nosepin", "Nose Pin", "f-nosepin")}
        ${renderDummySlot("women_earpin", "Earpin", "f-earpin")}
        ${renderDummySlot("women_necklace", "Necklace", "f-necklace")}
        ${renderDummySlot("women_top", "Top", "f-top")}
        ${renderDummySlot("women_dress", "Dress", "f-dress")}
        ${renderDummySlot("women_bracelet", "Bracelet", "f-bracelet")}
        ${renderDummySlot("women_bottom", "Bottom", "f-bottom")}
        ${renderDummySlot("women_shoes", "Shoes", "f-shoes")}
      </div>
    </div>

    <div class="dummy-col">
      <div class="dummy-label">👨 Men's Dummy</div>
      <div class="dummy-figure">
        <svg class="dummy-silhouette" viewBox="0 0 180 340" xmlns="http://www.w3.org/2000/svg">
          <ellipse cx="90" cy="32" rx="19" ry="23" fill="#e2d5c4" stroke="#b8a58d" stroke-width="1.5"/>
          <rect x="81" y="53" width="18" height="16" rx="5" fill="#e2d5c4"/>
          <path d="M44 74 C58 64, 122 64, 136 74 L144 166 L124 168 L120 264 L96 264 L92 178 L88 178 L84 264 L60 264 L56 168 L36 166 Z" fill="#0f172a" opacity="0.18" stroke="#475569" stroke-width="1.5"/>
          <line x1="72" y1="264" x2="72" y2="322" stroke="#64748b" stroke-width="5"/>
          <line x1="108" y1="264" x2="108" y2="322" stroke="#64748b" stroke-width="5"/>
          <rect x="56" y="320" width="68" height="8" rx="4" fill="#475569"/>
        </svg>
        ${renderDummySlot("male_necklace", "Necklace", "m-necklace")}
        ${renderDummySlot("male_top", "Male Top", "m-top")}
        ${renderDummySlot("male_bracelet", "Bracelet", "m-bracelet")}
        ${renderDummySlot("male_bottom", "Bottom", "m-bottom")}
        ${renderDummySlot("male_shoes", "Shoes", "m-shoes")}
      </div>
    </div>
  `;
}

const SLOT_FALLBACK_CATEGORIES = {
  women_dress: "Women's Clothing",
  women_top: "Women's Clothing",
  women_bottom: "Women's Clothing",
  women_shoes: "Women's Clothing",
  women_bracelet: "Accessories",
  women_necklace: "Accessories",
  women_earpin: "Accessories",
  women_nosepin: "Accessories",
  male_top: "Men's Clothing",
  male_bottom: "Men's Clothing",
  male_shoes: "Men's Clothing",
  male_bracelet: "Accessories",
  male_necklace: "Accessories",
};

const SLOT_SUBCAT_MAP = {
  women_dress: ["Dresses", "Gowns", "Jumpsuits"],
  women_top: ["Tops & Tunics", "T-shirts", "Shirts", "New Trends", "Tops & Bottom Sets"],
  women_bottom: ["Jeans & Jeggings", "Palazzos", "Trousers & Pants", "Leggings", "Shorts & Skirts"],
  women_shoes: ["Heels", "Flats & Sandals", "Women Sneakers", "Ethnic Juttis"],
  women_bracelet: ["Bracelets & Bangles", "Women Jewellery", "Jewellery"],
  women_necklace: ["Women Jewellery", "Jewellery"],
  women_earpin: ["Earpins & Nose Pins", "Women Jewellery", "Jewellery"],
  women_nosepin: ["Earpins & Nose Pins", "Women Jewellery", "Jewellery"],
  male_top: ["Summer T-Shirts", "Shirts", "T-Shirts Combos", "Kurtas", "Kurta Sets", "Nehru Jacket"],
  male_bottom: ["Jeans", "Cargos/Trousers", "Dhotis/Lungis"],
  male_shoes: ["Men Footwear", "Men Casual Shoes", "Men Sports Shoes", "Men Flip Flops", "Men Formal Shoes", "Loafers"],
  male_bracelet: ["Men Jewellery", "Watches", "Jewellery"],
  male_necklace: ["Men Jewellery", "Jewellery"],
};

function getProductsForSlot(inStockProducts, slot) {
  const subcats = SLOT_SUBCAT_MAP[slot.key] || [];
  const fallbackCat = SLOT_FALLBACK_CATEGORIES[slot.key];
  return inStockProducts.filter((p) => {
    if (p.combo_slot === slot.key || p.category === slot.label) return true;
    if (p.combo_slot && p.combo_slot !== slot.key) return false;
    if (p.subcategory) {
      return subcats.includes(p.subcategory) && (p.category === fallbackCat || fallbackCat === "Accessories");
    }
    return false;
  });
}

function renderCustComboBuilder() {
  renderCoupleDummyStage();
  const wrap = document.getElementById("custComboSlots");
  const inStockProducts = state.allProductsCache.filter((p) => p.stock > 0);
  const groups = ["Women", "Women Accessories", "Men", "Men Accessories"];
  const groupIcons = {
    "Women": "👩 Women's Clothing & Footwear",
    "Women Accessories": "💍 Women's Accessories (4 Slots)",
    "Men": "👨 Men's Clothing & Footwear",
    "Men Accessories": "⌚ Men's Accessories (2 Slots)",
  };

  wrap.innerHTML = groups
    .map((grp) => {
      const slots = state.comboSlotsSchema.filter((s) => s.group === grp);
      return `
        <div class="combo-group-title">${groupIcons[grp]}</div>
        <div class="combo-slots-grid">
          ${slots
            .map((slot) => {
              const slotProducts = getProductsForSlot(inStockProducts, slot);
              const selId = state.custComboSelection[slot.key] || "";
              const selProd = slotProducts.find((p) => String(p.id) === String(selId));
              return `
                <div id="slotCard-${slot.key}" class="combo-slot-card ${!selProd ? "skipped" : ""}">
                  <div class="combo-slot-header">
                    <strong style="font-size:0.88rem;">${slot.label}</strong>
                    <button type="button" class="btn btn-outline btn-sm" onclick="skipCustSlot('${slot.key}')">
                      ${selProd ? "Skip" : "Skipped"}
                    </button>
                  </div>
                  <select class="form-control" style="padding:7px; font-size:0.84rem;" onchange="selectCustSlot('${slot.key}', this.value)">
                    <option value="">-- Skip / Select ${slot.label} --</option>
                    ${slotProducts
                      .map(
                        (p) =>
                          `<option value="${p.id}" ${String(p.id) === String(selId) ? "selected" : ""}>${p.title} (${formatINR(p.final_price)})</option>`
                      )
                      .join("")}
                  </select>
                  <div class="combo-photo-picker" title="Tap a photo to select">
                    ${
                      slotProducts.length
                        ? slotProducts
                            .map(
                              (p) =>
                                `<img src="${p.image_url}" class="combo-pick-thumb ${String(p.id) === String(selId) ? "active" : ""}" onclick="selectCustSlot('${slot.key}', '${p.id}')" alt="${p.title}" title="${p.title} — ${formatINR(p.final_price)}" />`
                            )
                            .join("")
                        : `<span style="font-size:0.78rem; color:var(--muted);">No items in ${slot.label} yet.</span>`
                    }
                  </div>
                  ${
                    selProd
                      ? `<div class="combo-slot-preview">
                           <img src="${selProd.image_url}" alt="${selProd.title}" onclick="openProductDetail(${selProd.id})" style="cursor:pointer;" />
                           <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                             <div style="font-weight:700; font-size:0.88rem;">${selProd.title}</div>
                             <div style="color:var(--primary); font-weight:800; font-size:0.95rem; white-space:nowrap;">${formatINR(selProd.final_price)}</div>
                           </div>
                         </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    })
    .join("");

  updateCustComboTotals();
}

function selectCustSlot(slotKey, productId) {
  if (!productId) {
    delete state.custComboSelection[slotKey];
  } else {
    state.custComboSelection[slotKey] = parseInt(productId, 10);
  }
  renderCustComboBuilder();
}

function skipCustSlot(slotKey) {
  delete state.custComboSelection[slotKey];
  renderCustComboBuilder();
}

function updateCustComboTotals() {
  const ids = Object.values(state.custComboSelection).filter(Boolean);
  let total = 0;
  for (const pid of ids) {
    const p = state.allProductsCache.find((x) => x.id === pid);
    if (p) total += p.final_price;
  }
  document.getElementById("custComboCount").textContent = ids.length;
  document.getElementById("custComboTotal").textContent = formatINR(total);
}

async function addBulkItemsFlow(items, goToCheckout) {
  if (!items.length) {
    showToast("Please select at least 1 item in your Couple Combo!");
    return;
  }
  if (!state.token) {
    state.pendingAction = { type: goToCheckout ? "bulk_buy" : "bulk_add", items };
    openOtpModal();
    return;
  }
  try {
    state.cart = await apiFetch("/api/cart/add-bulk", {
      method: "POST",
      body: JSON.stringify({ items }),
    });
    renderCartUI();
    if (goToCheckout) {
      openCheckoutModal();
    } else {
      showToast("Couple Combo added to cart!");
      openCartDrawer();
    }
  } catch (err) {
    showToast(err.message);
  }
}

function addCustomComboToCart(goToCheckout) {
  const items = Object.values(state.custComboSelection)
    .filter(Boolean)
    .map((pid) => ({ product_id: pid, quantity: 1, selected_size: "" }));
  addBulkItemsFlow(items, goToCheckout);
}

function buyCuratedCombo(comboId, goToCheckout) {
  const combo = state.curatedCombos.find((c) => c.id === comboId);
  if (!combo) return;
  const items = combo.items.map((it) => ({
    product_id: it.product.id,
    quantity: 1,
    selected_size: "",
  }));
  addBulkItemsFlow(items, goToCheckout);
}

function renderProducts() {
  const grid = document.getElementById("productGrid");
  if (!state.products.length) {
    const label = state.selectedSubcategory || state.selectedCategory;
    grid.innerHTML = `
      <div style="grid-column:1/-1; background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:24px; text-align:center;">
        <p style="color:var(--muted); margin-bottom:10px;">Abhi <strong>${label}</strong> mein koi product add nahi hai.</p>
        <button class="btn btn-outline btn-sm" onclick="clearFilters()">Show All Products</button>
      </div>
    `;
    return;
  }

  grid.innerHTML = state.products
    .map((p) => {
      const oos = p.stock <= 0;
      const hasDiscount = p.discount_percent > 0;
      return `
        <article class="product-card">
          <div class="product-img-wrap" onclick="openProductDetail(${p.id})">
            <img src="${p.image_url}" alt="${p.title}" />
            ${hasDiscount ? `<span class="badge-discount">${Math.round(p.discount_percent)}% OFF</span>` : ""}
            ${p.images && p.images.length > 1 ? `<span class="badge-photos">📷 ${p.images.length}</span>` : ""}
            ${oos ? `<div class="badge-oos">OUT OF STOCK</div>` : ""}
          </div>
          <div class="product-body">
            <span class="product-cat">${p.category}</span>
            <h3 class="product-title" onclick="openProductDetail(${p.id})">${p.title}</h3>
            <p class="product-desc">${p.description}</p>
            <div class="price-row">
              <span class="price-final">${formatINR(p.final_price)}</span>
              ${hasDiscount ? `<span class="price-mrp">${formatINR(p.price)}</span>` : ""}
            </div>
            <div class="stock-note">${oos ? "Currently unavailable" : `${p.stock} left in stock`}</div>
            <div class="card-actions">
              <button class="btn btn-outline btn-sm" ${oos ? "disabled" : ""} onclick="handleAction('add', ${p.id})">
                + Add to Cart
              </button>
              <button class="btn btn-primary btn-sm" ${oos ? "disabled" : ""} onclick="handleAction('buy', ${p.id})">
                Buy Now
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function selectDetailPhoto(url, thumbEl) {
  const mainImg = document.getElementById("pmMainImg");
  if (mainImg) mainImg.src = url;
  document.querySelectorAll("#pmThumbs .gallery-thumb").forEach((el) => el.classList.remove("active"));
  if (thumbEl) thumbEl.classList.add("active");
}

function selectDetailSize(size, el) {
  state.selectedDetailSize = size;
  document.querySelectorAll("#pmSizes .size-pill").forEach((x) => x.classList.remove("active"));
  if (el) el.classList.add("active");
}

function openProductDetail(productId) {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return;
  const oos = p.stock <= 0;
  const photos = p.images && p.images.length ? p.images : [p.image_url];
  const sizes = p.sizes || [];
  state.selectedDetailSize = sizes.length ? sizes[0] : "";
  document.getElementById("pmTitle").textContent = p.title;
  document.getElementById("pmBody").innerHTML = `
    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:16px; align-items:start;">
      <div>
        <img id="pmMainImg" src="${photos[0]}" alt="${p.title}" style="width:100%; max-height:300px; object-fit:cover; border-radius:12px; background:#f1f5f9;" />
        ${
          photos.length > 1
            ? `<div class="gallery-thumbs" id="pmThumbs">
                ${photos
                  .map(
                    (url, i) =>
                      `<img src="${url}" class="gallery-thumb ${i === 0 ? "active" : ""}" onclick="selectDetailPhoto('${url}', this)" alt="Photo ${i + 1}" />`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>
      <div>
        <span class="product-cat">${p.category}</span>
        <h2 style="margin:6px 0;">${p.title}</h2>
        <div class="price-row" style="margin:8px 0;">
          <span class="price-final" style="font-size:1.4rem;">${formatINR(p.final_price)}</span>
          ${p.discount_percent > 0 ? `<span class="price-mrp">${formatINR(p.price)}</span>` : ""}
        </div>
        <p style="color:var(--muted); font-size:0.92rem; margin-bottom:12px;">${p.description}</p>
        ${
          sizes.length
            ? `<div style="margin-bottom:10px;">
                 <div style="font-size:0.84rem; font-weight:700; margin-bottom:6px;">Select Size:</div>
                 <div class="size-pills" id="pmSizes">
                   ${sizes
                     .map(
                       (s, i) =>
                         `<button type="button" class="size-pill ${i === 0 ? "active" : ""}" onclick="selectDetailSize('${s}', this)">${s}</button>`
                     )
                     .join("")}
                 </div>
               </div>`
            : ""
        }
        <p style="font-size:0.86rem; font-weight:600; margin-bottom:14px; color:${oos ? "var(--danger)" : "var(--success)"};">
          ${oos ? "Out of Stock" : `In Stock (${p.stock} units available)`}
        </p>
        <div class="card-actions">
          <button class="btn btn-outline" ${oos ? "disabled" : ""} onclick="closeModal('productModal'); handleAction('add', ${p.id}, state.selectedDetailSize)">
            + Add to Cart
          </button>
          <button class="btn btn-primary" ${oos ? "disabled" : ""} onclick="closeModal('productModal'); handleAction('buy', ${p.id}, state.selectedDetailSize)">
            Buy Now
          </button>
        </div>
      </div>
    </div>
  `;
  openModal("productModal");
}

// -------------------- Phone + OTP Flow --------------------

async function handleAction(type, productId, chosenSize = null) {
  const p = state.products.find((x) => x.id === productId);
  const sizeToUse = chosenSize !== null ? chosenSize : (p && p.sizes && p.sizes.length ? p.sizes[0] : "");
  if (!state.token) {
    state.pendingAction = { type, productId, selectedSize: sizeToUse };
    openOtpModal();
    return;
  }
  await executeCartAction(type, productId, sizeToUse);
}

async function executeCartAction(type, productId, selectedSize = "") {
  try {
    state.cart = await apiFetch("/api/cart/add", {
      method: "POST",
      body: JSON.stringify({ product_id: productId, quantity: 1, selected_size: selectedSize || "" }),
    });
    renderCartUI();
    if (type === "buy") {
      openCheckoutModal();
    } else {
      showToast("Added to cart!");
      openCartDrawer();
    }
  } catch (err) {
    showToast(err.message);
  }
}

function openOtpModal() {
  resetOtpStep();
  openModal("otpModal");
}

function resetOtpStep() {
  document.getElementById("otpStep1").style.display = "block";
  document.getElementById("otpStep2").style.display = "none";
  document.getElementById("otpCodeInput").value = "";
}

async function sendOtp() {
  const phone = document.getElementById("otpPhoneInput").value.trim();
  try {
    const res = await apiFetch("/api/auth/send-otp", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });
    state.otpPhone = phone.replace(/\D/g, "").slice(-10);
    document.getElementById("otpStep1").style.display = "none";
    document.getElementById("otpStep2").style.display = "block";
    document.getElementById("demoOtpBanner").innerHTML =
      `<strong>Test Mode SMS:</strong> Your OTP for +91-${state.otpPhone} is <strong>${res.demo_otp}</strong>`;
    document.getElementById("otpCodeInput").value = res.demo_otp;
    showToast("OTP sent!");
  } catch (err) {
    showToast(err.message);
  }
}

async function verifyOtp() {
  const otp = document.getElementById("otpCodeInput").value.trim();
  try {
    const res = await apiFetch("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ phone: state.otpPhone, otp }),
    });
    state.token = res.token;
    state.user = res.user;
    state.addresses = res.addresses || [];
    localStorage.setItem("cust_token", state.token);
    updateAuthUI();
    closeModal("otpModal");
    await loadCart();
    showToast("Mobile verified!");

    if (state.pendingAction) {
      const act = state.pendingAction;
      state.pendingAction = null;
      if (act.type === "bulk_buy" || act.type === "bulk_add") {
        await addBulkItemsFlow(act.items, act.type === "bulk_buy");
      } else {
        await executeCartAction(act.type, act.productId, act.selectedSize || "");
      }
    }
  } catch (err) {
    showToast(err.message);
  }
}

// -------------------- Cart Drawer --------------------

async function loadCart() {
  if (!state.token) return;
  state.cart = await apiFetch("/api/cart");
  renderCartUI();
}

function renderCartUI() {
  document.getElementById("cartCount").textContent = state.cart.total_items || 0;
  document.getElementById("cartSubtotal").textContent = formatINR(state.cart.subtotal || 0);
  const list = document.getElementById("cartItemsList");
  const checkoutBtn = document.getElementById("proceedCheckoutBtn");

  if (!state.cart.items || !state.cart.items.length) {
    list.innerHTML = `<p style="color:var(--muted); text-align:center; margin-top:40px;">Your cart is empty.</p>`;
    checkoutBtn.disabled = true;
    return;
  }

  checkoutBtn.disabled = false;
  list.innerHTML = state.cart.items
    .map(
      (item) => `
      <div class="cart-item">
        <img src="${item.image_url}" alt="${item.title}" />
        <div style="flex:1;">
          <div style="font-weight:700; font-size:0.92rem;">${item.title}${item.selected_size ? ` <span style="color:var(--primary); font-size:0.8rem;">(Size: ${item.selected_size})</span>` : ""}</div>
          <div style="font-size:0.85rem; color:var(--muted);">${formatINR(item.unit_price)} × ${item.quantity} = <strong>${formatINR(item.line_total)}</strong></div>
          <div style="display:flex; align-items:center; justify-content:space-between; margin-top:6px;">
            <div class="qty-controls">
              <button onclick="updateCartQty(${item.product_id}, ${item.quantity - 1}, '${item.selected_size || ""}')">−</button>
              <span>${item.quantity}</span>
              <button onclick="updateCartQty(${item.product_id}, ${item.quantity + 1}, '${item.selected_size || ""}')">+</button>
            </div>
            <button class="btn btn-outline btn-sm" style="color:var(--danger);" onclick="updateCartQty(${item.product_id}, 0, '${item.selected_size || ""}')">Remove</button>
          </div>
        </div>
      </div>
    `
    )
    .join("");
}

async function updateCartQty(productId, qty, selectedSize = "") {
  try {
    state.cart = await apiFetch("/api/cart/update", {
      method: "POST",
      body: JSON.stringify({ product_id: productId, quantity: Math.max(0, qty), selected_size: selectedSize }),
    });
    renderCartUI();
  } catch (err) {
    showToast(err.message);
  }
}

function openCartDrawer() {
  if (!state.token) {
    openOtpModal();
    return;
  }
  renderCartUI();
  document.getElementById("cartDrawerBackdrop").classList.add("open");
}

function closeCartDrawer() {
  document.getElementById("cartDrawerBackdrop").classList.remove("open");
}

function closeCartOnBackdrop(e) {
  if (e.target.id === "cartDrawerBackdrop") closeCartDrawer();
}

// -------------------- Checkout & Payment --------------------

function openCheckoutModal() {
  closeCartDrawer();
  if (!state.cart.items.length) {
    showToast("Your cart is empty");
    return;
  }

  const savedWrap = document.getElementById("savedAddressesWrap");
  const savedList = document.getElementById("savedAddressesList");
  if (state.addresses.length > 0) {
    savedWrap.style.display = "block";
    state.selectedAddressId = state.addresses[0].id;
    state.useNewAddress = false;
    document.getElementById("addressFormWrap").style.display = "none";
    savedList.innerHTML = state.addresses
      .map(
        (a, i) => `
        <label class="pay-option ${i === 0 ? "selected" : ""}" onclick="selectSavedAddress(${a.id}, this)">
          <input type="radio" name="savedAddr" ${i === 0 ? "checked" : ""} />
          <div style="font-size:0.86rem;">
            <strong>${a.full_name}</strong> (+91-${a.phone})<br/>
            ${a.house_street}${a.landmark ? ", " + a.landmark : ""}, ${a.city}, ${a.state} - <strong>${a.pincode}</strong>
          </div>
        </label>
      `
      )
      .join("");
  } else {
    savedWrap.style.display = "none";
    state.useNewAddress = true;
    document.getElementById("addressFormWrap").style.display = "block";
    if (state.user && !document.getElementById("addrPhone").value) {
      document.getElementById("addrPhone").value = state.user.phone;
    }
  }

  selectPaymentMode("ONLINE");
  openModal("checkoutModal");
}

function selectSavedAddress(addrId, el) {
  state.selectedAddressId = addrId;
  state.useNewAddress = false;
  document.getElementById("addressFormWrap").style.display = "none";
  document.querySelectorAll("#savedAddressesList .pay-option").forEach((x) => x.classList.remove("selected"));
  el.classList.add("selected");
}

function toggleNewAddressForm(show) {
  state.useNewAddress = show;
  state.selectedAddressId = null;
  document.getElementById("addressFormWrap").style.display = show ? "block" : "none";
  if (show && state.user && !document.getElementById("addrPhone").value) {
    document.getElementById("addrPhone").value = state.user.phone;
  }
}

function getPayableTotal() {
  const sub = state.cart.subtotal || 0;
  const disc = state.appliedCoupon ? state.appliedCoupon.discount_amount : 0;
  const del = state.paymentMode === "ONLINE" ? 0 : state.codCharge;
  return Math.max(0, sub - disc) + del;
}

function selectPaymentMode(mode) {
  state.paymentMode = mode;
  document.getElementById("payOptOnline").classList.toggle("selected", mode === "ONLINE");
  document.getElementById("payOptCod").classList.toggle("selected", mode === "COD");
  document.querySelector("#payOptOnline input").checked = mode === "ONLINE";
  document.querySelector("#payOptCod input").checked = mode === "COD";

  const sub = state.cart.subtotal || 0;
  const disc = state.appliedCoupon ? state.appliedCoupon.discount_amount : 0;
  const del = mode === "ONLINE" ? 0 : state.codCharge;
  const total = Math.max(0, sub - disc) + del;

  document.getElementById("coSubtotal").textContent = formatINR(sub);
  const discRow = document.getElementById("coDiscountRow");
  if (disc > 0 && state.appliedCoupon) {
    discRow.style.display = "flex";
    document.getElementById("coDiscountLabel").textContent = `Coupon (${state.appliedCoupon.code})`;
    document.getElementById("coDiscountVal").textContent = `-${formatINR(disc)}`;
  } else {
    discRow.style.display = "none";
  }
  document.getElementById("coDelivery").textContent = del === 0 ? "FREE" : formatINR(del);
  document.getElementById("coTotal").textContent = formatINR(total);
  document.getElementById("placeOrderBtn").textContent =
    mode === "ONLINE" ? `Pay ${formatINR(total)} Online` : `Place COD Order (${formatINR(total)})`;
}

async function applyCouponCode() {
  const code = document.getElementById("couponInput").value.trim().toUpperCase();
  const msgEl = document.getElementById("couponMsg");
  if (!code) {
    msgEl.innerHTML = `<span style="color:var(--danger);">Please enter a coupon code.</span>`;
    return;
  }
  try {
    const res = await apiFetch("/api/coupons/apply", {
      method: "POST",
      body: JSON.stringify({ code, subtotal: state.cart.subtotal || 0 }),
    });
    state.appliedCoupon = res;
    msgEl.innerHTML = `<span style="color:var(--success); font-weight:600;">✅ ${res.message}</span>`;
    document.getElementById("applyCouponBtn").style.display = "none";
    document.getElementById("removeCouponBtn").style.display = "inline-flex";
    selectPaymentMode(state.paymentMode);
  } catch (err) {
    state.appliedCoupon = null;
    msgEl.innerHTML = `<span style="color:var(--danger);">${err.message}</span>`;
    selectPaymentMode(state.paymentMode);
  }
}

function removeCouponCode() {
  state.appliedCoupon = null;
  document.getElementById("couponInput").value = "";
  document.getElementById("couponMsg").innerHTML = "";
  document.getElementById("applyCouponBtn").style.display = "inline-flex";
  document.getElementById("removeCouponBtn").style.display = "none";
  selectPaymentMode(state.paymentMode);
}

function collectAddressPayload() {
  if (!state.useNewAddress && state.selectedAddressId) {
    return { address_id: state.selectedAddressId };
  }
  const address = {
    full_name: document.getElementById("addrName").value.trim(),
    phone: document.getElementById("addrPhone").value.trim(),
    house_street: document.getElementById("addrStreet").value.trim(),
    landmark: document.getElementById("addrLandmark").value.trim(),
    city: document.getElementById("addrCity").value.trim(),
    state: document.getElementById("addrState").value.trim(),
    pincode: document.getElementById("addrPincode").value.trim(),
  };
  if (!address.full_name || !address.phone || !address.house_street || !address.city || !address.state || !address.pincode) {
    throw new Error("Please fill all required address fields.");
  }
  return { address };
}

async function handlePlaceOrder() {
  try {
    collectAddressPayload();
    if (state.paymentMode === "ONLINE") {
      const payable = getPayableTotal();
      document.getElementById("gwAmount").textContent = formatINR(payable);
      document.getElementById("gwQrImg").src = state.upiQrUrl;
      document.getElementById("gwUpiId").textContent = state.upiId;
      document.getElementById("gwUtrInput").value = "";
      document.getElementById("gwUpiDeepLink").href =
        `upi://pay?pa=${encodeURIComponent(state.upiId)}&pn=${encodeURIComponent("Emperor Era")}&am=${payable.toFixed(2)}&cu=INR`;
      openModal("gatewayModal");
    } else {
      await submitOrder("COD", "Cash on Delivery", "");
    }
  } catch (err) {
    showToast(err.message);
  }
}

function copyUpiId() {
  navigator.clipboard?.writeText(state.upiId).then(
    () => showToast(`Copied: ${state.upiId}`),
    () => showToast(`UPI ID: ${state.upiId}`)
  );
}

async function confirmOnlinePayment() {
  const utr = document.getElementById("gwUtrInput").value.trim();
  if (utr.length < 8) {
    showToast("Please enter a valid UPI UTR / Transaction ID (min 8 characters).");
    return;
  }
  closeModal("gatewayModal");
  await submitOrder("ONLINE", "UPI QR", utr);
}

async function submitOrder(paymentMode, detail, paymentRef) {
  try {
    const addrPart = collectAddressPayload();
    const res = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        ...addrPart,
        payment_mode: paymentMode,
        payment_method_detail: detail,
        payment_ref: paymentRef,
        coupon_code: state.appliedCoupon ? state.appliedCoupon.code : "",
      }),
    });

    removeCouponCode();

    closeModal("checkoutModal");
    await restoreSession(); // refresh saved addresses & empty cart
    await loadProducts();   // refresh stock counts

    const order = res.order;
    const waText = encodeURIComponent(order.customer_alert);
    document.getElementById("confirmBody").innerHTML = `
      <div class="info-box">
        <strong>⏳ Order Received — Awaiting Verification!</strong><br/>
        Thank you, ${order.customer_name}. We are verifying your ${order.payment_mode === "ONLINE" ? `UPI payment (Ref: <strong>${order.payment_ref}</strong>)` : "COD order"} before accepting it.
      </div>
      <p style="margin-bottom:8px;">Order ID: <strong style="font-size:1.15rem; color:var(--primary);">${order.order_code}</strong></p>
      <p style="font-size:0.9rem; color:var(--muted); margin-bottom:12px;">
        Total Amount: <strong>${formatINR(order.total_amount)}</strong> (${order.payment_mode}) • Status: <strong>${order.order_status}</strong>
      </p>
      <div class="info-box">
        <strong>📲 WhatsApp / SMS Alert Sent:</strong><br/>
        ${order.customer_alert}
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
        <a class="btn btn-primary" href="/invoice/${order.order_code}" target="_blank">🧾 Download / Print Bill (PDF)</a>
        <button class="btn btn-outline" onclick="closeModal('confirmModal'); document.getElementById('trackInput').value='${order.order_code}'; openTrackModal(); trackOrderById();">
          📦 Track Order
        </button>
        <a class="btn btn-outline" href="https://wa.me/?text=${waText}" target="_blank">💬 Share on WhatsApp</a>
      </div>
    `;
    openModal("confirmModal");
  } catch (err) {
    showToast(err.message);
  }
}

// -------------------- Order Tracking & My Orders --------------------

function openTrackModal() {
  openModal("trackModal");
}

function renderStatusStepper(status) {
  const steps = ["Awaiting Verification", "Pending", "Approved", "Packed", "Shipped", "Delivered"];
  if (status === "Cancelled") {
    return `<div class="info-box" style="background:#fee2e2; color:#991b1b; border-color:#fecaca;">This order was Cancelled.</div>`;
  }
  const idx = steps.indexOf(status);
  return `
    <div class="status-steps">
      ${steps
        .map(
          (s, i) => `
          <div class="status-step ${i <= idx ? "done" : ""}">
            <div class="status-dot">${i <= idx ? "✓" : i + 1}</div>
            <div>${s}</div>
          </div>
        `
        )
        .join("")}
    </div>
  `;
}

async function trackOrderById() {
  const code = document.getElementById("trackInput").value.trim().toUpperCase();
  const out = document.getElementById("trackResult");
  if (!code) {
    out.innerHTML = `<p style="color:var(--danger);">Please enter an Order ID.</p>`;
    return;
  }
  try {
    const res = await apiFetch(`/api/orders/track/${encodeURIComponent(code)}`);
    const o = res.order;
    out.innerHTML = `
      <div style="border:1px solid var(--border); border-radius:12px; padding:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong>${o.order_code}</strong>
          <span class="pill pill-${o.order_status}">${o.order_status}</span>
        </div>
        ${renderStatusStepper(o.order_status)}
        <p style="font-size:0.86rem; color:var(--muted); margin-bottom:8px;">
          Deliver to: <strong>${o.customer_name}</strong> (+91-${o.customer_phone})<br/>
          ${o.shipping_address}
        </p>
        <div style="font-size:0.86rem; margin-bottom:10px;">
          ${o.items.map((it) => `<div>• ${it.title} × ${it.quantity} — ${formatINR(it.line_total)}</div>`).join("")}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--border); padding-top:8px;">
          <strong>Total: ${formatINR(o.total_amount)} (${o.payment_mode})</strong>
          <a class="btn btn-outline btn-sm" href="/invoice/${o.order_code}" target="_blank">🧾 Print Invoice</a>
        </div>
      </div>
    `;
  } catch (err) {
    out.innerHTML = `<p style="color:var(--danger);">${err.message}</p>`;
  }
}

async function openMyOrders() {
  openModal("myOrdersModal");
  const body = document.getElementById("myOrdersBody");
  body.innerHTML = `<p style="color:var(--muted);">Loading your orders...</p>`;
  try {
    const res = await apiFetch("/api/orders/my");
    if (!res.orders.length) {
      body.innerHTML = `<p style="color:var(--muted);">You haven't placed any orders yet.</p>`;
      return;
    }
    body.innerHTML = res.orders
      .map(
        (o) => `
        <div style="border:1px solid var(--border); border-radius:12px; padding:12px; margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${o.order_code}</strong>
            <span class="pill pill-${o.order_status}">${o.order_status}</span>
          </div>
          <div style="font-size:0.84rem; color:var(--muted); margin:4px 0;">
            ${o.created_at.replace("T", " ")} • ${o.payment_mode} • Total: <strong>${formatINR(o.total_amount)}</strong>
          </div>
          <div style="font-size:0.84rem; margin-bottom:8px;">
            ${o.items.map((it) => `${it.title} (×${it.quantity})`).join(", ")}
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-outline btn-sm" onclick="closeModal('myOrdersModal'); document.getElementById('trackInput').value='${o.order_code}'; openTrackModal(); trackOrderById();">Track</button>
            <a class="btn btn-outline btn-sm" href="/invoice/${o.order_code}" target="_blank">🧾 Invoice</a>
          </div>
        </div>
      `
      )
      .join("");
  } catch (err) {
    body.innerHTML = `<p style="color:var(--danger);">${err.message}</p>`;
  }
}

init();
