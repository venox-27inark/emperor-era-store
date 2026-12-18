const adminState = {
  token: localStorage.getItem("admin_token") || "",
  products: [],
  productCategoryFilter: "All",
  orders: [],
  orderSection: "All",
  editingImages: [],
  comboSlotsSchema: [],
  adminComboSelection: {},
};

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

async function adminFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (adminState.token) {
    headers["X-Admin-Token"] = adminState.token;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Request failed");
  }
  return data;
}

async function initAdmin() {
  if (!adminState.token) return;
  try {
    await adminFetch("/api/admin/me");
    showDashboard();
  } catch (e) {
    adminState.token = "";
    localStorage.removeItem("admin_token");
  }
}

async function adminLogin() {
  const username = document.getElementById("adminUser").value.trim();
  const password = document.getElementById("adminPass").value;
  try {
    const res = await adminFetch("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    adminState.token = res.token;
    localStorage.setItem("admin_token", res.token);
    showDashboard();
    showToast("Welcome back, Admin!");
  } catch (err) {
    showToast(err.message);
  }
}

function adminLogout() {
  adminState.token = "";
  localStorage.removeItem("admin_token");
  document.getElementById("adminLoginSection").style.display = "block";
  document.getElementById("adminDashboard").style.display = "none";
  document.getElementById("adminLogoutBtn").style.display = "none";
}

async function showDashboard() {
  document.getElementById("adminLoginSection").style.display = "none";
  document.getElementById("adminDashboard").style.display = "block";
  document.getElementById("adminLogoutBtn").style.display = "inline-flex";
  await Promise.all([loadStats(), loadOrders(), loadAdminProducts(), loadAdminCoupons(), loadStoreSettings()]);
  await loadAdminCoupleCombos();
}

function switchTab(tab) {
  document.getElementById("tabOrders").style.display = tab === "orders" ? "block" : "none";
  document.getElementById("tabProducts").style.display = tab === "products" ? "block" : "none";
  document.getElementById("tabCombos").style.display = tab === "combos" ? "block" : "none";
  document.getElementById("tabCoupons").style.display = tab === "coupons" ? "block" : "none";
  document.getElementById("tabAlerts").style.display = tab === "alerts" ? "block" : "none";
  document.getElementById("tabSettings").style.display = tab === "settings" ? "block" : "none";

  document.getElementById("tabOrdersBtn").className = `btn btn-sm ${tab === "orders" ? "btn-primary" : "btn-outline"}`;
  document.getElementById("tabProductsBtn").className = `btn btn-sm ${tab === "products" ? "btn-primary" : "btn-outline"}`;
  document.getElementById("tabCombosBtn").className = `btn btn-sm ${tab === "combos" ? "btn-primary" : "btn-outline"}`;
  document.getElementById("tabCouponsBtn").className = `btn btn-sm ${tab === "coupons" ? "btn-primary" : "btn-outline"}`;
  document.getElementById("tabAlertsBtn").className = `btn btn-sm ${tab === "alerts" ? "btn-primary" : "btn-outline"}`;
  document.getElementById("tabSettingsBtn").className = `btn btn-sm ${tab === "settings" ? "btn-primary" : "btn-outline"}`;
}

async function loadStats() {
  const s = await adminFetch("/api/admin/stats");
  document.getElementById("statsGrid").innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Total Revenue</div>
      <div class="stat-value" style="color:var(--success);">${formatINR(s.total_revenue)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Total Orders</div>
      <div class="stat-value">${s.total_orders}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Pending Orders</div>
      <div class="stat-value" style="color:var(--accent);">${s.pending_orders}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Out / Low Stock</div>
      <div class="stat-value" style="color:var(--danger);">${s.out_of_stock} Out <span style="font-size:0.95rem; color:var(--accent);">(${s.low_stock || 0} Low)</span></div>
    </div>
  `;

  const alertsBody = document.getElementById("alertsTableBody");
  alertsBody.innerHTML = (s.recent_alerts || []).length
    ? s.recent_alerts
        .map(
          (a) => `
          <tr>
            <td>${a.created_at.replace("T", " ")}</td>
            <td><strong>${a.order_code}</strong></td>
            <td>${a.recipient_type} (+91-${a.recipient_phone})</td>
            <td>${a.channel}</td>
            <td>${a.message}</td>
          </tr>
        `
        )
        .join("")
    : `<tr><td colspan="5" style="text-align:center; color:var(--muted);">No alerts logged yet.</td></tr>`;
}

function matchesOrderSection(order, section) {
  const st = order.order_status;
  if (section === "All") return st === "Awaiting Verification";
  if (section === "Pending") return st === "Pending";
  if (section === "Approved") return st === "Approved" || st === "Packed" || st === "Shipped";
  if (section === "Delivered") return st === "Delivered";
  if (section === "Cancelled") return st === "Cancelled";
  return true;
}

function selectOrderSection(section) {
  adminState.orderSection = section;
  renderOrderSectionPills();
  renderOrdersTable();
}

function renderOrderSectionPills() {
  const all = adminState.orders || [];
  const counts = {
    All: all.filter((o) => matchesOrderSection(o, "All")).length,
    Pending: all.filter((o) => matchesOrderSection(o, "Pending")).length,
    Approved: all.filter((o) => matchesOrderSection(o, "Approved")).length,
    Delivered: all.filter((o) => matchesOrderSection(o, "Delivered")).length,
    Cancelled: all.filter((o) => matchesOrderSection(o, "Cancelled")).length,
  };
  const defs = [
    ["All", `📋 New Orders (${counts.All})`],
    ["Pending", `⏳ Pending (${counts.Pending})`],
    ["Approved", `✅ Approved (${counts.Approved})`],
    ["Delivered", `🚚 Delivered (${counts.Delivered})`],
    ["Cancelled", `❌ Cancelled (${counts.Cancelled})`],
  ];
  document.getElementById("orderSectionPills").innerHTML = defs
    .map(
      ([key, label]) =>
        `<button class="cat-pill ${adminState.orderSection === key ? "active" : ""}" onclick="selectOrderSection('${key}')">${label}</button>`
    )
    .join("");
}

async function loadOrders() {
  const res = await adminFetch("/api/admin/orders?status=All");
  adminState.orders = res.orders || [];
  renderOrderSectionPills();
  renderOrdersTable();
}

function renderOrdersTable() {
  const filtered = (adminState.orders || []).filter((o) => matchesOrderSection(o, adminState.orderSection));
  const tbody = document.getElementById("ordersTableBody");

  if (!filtered.length) {
    const secName = adminState.orderSection === "All" ? "New Orders" : adminState.orderSection;
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--muted);">No orders in "${secName}" section.</td></tr>`;
    return;
  }

  const moveOptions = ["Pending", "Approved", "Packed", "Shipped", "Delivered", "Cancelled"];
  tbody.innerHTML = filtered
    .map(
      (o) => `
      <tr>
        <td>
          <strong>${o.order_code}</strong><br/>
          <span style="font-size:0.78rem; color:var(--muted);">${o.created_at.replace("T", " ")}</span>
        </td>
        <td>
          <strong>${o.customer_name}</strong><br/>
          <span style="font-size:0.82rem; color:var(--primary);">+91-${o.customer_phone}</span>
        </td>
        <td style="max-width:220px; font-size:0.82rem;">${o.shipping_address}</td>
        <td style="font-size:0.82rem;">
          ${o.items.map((it) => `<div>• ${it.title} × ${it.quantity}</div>`).join("")}
        </td>
        <td>
          <strong>${formatINR(o.total_amount)}</strong><br/>
          <span style="font-size:0.78rem; color:var(--muted);">${o.payment_mode} (${o.payment_status})</span>
          ${o.payment_ref && o.payment_ref !== "COD" ? `<br/><span style="font-size:0.74rem; color:var(--primary);">UTR/Ref: ${o.payment_ref}</span>` : ""}
          ${o.coupon_code ? `<br/><span style="font-size:0.74rem; color:var(--success);">🎟️ ${o.coupon_code} (-${formatINR(o.discount_amount)})</span>` : ""}
        </td>
        <td>
          <span class="pill pill-${o.order_status === "Approved" ? "Delivered" : o.order_status === "Awaiting Verification" ? "Pending" : o.order_status}">${o.order_status}</span>
        </td>
        <td>
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            <select id="moveSel-${o.order_code}" class="form-control" style="padding:6px; font-size:0.82rem; width:auto;">
              ${moveOptions.map((st) => `<option value="${st}" ${st === o.order_status ? "selected" : ""}>${st}</option>`).join("")}
            </select>
            <button class="btn btn-primary btn-sm" onclick="moveOrderNext('${o.order_code}')">Next →</button>
          </div>
        </td>
        <td>
          <a class="btn btn-outline btn-sm" href="/invoice/${o.order_code}" target="_blank">🧾 Bill</a>
        </td>
      </tr>
    `
    )
    .join("");
}

async function moveOrderNext(orderCode) {
  const sel = document.getElementById(`moveSel-${orderCode}`);
  if (!sel) return;
  const newStatus = sel.value;
  try {
    if (newStatus === "Approved") {
      await adminFetch(`/api/admin/orders/${orderCode}/verify`, {
        method: "PATCH",
        body: JSON.stringify({ action: "approve" }),
      });
    } else if (newStatus === "Cancelled") {
      await adminFetch(`/api/admin/orders/${orderCode}/verify`, {
        method: "PATCH",
        body: JSON.stringify({ action: "reject" }),
      });
    } else {
      await adminFetch(`/api/admin/orders/${orderCode}/status`, {
        method: "PATCH",
        body: JSON.stringify({ order_status: newStatus }),
      });
    }
    showToast(`Order ${orderCode} moved to ${newStatus}!`);
    await Promise.all([loadOrders(), loadStats()]);
  } catch (err) {
    showToast(err.message);
  }
}

async function updateOrderStatus(orderCode, newStatus) {
  try {
    await adminFetch(`/api/admin/orders/${orderCode}/status`, {
      method: "PATCH",
      body: JSON.stringify({ order_status: newStatus }),
    });
    showToast(`Order ${orderCode} marked as ${newStatus}`);
    await loadStats();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAdminProducts() {
  const res = await adminFetch("/api/admin/products");
  adminState.products = res.products || [];
  renderAdminProductCategoryPills();
  renderAdminProductsTable();
}

function selectAdminProductCategory(cat) {
  adminState.productCategoryFilter = cat;
  renderAdminProductCategoryPills();
  renderAdminProductsTable();
}

function renderAdminProductCategoryPills() {
  const wrap = document.getElementById("adminProductCatPills");
  if (!wrap) return;
  const allProds = adminState.products || [];
  const baseCats = ["All", "Men's Clothing", "Women's Clothing", "Accessories", "Electronics", "Home & Kitchen"];
  const extraCats = Array.from(new Set(allProds.map((p) => p.category))).filter((c) => !baseCats.includes(c));
  const cats = [...baseCats, ...extraCats];
  wrap.innerHTML = cats
    .map((c) => {
      const cnt = c === "All" ? allProds.length : allProds.filter((p) => p.category === c).length;
      return `<button class="cat-pill ${adminState.productCategoryFilter === c ? "active" : ""}" onclick="selectAdminProductCategory('${c.replace(/'/g, "\\'")}')">${c} (${cnt})</button>`;
    })
    .join("");
}

function renderAdminProductsTable() {
  const tbody = document.getElementById("productsTableBody");
  const list =
    adminState.productCategoryFilter === "All"
      ? adminState.products
      : (adminState.products || []).filter((p) => p.category === adminState.productCategoryFilter);

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--muted);">No products in "${adminState.productCategoryFilter}".</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(
      (p) => `
      <tr>
        <td>
          <img src="${p.image_url}" alt="${p.title}" style="width:52px; height:44px; object-fit:cover; border-radius:8px; background:#f1f5f9;" />
          ${p.images && p.images.length > 1 ? `<div style="font-size:0.72rem; color:var(--primary); font-weight:700;">+${p.images.length - 1} more</div>` : ""}
        </td>
        <td>
          <strong>${p.title}</strong><br/>
          <span style="font-size:0.78rem; color:var(--muted);">${p.category}${p.subcategory ? ` • ${p.subcategory}` : ""}${p.combo_slot ? ` • Slot: ${p.combo_slot}` : ""}</span>
        </td>
        <td>
          <strong>${formatINR(p.final_price)}</strong><br/>
          <span style="font-size:0.78rem; color:var(--muted);">MRP: ${formatINR(p.price)} (${p.discount_percent}% off)</span>
        </td>
        <td>
          ${
            p.stock <= 0
              ? `<span class="pill pill-Cancelled">Out of Stock</span>`
              : p.stock <= 3
                ? `<strong>${p.stock}</strong> <span class="pill pill-Pending">Low</span>`
                : `<strong>${p.stock}</strong>`
          }
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-outline btn-sm" onclick="openProductFormModal(${p.id})">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="deleteProduct(${p.id})">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");
}

const ADMIN_SUBCATEGORIES = {
  "Men's Clothing": [
    "Summer T-Shirts", "Shirts", "T-Shirts Combos",
    "Jeans", "Cargos/Trousers", "Dhotis/Lungis",
    "Kurtas", "Kurta Sets", "Nehru Jacket",
    "Men Footwear", "Men Casual Shoes", "Men Sports Shoes", "Men Flip Flops", "Men Formal Shoes", "Loafers",
    "Watches", "Wallets", "Belts", "Sunglasses & Specs", "Men Jewellery",
  ],
  "Women's Clothing": [
    "Tops & Tunics", "Dresses", "T-shirts", "Gowns",
    "Tops & Bottom Sets", "Shirts", "Jumpsuits", "New Trends",
    "Jeans & Jeggings", "Palazzos", "Trousers & Pants", "Leggings", "Shorts & Skirts",
    "Heels", "Flats & Sandals", "Women Sneakers", "Ethnic Juttis",
    "Women Jewellery", "Bracelets & Bangles", "Earpins & Nose Pins", "Handbags & Clutches", "Watches & Sunglasses",
  ],
  "Accessories": [
    "Watches", "Wallets", "Jewellery", "Sunglasses & Specs", "Belts",
  ],
  "Electronics": [
    "Mobile Holders", "Mobile Chargers", "Power Banks", "Microphone",
    "Selfie Stick", "Tripod & Monopod", "Extension Cord", "Screen Expander",
  ],
};

function updateSubcategoryOptions(selectedVal = "") {
  const cat = document.getElementById("pfCategorySelect").value;
  const subSel = document.getElementById("pfSubcategorySelect");
  const list = ADMIN_SUBCATEGORIES[cat] || [];
  subSel.innerHTML = `<option value="">-- None --</option>` +
    list.map((s) => `<option value="${s}" ${s === selectedVal ? "selected" : ""}>${s}</option>`).join("");
}

function toggleCustomCategory() {
  const sel = document.getElementById("pfCategorySelect").value;
  document.getElementById("pfCategoryCustom").style.display = sel === "__custom__" ? "block" : "none";
}

function setCategoryInputs(catVal, subVal = "") {
  const selectEl = document.getElementById("pfCategorySelect");
  const customEl = document.getElementById("pfCategoryCustom");
  const options = Array.from(selectEl.options).map((o) => o.value);
  if (options.includes(catVal) && catVal !== "__custom__") {
    selectEl.value = catVal;
    customEl.style.display = "none";
    customEl.value = "";
  } else {
    selectEl.value = "__custom__";
    customEl.style.display = "block";
    customEl.value = catVal || "";
  }
  updateSubcategoryOptions(subVal);
}

function getSelectedCategoryValue() {
  const sel = document.getElementById("pfCategorySelect").value;
  if (sel === "__custom__") {
    return document.getElementById("pfCategoryCustom").value.trim() || "General";
  }
  return sel;
}

function renderAdminPhotoGallery() {
  const wrap = document.getElementById("pfPhotoGallery");
  if (!adminState.editingImages.length) {
    wrap.innerHTML = `<span style="font-size:0.8rem; color:var(--muted);">No photos attached yet (default icon will be used).</span>`;
    return;
  }
  wrap.innerHTML = adminState.editingImages
    .map(
      (url, idx) => `
      <div class="admin-photo-item">
        <img src="${url}" alt="Photo ${idx + 1}" />
        <button type="button" class="admin-photo-remove" onclick="removeEditingPhoto(${idx})">×</button>
        ${idx === 0 ? `<div class="admin-photo-cover">Cover</div>` : ""}
      </div>
    `
    )
    .join("");
}

function removeEditingPhoto(idx) {
  adminState.editingImages.splice(idx, 1);
  renderAdminPhotoGallery();
}

function addPhotoUrl() {
  const input = document.getElementById("pfImageUrl");
  const url = input.value.trim();
  if (!url) return;
  if (!adminState.editingImages.includes(url)) {
    adminState.editingImages.push(url);
  }
  input.value = "";
  renderAdminPhotoGallery();
}

function openProductFormModal(productId = null) {
  document.getElementById("pfImageFile").value = "";
  document.getElementById("pfImageUrl").value = "";
  if (productId) {
    const p = adminState.products.find((x) => x.id === productId);
    if (!p) return;
    document.getElementById("prodFormTitle").textContent = "Edit Product";
    document.getElementById("pfId").value = p.id;
    document.getElementById("pfTitle").value = p.title;
    setCategoryInputs(p.category, p.subcategory || "");
    document.getElementById("pfStock").value = p.stock;
    document.getElementById("pfPrice").value = p.price;
    document.getElementById("pfDiscount").value = p.discount_percent;
    document.getElementById("pfSizes").value = (p.sizes || []).join(", ");
    document.getElementById("pfComboSlot").value = p.combo_slot || "";
    document.getElementById("pfDesc").value = p.description;
    adminState.editingImages = [...(p.images && p.images.length ? p.images : p.image_url ? [p.image_url] : [])];
  } else {
    document.getElementById("prodFormTitle").textContent = "Add New Product";
    document.getElementById("pfId").value = "";
    document.getElementById("pfTitle").value = "";
    setCategoryInputs("Men's Clothing");
    document.getElementById("pfStock").value = 10;
    document.getElementById("pfPrice").value = "";
    document.getElementById("pfDiscount").value = 0;
    document.getElementById("pfSizes").value = "";
    document.getElementById("pfComboSlot").value = "";
    document.getElementById("pfDesc").value = "";
    adminState.editingImages = [];
  }
  renderAdminPhotoGallery();
  openModal("prodFormModal");
}

function readFileAsCompressedDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (file.type === "image/svg+xml" || file.type === "image/gif") {
        resolve({ dataUrl: reader.result, filename: file.name });
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 900;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: canvas.toDataURL("image/jpeg", 0.84), filename: "photo.jpg" });
      };
      img.onerror = () => resolve({ dataUrl: reader.result, filename: file.name });
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

let isUploadingImages = false;

async function uploadProductImages() {
  const input = document.getElementById("pfImageFile");
  if (!input.files.length) return;
  isUploadingImages = true;
  const saveBtn = document.getElementById("saveProductBtn");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "⏳ Uploading photo(s)...";
  }
  let uploaded = 0;
  for (const file of Array.from(input.files)) {
    try {
      const { dataUrl, filename } = await readFileAsCompressedDataUrl(file);
      const res = await adminFetch("/api/admin/upload-image", {
        method: "POST",
        body: JSON.stringify({ filename, data_url: dataUrl }),
      });
      adminState.editingImages.push(res.image_url);
      uploaded++;
      renderAdminPhotoGallery();
    } catch (err) {
      showToast(err.message);
    }
  }
  input.value = "";
  isUploadingImages = false;
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save Product";
  }
  if (uploaded > 0) {
    showToast(`${uploaded} photo(s) attached!`);
  }
}

async function saveProduct() {
  if (isUploadingImages) {
    showToast("Please wait, photo is still uploading...");
    return;
  }
  const id = document.getElementById("pfId").value;
  const extraUrl = document.getElementById("pfImageUrl").value.trim();
  const images = [...adminState.editingImages];
  if (extraUrl && !images.includes(extraUrl)) {
    images.push(extraUrl);
  }
  const payload = {
    title: document.getElementById("pfTitle").value.trim(),
    category: getSelectedCategoryValue(),
    subcategory: document.getElementById("pfSubcategorySelect").value,
    stock: parseInt(document.getElementById("pfStock").value || "0", 10),
    price: parseFloat(document.getElementById("pfPrice").value || "0"),
    discount_percent: parseFloat(document.getElementById("pfDiscount").value || "0"),
    sizes: document
      .getElementById("pfSizes")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    combo_slot: document.getElementById("pfComboSlot").value,
    description: document.getElementById("pfDesc").value.trim(),
    image_url: images[0] || "",
    images,
  };

  try {
    if (id) {
      await adminFetch(`/api/admin/products/${id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      showToast("Product updated!");
    } else {
      await adminFetch("/api/admin/products", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast("Product added!");
    }
    closeModal("prodFormModal");
    await Promise.all([loadAdminProducts(), loadStats()]);
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteProduct(id) {
  if (!confirm("Delete this product from storefront?")) return;
  try {
    await adminFetch(`/api/admin/products/${id}`, { method: "DELETE" });
    showToast("Product deleted");
    await Promise.all([loadAdminProducts(), loadStats()]);
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAdminCoupons() {
  const res = await adminFetch("/api/admin/coupons");
  const coupons = res.coupons || [];
  const tbody = document.getElementById("couponsTableBody");
  if (!coupons.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--muted);">No coupons created yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = coupons
    .map(
      (c) => `
      <tr>
        <td><strong>${c.code}</strong></td>
        <td>${c.discount_type === "PERCENT" ? `${c.discount_value}% OFF` : `${formatINR(c.discount_value)} FLAT OFF`}</td>
        <td>${formatINR(c.min_order)}</td>
        <td>
          ${c.is_approved ? `<span class="pill pill-Delivered">Approved</span>` : `<span class="pill pill-Pending">Pending / Disabled</span>`}
        </td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn ${c.is_approved ? "btn-outline" : "btn-success"} btn-sm" onclick="toggleApproveCoupon(${c.id}, ${c.is_approved ? "false" : "true"})">
              ${c.is_approved ? "Disable" : "Approve"}
            </button>
            <button class="btn btn-danger btn-sm" onclick="deleteCoupon(${c.id})">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");
}

async function createCoupon() {
  const payload = {
    code: document.getElementById("cpCode").value.trim().toUpperCase(),
    discount_type: document.getElementById("cpType").value,
    discount_value: parseFloat(document.getElementById("cpValue").value || "0"),
    min_order: parseFloat(document.getElementById("cpMinOrder").value || "0"),
    is_approved: document.getElementById("cpApproved").checked,
  };
  try {
    await adminFetch("/api/admin/coupons", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    document.getElementById("cpCode").value = "";
    document.getElementById("cpValue").value = "";
    showToast("Coupon created!");
    await loadAdminCoupons();
  } catch (err) {
    showToast(err.message);
  }
}

async function toggleApproveCoupon(id, approve) {
  try {
    await adminFetch(`/api/admin/coupons/${id}/approve`, {
      method: "PATCH",
      body: JSON.stringify({ is_approved: approve }),
    });
    showToast(approve ? "Coupon approved!" : "Coupon disabled!");
    await loadAdminCoupons();
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteCoupon(id) {
  if (!confirm("Delete this coupon?")) return;
  try {
    await adminFetch(`/api/admin/coupons/${id}`, { method: "DELETE" });
    showToast("Coupon deleted");
    await loadAdminCoupons();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadStoreSettings() {
  const s = await adminFetch("/api/admin/settings");
  document.getElementById("setShopName").value = s.shop_name || "";
  document.getElementById("setUpiId").value = s.upi_id || "";
  document.getElementById("setWhatsapp").value = s.whatsapp_number || "";
  document.getElementById("setCodCharge").value = s.cod_delivery_charge ?? 49;
  document.getElementById("setNewPass").value = "";
}

async function saveStoreSettings() {
  const payload = {
    shop_name: document.getElementById("setShopName").value.trim(),
    upi_id: document.getElementById("setUpiId").value.trim(),
    whatsapp_number: document.getElementById("setWhatsapp").value.trim(),
    cod_delivery_charge: parseFloat(document.getElementById("setCodCharge").value || "0"),
    new_admin_password: document.getElementById("setNewPass").value,
  };
  try {
    await adminFetch("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    document.getElementById("setNewPass").value = "";
    showToast("Store settings saved!");
  } catch (err) {
    showToast(err.message);
  }
}

async function exportOrdersCsv() {
  try {
    const res = await fetch("/api/admin/orders/export", {
      headers: { "X-Admin-Token": adminState.token },
    });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "emperor_era_orders.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAdminCoupleCombos() {
  const res = await adminFetch("/api/admin/couple-combos");
  adminState.comboSlotsSchema = res.slots_schema || [];
  renderAdminComboBuilder();

  const combos = res.combos || [];
  const tbody = document.getElementById("adminCombosTableBody");
  if (!combos.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--muted);">No Couple Combos created yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = combos
    .map(
      (c) => `
      <tr>
        <td>
          <strong>${c.title}</strong>
          ${c.description ? `<br/><span style="font-size:0.78rem; color:var(--muted);">${c.description}</span>` : ""}
        </td>
        <td style="font-size:0.82rem;">
          ${c.items.map((it) => `<div>• <strong>${it.slot_label}:</strong> ${it.product.title} (${formatINR(it.product.final_price)})</div>`).join("")}
        </td>
        <td>
          <strong>${formatINR(c.final_total)}</strong>
          ${c.discount_percent > 0 ? `<br/><span style="font-size:0.76rem; color:var(--success);">${c.discount_percent}% combo off</span>` : ""}
        </td>
        <td>
          <button class="btn btn-danger btn-sm" onclick="deleteAdminCoupleCombo(${c.id})">Delete</button>
        </td>
      </tr>
    `
    )
    .join("");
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

const ADMIN_SLOT_SUBCAT_MAP = {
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

function getAdminProductsForSlot(products, slot) {
  const inStock = products.filter((p) => p.stock > 0);
  const subcats = ADMIN_SLOT_SUBCAT_MAP[slot.key] || [];
  const fallbackCat = SLOT_FALLBACK_CATEGORIES[slot.key];
  return inStock.filter((p) => {
    if (p.combo_slot === slot.key || p.category === slot.label) return true;
    if (p.combo_slot && p.combo_slot !== slot.key) return false;
    if (p.subcategory) {
      return subcats.includes(p.subcategory) && (p.category === fallbackCat || fallbackCat === "Accessories");
    }
    return false;
  });
}

function renderAdminComboBuilder() {
  const wrap = document.getElementById("adminComboSlots");
  const groups = ["Women", "Women Accessories", "Men", "Men Accessories"];
  const groupIcons = {
    "Women": "👩 Women's Clothing & Footwear",
    "Women Accessories": "💍 Women's Accessories (4 Slots)",
    "Men": "👨 Men's Clothing & Footwear",
    "Men Accessories": "⌚ Men's Accessories (2 Slots)",
  };
  const products = adminState.products || [];

  wrap.innerHTML = groups
    .map((grp) => {
      const slots = adminState.comboSlotsSchema.filter((s) => s.group === grp);
      return `
        <div class="combo-group-title">${groupIcons[grp]}</div>
        <div class="combo-slots-grid">
          ${slots
            .map((slot) => {
              const slotProducts = getAdminProductsForSlot(products, slot);
              const selId = adminState.adminComboSelection[slot.key] || "";
              const selProd = slotProducts.find((p) => String(p.id) === String(selId));
              return `
                <div class="combo-slot-card ${!selProd ? "skipped" : ""}">
                  <div class="combo-slot-header">
                    <strong style="font-size:0.86rem;">${slot.label}</strong>
                    <button type="button" class="btn btn-outline btn-sm" onclick="skipAdminComboSlot('${slot.key}')">
                      ${selProd ? "Skip" : "Skipped"}
                    </button>
                  </div>
                  <select class="form-control" style="padding:7px; font-size:0.82rem;" onchange="selectAdminComboSlot('${slot.key}', this.value)">
                    <option value="">-- Skip / Select ${slot.label} --</option>
                    ${slotProducts
                      .map(
                        (p) =>
                          `<option value="${p.id}" ${String(p.id) === String(selId) ? "selected" : ""}>${p.title} (${formatINR(p.final_price)})</option>`
                      )
                      .join("")}
                  </select>
                  ${
                    selProd
                      ? `<div class="combo-slot-preview">
                           <img src="${selProd.image_url}" alt="${selProd.title}" />
                           <div style="font-size:0.78rem;">
                             <div style="font-weight:700;">${selProd.title}</div>
                             <div style="color:var(--primary); font-weight:700;">${formatINR(selProd.final_price)}</div>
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

  updateAdminComboTotal();
}

function selectAdminComboSlot(slotKey, productId) {
  if (!productId) {
    delete adminState.adminComboSelection[slotKey];
  } else {
    adminState.adminComboSelection[slotKey] = parseInt(productId, 10);
  }
  renderAdminComboBuilder();
}

function skipAdminComboSlot(slotKey) {
  delete adminState.adminComboSelection[slotKey];
  renderAdminComboBuilder();
}

function updateAdminComboTotal() {
  const ids = Object.values(adminState.adminComboSelection).filter(Boolean);
  let raw = 0;
  for (const pid of ids) {
    const p = (adminState.products || []).find((x) => x.id === pid);
    if (p) raw += p.final_price;
  }
  const disc = parseFloat(document.getElementById("ccDiscount")?.value || "0") || 0;
  const finalAmt = raw * (1 - disc / 100);
  document.getElementById("adminComboCount").textContent = ids.length;
  document.getElementById("adminComboTotal").textContent = formatINR(finalAmt);
}

async function saveAdminCoupleCombo() {
  const payload = {
    title: document.getElementById("ccTitle").value.trim(),
    description: document.getElementById("ccDesc").value.trim(),
    discount_percent: parseFloat(document.getElementById("ccDiscount").value || "0") || 0,
    slots: adminState.adminComboSelection,
  };
  try {
    await adminFetch("/api/admin/couple-combos", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    document.getElementById("ccTitle").value = "";
    document.getElementById("ccDesc").value = "";
    document.getElementById("ccDiscount").value = "0";
    adminState.adminComboSelection = {};
    showToast("Couple Combo saved!");
    await loadAdminCoupleCombos();
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteAdminCoupleCombo(id) {
  if (!confirm("Delete this Couple Combo?")) return;
  try {
    await adminFetch(`/api/admin/couple-combos/${id}`, { method: "DELETE" });
    showToast("Couple Combo deleted");
    await loadAdminCoupleCombos();
  } catch (err) {
    showToast(err.message);
  }
}

initAdmin();
