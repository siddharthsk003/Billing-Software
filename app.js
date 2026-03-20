(() => {
  "use strict";

  const DB_KEY = "crStores_v1";
  const SESSION_KEY = "crStores_currentUserId";

  // ---------- DOM helpers ----------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function formatMoney(n) {
    const num = Number(n || 0);
    return num.toFixed(0);
  }

  function formatDateTime(d = new Date()) {
    // Compact receipt format
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}`;
  }

  function formatISODateLocal(isoString) {
    const d = new Date(isoString);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function normaliseSearch(s) {
    return String(s || "")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[^\p{L}\p{N}\s]/gu, "");
  }

  function tanglishKey(s) {
    return normaliseSearch(s).replace(/\s+/g, "").replace(/[^\p{L}\p{N}]/gu, "");
  }

  // ---------- Toast ----------
  function toast(title, msg) {
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<div class="tTitle">${escapeHtml(title)}</div><div class="tMsg">${escapeHtml(
      msg || ""
    )}</div>`;
    const box = $("toastContainer");
    box.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity .2s ease";
      setTimeout(() => el.remove(), 250);
    }, 3000);
  }

  function escapeHtml(s) {
    return String(s || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  // ---------- Storage ----------
  function loadDB() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function saveDB(db) {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  }

  function createId(prefix) {
    return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
  }

  async function sha256Base64(text) {
    const value = String(text);
    try {
      if (window.crypto && window.crypto.subtle) {
        const enc = new TextEncoder();
        const data = enc.encode(value);
        const digest = await window.crypto.subtle.digest("SHA-256", data);
        const bytes = new Uint8Array(digest);
        let bin = "";
        bytes.forEach((b) => (bin += String.fromCharCode(b)));
        return btoa(bin);
      }
    } catch {
      // fall through to simple fallback
    }
    // Fallback for file:// or older browsers – not cryptographically secure, but consistent
    try {
      return btoa(unescape(encodeURIComponent(value)));
    } catch {
      return value;
    }
  }

  // ---------- Tanglish/Tamil ----------
  // Best-effort transliteration for common groceries/terms.
  // For best accuracy, user can always edit the Tamil field manually in Inventory.
  const SPECIAL_WORDS = {
    milk: "பால்",
    "milk ": "பால்",
    soap: "சோப்பு",
    tomato: "தக்காளி",
    notebook: "நோட்புக்",
    pencil: "பென்சில்",
    bulb: "பல்பு",
    tubelight: "ட்யூப்லைட்",
    "tube light": "ட்யூப்லைட்",
    waterbottle: "நீர் பாட்டில்",
    "water bottle": "நீர் பாட்டில்",
    "cool drinks": "குளிர்பானம்",
    cooldrinks: "குளிர்பானம்",
  };

  // Roman vowel shortcuts
  const ROMA_TO_TA_VOWEL = {
    a: "அ",
    aa: "ஆ",
    e: "எ",
    ee: "ஏ",
    i: "இ",
    ii: "ஈ",
    o: "ஒ",
    oo: "ஓ",
    u: "உ",
    uu: "ஊ",
    ai: "ஐ",
    au: "ஔ",
  };

  const ROMA_TO_TA_CONSONANT_BASE = {
    k: "க",
    g: "க",
    ch: "ச",
    c: "ச",
    s: "ச",
    j: "ஜ",
    t: "ட",
    d: "ட",
    th: "த",
    n: "ந",
    p: "ப",
    b: "ப",
    m: "ம",
    r: "ற",
    l: "ல",
    v: "வ",
    y: "ய",
    w: "வ",
    h: "ஹ",
  };

  function romanToTamil(input) {
    const raw = String(input || "").trim();
    if (!raw) return "";

    // If already Tamil-ish, return as-is (best UX).
    if (/[அ-ஹ]/.test(raw)) return raw;

    const norm = normaliseSearch(raw);
    const key = tanglishKey(raw);
    if (SPECIAL_WORDS[key]) return SPECIAL_WORDS[key];
    if (SPECIAL_WORDS[norm.replace(/\s+/g, "")]) return SPECIAL_WORDS[norm.replace(/\s+/g, "")];
    if (SPECIAL_WORDS[norm]) return SPECIAL_WORDS[norm];

    // Multi-token words: translate known tokens then join with space.
    const parts = norm.split(" ").filter(Boolean);
    if (parts.length > 1) {
      const translated = parts.map((p) => {
        const k = tanglishKey(p);
        return SPECIAL_WORDS[k] || romanToTamil(p);
      });
      return translated.join(" ");
    }

    // Best-effort letter/sequence mapping.
    // Handle some common vowel sequences after consonants.
    let s = norm.replace(/[^a-z]/g, "");
    if (!s) return raw;

    const vowelFirst = Object.keys(ROMA_TO_TA_VOWEL).sort((a, b) => b.length - a.length);
    const consKeys = Object.keys(ROMA_TO_TA_CONSONANT_BASE).sort((a, b) => b.length - a.length);

    // Try greedy parse into consonant/vowel chunks.
    const out = [];
    while (s.length) {
      let matched = false;

      // Try vowel chunk at start (rare)
      for (const v of vowelFirst) {
        if (s.startsWith(v)) {
          out.push(ROMA_TO_TA_VOWEL[v]);
          s = s.slice(v.length);
          matched = true;
          break;
        }
      }
      if (matched) continue;

      // Try consonant chunk
      for (const c of consKeys) {
        if (s.startsWith(c)) {
          const base = ROMA_TO_TA_CONSONANT_BASE[c];
          s = s.slice(c.length);

          // Try following vowel
          let vowelMatched = false;
          for (const v of vowelFirst) {
            if (s.startsWith(v)) {
              // Tamil has dependent vowels; for a simple receipt, we do an approximation
              // by appending vowel sign as a new syllable chunk.
              out.push(base + ROMA_TO_TA_VOWEL[v]);
              s = s.slice(v.length);
              vowelMatched = true;
              break;
            }
          }
          if (!vowelMatched) out.push(base);

          matched = true;
          break;
        }
      }
      if (matched) continue;

      // Fallback single letter
      out.push(s[0]);
      s = s.slice(1);
    }

    // Cleanup: remove double spaces and keep a readable result.
    return out.join("").replace(/\s+/g, " ").trim();
  }

  // ---------- Seed data ----------
  async function initDBIfNeeded() {
    const existing = loadDB();
    if (existing) return existing;

    const adminHash = await sha256Base64("admin");
    const seedUsers = [
      {
        id: createId("user"),
        username: "admin",
        displayName: "Administrator",
        role: "admin",
        active: true,
        passwordHash: adminHash,
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      },
    ];

    const now = Date.now();
    const mkProduct = (nameEn, nameTa, category, price, stock) => ({
      id: createId("prod"),
      name_en: nameEn,
      name_ta: nameTa || romanToTamil(nameEn),
      name_tanglish: tanglishKey(nameEn),
      category,
      price: Number(price || 0),
      stockQty: Number(stock || 0),
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    });

    const seedProducts = [
      mkProduct("Milk", romanToTamil("milk"), "Grocery", 40, 120),
      mkProduct("Soap", romanToTamil("soap"), "Grocery", 60, 90),
      mkProduct("Tomato", romanToTamil("tomato"), "Grocery", 25, 200),
      mkProduct("Notebook", romanToTamil("notebook"), "Stationery", 35, 150),
      mkProduct("Pencil", romanToTamil("pencil"), "Stationery", 10, 300),
      mkProduct("Bulb", romanToTamil("bulb"), "Electrical", 45, 80),
      mkProduct("Tubelight", romanToTamil("tubelight"), "Electrical", 120, 60),
      mkProduct("Water Bottle", romanToTamil("water bottle"), "Grocery", 20, 250),
      mkProduct("Cool Drinks", romanToTamil("cool drinks"), "Grocery", 30, 120),
    ];

    const seedSettings = {
      shopName: "CR STORES",
      shopAddress: "Nangupatti, PDK",
      shopPhone: "Ph +91 9876543210",

      upiId: "name@bank",
      upiMerchant: "",
      upiNote: "",

      printFontSize: 13,
      printShowEnglish: true,
      printShowQrOnBill: true,
      printShowCustomer: false,

      footerQuoteTamil:
        "“அன்பே உணவாகும்.\nஉழைப்பே உயர்வாகும்.”",
    };

    const db = {
      version: 1,
      nextBillNo: 1,
      users: seedUsers,
      products: seedProducts,
      customers: [],
      sales: [],
      settings: seedSettings,
    };

    saveDB(db);
    return db;
  }

  // ---------- App State ----------
  const state = {
    db: null,
    currentUser: null,
    cart: [], // {productId, qty}
    activeSection: "billingView",
    // inventory search state
    inventoryQuery: "",
    // customer selection
    selectedCustomerId: "",
    _invActionsWired: false,
  };

  // ---------- UI / Sections ----------
  const sectionIds = [
    "billingView",
    "inventoryView",
    "customersView",
    "employeesView",
    "reportsView",
    "settingsView",
  ];

  function setActiveSection(viewId) {
    state.activeSection = viewId;
    sectionIds.forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.classList.toggle("hidden", id !== viewId);
    });
    $$(".navItem").forEach((b) => {
      const isActive = b.dataset.section === viewId;
      b.classList.toggle("active", isActive);
    });
  }

  function applyRoleUI() {
    const role = state.currentUser?.role;
    const isAdmin = role === "admin";

    // Employees menu only for admin
    $("navEmployees").classList.toggle("hidden", !isAdmin);
    $("navSettings").classList.toggle("hidden", !isAdmin);

    // Hide employees tab for employees (and prevent switching)
    $("employeesView").classList.toggle("hidden", !isAdmin);
    $("settingsView").classList.toggle("hidden", !isAdmin);

    // If current active section is restricted, move to Billing
    if (!isAdmin && (state.activeSection === "employeesView" || state.activeSection === "settingsView")) {
      setActiveSection("billingView");
    }
  }

  function renderHeader() {
    const s = state.db.settings || {};
    $("shopNameHeader").textContent = s.shopName || "CR STORES";
    $("shopAddrHeader").textContent = s.shopAddress || "Address";

    const dt = new Date();
    $("topbarDateTime").textContent = formatDateTime(dt);
    $("topbarBillMeta").textContent = "Billing Counter";

    const u = state.currentUser;
    $("userNameChip").textContent = u?.displayName || u?.username || "User";
    $("userRoleChip").textContent = u?.role || "";
    $("userDot").style.background = u?.role === "admin" ? "var(--accent)" : "var(--accent2)";
  }

  // ---------- Inventory rendering ----------
  function inventorySearchText() {
    return (state.inventoryQuery || "").trim();
  }

  function matchesProduct(p, q) {
    if (!q) return true;
    const query = normaliseSearch(q);
    const ta = normaliseSearch(p.name_ta);
    const en = normaliseSearch(p.name_en);
    const tg = normaliseSearch(p.name_tanglish);
    return ta.includes(query) || en.includes(query) || tg.includes(query) || tanglishKey(en).includes(tanglishKey(query));
  }

  function renderQuickItems() {
    const grid = $("quickProductsGrid");
    grid.innerHTML = "";
    if (!state.db.products.length) return;

    const preferred = ["milk", "soap", "tomato", "notebook", "pencil", "bulb", "tubelight", "waterbottle", "water bottle", "cooldrinks", "cool drinks"];

    const prods = [...state.db.products];
    prods.sort((a, b) => {
      const ak = tanglishKey(a.name_en);
      const bk = tanglishKey(b.name_en);
      const ai = preferred.indexOf(ak);
      const bi = preferred.indexOf(bk);
      const aa = ai === -1 ? 999 : ai;
      const bb = bi === -1 ? 999 : bi;
      return aa - bb;
    });

    const items = prods.filter((p) => p.stockQty > 0).slice(0, 9);
    for (const p of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quickBtn";
      btn.innerHTML = `<div class="nameTa">${escapeHtml(p.name_ta)}</div><div class="nameEn">${escapeHtml(
        p.name_en
      )}</div>`;
      btn.addEventListener("click", () => addToCart(p.id));
      grid.appendChild(btn);
    }

    if (!items.length) {
      grid.innerHTML = `<div class="muted small">No stock available. Add products in Inventory.</div>`;
    }
  }

  function renderInventory() {
    const body = $("inventoryTableBody");
    body.innerHTML = "";

    const q = inventorySearchText();
    const isAdmin = state.currentUser?.role === "admin";

    const products = state.db.products
      .slice()
      .filter((p) => matchesProduct(p, q))
      .sort((a, b) => a.name_ta.localeCompare(b.name_ta));

    for (const p of products) {
      const tr = document.createElement("tr");
      tr.className = "inventoryRow";
      const actionsTd = document.createElement("td");
      actionsTd.className = "right";

      actionsTd.innerHTML = isAdmin
        ? `<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
            <button class="btn btnGhost btnSmall" data-inv-edit="${escapeHtml(p.id)}">Edit</button>
            <button class="btn btnDanger btnSmall" data-inv-del="${escapeHtml(p.id)}">Delete</button>
          </div>`
        : `<div class="muted small right">View</div>`;

      tr.innerHTML = `
        <td>
          <div style="font-weight:900;">${escapeHtml(p.name_ta)}</div>
          <div class="muted small">${escapeHtml(p.name_en)}</div>
        </td>
        <td class="right">${escapeHtml(formatMoney(p.price))}</td>
        <td class="right">${escapeHtml(formatMoney(p.stockQty))}</td>
      `;
      // insert actions
      tr.appendChild(actionsTd);

      body.appendChild(tr);
    }
  }

  function renderInventoryActions() {
    const isAdmin = state.currentUser?.role === "admin";
    if (!isAdmin) return;
    if (state._invActionsWired) return;
    state._invActionsWired = true;

    $("inventoryTableBody").addEventListener(
      "click",
      (e) => {
        const t = e.target;
        if (!(t instanceof HTMLElement)) return;
        const editId = t.getAttribute("data-inv-edit");
        const delId = t.getAttribute("data-inv-del");
        if (editId) openProductModalForEdit(editId);
        if (delId) deleteProduct(delId);
      },
      { once: false }
    );
  }

  // ---------- Cart ----------
  function getCartLineQty(productId) {
    return state.cart.find((x) => x.productId === productId)?.qty || 0;
  }

  function addToCart(productId, qty = 1) {
    const p = state.db.products.find((x) => x.id === productId);
    if (!p) return;

    const isAvailable = p.stockQty;
    if (isAvailable <= 0) {
      toast("Out of stock", `${p.name_ta} is not available now.`);
      return;
    }

    const currentQty = getCartLineQty(productId);
    const nextQty = currentQty + qty;
    if (nextQty > p.stockQty) {
      toast("Stock limit", `Max available: ${p.stockQty}`);
      qty = p.stockQty - currentQty;
    }
    if (qty <= 0) return;

    const idx = state.cart.findIndex((x) => x.productId === productId);
    if (idx >= 0) state.cart[idx].qty += qty;
    else state.cart.push({ productId, qty });
    renderCart();
  }

  function setCartQty(productId, qty) {
    const p = state.db.products.find((x) => x.id === productId);
    if (!p) return;
    const safeQty = Math.max(0, Math.floor(Number(qty || 0)));
    if (safeQty <= 0) {
      state.cart = state.cart.filter((x) => x.productId !== productId);
    } else {
      state.cart = state.cart.map((x) => {
        if (x.productId !== productId) return x;
        return { ...x, qty: Math.min(safeQty, p.stockQty) };
      });
    }
    renderCart();
  }

  function removeFromCart(productId) {
    state.cart = state.cart.filter((x) => x.productId !== productId);
    renderCart();
  }

  function computeCartTotals() {
    let sub = 0;
    for (const line of state.cart) {
      const p = state.db.products.find((x) => x.id === line.productId);
      if (!p) continue;
      sub += p.price * line.qty;
    }
    return { subtotal: sub, total: sub };
  }

  function renderCart() {
    const body = $("cartTableBody");
    body.innerHTML = "";
    const empty = $("cartEmpty");

    if (!state.cart.length) {
      empty.classList.remove("hidden");
    } else {
      empty.classList.add("hidden");
    }

    for (const line of state.cart) {
      const p = state.db.products.find((x) => x.id === line.productId);
      if (!p) continue;

      const amount = p.price * line.qty;
      const tr = document.createElement("tr");
      tr.className = "cartItemRow";
      tr.innerHTML = `
        <td>
          <div style="font-weight:900;">${escapeHtml(p.name_ta)}</div>
          <div class="muted small">${escapeHtml(p.name_en)}</div>
        </td>
        <td class="right">
          <div class="qtyControls">
            <button type="button" data-qty-dec="${escapeHtml(p.id)}">-</button>
            <input type="number" min="0" step="1" value="${escapeHtml(line.qty)}" data-qty-input="${escapeHtml(
        p.id
      )}" />
            <button type="button" data-qty-inc="${escapeHtml(p.id)}">+</button>
          </div>
        </td>
        <td class="right">${escapeHtml(formatMoney(p.price))}</td>
        <td class="right">${escapeHtml(formatMoney(amount))}</td>
      `;
      body.appendChild(tr);
    }

    // totals
    const { subtotal, total } = computeCartTotals();
    $("subTotalValue").textContent = formatMoney(subtotal);
    $("grandTotalValue").textContent = formatMoney(total);

    // bind handlers for qty controls
    body.onclick = (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const decId = t.getAttribute("data-qty-dec");
      const incId = t.getAttribute("data-qty-inc");
      const inputId = t.getAttribute("data-qty-input");
      if (decId) setCartQty(decId, getCartLineQty(decId) - 1);
      if (incId) setCartQty(incId, getCartLineQty(incId) + 1);
      if (inputId && t instanceof HTMLInputElement) setCartQty(inputId, t.value);
    };
  }

  function clearCart() {
    state.cart = [];
    state.selectedCustomerId = "";
    $("customerSelect").value = "";
    renderCart();
  }

  // ---------- Customers ----------
  function renderCustomers() {
    const tbody = $("customersTableBody");
    tbody.innerHTML = "";

    const customers = state.db.customers.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const c of customers) {
      const salesCount = state.db.sales.filter((s) => s.customerId === c.id).length;
      const tr = document.createElement("tr");

      const isAdmin = state.currentUser?.role === "admin";
      tr.innerHTML = `
        <td><div style="font-weight:900;">${escapeHtml(c.name)}</div><div class="muted small">${escapeHtml(
          c.notes || ""
        )}</div></td>
        <td>${escapeHtml(c.phone || "-")}</td>
        <td class="muted small">${escapeHtml(c.notes || "-")}</td>
        <td class="right">${escapeHtml(String(salesCount))}</td>
        <td class="right">
          ${
            isAdmin
              ? `<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
                  <button class="btn btnGhost btnSmall" data-cus-edit="${escapeHtml(c.id)}">Edit</button>
                  <button class="btn btnDanger btnSmall" data-cus-del="${escapeHtml(c.id)}">Delete</button>
                </div>`
              : `<div class="muted small right">View</div>`
          }
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  function renderCustomerSelect() {
    const sel = $("customerSelect");
    const old = sel.value;
    sel.innerHTML = `<option value="">Walk-in</option>`;
    for (const c of state.db.customers.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    }
    sel.value = old || "";
  }

  // ---------- Employees ----------
  function renderEmployees() {
    const tbody = $("employeesTableBody");
    tbody.innerHTML = "";
    const users = state.db.users.slice().sort((a, b) => a.username.localeCompare(b.username));
    for (const u of users) {
      const tr = document.createElement("tr");
      const actions =
        state.currentUser?.role === "admin"
          ? `<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
              <button class="btn btnGhost btnSmall" data-emp-edit="${escapeHtml(u.id)}">Edit</button>
              <button class="btn btnDanger btnSmall" data-emp-del="${escapeHtml(u.id)}">Delete</button>
            </div>`
          : `<div class="muted small right">View</div>`;

      tr.innerHTML = `
        <td>${escapeHtml(u.username)}</td>
        <td><div style="font-weight:900;">${escapeHtml(u.displayName || "-")}</div><div class="muted small">${escapeHtml(
        u.lastLoginAt ? formatDateTime(new Date(u.lastLoginAt)) : "Never logged in"
      )}</div></td>
        <td>${escapeHtml(u.role)}</td>
        <td class="right">${u.active ? "Active" : "Inactive"}</td>
        <td class="right">${actions}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  // ---------- Reports ----------
  function computeDailyReport(isoDateLocal) {
    const userId = state.currentUser?.role === "employee" ? state.currentUser.id : null;
    const sales = state.db.sales.filter((s) => {
      if (isoDateLocal && formatISODateLocal(s.datetime) !== isoDateLocal) return false;
      if (userId && s.userId !== userId) return false;
      return true;
    });

    const total = sales.reduce((acc, s) => acc + s.total, 0);
    const count = sales.length;
    const avg = count ? total / count : 0;

    const itemMap = {};
    for (const s of sales) {
      for (const it of s.items) {
        const key = it.productId || it.name_en || it.name_ta;
        if (!itemMap[key]) itemMap[key] = { qty: 0, amount: 0, name_ta: it.name_ta, name_en: it.name_en };
        itemMap[key].qty += it.qty;
        itemMap[key].amount += it.amount;
      }
    }
    const topItems = Object.values(itemMap)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 8);

    return { sales, total, count, avg, topItems };
  }

  function computeMonthlyReport(yearMonth) {
    const userId = state.currentUser?.role === "employee" ? state.currentUser.id : null;
    // yearMonth example: 2026-03
    const sales = state.db.sales.filter((s) => {
      const d = new Date(s.datetime);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (yearMonth && ym !== yearMonth) return false;
      if (userId && s.userId !== userId) return false;
      return true;
    });
    const total = sales.reduce((acc, s) => acc + s.total, 0);
    const count = sales.length;
    const avg = count ? total / count : 0;

    // group by day
    const byDay = {};
    for (const s of sales) {
      const day = formatISODateLocal(s.datetime);
      byDay[day] = (byDay[day] || 0) + s.total;
    }
    const days = Object.keys(byDay).sort();
    const max = Math.max(1, ...days.map((d) => byDay[d]));
    const bars = days.slice(-14).map((d) => ({
      day: d.slice(-2),
      value: byDay[d],
      heightPct: Math.round((byDay[d] / max) * 100),
    }));

    return { sales, total, count, avg, bars };
  }

  function renderDailyReport() {
    const dateEl = $("dailyDateInput");
    const box = $("dailyReportBox");
    const iso = dateEl.value;
    const r = computeDailyReport(iso);

    box.innerHTML = `
      <div class="reportBoxTop">
        <div class="muted small">Total Sales</div>
        <div style="font-weight:1000;font-size:22px;">${escapeHtml(formatMoney(r.total))}</div>
        <div style="display:flex;gap:14px;margin-top:6px;flex-wrap:wrap;">
          <div><span class="muted small">Bills</span> <b>${escapeHtml(String(r.count))}</b></div>
          <div><span class="muted small">Avg / Bill</span> <b>${escapeHtml(formatMoney(r.avg))}</b></div>
        </div>
      </div>
      <div class="mt12">
        <div class="muted small" style="font-weight:900;">Top Items (by qty)</div>
        <div style="margin-top:10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">
          ${
            r.topItems.length
              ? r.topItems
                  .map(
                    (it) => `
                <div class="card" style="padding:10px;">
                  <div style="font-weight:1000;">${escapeHtml(it.name_ta || it.name_en || "-")}</div>
                  <div class="muted small">Qty: ${escapeHtml(String(it.qty))}</div>
                </div>`
                  )
                  .join("")
              : `<div class="muted small">No sales for selected date.</div>`
          }
        </div>
      </div>
    `;
  }

  function renderMonthlyReport() {
    const monthEl = $("monthlyMonthInput");
    const box = $("monthlyReportBox");
    const ym = monthEl.value;
    const r = computeMonthlyReport(ym);

    box.innerHTML = `
      <div>
        <div class="muted small">Total Sales</div>
        <div style="font-weight:1000;font-size:22px;">${escapeHtml(formatMoney(r.total))}</div>
        <div style="display:flex;gap:14px;margin-top:6px;flex-wrap:wrap;">
          <div><span class="muted small">Bills</span> <b>${escapeHtml(String(r.count))}</b></div>
          <div><span class="muted small">Avg / Bill</span> <b>${escapeHtml(formatMoney(r.avg))}</b></div>
        </div>
      </div>
      <div class="mt12">
        <div class="muted small" style="font-weight:900;">Daily Trend (last 14 days)</div>
        <div style="margin-top:12px;display:flex;align-items:flex-end;gap:10px;height:120px;border:1px dashed rgba(255,255,255,.16);border-radius:12px;padding:10px;">
          ${
            r.bars.length
              ? r.bars
                  .map(
                    (b) => `
                <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;">
                  <div style="width:18px;background:rgba(42,166,255,.35);border:1px solid rgba(42,166,255,.55);border-radius:10px;height:${b.heightPct}%;"></div>
                  <div class="muted small">${escapeHtml(b.day)}</div>
                </div>`
                  )
                  .join("")
              : `<div class="muted small">No sales for selected month.</div>`
          }
        </div>
      </div>
    `;
  }

  // ---------- QR ----------
  function upiToString() {
    const s = state.db.settings || {};
    const upi = s.upiId || "";
    const note = s.upiNote ? `&message=${encodeURIComponent(s.upiNote)}` : "";
    const merchant = s.upiMerchant ? `&merchant=${encodeURIComponent(s.upiMerchant)}` : "";
    // UPI deep link style
    if (!upi) return "";
    return `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(s.shopName || s.upiMerchant || "")}${merchant}${note}&cu=INR`;
  }

  async function renderQrTo(el, text) {
    el.innerHTML = "";
    if (!text) {
      el.innerHTML = `<div class="muted small">UPI not set.</div>`;
      return;
    }
    if (window.QRCode && typeof window.QRCode.toDataURL === "function") {
      try {
        const dataUrl = await window.QRCode.toDataURL(text, { margin: 1, width: 180, errorCorrectionLevel: "M" });
        const img = document.createElement("img");
        img.src = dataUrl;
        img.width = 160;
        img.height = 160;
        img.alt = "QR";
        el.appendChild(img);
        return;
      } catch {
        // fallthrough
      }
    }
    el.innerHTML = `<div class="muted small">QR preview unavailable in this browser.</div>`;
  }

  // ---------- Print bill ----------
  function setPrintCssVars() {
    const s = state.db.settings || {};
    const fs = Number(s.printFontSize || 13);
    document.documentElement.style.setProperty("--print-font-size", `${fs}px`);
  }

  function getFooterQuoteLines() {
    const s = state.db.settings || {};
    const q = s.footerQuoteTamil || "";
    return String(q)
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  }

  async function buildPrintBill() {
    setPrintCssVars();
    const s = state.db.settings || {};

    const billNo = state._lastBillNoForPrint || state.db.nextBillNo - 1;
    const dt = state._lastBillDatetimeForPrint || new Date().toISOString();

    $("printShopName").textContent = s.shopName || "CR STORES";
    $("printShopAddr").textContent = s.shopAddress || "";
    $("printShopPhone").textContent = s.shopPhone || "";
    $("printBillMeta").textContent = `Bill #${billNo} - ${formatDateTime(new Date(dt))}`;

    const showCustomer = !!s.printShowCustomer;
    const custLine = $("printCustomerLine");
    custLine.style.display = showCustomer ? "block" : "none";
    const customerName = state._lastCustomerNameForPrint || "--";
    $("printCustomerName").textContent = customerName;

    const showEnglish = !!s.printShowEnglish;

    const itemsBody = $("printItemsBody");
    itemsBody.innerHTML = "";

    const cartItemsSnapshot = state._lastPrintItemsSnapshot || [];
    for (const it of cartItemsSnapshot) {
      const row = document.createElement("div");
      row.className = "pRow";
      row.innerHTML = `
        <div class="pColItem">
          <div class="pItemNameTa">${escapeHtml(it.name_ta || it.nameTa || "-")}</div>
          <div class="pItemNameEn" style="${showEnglish ? "" : "display:none;"}">${escapeHtml(it.name_en || it.nameEn || "")}</div>
        </div>
        <div class="pColQty">${escapeHtml(String(it.qty))}</div>
        <div class="pColRate">${escapeHtml(formatMoney(it.rate))}</div>
        <div class="pColAmt">${escapeHtml(formatMoney(it.amount))}</div>
      `;
      itemsBody.appendChild(row);
    }

    $("printSubTotal").textContent = formatMoney(state._lastPrintSubtotal || 0);
    $("printGrandTotal").textContent = formatMoney(state._lastPrintTotal || 0);
    $("printPaymentMode").textContent = state._lastPrintPaymentMode || "UPI / QR";

    const quoteLines = getFooterQuoteLines();
    const quoteEl = $("printFooterQuote");
    quoteEl.textContent = quoteLines.join("\n") || "--";

    const showQr = !!s.printShowQrOnBill;
    const qrWrap = $("printQrWrap");
    qrWrap.style.display = showQr ? "flex" : "none";

    if (showQr) {
      const qrEl = $("printQr");
      const upiText = upiToString();
      await renderQrTo(qrEl, upiText);
    }
  }

  async function asyncRenderBillPrintReady(itemsSnapshot) {
    // Take a snapshot used for printing (cart can change after we trigger print).
    state._lastPrintItemsSnapshot = itemsSnapshot.map((it) => ({ ...it }));
    await buildPrintBill();
    $("printArea").setAttribute("aria-hidden", "false");
  }

  // Attempt to make printing "tap -> print" responsive.
  // Note: absolute silent printing without any dialog is not guaranteed in pure browser JS.
  function triggerPrint() {
    // Ensure printArea has the latest content set right before print.
    try {
      window.print();
    } catch (e) {
      toast("Print failed", "Your browser blocked printing. Check print settings.");
    }
  }

  async function finalizeSaleAndPrint(paymentMode) {
    if (!state.cart.length) {
      toast("Cart empty", "Add items before printing.");
      return;
    }

    // Stock check
    const stockErrors = [];
    for (const line of state.cart) {
      const p = state.db.products.find((x) => x.id === line.productId);
      if (!p) continue;
      if (line.qty > p.stockQty) stockErrors.push(`${p.name_ta} (max ${p.stockQty})`);
    }
    if (stockErrors.length) {
      toast("Stock updated", `Cannot sell: ${stockErrors.join(", ")}`);
      return;
    }

    const dt = new Date();
    const billNo = state.db.nextBillNo || 1;

    const customerId = $("customerSelect").value || "";
    const customer = state.db.customers.find((c) => c.id === customerId) || null;

    const itemsSnapshot = state.cart.map((line) => {
      const p = state.db.products.find((x) => x.id === line.productId);
      return {
        productId: p?.id,
        name_ta: p?.name_ta,
        name_en: p?.name_en,
        qty: line.qty,
        rate: p?.price,
        amount: (p?.price || 0) * line.qty,
      };
    });

    const totals = computeCartTotals();

    // Build sale record and commit stock changes.
    for (const line of state.cart) {
      const p = state.db.products.find((x) => x.id === line.productId);
      if (!p) continue;
      p.stockQty = Number(p.stockQty) - Number(line.qty);
      p.updatedAt = new Date().toISOString();
    }

    const sale = {
      id: createId("sale"),
      billNo,
      datetime: dt.toISOString(),
      items: itemsSnapshot,
      subtotal: totals.subtotal,
      total: totals.total,
      paymentMode,
      customerId: customer?.id || "",
      customerName: customer?.name || "",
      userId: state.currentUser.id,
      userName: state.currentUser.displayName || state.currentUser.username,
      userRole: state.currentUser.role,
    };

    state.db.sales.push(sale);
    state.db.nextBillNo = billNo + 1;
    saveDB(state.db);

    // Save snapshot for print (so we can clear cart immediately)
    state._lastBillNoForPrint = billNo;
    state._lastBillDatetimeForPrint = sale.datetime;
    state._lastCustomerNameForPrint = customer?.name || "Walk-in";
    state._lastPrintSubtotal = sale.subtotal;
    state._lastPrintTotal = sale.total;
    state._lastPrintPaymentMode = paymentMode;

    await asyncRenderBillPrintReady(itemsSnapshot);

    // Clear cart for next bill while print dialog is open.
    state.cart = [];
    $("customerSelect").value = "";
    state.selectedCustomerId = "";
    renderCart();
    renderInventory();
    renderQuickItems();

    triggerPrint();

    toast("Printed", "Bill print triggered.");
  }

  // ---------- Modals ----------
  function openModal(modalId) {
    $(modalId).classList.remove("hidden");
  }
  function closeModal(modalId) {
    $(modalId).classList.add("hidden");
  }

  // Close modal on overlay click or X
  function wireModalClose() {
    $$("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
    });
    // overlay click: if user clicked outside modalCard
    ["productModal", "customerModal", "employeeModal", "qrModal"].forEach((mid) => {
      const modal = $(mid);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeModal(mid);
      });
    });
  }

  // Product modal state
  const productModal = {
    mode: "add",
    productId: null,
    tamilTouched: false,
    lastAutoTamil: "",
  };

  function setProductModalDefaults() {
    productModal.mode = "add";
    productModal.productId = null;
    productModal.tamilTouched = false;
    productModal.lastAutoTamil = "";

    $("productModalTitle").textContent = "Add Product";
    $("productNameEnInput").value = "";
    $("productNameTaInput").value = "";
    $("productCategoryInput").value = "";
    $("productPriceInput").value = "";
    $("productStockInput").value = "";
  }

  function openProductModalForAdd() {
    setProductModalDefaults();
    openModal("productModal");
  }

  function openProductModalForEdit(productId) {
    if (state.currentUser?.role !== "admin") {
      toast("No access", "Only admin can edit inventory.");
      return;
    }
    const p = state.db.products.find((x) => x.id === productId);
    if (!p) return;
    productModal.mode = "edit";
    productModal.productId = productId;
    productModal.tamilTouched = false;
    productModal.lastAutoTamil = p.name_ta || "";

    $("productModalTitle").textContent = "Edit Product";
    $("productNameEnInput").value = p.name_en || "";
    $("productNameTaInput").value = p.name_ta || "";
    $("productCategoryInput").value = p.category || "";
    $("productPriceInput").value = p.price;
    $("productStockInput").value = p.stockQty;
    openModal("productModal");
  }

  async function saveProductFromModal() {
    if (state.currentUser?.role !== "admin") {
      toast("No access", "Only admin can edit inventory.");
      return;
    }

    const enRaw = $("productNameEnInput").value.trim();
    const taRaw = $("productNameTaInput").value.trim();
    const catRaw = $("productCategoryInput").value.trim();
    const price = Number($("productPriceInput").value);
    const stockQty = Number($("productStockInput").value);

    if (!enRaw) return toast("Missing name", "Enter product English/Tanglish name.");
    if (Number.isNaN(price) || price < 0) return toast("Invalid price", "Enter a valid price.");
    if (Number.isNaN(stockQty) || stockQty < 0) return toast("Invalid stock", "Enter a valid stock qty.");

    const computedTa = taRaw || romanToTamil(enRaw);
    const tang = tanglishKey(enRaw);
    const nowIso = new Date().toISOString();

    if (productModal.mode === "add") {
      state.db.products.push({
        id: createId("prod"),
        name_en: enRaw,
        name_ta: computedTa,
        name_tanglish: tang,
        category: catRaw || "Grocery",
        price,
        stockQty,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } else {
      const idx = state.db.products.findIndex((x) => x.id === productModal.productId);
      if (idx >= 0) {
        state.db.products[idx] = {
          ...state.db.products[idx],
          name_en: enRaw,
          name_ta: computedTa,
          name_tanglish: tang,
          category: catRaw || state.db.products[idx].category,
          price,
          stockQty,
          updatedAt: nowIso,
        };
      }
    }

    saveDB(state.db);
    closeModal("productModal");
    renderInventory();
    renderQuickItems();
    toast("Saved", "Product updated successfully.");
  }

  function deleteProduct(productId) {
    if (state.currentUser?.role !== "admin") return;
    const p = state.db.products.find((x) => x.id === productId);
    if (!p) return;
    if (!confirm(`Delete product "${p.name_en}"?`)) return;

    state.db.products = state.db.products.filter((x) => x.id !== productId);

    // If product is in cart, remove it so totals won't crash.
    state.cart = state.cart.filter((x) => x.productId !== productId);

    saveDB(state.db);
    closeModal("productModal");
    renderInventory();
    renderQuickItems();
    renderCart();
    toast("Deleted", "Product removed from inventory.");
  }

  function wireProductModal() {
    $("btnAddProduct").addEventListener("click", openProductModalForAdd);
    $("btnSaveProduct").addEventListener("click", saveProductFromModal);

    $("productNameEnInput").addEventListener("input", () => {
      if (productModal.tamilTouched) return;
      const en = $("productNameEnInput").value;
      const suggested = romanToTamil(en);
      productModal.lastAutoTamil = suggested;
      if (!$("productNameTaInput").value.trim() || $("productNameTaInput").value === productModal.lastAutoTamil) {
        $("productNameTaInput").value = suggested;
      } else {
        // If user started typing Tamil, respect manual edits.
      }
    });

    $("productNameTaInput").addEventListener("input", () => {
      productModal.tamilTouched = true;
    });

    // reset flag when closing
    $$("[data-close='productModal']").forEach((x) => x.addEventListener("click", () => (productModal.tamilTouched = false)));
  }

  // Customer modal state
  const customerModal = {
    mode: "add",
    customerId: null,
  };

  function setCustomerModalDefaults() {
    customerModal.mode = "add";
    customerModal.customerId = null;
    $("customerModalTitle").textContent = "Add Customer";
    $("customerNameInput").value = "";
    $("customerPhoneInput").value = "";
    $("customerNotesInput").value = "";
  }

  function openCustomerModalForAdd() {
    if (state.currentUser?.role !== "admin") {
      toast("No access", "Only admin can add customers.");
      return;
    }
    setCustomerModalDefaults();
    openModal("customerModal");
  }

  function openCustomerModalForEdit(customerId) {
    if (state.currentUser?.role !== "admin") return;
    const c = state.db.customers.find((x) => x.id === customerId);
    if (!c) return;
    customerModal.mode = "edit";
    customerModal.customerId = c.id;
    $("customerModalTitle").textContent = "Edit Customer";
    $("customerNameInput").value = c.name || "";
    $("customerPhoneInput").value = c.phone || "";
    $("customerNotesInput").value = c.notes || "";
    openModal("customerModal");
  }

  function deleteCustomer(customerId) {
    if (state.currentUser?.role !== "admin") return;
    const c = state.db.customers.find((x) => x.id === customerId);
    if (!c) return;
    if (!confirm(`Delete customer "${c.name}"?`)) return;
    state.db.customers = state.db.customers.filter((x) => x.id !== customerId);
    saveDB(state.db);
    renderCustomers();
    renderCustomerSelect();
    toast("Deleted", "Customer removed.");
  }

  function saveCustomerFromModal() {
    if (state.currentUser?.role !== "admin") return;
    const name = $("customerNameInput").value.trim();
    const phone = $("customerPhoneInput").value.trim();
    const notes = $("customerNotesInput").value.trim();
    if (!name) return toast("Missing name", "Enter customer name.");

    const nowIso = new Date().toISOString();
    if (customerModal.mode === "add") {
      state.db.customers.push({
        id: createId("cus"),
        name,
        phone,
        notes,
        createdAt: nowIso,
      });
    } else {
      const idx = state.db.customers.findIndex((x) => x.id === customerModal.customerId);
      if (idx >= 0) {
        state.db.customers[idx] = {
          ...state.db.customers[idx],
          name,
          phone,
          notes,
        };
      }
    }
    saveDB(state.db);
    closeModal("customerModal");
    renderCustomers();
    renderCustomerSelect();
    toast("Saved", "Customer updated.");
  }

  function wireCustomerUI() {
    $("btnAddCustomer").addEventListener("click", openCustomerModalForAdd);
    $("btnOpenCustomerQuick").addEventListener("click", openCustomerModalForAdd);
    $("btnSaveCustomer").addEventListener("click", saveCustomerFromModal);

    $("customersTableBody").addEventListener("click", (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const editId = t.getAttribute("data-cus-edit");
      const delId = t.getAttribute("data-cus-del");
      if (editId) openCustomerModalForEdit(editId);
      if (delId) deleteCustomer(delId);
    });
  }

  // Employee modal
  const employeeModal = {
    mode: "add",
    employeeId: null,
  };

  function setEmployeeModalDefaults() {
    employeeModal.mode = "add";
    employeeModal.employeeId = null;
    $("employeeModalTitle").textContent = "Add Employee";
    $("employeeUsernameInput").value = "";
    $("employeeNameInput").value = "";
    $("employeePasswordInput").value = "";
    $("employeeRoleInput").value = "employee";
    $("employeeActiveInput").checked = true;
  }

  function openEmployeeModalForAdd() {
    if (state.currentUser?.role !== "admin") return;
    setEmployeeModalDefaults();
    openModal("employeeModal");
  }

  function openEmployeeModalForEdit(employeeId) {
    if (state.currentUser?.role !== "admin") return;
    const u = state.db.users.find((x) => x.id === employeeId);
    if (!u) return;
    employeeModal.mode = "edit";
    employeeModal.employeeId = u.id;
    $("employeeModalTitle").textContent = "Edit Employee";
    $("employeeUsernameInput").value = u.username;
    $("employeeNameInput").value = u.displayName || "";
    $("employeePasswordInput").value = "";
    $("employeeRoleInput").value = u.role || "employee";
    $("employeeActiveInput").checked = !!u.active;
    openModal("employeeModal");
  }

  async function saveEmployeeFromModal() {
    if (state.currentUser?.role !== "admin") return;

    const username = $("employeeUsernameInput").value.trim();
    const displayName = $("employeeNameInput").value.trim();
    const password = $("employeePasswordInput").value;
    const role = $("employeeRoleInput").value;
    const active = !!$("employeeActiveInput").checked;

    if (!username) return toast("Missing username", "Enter employee username.");
    if (!displayName) return toast("Missing name", "Enter employee display name.");
    if (employeeModal.mode === "add" && !password) return toast("Missing password", "Set password for the employee.");

    const nowIso = new Date().toISOString();
    const existingUserWithUsername = state.db.users.find((x) => x.username === username && x.id !== employeeModal.employeeId);
    if (existingUserWithUsername) return toast("Username exists", "Choose another username.");

    let passwordHash = null;
    if (password && password.length) {
      passwordHash = await sha256Base64(password);
    }

    if (employeeModal.mode === "add") {
      state.db.users.push({
        id: createId("user"),
        username,
        displayName,
        role: role === "admin" ? "employee" : role, // prevent non-admin from creating admins in this UI
        active,
        passwordHash,
        createdAt: nowIso,
        lastLoginAt: null,
      });
    } else {
      const idx = state.db.users.findIndex((x) => x.id === employeeModal.employeeId);
      if (idx >= 0) {
        state.db.users[idx] = {
          ...state.db.users[idx],
          username,
          displayName,
          role,
          active,
          passwordHash: passwordHash || state.db.users[idx].passwordHash,
        };
      }
    }

    saveDB(state.db);
    closeModal("employeeModal");
    renderEmployees();
    toast("Saved", "Employee account updated.");
  }

  function deleteEmployee(userId) {
    if (state.currentUser?.role !== "admin") return;
    if (userId === state.currentUser.id) return toast("Not allowed", "You cannot delete your own account.");
    const u = state.db.users.find((x) => x.id === userId);
    if (!u) return;
    if (!confirm(`Delete employee "${u.displayName}"?`)) return;
    state.db.users = state.db.users.filter((x) => x.id !== userId);
    saveDB(state.db);
    renderEmployees();
    toast("Deleted", "Employee removed.");
  }

  function wireEmployeeUI() {
    $("btnAddEmployee").addEventListener("click", openEmployeeModalForAdd);
    $("btnSaveEmployee").addEventListener("click", saveEmployeeFromModal);

    $("employeesTableBody").addEventListener("click", (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const editId = t.getAttribute("data-emp-edit");
      const delId = t.getAttribute("data-emp-del");
      if (editId) openEmployeeModalForEdit(editId);
      if (delId) deleteEmployee(delId);
    });
  }

  // ---------- Settings ----------
  function applySettingsToUI() {
    const s = state.db.settings || {};
    $("shopNameInput").value = s.shopName || "";
    $("shopAddressInput").value = s.shopAddress || "";
    $("shopPhoneInput").value = s.shopPhone || "";

    $("upiIdInput").value = s.upiId || "";
    $("upiMerchantInput").value = s.upiMerchant || "";
    $("upiNoteInput").value = s.upiNote || "";

    $("printFontSizeInput").value = String(s.printFontSize || 13);
    $("printShowEnglishInput").checked = !!s.printShowEnglish;
    $("printShowQrInput").checked = !!s.printShowQrOnBill;
    $("printShowCustomerInput").checked = !!s.printShowCustomer;

    $("footerQuoteInput").value = s.footerQuoteTamil || "";

    setPrintCssVars();
  }

  function saveSettingsFromUI() {
    if (state.currentUser?.role !== "admin") {
      toast("No access", "Only admin can save settings.");
      return;
    }
    const s = state.db.settings || {};
    s.shopName = $("shopNameInput").value.trim();
    s.shopAddress = $("shopAddressInput").value.trim();
    s.shopPhone = $("shopPhoneInput").value.trim();
    s.upiId = $("upiIdInput").value.trim();
    s.upiMerchant = $("upiMerchantInput").value.trim();
    s.upiNote = $("upiNoteInput").value.trim();

    s.printFontSize = Number($("printFontSizeInput").value);
    s.printShowEnglish = !!$("printShowEnglishInput").checked;
    s.printShowQrOnBill = !!$("printShowQrInput").checked;
    s.printShowCustomer = !!$("printShowCustomerInput").checked;
    s.footerQuoteTamil = $("footerQuoteInput").value || "";
    state.db.settings = s;
    saveDB(state.db);
    renderHeader();
    applySettingsToUI();
    toast("Saved", "Settings updated.");
  }

  function resetAllData() {
    if (state.currentUser?.role !== "admin") return;
    if (!confirm("Reset ALL data? This clears products, sales, customers, employees, settings.")) return;
    localStorage.removeItem(DB_KEY);
    location.reload();
  }

  // ---------- Auth ----------
  async function login(username, password) {
    const user = state.db.users.find((u) => u.username === username);
    if (!user || !user.active) return toast("Login failed", "Invalid user or inactive account.");
    const hash = await sha256Base64(password);
    if (hash !== user.passwordHash) return toast("Login failed", "Wrong password.");

    user.lastLoginAt = new Date().toISOString();
    saveDB(state.db);

    state.currentUser = user;
    sessionStorage.setItem(SESSION_KEY, user.id);

    applyRoleUI();
    renderHeader();
    wireRoleSpecific();
    setActiveSection("billingView");

    // refresh UI
    renderQuickItems();
    renderInventory();
    renderCustomers();
    renderEmployees();
    renderCustomerSelect();
    renderCart();
    renderInventoryActions();
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
    state.currentUser = null;
    state.cart = [];
    $("appView").classList.add("hidden");
    $("loginView").classList.remove("hidden");
    toast("Logged out", "Please login again.");
  }

  async function restoreSession() {
    const id = sessionStorage.getItem(SESSION_KEY);
    if (!id) return;
    const user = state.db.users.find((u) => u.id === id && u.active);
    if (!user) return;
    state.currentUser = user;
    applyRoleUI();
    renderHeader();
    wireRoleSpecific();
    $("loginView").classList.add("hidden");
    $("appView").classList.remove("hidden");
    setActiveSection("billingView");

    renderQuickItems();
    renderInventory();
    renderCustomers();
    renderEmployees();
    renderCustomerSelect();
    renderCart();
    renderInventoryActions();
  }

  function wireRoleSpecific() {
    const role = state.currentUser?.role;
    const isAdmin = role === "admin";

    // Disable admin-only buttons
    $("btnAddProduct").disabled = !isAdmin;
    $("btnAddEmployee").disabled = !isAdmin;
    $("btnAddCustomer").disabled = !isAdmin;
    $("btnOpenCustomerQuick").disabled = !isAdmin;
    $("btnResetAllData").disabled = !isAdmin;

    // In restricted roles, still allow inventory viewing and billing.
    $("btnAddProduct").style.opacity = isAdmin ? "1" : ".55";
    $("btnAddEmployee").style.opacity = isAdmin ? "1" : ".55";
    $("btnAddCustomer").style.opacity = isAdmin ? "1" : ".55";
    $("btnOpenCustomerQuick").style.opacity = isAdmin ? "1" : ".55";
  }

  // ---------- Billing search ----------
  function searchProducts(q) {
    const query = q.trim();
    const results = state.db.products
      .filter((p) => matchesProduct(p, query))
      .sort((a, b) => b.stockQty - a.stockQty)
      .slice(0, 7);

    return results;
  }

  function renderSearchResults(q) {
    const box = $("productSearchResults");
    box.innerHTML = "";
    const results = searchProducts(q);
    if (!q.trim()) return;

    if (!results.length) {
      box.innerHTML = `<div class="muted small">No products match.</div>`;
      return;
    }

    for (const p of results) {
      const row = document.createElement("div");
      row.className = "resultRow";
      row.innerHTML = `
        <div>
          <div class="title">${escapeHtml(p.name_ta)}</div>
          <div class="sub">${escapeHtml(p.name_en)} • Stock ${escapeHtml(String(p.stockQty))}</div>
        </div>
        <button class="btn btnPrimary btnSmall" data-search-add="${escapeHtml(p.id)}">Add</button>
      `;
      box.appendChild(row);
    }

    box.onclick = (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const pid = t.getAttribute("data-search-add");
      if (pid) addToCart(pid);
    };
  }

  // ---------- Wiring / init ----------
  function wireNavigation() {
    $$(".navItem").forEach((b) => {
      b.addEventListener("click", () => {
        const viewId = b.dataset.section;
        setActiveSection(viewId);
      });
    });
  }

  function wireMainActions() {
    $("btnLogout").addEventListener("click", logout);

    $("btnNewBill").addEventListener("click", () => {
      clearCart();
      toast("New bill", "Cart cleared.");
    });

    $("btnClearCart").addEventListener("click", () => {
      if (!confirm("Clear cart?")) return;
      clearCart();
    });

    $("btnPayQr").addEventListener("click", () => {
      if (!state.cart.length) return toast("Cart empty", "Add items before Pay.");
      // Show QR modal and render QR preview.
      const s = state.db.settings || {};
      $("qrUpiText").textContent = s.upiId || "--";
      openModal("qrModal");
      const upi = upiToString();
      renderQrTo($("qrContainer"), upi);
    });

    $("btnConfirmPaid").addEventListener("click", async () => {
      closeModal("qrModal");
      // Finalize sale and print
      await finalizeSaleAndPrint("UPI / QR");
    });

    $("btnPrintBill").addEventListener("click", async () => {
      // Finalize sale and print.
      await finalizeSaleAndPrint("UPI / QR");
    });

    // Customer select in billing is read-only; modal opens from buttons.
    $("customerSelect").addEventListener("change", () => {
      state.selectedCustomerId = $("customerSelect").value || "";
    });
  }

  function wireSearch() {
    const input = $("productSearchInput");
    const results = $("productSearchResults");

    input.addEventListener("input", () => {
      state.inventoryQuery = null;
      renderSearchResults(input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const list = searchProducts(input.value);
        if (list[0]) addToCart(list[0].id);
        results.innerHTML = "";
      }
    });

    $("btnSearchAddFirst").addEventListener("click", () => {
      const list = searchProducts(input.value);
      if (list[0]) addToCart(list[0].id);
      results.innerHTML = "";
    });
  }

  function wireInventory() {
    const searchInput = $("inventorySearchInput");
    searchInput.addEventListener("input", () => {
      state.inventoryQuery = searchInput.value;
      renderInventory();
      renderInventoryActions();
    });
  }

  function wireAuth() {
    $("btnLogin").addEventListener("click", async () => {
      const u = $("loginUsername").value.trim();
      const p = $("loginPassword").value;
      if (!u || !p) return toast("Missing input", "Enter username and password.");
      await login(u, p);
      // reset password field
      $("loginPassword").value = "";
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        // no-op, handled by button for login
      }
    });
  }

  function wireSettings() {
    $("btnSaveSettings").addEventListener("click", saveSettingsFromUI);
    $("btnResetAllData").addEventListener("click", resetAllData);
  }

  function wireReports() {
    $("btnLoadDailyReport").addEventListener("click", renderDailyReport);
    $("btnLoadMonthlyReport").addEventListener("click", renderMonthlyReport);
  }

  // keyboard shortcuts (optional)
  function wireShortcuts() {
    document.addEventListener("keydown", (e) => {
      if ($("loginView") && !$("loginView").classList.contains("hidden")) return; // not logged in
      // Ignore if typing in input
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (e.key === "F2") {
        e.preventDefault();
        clearCart();
      }
      if (e.key === "F9") {
        e.preventDefault();
        $("btnPrintBill").click();
      }
    });
  }

  // ---------- Init flow ----------
  wireModalClose();

  // Todo core: get DB, seed, then restore session and wire UI.
  (async function start() {
    state.db = await initDBIfNeeded();
    applySettingsToUI();
    wireNavigation();
    wireAuth();
    wireMainActions();
    wireSearch();
    wireInventory();
    wireProductModal();
    wireCustomerUI();
    wireEmployeeUI();
    wireSettings();
    wireReports();
    wireShortcuts();

    // Set navigation default highlight
    $$(".navItem").forEach((b) => {
      b.classList.toggle("active", b.dataset.section === "billingView");
    });

    await restoreSession();

    // If not logged in, show login view
    if (!state.currentUser) {
      $("appView").classList.add("hidden");
      $("loginView").classList.remove("hidden");
      renderHeader(); // harmless
    } else {
      $("loginView").classList.add("hidden");
      $("appView").classList.remove("hidden");
    }

    // Initial render scaffolding
    renderInventory();
    renderQuickItems();
    renderCustomers();
    renderEmployees();
    renderCustomerSelect();
    renderCart();
  })();
})();

