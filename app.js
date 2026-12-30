/* ==========================================================================
   ร้านอิศราพานิช — Gas Shop POS Interactive Mockup Logic
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "isara_pos_state_v1";
  const FONT_KEY = "isara_pos_font_v1";
  const POPUP_DATE_KEY = "isara_last_pending_popup_date";

  const THAI_MONTHS_SHORT = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
  ];
  const THAI_MONTHS_FULL = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
  ];

  // Runtime UI state (not persisted)
  const ui = {
    activeTab: "gas",
    saleMode: "walkin", // 'walkin' | 'delivery'
    selectedGasId: "gas-15",
    gasWeightFilter: "all", // 'all' | '4' | '7' | '15' | '48' ...
    tankMode: "swap", // 'swap' | 'new'
    gasQty: 1,
    gasUnitPrice: 435,
    gasPayMethod: "เงินสด",
    deliveryLat: null,
    deliveryLng: null,
    deliveryDistanceKm: 0,
    partCart: [],
    partPayMethod: "เงินสด",
    stockSubTab: "receive", // 'receive' | 'manage'
    reportPeriod: "day", // 'day' | 'month' | 'year'
    confirmCallback: null,
  };

  let state = loadState();

  // ---------- Helpers ----------
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function nowTimeHM() {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatMoney(num) {
    return Number(num || 0).toLocaleString("th-TH", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
  }

  function formatThaiDate(isoDate, fullMonth = false) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "-";
    const [y, m, d] = isoDate.split("-").map(Number);
    const beYear = y + 543;
    const mName = fullMonth ? THAI_MONTHS_FULL[m - 1] : THAI_MONTHS_SHORT[m - 1];
    return `${d} ${mName} ${beYear}`;
  }

  function formatThaiMonth(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "-";
    const [y, m] = ym.split("-").map(Number);
    return `${THAI_MONTHS_FULL[m - 1]} ${y + 543}`;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.gasProducts) && Array.isArray(parsed.sales)) {
          // Ensure backward compatibility with older saved data
          parsed.gasProducts.forEach((g) => {
            if (!g.brand) g.brand = "ทั่วไป";
            if (!g.shortName) g.shortName = `${g.weight || ""} กก.`;
            if (g.emptyStock == null) g.emptyStock = 0;
            if (g.lowThreshold == null) g.lowThreshold = 4;
            if (!g.color) g.color = "#0284c7";
            if (g.newCylinderAddon == null) g.newCylinderAddon = 1500;
          });
          (parsed.partProducts || []).forEach((p) => {
            if (p.lowThreshold == null) p.lowThreshold = 2;
            if (!p.unit) p.unit = "ชิ้น";
          });
          if (!Array.isArray(parsed.pendingDebts)) {
            parsed.pendingDebts = [];
          }
          // Migrate old dummy shop coordinate to real Isarapanich location
          if (
            parsed.settings &&
            Math.abs(Number(parsed.settings.shopLat) - 14.0419) < 0.0001 &&
            Math.abs(Number(parsed.settings.shopLng) - 100.6152) < 0.0001
          ) {
            parsed.settings.shopLat = 14.200191056170617;
            parsed.settings.shopLng = 101.2144363379595;
            parsed.settings.shopAddress = "ร้านอิศราพานิช (จุดตั้งต้นคำนวณระยะทาง)";
          }
          return parsed;
        }
      }
    } catch (e) {
      console.warn("Could not load state:", e);
    }
    return window.ISARA_SEED_FACTORY();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("Could not save state:", e);
    }
  }

  function nextBillId() {
    let maxNum = 1000;
    state.sales.forEach((s) => {
      const m = String(s.id).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    });
    return `BL-${maxNum + 1}`;
  }

  function nextStockLogId() {
    let maxNum = state.stockLogs.length;
    state.stockLogs.forEach((l) => {
      const m = String(l.id).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    });
    return `STK-${String(maxNum + 1).padStart(3, "0")}`;
  }

  function nextPendingId() {
    let maxNum = 100;
    (state.pendingDebts || []).forEach((p) => {
      const m = String(p.id).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    });
    return `PD-${maxNum + 1}`;
  }

  function daysBetweenISO(fromISO, toISO) {
    if (!fromISO || !toISO) return 0;
    const d1 = new Date(`${fromISO}T00:00:00`);
    const d2 = new Date(`${toISO}T00:00:00`);
    return Math.max(0, Math.round((d2 - d1) / 86400000));
  }

  function getSelectedDate() {
    return document.getElementById("globalSaleDate").value || todayISO();
  }

  function getSelectedGas() {
    return state.gasProducts.find((g) => g.id === ui.selectedGasId) || state.gasProducts[0];
  }

  function getStandardGasPrice(gas) {
    if (!gas) return 0;
    return ui.tankMode === "new"
      ? gas.walkinPrice + gas.newCylinderAddon
      : gas.walkinPrice;
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    // คูณ 1.25 เพื่อประมาณระยะทางวิ่งรถตามถนนจริง
    return Math.round(R * c * 1.25 * 10) / 10;
  }

  function parseCoordsFromText(input) {
    const text = String(input || "").trim();
    if (!text) return null;

    // @lat,lng (standard Google Maps URL)
    let m = text.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };

    // !3dLAT!4dLNG
    m = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };

    // q=lat,lng or ll=lat,lng or destination=lat,lng
    m = text.match(/[?&](?:q|ll|destination)=(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)/);
    if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };

    // Plain "lat, lng"
    m = text.match(/(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/);
    if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };

    return null;
  }

  function showToast(message, type = "default") {
    const wrap = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  function openConfirm(title, message, onConfirm) {
    document.getElementById("confirmTitle").textContent = title;
    document.getElementById("confirmMessage").textContent = message;
    ui.confirmCallback = onConfirm;
    document.getElementById("confirmModal").classList.add("open");
  }

  function closeConfirm() {
    document.getElementById("confirmModal").classList.remove("open");
    ui.confirmCallback = null;
  }

  function cylinderSvg(color, weight) {
    const scale = weight <= 4 ? 0.68 : weight <= 7 ? 0.8 : weight <= 15 ? 0.94 : 1.08;
    return `
      <svg width="${Math.round(52 * scale)}" height="${Math.round(64 * scale)}" viewBox="0 0 60 76" aria-hidden="true">
        <rect x="20" y="3" width="20" height="10" rx="3" fill="none" stroke="${color}" stroke-width="5"/>
        <rect x="27" y="10" width="6" height="8" fill="${color}"/>
        <rect x="10" y="18" width="40" height="48" rx="14" fill="${color}"/>
        <rect x="10" y="36" width="40" height="7" fill="rgba(255,255,255,0.28)"/>
        <text x="30" y="54" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700" font-family="Prompt, sans-serif">${weight}</text>
        <rect x="14" y="65" width="32" height="7" rx="3" fill="#334155"/>
      </svg>
    `;
  }

  // ---------- Header & Navigation ----------
  function syncHeaderAndDates() {
    document.getElementById("headerShopName").textContent = `ร้าน${state.settings.shopName}`;
    document.title = `ร้าน${state.settings.shopName} — ระบบขายแก๊สและคลังสินค้า (POS)`;

    const saleDate = getSelectedDate();
    document.getElementById("globalDateThai").textContent = formatThaiDate(saleDate);
    document.getElementById("sumGasDate").textContent = formatThaiDate(saleDate, true);

    // Update low-stock badge on nav
    const lowGas = state.gasProducts.filter((g) => g.stock <= g.lowThreshold).length;
    const lowParts = state.partProducts.filter((p) => p.stock <= p.lowThreshold).length;
    const totalLow = lowGas + lowParts;
    const badge = document.getElementById("lowStockNavBadge");
    if (totalLow > 0) {
      badge.textContent = `ใกล้หมด ${totalLow}`;
      badge.style.background = "#fee2e2";
      badge.style.color = "#991b1b";
    } else {
      badge.textContent = "ปกติ";
      badge.style.background = "#dcfce7";
      badge.style.color = "#166534";
    }
  }

  function applyFontScale(mode) {
    const html = document.documentElement;
    html.classList.remove("font-lg", "font-xl");
    if (mode === "lg") html.classList.add("font-lg");
    if (mode === "xl") html.classList.add("font-xl");
    document.querySelectorAll(".font-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.font === mode);
    });
    localStorage.setItem(FONT_KEY, mode);
  }

  function switchTab(tab) {
    ui.activeTab = tab;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    document.querySelectorAll(".page-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `page-${tab}`);
    });
    if (tab === "parts") renderPartsPage();
    if (tab === "stock") renderStockPage();
    if (tab === "report") renderReportPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- PENDING TANK / UNPAID (ค้างถัง / ค้างจ่าย) ----------
  function buildPendingRowHtml(p) {
    const overdueDays = daysBetweenISO(p.date, todayISO());
    const both = p.oweTank && p.oweMoney;
    const badges = [];
    if (p.oweTank) {
      badges.push(
        `<span class="badge-owe-tank">⏳ ค้างถัง: ${escapeHtml(p.oweTankName || "ถังแก๊ส")} × ${p.oweTankQty || 1}</span>`
      );
    }
    if (p.oweMoney) {
      badges.push(
        `<span class="badge-owe-money">💸 ค้างจ่าย: ฿${formatMoney(p.oweAmount)}</span>`
      );
    }
    badges.push(
      `<span class="badge-days-overdue">${overdueDays === 0 ? "ค้างวันนี้" : `ค้างมาแล้ว ${overdueDays} วัน`}</span>`
    );

    const btnLabel = both
      ? "✓ เคลียร์คืนถัง+จ่าย"
      : p.oweTank
        ? "✓ เคลียร์คืนถังแล้ว"
        : "✓ เคลียร์จ่ายแล้ว";

    return `
      <div class="pending-item-row ${both ? "both" : ""}">
        <div class="pending-item-main">
          <div class="pending-cust-name">
            <span>👤 ${escapeHtml(p.customerName)}</span>
            ${p.customerPhone ? `<span style="font-size:0.9rem; font-weight:600; color:var(--text-muted);">(${escapeHtml(p.customerPhone)})</span>` : ""}
          </div>
          <div class="pending-badges">${badges.join("")}</div>
          <div class="pending-meta">
            วันที่ค้าง: <strong>${formatThaiDate(p.date, true)}</strong>
            ${p.refBill ? ` • บิล <strong>${escapeHtml(p.refBill)}</strong>` : ""}
            ${p.note ? ` • ${escapeHtml(p.note)}` : ""}
          </div>
        </div>
        <button type="button" class="btn-clear-pending" data-clear-pending="${escapeHtml(p.id)}">
          ${btnLabel}
        </button>
      </div>
    `;
  }

  function renderPendingSection() {
    const all = state.pendingDebts || [];
    const active = all.filter((p) => p.status === "pending").sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const cleared = all.filter((p) => p.status === "cleared").sort((a, b) => (b.clearedDate || "").localeCompare(a.clearedDate || ""));

    const card = document.getElementById("pendingAlertCard");
    const countPill = document.getElementById("pendingActiveCount");
    const titleEl = document.getElementById("pendingAlertTitle");
    const listEl = document.getElementById("pendingActiveList");

    countPill.textContent = `${active.length} รายการ`;

    if (active.length === 0) {
      card.classList.add("clear-state");
      titleEl.innerHTML = `✅ ไม่มีลูกค้าค้างถัง / ค้างจ่ายในวันนี้ <span class="pending-count-pill" style="background:var(--success);">0 รายการ</span>`;
      listEl.innerHTML = `<div style="font-size:0.96rem; color:#166534; font-weight:600;">เคลียร์ยอดครบทุกรายแล้ว หากมีลูกค้ายืมถังหรือค้างจ่าย เลือก "⏳ ค้างถัง" หรือ "📝 ค้างจ่าย" ด้านล่างได้เลยค่ะ</div>`;
    } else {
      card.classList.remove("clear-state");
      titleEl.innerHTML = `⚠️ แจ้งเตือนลูกค้าค้างถัง / ค้างจ่าย <span class="pending-count-pill">${active.length} รายการ</span>`;
      listEl.innerHTML = active.map(buildPendingRowHtml).join("");
    }

    listEl.querySelectorAll("[data-clear-pending]").forEach((btn) => {
      btn.addEventListener("click", () => openClearPendingModal(btn.dataset.clearPending));
    });

    // Update daily popup list too (in case popup is open)
    const popupList = document.getElementById("dailyPopupPendingList");
    if (active.length === 0) {
      popupList.innerHTML = `<div class="empty-state" style="color:var(--success); border-color:var(--success);">✅ เคลียร์ลูกค้าค้างถัง / ค้างจ่ายครบหมดแล้ว!</div>`;
    } else {
      popupList.innerHTML = active.map(buildPendingRowHtml).join("");
      popupList.querySelectorAll("[data-clear-pending]").forEach((btn) => {
        btn.addEventListener("click", () => openClearPendingModal(btn.dataset.clearPending));
      });
    }

    // Cleared history table
    document.getElementById("pendingClearedCountText").textContent =
      `ประวัติที่เคลียร์แล้ว: ${cleared.length} รายการ`;
    const histBody = document.getElementById("pendingHistoryTableBody");
    if (!cleared.length) {
      histBody.innerHTML = `<tr><td colspan="5" class="text-center">ยังไม่มีประวัติรายการที่เคลียร์แล้ว</td></tr>`;
    } else {
      histBody.innerHTML = cleared
        .map((p) => {
          const what = [];
          if (p.oweTank) what.push(`คืนถัง: ${escapeHtml(p.oweTankName || "ถังแก๊ส")} ×${p.oweTankQty || 1}`);
          if (p.oweMoney) what.push(`จ่ายเงิน: ฿${formatMoney(p.oweAmount)}${p.clearedMethod ? ` (${escapeHtml(p.clearedMethod)})` : ""}`);
          return `
            <tr>
              <td><strong>${escapeHtml(p.customerName)}</strong>${p.customerPhone ? `<br/><small>${escapeHtml(p.customerPhone)}</small>` : ""}</td>
              <td>${what.join("<br/>")}</td>
              <td style="white-space:nowrap;">${formatThaiDate(p.date)}</td>
              <td style="white-space:nowrap; color:var(--success); font-weight:700;">✓ ${formatThaiDate(p.clearedDate, true)}</td>
              <td>${escapeHtml(p.clearedNote || p.note || "-")}</td>
            </tr>
          `;
        })
        .join("");
    }
  }

  function openDailyPendingPopup(force = false) {
    const active = (state.pendingDebts || []).filter((p) => p.status === "pending");
    const today = todayISO();
    if (!force) {
      if (active.length === 0) return;
      if (localStorage.getItem(POPUP_DATE_KEY) === today) return;
    }
    document.getElementById("dailyPopupDateLabel").textContent =
      `ประจำวันที่ ${formatThaiDate(today, true)} • มีรายการค้าง ${active.length} รายการ`;
    renderPendingSection();
    document.getElementById("dailyPendingPopupModal").classList.add("open");
  }

  function closeDailyPendingPopup(markSeenToday = false) {
    if (markSeenToday) {
      localStorage.setItem(POPUP_DATE_KEY, todayISO());
    }
    document.getElementById("dailyPendingPopupModal").classList.remove("open");
  }

  function openClearPendingModal(pendingId) {
    const p = (state.pendingDebts || []).find((x) => x.id === pendingId);
    if (!p) return;

    const lines = [];
    if (p.oweTank) lines.push(`⏳ ค้างถัง: <strong>${escapeHtml(p.oweTankName || "ถังแก๊ส")} × ${p.oweTankQty || 1} ใบ</strong> (ระบบจะบวกถังเปล่าคืนเข้าคลังให้อัตโนมัติ)`);
    if (p.oweMoney) lines.push(`💸 ค้างจ่าย: <strong>฿${formatMoney(p.oweAmount)}</strong>`);

    document.getElementById("clearPendingId").value = p.id;
    document.getElementById("clearPendingDate").value = getSelectedDate();
    document.getElementById("clearPendingNote").value = "";
    document.getElementById("clearPayMethodGroup").style.display = p.oweMoney ? "flex" : "none";
    document.getElementById("clearPendingSummary").innerHTML = `
      <div style="font-size:1.15rem; font-weight:700; margin-bottom:6px;">👤 ${escapeHtml(p.customerName)}</div>
      <div style="font-size:0.95rem; margin-bottom:4px;">${lines.join("<br/>")}</div>
      <div style="font-size:0.88rem; color:var(--text-muted);">เริ่มค้างเมื่อ: ${formatThaiDate(p.date, true)}</div>
    `;
    document.getElementById("clearPendingModal").classList.add("open");
  }

  function closeClearPendingModal() {
    document.getElementById("clearPendingModal").classList.remove("open");
  }

  function openAddPendingModal() {
    document.getElementById("addPendDate").value = getSelectedDate();
    document.getElementById("addPendName").value = "";
    document.getElementById("addPendPhone").value = "";
    document.getElementById("addPendNote").value = "";
    document.getElementById("addPendOweTankCheck").checked = true;
    document.getElementById("addPendOweMoneyCheck").checked = false;
    document.getElementById("addPendTankFields").style.display = "grid";
    document.getElementById("addPendMoneyFields").style.display = "none";
    document.getElementById("addPendTankQty").value = 1;
    document.getElementById("addPendAmount").value = "";
    document.getElementById("addPendTankProduct").innerHTML = state.gasProducts
      .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`)
      .join("");
    document.getElementById("addPendingModal").classList.add("open");
  }

  function closeAddPendingModal() {
    document.getElementById("addPendingModal").classList.remove("open");
  }

  function syncGasPendingCustomerBox() {
    const needsCustomer =
      ui.saleMode === "walkin" &&
      (ui.tankMode === "owe_tank" || ui.gasPayMethod === "ค้างจ่าย");
    const box = document.getElementById("gasPendingCustomerBox");
    box.style.display = needsCustomer ? "block" : "none";
    if (needsCustomer) {
      const reasons = [];
      if (ui.tankMode === "owe_tank") reasons.push("ค้างถัง");
      if (ui.gasPayMethod === "ค้างจ่าย") reasons.push("ค้างจ่าย");
      document.getElementById("gasPendingBoxTitle").textContent =
        `⚠️ รายการนี้มี "${reasons.join(" + ")}" — กรุณากรอกชื่อลูกค้า`;
    }
  }

  // ---------- PAGE 1: GAS POS ----------
  function renderGasPage() {
    // Weight filter pills (helps elderly pick e.g. 15 kg -> see all brands!)
    const weights = [...new Set(state.gasProducts.map((g) => Number(g.weight)))].sort((a, b) => a - b);
    if (ui.gasWeightFilter !== "all" && !weights.includes(Number(ui.gasWeightFilter))) {
      ui.gasWeightFilter = "all";
    }
    const filterBar = document.getElementById("gasWeightFilterBar");
    filterBar.innerHTML =
      `<button type="button" class="filter-pill ${ui.gasWeightFilter === "all" ? "active" : ""}" data-weight-filter="all">ทุกขนาด (${state.gasProducts.length})</button>` +
      weights
        .map((w) => {
          const count = state.gasProducts.filter((g) => Number(g.weight) === w).length;
          const active = String(w) === String(ui.gasWeightFilter);
          return `<button type="button" class="filter-pill ${active ? "active" : ""}" data-weight-filter="${w}">${w} กก.${count > 1 ? ` (${count} ยี่ห้อ)` : ""}</button>`;
        })
        .join("");

    filterBar.querySelectorAll("[data-weight-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.gasWeightFilter = btn.dataset.weightFilter;
        renderGasPage();
      });
    });

    const visibleGas = state.gasProducts.filter(
      (g) => ui.gasWeightFilter === "all" || String(g.weight) === String(ui.gasWeightFilter)
    );

    const grid = document.getElementById("tankGrid");
    if (!visibleGas.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">ยังไม่มีรายการถังแก๊สในขนาดนี้ — เพิ่มได้ที่เมนู "3. รับของเข้าคลัง"</div>`;
    } else {
      grid.innerHTML = visibleGas
        .map((g) => {
          const selected = g.id === ui.selectedGasId;
          const low = g.stock <= g.lowThreshold;
          const priceDisplay =
            ui.tankMode === "new" ? g.walkinPrice + g.newCylinderAddon : g.walkinPrice;
          return `
            <button type="button" class="tank-card ${selected ? "selected" : ""}" data-gas-id="${escapeHtml(g.id)}">
              <span class="selected-check">✓</span>
              <div class="tank-icon-wrap">${cylinderSvg(g.color, g.weight)}</div>
              <div class="tank-info">
                <span class="brand-tag" style="background:${escapeHtml(g.color || "#0e4d64")};">${escapeHtml(g.brand || "ทั่วไป")}</span>
                <div class="tank-name">ถัง ${escapeHtml(g.shortName)}</div>
                <div class="tank-price">หน้าร้าน ฿${formatMoney(priceDisplay)}</div>
                <div class="tank-stock ${low ? "low" : ""}">
                  ${low ? "⚠ ใกล้หมด! " : ""}เหลือ ${g.stock} ถัง
                </div>
              </div>
            </button>
          `;
        })
        .join("");
    }

    grid.querySelectorAll(".tank-card").forEach((card) => {
      card.addEventListener("click", () => {
        ui.selectedGasId = card.dataset.gasId;
        const gas = getSelectedGas();
        if (ui.saleMode === "walkin") {
          ui.gasUnitPrice = getStandardGasPrice(gas);
        } else {
          // Keep current manual delivery offset if possible, otherwise default to standard + min fee
          const sugFee = computeSuggestedDeliveryFee(ui.deliveryDistanceKm);
          ui.gasUnitPrice = getStandardGasPrice(gas) + (sugFee || 0);
        }
        syncGasPriceInputs();
        renderGasPage();
      });
    });

    // Mode toggle styles
    document.getElementById("modeWalkinBtn").classList.toggle("active", ui.saleMode === "walkin");
    document.getElementById("modeDeliveryBtn").classList.toggle("active", ui.saleMode === "delivery");
    document.getElementById("deliveryPanel").style.display =
      ui.saleMode === "delivery" ? "block" : "none";

    // Tank mode styles
    document.getElementById("tankSwapBtn").classList.toggle("active", ui.tankMode === "swap");
    document.getElementById("tankNewBtn").classList.toggle("active", ui.tankMode === "new");
    document.getElementById("tankOweBtn").classList.toggle("active", ui.tankMode === "owe_tank");

    // Price label hints
    const priceLabel = document.getElementById("gasPriceLabel");
    const priceHint = document.getElementById("gasPriceHint");
    if (ui.saleMode === "delivery") {
      priceLabel.textContent = "ราคาส่งถึงบ้านต่อถัง (ระบุเองได้)";
      priceHint.textContent = "ปรับราคาตามระยะทางจริงได้เลย ตัวเลขจะเชื่อมกับช่องด้านล่าง";
    } else {
      priceLabel.textContent = "ราคาขายต่อถัง (บาท)";
      priceHint.textContent = "ราคาหน้าร้านมาตรฐาน — กดแก้ไขได้ถ้ามีส่วนลด";
    }

    renderPendingSection();
    renderSavedCustomers();
    syncGasPendingCustomerBox();
    syncGasPriceInputs();
    updateGasSummary();
  }

  function renderSavedCustomers() {
    const bar = document.getElementById("savedCustomersBar");
    if (!state.savedCustomers.length) {
      bar.innerHTML = `<span class="form-hint">ยังไม่มีลูกค้าประจำที่บันทึกไว้</span>`;
      return;
    }
    bar.innerHTML = state.savedCustomers
      .map(
        (c) => `
        <button type="button" class="chip-btn" data-cust-id="${escapeHtml(c.id)}">
          📍 ${escapeHtml(c.name)}
        </button>
      `
      )
      .join("");

    bar.querySelectorAll(".chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cust = state.savedCustomers.find((x) => x.id === btn.dataset.custId);
        if (!cust) return;
        document.getElementById("delCustomerName").value = cust.name || "";
        document.getElementById("delCustomerPhone").value = cust.phone || "";
        document.getElementById("delAddress").value = cust.address || "";
        if (cust.note) document.getElementById("gasNoteInput").value = cust.note;
        if (cust.lat != null && cust.lng != null) {
          const coordText = `${cust.lat}, ${cust.lng}`;
          document.getElementById("delMapUrl").value = `https://www.google.com/maps?q=${coordText}`;
          updateMapLocation(cust.lat, cust.lng);
        }
        if (cust.lastPrice) {
          ui.gasUnitPrice = cust.lastPrice;
          syncGasPriceInputs();
        }
        updateGasSummary();
        showToast(`ดึงข้อมูล "${cust.name}" เรียบร้อยแล้ว`, "success");
      });
    });
  }

  function computeSuggestedDeliveryFee(distanceKm) {
    if (!distanceKm || distanceKm <= 0) return state.settings.minDeliveryFee || 0;
    const raw = Math.ceil((distanceKm * (state.settings.ratePerKm || 0)) / 5) * 5;
    return Math.max(state.settings.minDeliveryFee || 0, raw);
  }

  function updateMapLocation(lat, lng, fallbackQuery = "") {
    const iframe = document.getElementById("googleMapIframe");
    const navLink = document.getElementById("openGmapsNavLink");
    const shopLat = state.settings.shopLat;
    const shopLng = state.settings.shopLng;

    if (lat != null && lng != null && !isNaN(lat) && !isNaN(lng)) {
      ui.deliveryLat = lat;
      ui.deliveryLng = lng;
      iframe.src = `https://maps.google.com/maps?q=${lat},${lng}&z=15&output=embed`;
      navLink.href = `https://www.google.com/maps/dir/?api=1&origin=${shopLat},${shopLng}&destination=${lat},${lng}&travelmode=driving`;

      const km = haversineKm(shopLat, shopLng, lat, lng);
      ui.deliveryDistanceKm = km;
      document.getElementById("delDistanceKm").value = km.toFixed(1);
      updateSuggestedFeeText();
    } else if (fallbackQuery) {
      ui.deliveryLat = null;
      ui.deliveryLng = null;
      const q = encodeURIComponent(fallbackQuery);
      iframe.src = `https://maps.google.com/maps?q=${q}&z=15&output=embed`;
      navLink.href = `https://www.google.com/maps/dir/?api=1&origin=${shopLat},${shopLng}&destination=${q}&travelmode=driving`;
    }
    updateGasSummary();
  }

  function updateSuggestedFeeText() {
    const km = parseFloat(document.getElementById("delDistanceKm").value) || 0;
    ui.deliveryDistanceKm = km;
    const fee = computeSuggestedDeliveryFee(km);
    document.getElementById("suggestedFeeText").textContent =
      km > 0 ? `(ค่าส่งแนะนำ +${formatMoney(fee)} บาท)` : "(ระบุระยะทางเองได้)";
  }

  function syncGasPriceInputs() {
    const gas = getSelectedGas();
    const refPrice = getStandardGasPrice(gas);
    const val = Math.max(0, Number(ui.gasUnitPrice) || 0);
    document.getElementById("gasQtyInput").value = ui.gasQty;
    document.getElementById("gasUnitPriceInput").value = val;
    document.getElementById("delManualPriceSync").value = val;
    document.getElementById("walkinRefPrice").textContent = formatMoney(refPrice);
    const diff = val - refPrice;
    const diffEl = document.getElementById("deliveryDiffPrice");
    diffEl.textContent = `${diff >= 0 ? "+" : ""}${formatMoney(diff)}`;
    diffEl.style.color = diff > 0 ? "#9a3412" : diff < 0 ? "#b91c1c" : "#15803d";
  }

  function updateGasSummary() {
    const gas = getSelectedGas();
    if (!gas) return;
    const qty = Math.max(1, Number(ui.gasQty) || 1);
    const unitPrice = Math.max(0, Number(ui.gasUnitPrice) || 0);
    const total = qty * unitPrice;

    document.getElementById("sumGasDate").textContent = formatThaiDate(getSelectedDate(), true);
    document.getElementById("sumGasMode").textContent =
      ui.saleMode === "delivery" ? "🚚 ส่งถึงบ้าน" : "🏪 ขายหน้าร้าน";
    document.getElementById("sumGasItem").textContent = gas.name;
    document.getElementById("sumGasTankMode").textContent =
      ui.tankMode === "new"
        ? "ซื้อถังใหม่พร้อมแก๊ส"
        : ui.tankMode === "owe_tank"
          ? "⏳ ค้างถัง (ยังไม่คืนถังเปล่า)"
          : "สลับถังเปล่า";
    document.getElementById("sumGasQty").textContent = `${qty} ถัง`;
    document.getElementById("sumGasUnitPrice").textContent = `${formatMoney(unitPrice)} บาท`;
    document.getElementById("sumGasTotal").textContent = `฿${formatMoney(total)}`;

    const delRow = document.getElementById("sumGasDeliveryRow");
    if (ui.saleMode === "delivery") {
      delRow.style.display = "flex";
      const name = document.getElementById("delCustomerName").value.trim() || "ยังไม่ระบุชื่อ";
      const km = parseFloat(document.getElementById("delDistanceKm").value) || 0;
      document.getElementById("sumGasCustomer").textContent =
        km > 0 ? `${name} (${km.toFixed(1)} กม.)` : name;
    } else {
      delRow.style.display = "none";
    }
  }

  function confirmGasSale() {
    const gas = getSelectedGas();
    const qty = Math.max(1, Number(ui.gasQty) || 1);
    const unitPrice = Math.max(0, Number(ui.gasUnitPrice) || 0);

    if (!gas) return;
    if (gas.stock < qty) {
      showToast(`สต๊อกไม่พอ! ${gas.shortName} เหลือเพียง ${gas.stock} ถัง`, "error");
      return;
    }

    const isDelivery = ui.saleMode === "delivery";
    const isOweTank = ui.tankMode === "owe_tank";
    const isOweMoney = ui.gasPayMethod === "ค้างจ่าย";

    const walkinPendName = document.getElementById("gasPendingName").value.trim();
    const walkinPendPhone = document.getElementById("gasPendingPhone").value.trim();

    if ((isOweTank || isOweMoney)) {
      const checkName = isDelivery
        ? document.getElementById("delCustomerName").value.trim()
        : walkinPendName;
      if (!checkName) {
        showToast("กรุณากรอกชื่อลูกค้าที่ค้างถัง / ค้างจ่าย ก่อนบันทึก", "error");
        const focusEl = document.getElementById(isDelivery ? "delCustomerName" : "gasPendingName");
        if (focusEl) focusEl.focus();
        return;
      }
    }

    const customerName = isDelivery
      ? document.getElementById("delCustomerName").value.trim() || "ลูกค้าส่งบ้าน"
      : walkinPendName || "ลูกค้าหน้าร้าน";
    const customerPhone = isDelivery
      ? document.getElementById("delCustomerPhone").value.trim()
      : walkinPendPhone;
    const deliveryAddress = isDelivery ? document.getElementById("delAddress").value.trim() : "";
    const rawMap = isDelivery ? document.getElementById("delMapUrl").value.trim() : "";
    const km = isDelivery ? parseFloat(document.getElementById("delDistanceKm").value) || null : null;
    const note = document.getElementById("gasNoteInput").value.trim();

    let mapUrl = rawMap;
    if (isDelivery && !mapUrl && ui.deliveryLat != null && ui.deliveryLng != null) {
      mapUrl = `https://www.google.com/maps?q=${ui.deliveryLat},${ui.deliveryLng}`;
    } else if (isDelivery && mapUrl && !/^https?:\/\//i.test(mapUrl)) {
      mapUrl = `https://www.google.com/maps?q=${encodeURIComponent(mapUrl)}`;
    }

    // Save regular customer if checked
    if (isDelivery && document.getElementById("saveCustomerCheck").checked && customerName !== "ลูกค้าส่งบ้าน") {
      const existing = state.savedCustomers.find((c) => c.name === customerName);
      if (existing) {
        existing.phone = customerPhone;
        existing.address = deliveryAddress;
        existing.lat = ui.deliveryLat;
        existing.lng = ui.deliveryLng;
        existing.lastPrice = unitPrice;
      } else {
        state.savedCustomers.push({
          id: `cust-${Date.now()}`,
          name: customerName,
          phone: customerPhone,
          address: deliveryAddress,
          lat: ui.deliveryLat,
          lng: ui.deliveryLng,
          lastPrice: unitPrice,
          note,
        });
      }
    }

    // Deduct stock
    gas.stock -= qty;
    if (ui.tankMode === "swap") {
      gas.emptyStock = (gas.emptyStock || 0) + qty;
    }

    const billId = nextBillId();
    const saleDate = getSelectedDate();
    const totalAmount = qty * unitPrice;

    const saleRecord = {
      id: billId,
      date: saleDate,
      time: nowTimeHM(),
      type: "gas",
      saleMode: ui.saleMode,
      tankMode: ui.tankMode,
      items: [
        {
          productId: gas.id,
          name: `${gas.name}${ui.tankMode === "new" ? " [ถังใหม่]" : ""}`,
          qty,
          unitPrice,
          total: totalAmount,
        },
      ],
      totalAmount,
      paymentMethod: ui.gasPayMethod,
      customerName,
      customerPhone,
      deliveryAddress,
      mapUrl,
      lat: isDelivery ? ui.deliveryLat : null,
      lng: isDelivery ? ui.deliveryLng : null,
      distanceKm: km,
      note,
    };

    state.sales.unshift(saleRecord);

    // Record pending tank and/or unpaid amount automatically
    if (isOweTank || isOweMoney) {
      if (!Array.isArray(state.pendingDebts)) state.pendingDebts = [];
      state.pendingDebts.unshift({
        id: nextPendingId(),
        date: saleDate,
        customerName,
        customerPhone,
        oweTank: isOweTank,
        oweTankProductId: isOweTank ? gas.id : "",
        oweTankName: isOweTank ? gas.name : "",
        oweTankQty: isOweTank ? qty : 0,
        oweMoney: isOweMoney,
        oweAmount: isOweMoney ? totalAmount : 0,
        refBill: billId,
        note: note || (isDelivery ? "ส่งถึงบ้าน" : "ขายหน้าร้าน"),
        status: "pending",
        clearedDate: "",
        clearedMethod: "",
        clearedNote: "",
      });
    }

    state.stockLogs.unshift({
      id: nextStockLogId(),
      date: saleDate,
      action: "out",
      category: "gas",
      productId: gas.id,
      productName: gas.name,
      qty,
      balanceAfter: gas.stock,
      note: `ตัดขาย${isDelivery ? "ส่งถึงบ้าน" : "หน้าร้าน"} บิล ${billId}${isOweTank ? " [ค้างถัง]" : ""}${isOweMoney ? " [ค้างจ่าย]" : ""}${customerName !== "ลูกค้าหน้าร้าน" ? ` (${customerName})` : ""}`,
      refBill: billId,
    });

    saveState();
    syncHeaderAndDates();

    // Reset quick fields
    ui.gasQty = 1;
    ui.tankMode = "swap";
    ui.gasPayMethod = "เงินสด";
    document.querySelectorAll("[data-gas-pay]").forEach((b) => {
      b.classList.toggle("active", b.dataset.gasPay === "เงินสด");
    });
    document.getElementById("gasNoteInput").value = "";
    document.getElementById("gasPendingName").value = "";
    document.getElementById("gasPendingPhone").value = "";
    document.getElementById("saveCustomerCheck").checked = false;
    if (ui.saleMode === "walkin") {
      ui.gasUnitPrice = getStandardGasPrice(gas);
    }
    renderGasPage();
    showReceipt(saleRecord);
    showToast(
      `บันทึกบิล ${billId}${isOweTank || isOweMoney ? " (เพิ่มแจ้งเตือนค้างถัง/ค้างจ่ายแล้ว)" : " และตัดสต๊อกเรียบร้อยแล้ว"}`,
      "success"
    );
  }

  // ---------- PAGE 2: STOVES & PARTS POS ----------
  function renderPartsPage() {
    const catSelect = document.getElementById("partCategoryFilter");
    const currentCat = catSelect.value || "all";
    const cats = [...new Set(state.partProducts.map((p) => p.category))];
    catSelect.innerHTML =
      `<option value="all">ทั้งหมด</option>` +
      cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    catSelect.value = cats.includes(currentCat) ? currentCat : "all";

    const query = (document.getElementById("partSearchInput").value || "").trim().toLowerCase();
    const filtered = state.partProducts.filter((p) => {
      const okCat = catSelect.value === "all" || p.category === catSelect.value;
      const okQ =
        !query ||
        p.name.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query);
      return okCat && okQ;
    });

    const grid = document.getElementById("partsGrid");
    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">ไม่พบสินค้าที่ค้นหา</div>`;
    } else {
      grid.innerHTML = filtered
        .map((p) => {
          const low = p.stock <= p.lowThreshold;
          const out = p.stock <= 0;
          return `
            <div class="part-card">
              <div>
                <span class="part-cat">${escapeHtml(p.category)}</span>
                <div class="part-name">${escapeHtml(p.name)}</div>
              </div>
              <div>
                <div class="part-meta" style="margin-bottom:10px;">
                  <span class="part-price">฿${formatMoney(p.price)}</span>
                  <span class="part-stock ${low ? "low" : ""}">
                    ${out ? "สินค้าหมด" : `${low ? "⚠ " : ""}เหลือ ${p.stock} ${escapeHtml(p.unit)}`}
                  </span>
                </div>
                <button type="button" class="big-btn btn-primary" style="min-height:50px; font-size:1rem;" data-add-part="${escapeHtml(p.id)}" ${out ? "disabled" : ""}>
                  + เพิ่มลงตะกร้า
                </button>
              </div>
            </div>
          `;
        })
        .join("");

      grid.querySelectorAll("[data-add-part]").forEach((btn) => {
        btn.addEventListener("click", () => addPartToCart(btn.dataset.addPart));
      });
    }

    renderPartCart();
  }

  function addPartToCart(productId) {
    const product = state.partProducts.find((p) => p.id === productId);
    if (!product) return;
    const item = ui.partCart.find((c) => c.productId === productId);
    if (item) {
      if (item.qty + 1 > product.stock) {
        showToast(`สต๊อก ${product.name} มีเพียง ${product.stock} ${product.unit}`, "error");
        return;
      }
      item.qty += 1;
    } else {
      if (product.stock <= 0) {
        showToast("สินค้าหมดสต๊อก", "error");
        return;
      }
      ui.partCart.push({
        productId: product.id,
        name: product.name,
        unit: product.unit,
        qty: 1,
        unitPrice: product.price,
      });
    }
    renderPartCart();
  }

  function renderPartCart() {
    const list = document.getElementById("partCartList");
    if (!ui.partCart.length) {
      list.innerHTML = `<div class="empty-state">ยังไม่มีสินค้าในตะกร้า<br/>กดปุ่ม "+ เพิ่มลงตะกร้า" ทางซ้าย</div>`;
      document.getElementById("sumPartTotal").textContent = "฿0";
      return;
    }

    let grandTotal = 0;
    list.innerHTML = ui.partCart
      .map((item, idx) => {
        const lineTotal = item.qty * item.unitPrice;
        grandTotal += lineTotal;
        return `
          <div class="cart-item">
            <div class="cart-item-top">
              <span>${escapeHtml(item.name)}</span>
              <button type="button" class="btn-danger-sm" style="min-height:34px; padding:2px 8px;" data-rem-cart="${idx}">ลบ</button>
            </div>
            <div class="cart-item-bottom">
              <div class="mini-qty">
                <button type="button" data-cart-minus="${idx}">−</button>
                <span>${item.qty}</span>
                <button type="button" data-cart-plus="${idx}">+</button>
              </div>
              <label style="font-size:0.86rem; display:flex; align-items:center; gap:6px;">
                ราคา/ชิ้น
                <input type="number" min="0" value="${item.unitPrice}" data-cart-price="${idx}" style="width:90px; min-height:40px; border:2px solid var(--border-strong); border-radius:8px; padding:4px 8px; font-weight:700; text-align:right;" />
              </label>
              <strong style="color:var(--primary);">฿${formatMoney(lineTotal)}</strong>
            </div>
          </div>
        `;
      })
      .join("");

    document.getElementById("sumPartTotal").textContent = `฿${formatMoney(grandTotal)}`;

    list.querySelectorAll("[data-rem-cart]").forEach((b) => {
      b.addEventListener("click", () => {
        ui.partCart.splice(Number(b.dataset.remCart), 1);
        renderPartCart();
      });
    });
    list.querySelectorAll("[data-cart-minus]").forEach((b) => {
      b.addEventListener("click", () => {
        const it = ui.partCart[Number(b.dataset.cartMinus)];
        if (it.qty > 1) it.qty -= 1;
        else ui.partCart.splice(Number(b.dataset.cartMinus), 1);
        renderPartCart();
      });
    });
    list.querySelectorAll("[data-cart-plus]").forEach((b) => {
      b.addEventListener("click", () => {
        const it = ui.partCart[Number(b.dataset.cartPlus)];
        const prod = state.partProducts.find((p) => p.id === it.productId);
        if (prod && it.qty + 1 > prod.stock) {
          showToast(`เหลือในคลังเพียง ${prod.stock} ${prod.unit}`, "error");
          return;
        }
        it.qty += 1;
        renderPartCart();
      });
    });
    list.querySelectorAll("[data-cart-price]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const it = ui.partCart[Number(inp.dataset.cartPrice)];
        it.unitPrice = Math.max(0, Number(inp.value) || 0);
        const total = ui.partCart.reduce((s, x) => s + x.qty * x.unitPrice, 0);
        document.getElementById("sumPartTotal").textContent = `฿${formatMoney(total)}`;
      });
    });
  }

  function confirmPartSale() {
    if (!ui.partCart.length) {
      showToast("กรุณาเลือกสินค้าอย่างน้อย 1 รายการ", "error");
      return;
    }

    // Validate stock
    for (const item of ui.partCart) {
      const prod = state.partProducts.find((p) => p.id === item.productId);
      if (!prod || prod.stock < item.qty) {
        showToast(`สต๊อก ${item.name} ไม่เพียงพอ`, "error");
        return;
      }
    }

    const billId = nextBillId();
    const saleDate = getSelectedDate();
    const customerName = document.getElementById("partCustomerName").value.trim() || "ลูกค้าหน้าร้าน";
    const note = document.getElementById("partNoteInput").value.trim();

    const saleItems = ui.partCart.map((it) => ({
      productId: it.productId,
      name: it.name,
      qty: it.qty,
      unitPrice: it.unitPrice,
      total: it.qty * it.unitPrice,
    }));
    const totalAmount = saleItems.reduce((s, x) => s + x.total, 0);

    // Deduct stock + log
    saleItems.forEach((it) => {
      const prod = state.partProducts.find((p) => p.id === it.productId);
      prod.stock -= it.qty;
      state.stockLogs.unshift({
        id: nextStockLogId(),
        date: saleDate,
        action: "out",
        category: "part",
        productId: prod.id,
        productName: prod.name,
        qty: it.qty,
        balanceAfter: prod.stock,
        note: `ตัดขายเตา/อะไหล่ บิล ${billId}`,
        refBill: billId,
      });
    });

    const saleRecord = {
      id: billId,
      date: saleDate,
      time: nowTimeHM(),
      type: "part",
      saleMode: "walkin",
      items: saleItems,
      totalAmount,
      paymentMethod: ui.partPayMethod,
      customerName,
      note,
    };

    state.sales.unshift(saleRecord);
    ui.partCart = [];
    document.getElementById("partCustomerName").value = "";
    document.getElementById("partNoteInput").value = "";

    saveState();
    syncHeaderAndDates();
    renderPartsPage();
    showReceipt(saleRecord);
    showToast(`บันทึกการขายบิล ${billId} เรียบร้อยแล้ว`, "success");
  }

  // ---------- PAGE 3: STOCK RECEIVING & PRODUCT DB ----------
  function switchStockSubTab(subtab) {
    ui.stockSubTab = subtab;
    document.getElementById("subtabReceiveBtn").classList.toggle("active", subtab === "receive");
    document.getElementById("subtabManageBtn").classList.toggle("active", subtab === "manage");
    document.getElementById("stock-subview-receive").style.display = subtab === "receive" ? "block" : "none";
    document.getElementById("stock-subview-manage").style.display = subtab === "manage" ? "block" : "none";
    if (subtab === "manage") renderManageProductTables();
  }

  function renderStockPage() {
    // Default stock date to global sale date
    const stkDate = document.getElementById("stkDate");
    if (!stkDate.value) stkDate.value = getSelectedDate();

    switchStockSubTab(ui.stockSubTab);

    // Gas stock cards (show brand + color + quick edit)
    document.getElementById("stockGasCards").innerHTML = state.gasProducts
      .map((g) => {
        const low = g.stock <= g.lowThreshold;
        return `
          <div class="stock-item-card ${low ? "low" : ""}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <span class="brand-tag" style="background:${escapeHtml(g.color || "#0e4d64")}; margin-bottom:0;">${escapeHtml(g.brand || "ทั่วไป")}</span>
              ${low ? `<span class="badge badge-out">ใกล้หมด!</span>` : `<span class="badge badge-in">ปกติ</span>`}
            </div>
            <div style="font-size:1.12rem; font-weight:700; margin-top:6px;">
              ถัง ${escapeHtml(g.shortName)}
              <span style="font-size:0.9rem; color:var(--accent-hover); font-weight:700;">• ฿${formatMoney(g.walkinPrice)}</span>
            </div>
            <div class="stock-big-num" style="margin-top:6px;">${g.stock} <span style="font-size:0.95rem; font-weight:600;">ถังเต็ม</span></div>
            <div style="margin-top:4px; font-size:0.88rem; color:var(--text-muted); font-weight:700;">
              ถังเปล่าในร้าน: ${g.emptyStock || 0} ใบ
            </div>
            <div class="stock-card-actions">
              <button type="button" class="btn-edit-sm" data-edit-gas="${escapeHtml(g.id)}">✏️ แก้ไขราคา/สต๊อก</button>
            </div>
          </div>
        `;
      })
      .join("");

    document.querySelectorAll("#stockGasCards [data-edit-gas]").forEach((btn) => {
      btn.addEventListener("click", () => openGasProductModal(btn.dataset.editGas));
    });

    populateStockProductDropdown();

    // Parts stock table
    document.getElementById("stockPartsTableBody").innerHTML = state.partProducts
      .map((p) => {
        const low = p.stock <= p.lowThreshold;
        return `
          <tr>
            <td><span class="badge badge-part">${escapeHtml(p.category)}</span></td>
            <td><strong>${escapeHtml(p.name)}</strong></td>
            <td class="text-right">฿${formatMoney(p.price)}</td>
            <td class="text-right"><strong>${p.stock}</strong> ${escapeHtml(p.unit)}</td>
            <td class="text-center">
              ${low ? `<span class="badge badge-out">ใกล้หมด</span>` : `<span class="badge badge-in">พร้อมขาย</span>`}
            </td>
            <td class="text-center">
              <button type="button" class="btn-edit-sm" data-edit-part="${escapeHtml(p.id)}">✏️ แก้ไข</button>
            </td>
          </tr>
        `;
      })
      .join("");

    document.querySelectorAll("#stockPartsTableBody [data-edit-part]").forEach((btn) => {
      btn.addEventListener("click", () => openPartProductModal(btn.dataset.editPart));
    });

    renderManageProductTables();
    renderStockLogs();
  }

  function renderManageProductTables() {
    // Gas database table
    const gasBody = document.getElementById("manageGasTableBody");
    const sortedGas = [...state.gasProducts].sort((a, b) => Number(a.weight) - Number(b.weight));
    if (!sortedGas.length) {
      gasBody.innerHTML = `<tr><td colspan="8" class="text-center">ยังไม่มีรายการถังแก๊ส</td></tr>`;
    } else {
      gasBody.innerHTML = sortedGas
        .map(
          (g) => `
          <tr>
            <td><strong>${escapeHtml(g.shortName)}</strong></td>
            <td>
              <span class="brand-tag" style="background:${escapeHtml(g.color || "#0e4d64")}; margin-bottom:0;">
                ${escapeHtml(g.brand || "ทั่วไป")}
              </span>
            </td>
            <td>${escapeHtml(g.name)}</td>
            <td class="text-right" style="color:var(--accent-hover); font-weight:700;">฿${formatMoney(g.walkinPrice)}</td>
            <td class="text-right">฿${formatMoney(g.newCylinderAddon)}</td>
            <td class="text-right"><strong>${g.stock}</strong> / ${g.emptyStock || 0}</td>
            <td class="text-center">${g.lowThreshold}</td>
            <td class="text-center">
              <div class="action-btn-group">
                <button type="button" class="btn-edit-sm" data-mgr-edit-gas="${escapeHtml(g.id)}">✏️ แก้ไข</button>
                <button type="button" class="btn-danger-sm" data-mgr-del-gas="${escapeHtml(g.id)}">🗑️ ลบ</button>
              </div>
            </td>
          </tr>
        `
        )
        .join("");

      gasBody.querySelectorAll("[data-mgr-edit-gas]").forEach((b) => {
        b.addEventListener("click", () => openGasProductModal(b.dataset.mgrEditGas));
      });
      gasBody.querySelectorAll("[data-mgr-del-gas]").forEach((b) => {
        b.addEventListener("click", () => requestDeleteGasProduct(b.dataset.mgrDelGas));
      });
    }

    // Parts database table
    const partsBody = document.getElementById("managePartsTableBody");
    if (!state.partProducts.length) {
      partsBody.innerHTML = `<tr><td colspan="7" class="text-center">ยังไม่มีรายการเตาหรืออะไหล่</td></tr>`;
    } else {
      partsBody.innerHTML = state.partProducts
        .map(
          (p) => `
          <tr>
            <td><span class="badge badge-part">${escapeHtml(p.category)}</span></td>
            <td><strong>${escapeHtml(p.name)}</strong></td>
            <td class="text-center">${escapeHtml(p.unit)}</td>
            <td class="text-right" style="color:var(--accent-hover); font-weight:700;">฿${formatMoney(p.price)}</td>
            <td class="text-right"><strong>${p.stock}</strong></td>
            <td class="text-center">${p.lowThreshold}</td>
            <td class="text-center">
              <div class="action-btn-group">
                <button type="button" class="btn-edit-sm" data-mgr-edit-part="${escapeHtml(p.id)}">✏️ แก้ไข</button>
                <button type="button" class="btn-danger-sm" data-mgr-del-part="${escapeHtml(p.id)}">🗑️ ลบ</button>
              </div>
            </td>
          </tr>
        `
        )
        .join("");

      partsBody.querySelectorAll("[data-mgr-edit-part]").forEach((b) => {
        b.addEventListener("click", () => openPartProductModal(b.dataset.mgrEditPart));
      });
      partsBody.querySelectorAll("[data-mgr-del-part]").forEach((b) => {
        b.addEventListener("click", () => requestDeletePartProduct(b.dataset.mgrDelPart));
      });
    }
  }

  function setGasModalColor(hex) {
    document.getElementById("editGasColor").value = hex;
    document.querySelectorAll("#gasColorSwatches .color-swatch").forEach((sw) => {
      sw.classList.toggle("active", sw.dataset.color.toLowerCase() === String(hex).toLowerCase());
    });
  }

  function openGasProductModal(gasId = null) {
    const isEdit = Boolean(gasId);
    const gas = isEdit ? state.gasProducts.find((g) => g.id === gasId) : null;
    document.getElementById("gasModalTitle").textContent = isEdit
      ? `✏️ แก้ไขถังแก๊ส: ${gas ? gas.name : ""}`
      : "🛢️ เพิ่มถังแก๊ส / ยี่ห้อใหม่";

    document.getElementById("editGasId").value = gas ? gas.id : "";
    document.getElementById("editGasWeight").value = gas ? gas.weight : 15;
    document.getElementById("editGasBrand").value = gas ? gas.brand || "" : "";
    document.getElementById("editGasName").value = gas ? gas.name || "" : "";
    document.getElementById("editGasWalkinPrice").value = gas ? gas.walkinPrice : "";
    document.getElementById("editGasAddon").value = gas ? gas.newCylinderAddon : 1800;
    document.getElementById("editGasStock").value = gas ? gas.stock : 0;
    document.getElementById("editGasEmpty").value = gas ? gas.emptyStock || 0 : 0;
    document.getElementById("editGasLow").value = gas ? gas.lowThreshold : 4;
    setGasModalColor(gas ? gas.color || "#0284c7" : "#0284c7");

    document.getElementById("gasProductModal").classList.add("open");
  }

  function closeGasProductModal() {
    document.getElementById("gasProductModal").classList.remove("open");
  }

  function requestDeleteGasProduct(gasId) {
    const gas = state.gasProducts.find((g) => g.id === gasId);
    if (!gas) return;
    if (state.gasProducts.length <= 1) {
      showToast("ต้องเหลือรายการถังแก๊สอย่างน้อย 1 รายการในระบบ", "error");
      return;
    }
    openConfirm(
      "ยืนยันการลบรายการถังแก๊ส",
      `ต้องการลบ "${gas.name}" ออกจากฐานข้อมูลสินค้าใช่ไหม? (บิลขายย้อนหลังและประวัติเก่ายังคงอยู่ครบถ้วน)`,
      () => {
        state.gasProducts = state.gasProducts.filter((g) => g.id !== gasId);
        if (ui.selectedGasId === gasId) {
          ui.selectedGasId = state.gasProducts[0].id;
          ui.gasUnitPrice = getStandardGasPrice(getSelectedGas());
        }
        saveState();
        syncHeaderAndDates();
        renderGasPage();
        renderStockPage();
        showToast(`ลบ "${gas.name}" เรียบร้อยแล้ว`, "success");
      }
    );
  }

  function openPartProductModal(partId = null) {
    const isEdit = Boolean(partId);
    const part = isEdit ? state.partProducts.find((p) => p.id === partId) : null;
    document.getElementById("partModalTitle").textContent = isEdit
      ? `✏️ แก้ไขสินค้า: ${part ? part.name : ""}`
      : "🔧 เพิ่มเตาแก๊ส / อะไหล่ใหม่";

    document.getElementById("editPartId").value = part ? part.id : "";
    document.getElementById("editPartName").value = part ? part.name : "";
    document.getElementById("editPartCat").value = part ? part.category : "เตาแก๊ส";
    document.getElementById("editPartUnit").value = part ? part.unit : "ชิ้น";
    document.getElementById("editPartPrice").value = part ? part.price : "";
    document.getElementById("editPartStock").value = part ? part.stock : 0;
    document.getElementById("editPartLow").value = part ? part.lowThreshold : 2;

    document.getElementById("partProductModal").classList.add("open");
  }

  function closePartProductModal() {
    document.getElementById("partProductModal").classList.remove("open");
  }

  function requestDeletePartProduct(partId) {
    const part = state.partProducts.find((p) => p.id === partId);
    if (!part) return;
    openConfirm(
      "ยืนยันการลบสินค้า",
      `ต้องการลบ "${part.name}" ออกจากฐานข้อมูลสินค้าใช่ไหม? (บิลขายย้อนหลังยังคงอยู่ครบถ้วน)`,
      () => {
        state.partProducts = state.partProducts.filter((p) => p.id !== partId);
        ui.partCart = ui.partCart.filter((c) => c.productId !== partId);
        saveState();
        syncHeaderAndDates();
        renderPartsPage();
        renderStockPage();
        showToast(`ลบ "${part.name}" เรียบร้อยแล้ว`, "success");
      }
    );
  }

  function populateStockProductDropdown() {
    const cat = document.getElementById("stkCategory").value;
    const sel = document.getElementById("stkProduct");
    const emptyGroup = document.getElementById("stkEmptyReturnGroup");
    if (cat === "gas") {
      emptyGroup.style.display = "flex";
      sel.innerHTML = state.gasProducts
        .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} — ฿${formatMoney(g.walkinPrice)} (เหลือ ${g.stock} ถัง)</option>`)
        .join("");
    } else {
      emptyGroup.style.display = "none";
      sel.innerHTML = state.partProducts
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} — ฿${formatMoney(p.price)} (เหลือ ${p.stock} ${escapeHtml(p.unit)})</option>`)
        .join("");
    }
  }

  function renderStockLogs() {
    const filter = document.getElementById("stockLogFilter").value;
    const rows = state.stockLogs.filter((l) => filter === "all" || l.action === filter);
    const body = document.getElementById("stockLogTableBody");
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="6" class="text-center">ยังไม่มีรายการประวัติ</td></tr>`;
      return;
    }
    body.innerHTML = rows
      .map(
        (l) => `
        <tr>
          <td style="white-space:nowrap;">${formatThaiDate(l.date)}</td>
          <td>
            ${l.action === "in"
              ? `<span class="badge badge-in">+ รับเข้า</span>`
              : `<span class="badge badge-out">− ขายออก</span>`}
          </td>
          <td><strong>${escapeHtml(l.productName)}</strong></td>
          <td class="text-right" style="font-weight:700; color:${l.action === "in" ? "var(--success)" : "var(--danger)"};">
            ${l.action === "in" ? "+" : "−"}${l.qty}
          </td>
          <td class="text-right"><strong>${l.balanceAfter}</strong></td>
          <td>${escapeHtml(l.note || "-")}${l.costPerUnit ? ` <span class="badge badge-warn">ทุน ฿${formatMoney(l.costPerUnit)}/หน่วย</span>` : ""}</td>
        </tr>
      `
      )
      .join("");
  }

  // ---------- PAGE 4: REPORTS (Daily / Monthly / Yearly) ----------
  function initReportPickers() {
    const today = todayISO();
    document.getElementById("repDayPicker").value = today;
    document.getElementById("repMonthPicker").value = today.slice(0, 7);

    const yearSelect = document.getElementById("repYearPicker");
    const curYear = new Date().getFullYear();
    const years = new Set([curYear, curYear - 1]);
    state.sales.forEach((s) => {
      if (s.date) years.add(Number(s.date.slice(0, 4)));
    });
    const sorted = [...years].filter((y) => !isNaN(y)).sort((a, b) => b - a);
    yearSelect.innerHTML = sorted
      .map((y) => `<option value="${y}">ปี พ.ศ. ${y + 543}</option>`)
      .join("");
    yearSelect.value = String(curYear);
  }

  function getFilteredSalesForReport() {
    if (ui.reportPeriod === "day") {
      const day = document.getElementById("repDayPicker").value || todayISO();
      return {
        sales: state.sales.filter((s) => s.date === day),
        heading: `สรุปยอดขายรายวัน — ${formatThaiDate(day, true)}`,
        key: day,
      };
    }
    if (ui.reportPeriod === "month") {
      const ym = document.getElementById("repMonthPicker").value || todayISO().slice(0, 7);
      return {
        sales: state.sales.filter((s) => s.date && s.date.startsWith(ym)),
        heading: `สรุปยอดขายรายเดือน — ${formatThaiMonth(ym)}`,
        key: ym,
      };
    }
    const yr = document.getElementById("repYearPicker").value || String(new Date().getFullYear());
    return {
      sales: state.sales.filter((s) => s.date && s.date.startsWith(yr)),
      heading: `สรุปยอดขายรายปี — พ.ศ. ${Number(yr) + 543}`,
      key: yr,
    };
  }

  function renderReportPage() {
    document.querySelectorAll(".period-tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.period === ui.reportPeriod);
    });
    document.getElementById("repDayPicker").style.display = ui.reportPeriod === "day" ? "block" : "none";
    document.getElementById("repMonthPicker").style.display = ui.reportPeriod === "month" ? "block" : "none";
    document.getElementById("repYearPicker").style.display = ui.reportPeriod === "year" ? "block" : "none";

    const { sales, heading, key } = getFilteredSalesForReport();
    document.getElementById("reportHeading").textContent = heading;
    document.getElementById("reportBillCount").textContent = `${sales.length} บิล`;

    let totalRev = 0;
    let gasRev = 0;
    let gasWalkinRev = 0;
    let gasDelivRev = 0;
    let gasTanks = 0;
    let partRev = 0;
    let partQty = 0;
    let cashRev = 0;
    let transferRev = 0;
    let pendingMoneyRev = 0;

    sales.forEach((s) => {
      totalRev += s.totalAmount;
      if (s.paymentMethod === "เงินสด") cashRev += s.totalAmount;
      else if (s.paymentMethod === "ค้างจ่าย") pendingMoneyRev += s.totalAmount;
      else transferRev += s.totalAmount;

      if (s.type === "gas") {
        gasRev += s.totalAmount;
        if (s.saleMode === "delivery") gasDelivRev += s.totalAmount;
        else gasWalkinRev += s.totalAmount;
        s.items.forEach((it) => { gasTanks += it.qty; });
      } else {
        partRev += s.totalAmount;
        s.items.forEach((it) => { partQty += it.qty; });
      }
    });

    document.getElementById("reportKpis").innerHTML = `
      <div class="kpi-card info">
        <div class="kpi-label">ยอดขายรวมทั้งหมด</div>
        <div class="kpi-value">฿${formatMoney(totalRev)}</div>
        <div class="kpi-sub">รวม ${sales.length} บิล</div>
      </div>
      <div class="kpi-card accent">
        <div class="kpi-label">ยอดขายแก๊ส (${gasTanks} ถัง)</div>
        <div class="kpi-value">฿${formatMoney(gasRev)}</div>
        <div class="kpi-sub">หน้าร้าน ฿${formatMoney(gasWalkinRev)} • ส่งบ้าน ฿${formatMoney(gasDelivRev)}</div>
      </div>
      <div class="kpi-card primary">
        <div class="kpi-label">เตาและอะไหล่ (${partQty} ชิ้น)</div>
        <div class="kpi-value">฿${formatMoney(partRev)}</div>
        <div class="kpi-sub">${totalRev ? Math.round((partRev / totalRev) * 100) : 0}% ของยอดรวม</div>
      </div>
      <div class="kpi-card success">
        <div class="kpi-label">รับเงินแยกประเภท</div>
        <div class="kpi-value" style="font-size:1.25rem;">เงินสด ฿${formatMoney(cashRev)}</div>
        <div class="kpi-sub" style="font-size:0.9rem; font-weight:700; color:var(--info);">โอนเงิน ฿${formatMoney(transferRev)}</div>
        ${pendingMoneyRev > 0 ? `<div class="kpi-sub" style="font-size:0.9rem; font-weight:700; color:var(--danger);">ค้างจ่าย ฿${formatMoney(pendingMoneyRev)}</div>` : ""}
      </div>
    `;

    // Build chart buckets
    let buckets = [];
    if (ui.reportPeriod === "day") {
      document.getElementById("chartTitle").textContent = "กราฟเปรียบเทียบ 7 วันล่าสุด";
      const endDate = new Date(`${key}T00:00:00`);
      for (let i = 6; i >= 0; i--) {
        const d = new Date(endDate);
        d.setDate(d.getDate() - i);
        const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
        const daySales = state.sales.filter((s) => s.date === iso);
        buckets.push({
          label: `${d.getDate()}/${d.getMonth() + 1}`,
          gas: daySales.filter((s) => s.type === "gas").reduce((a, b) => a + b.totalAmount, 0),
          part: daySales.filter((s) => s.type === "part").reduce((a, b) => a + b.totalAmount, 0),
        });
      }
    } else if (ui.reportPeriod === "month") {
      document.getElementById("chartTitle").textContent = "กราฟยอดขายรายสัปดาห์ในเดือนนี้";
      const weeks = [
        { label: "วันที่ 1-7", min: 1, max: 7 },
        { label: "วันที่ 8-14", min: 8, max: 14 },
        { label: "วันที่ 15-21", min: 15, max: 21 },
        { label: "วันที่ 22-31", min: 22, max: 31 },
      ];
      buckets = weeks.map((w) => {
        const ws = sales.filter((s) => {
          const dayNum = Number((s.date || "").slice(8, 10));
          return dayNum >= w.min && dayNum <= w.max;
        });
        return {
          label: w.label,
          gas: ws.filter((s) => s.type === "gas").reduce((a, b) => a + b.totalAmount, 0),
          part: ws.filter((s) => s.type === "part").reduce((a, b) => a + b.totalAmount, 0),
        };
      });
    } else {
      document.getElementById("chartTitle").textContent = `กราฟยอดขายรายเดือน ปี พ.ศ. ${Number(key) + 543}`;
      buckets = THAI_MONTHS_SHORT.map((mName, idx) => {
        const mm = pad2(idx + 1);
        const ms = sales.filter((s) => s.date && s.date.slice(5, 7) === mm);
        return {
          label: mName,
          gas: ms.filter((s) => s.type === "gas").reduce((a, b) => a + b.totalAmount, 0),
          part: ms.filter((s) => s.type === "part").reduce((a, b) => a + b.totalAmount, 0),
        };
      });
    }

    const maxVal = Math.max(100, ...buckets.map((b) => b.gas + b.part));
    document.getElementById("reportBarChart").innerHTML = buckets
      .map((b) => {
        const sum = b.gas + b.part;
        const gasH = Math.round((b.gas / maxVal) * 165);
        const partH = Math.round((b.part / maxVal) * 165);
        return `
          <div class="bar-col">
            <div class="bar-val">${sum > 0 ? formatMoney(sum) : "-"}</div>
            <div class="bar-fill-stack" style="height:${Math.max(4, gasH + partH)}px;">
              <div class="bar-seg-gas" style="height:${gasH}px;" title="แก๊ส: ฿${formatMoney(b.gas)}"></div>
              <div class="bar-seg-part" style="height:${partH}px;" title="เตา/อะไหล่: ฿${formatMoney(b.part)}"></div>
            </div>
            <div class="bar-label">${b.label}</div>
          </div>
        `;
      })
      .join("");

    // Breakdown bars
    const safeDen = totalRev || 1;
    const rows = [
      { label: "แก๊ส — หน้าร้าน", val: gasWalkinRev, color: "#f59e0b" },
      { label: "แก๊ส — ส่งถึงบ้าน", val: gasDelivRev, color: "#d9531e" },
      { label: "เตาแก๊สและอะไหล่", val: partRev, color: "#0e4d64" },
      { label: "ชำระด้วยเงินสด", val: cashRev, color: "#15803d" },
      { label: "ชำระด้วยโอนเงิน", val: transferRev, color: "#1d4ed8" },
      { label: "ค้างจ่าย (ยังไม่รับเงิน)", val: pendingMoneyRev, color: "#dc2626" },
    ];
    document.getElementById("reportBreakdown").innerHTML = rows
      .map((r) => {
        const pct = totalRev ? Math.round((r.val / safeDen) * 100) : 0;
        return `
          <div>
            <div class="breakdown-item-head">
              <span>${r.label}</span>
              <span>฿${formatMoney(r.val)} (${pct}%)</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%; background:${r.color};"></div>
            </div>
          </div>
        `;
      })
      .join("");

    // Sales table
    const tbody = document.getElementById("reportSalesTableBody");
    if (!sales.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center">ยังไม่มีบิลขายในช่วงเวลานี้</td></tr>`;
      return;
    }

    tbody.innerHTML = sales
      .map((s) => {
        const itemsHtml = s.items
          .map((it) => `${escapeHtml(it.name)} × ${it.qty} (@${formatMoney(it.unitPrice)})`)
          .join("<br/>");
        const typeBadge =
          s.type === "gas"
            ? s.saleMode === "delivery"
              ? `<span class="badge badge-delivery">ส่งแก๊ส</span>`
              : `<span class="badge badge-gas">แก๊สหน้าร้าน</span>`
            : `<span class="badge badge-part">เตา/อะไหล่</span>`;

        const custParts = [];
        if (s.customerName) custParts.push(`<strong>${escapeHtml(s.customerName)}</strong>`);
        if (s.distanceKm) custParts.push(`(${Number(s.distanceKm).toFixed(1)} กม.)`);
        if (s.deliveryAddress) custParts.push(`<br/><small>${escapeHtml(s.deliveryAddress)}</small>`);
        if (s.mapUrl) {
          custParts.push(
            `<br/><a href="${escapeHtml(s.mapUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--info); font-weight:700;">📍 ดู Google Map</a>`
          );
        }
        if (s.note) custParts.push(`<br/><small style="color:var(--text-muted);">หมายเหตุ: ${escapeHtml(s.note)}</small>`);

        return `
          <tr>
            <td style="white-space:nowrap;">${formatThaiDate(s.date)}<br/><small>${escapeHtml(s.time || "")}</small></td>
            <td><strong>${escapeHtml(s.id)}</strong></td>
            <td>${typeBadge}</td>
            <td>${itemsHtml}</td>
            <td>${custParts.join(" ") || "-"}</td>
            <td>${escapeHtml(s.paymentMethod)}</td>
            <td class="text-right"><strong>฿${formatMoney(s.totalAmount)}</strong></td>
            <td class="text-center no-print">
              <button type="button" class="btn-danger-sm" data-void-bill="${escapeHtml(s.id)}">ยกเลิกบิล</button>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("[data-void-bill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const billId = btn.dataset.voidBill;
        openConfirm(
          "ยืนยันการยกเลิกบิล",
          `ต้องการยกเลิกบิล ${billId} ใช่ไหม? ระบบจะคืนจำนวนสินค้ากลับเข้าคลังให้อัตโนมัติ`,
          () => voidBill(billId)
        );
      });
    });
  }

  function voidBill(billId) {
    const idx = state.sales.findIndex((s) => s.id === billId);
    if (idx === -1) return;
    const sale = state.sales[idx];
    const saleDate = todayISO();

    // Check linked pending record before removing
    const linkedPending = (state.pendingDebts || []).find((p) => p.refBill === billId);

    // Restore stock
    sale.items.forEach((it) => {
      if (sale.type === "gas") {
        const g = state.gasProducts.find((x) => x.id === it.productId);
        if (g) {
          g.stock += it.qty;
          const emptyWasAdded =
            sale.tankMode === "swap" ||
            (sale.tankMode === "owe_tank" && linkedPending && linkedPending.status === "cleared");
          if (emptyWasAdded) g.emptyStock = Math.max(0, (g.emptyStock || 0) - it.qty);
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: saleDate,
            action: "in",
            category: "gas",
            productId: g.id,
            productName: g.name,
            qty: it.qty,
            balanceAfter: g.stock,
            note: `คืนสต๊อกจากการยกเลิกบิล ${billId}`,
          });
        }
      } else {
        const p = state.partProducts.find((x) => x.id === it.productId);
        if (p) {
          p.stock += it.qty;
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: saleDate,
            action: "in",
            category: "part",
            productId: p.id,
            productName: p.name,
            qty: it.qty,
            balanceAfter: p.stock,
            note: `คืนสต๊อกจากการยกเลิกบิล ${billId}`,
          });
        }
      }
    });

    if (linkedPending) {
      state.pendingDebts = state.pendingDebts.filter((p) => p.refBill !== billId);
    }

    state.sales.splice(idx, 1);
    saveState();
    syncHeaderAndDates();
    renderReportPage();
    renderGasPage();
    showToast(`ยกเลิกบิล ${billId} และคืนสต๊อกเรียบร้อยแล้ว`, "success");
  }

  function exportReportCsv() {
    const { sales, key } = getFilteredSalesForReport();
    if (!sales.length) {
      showToast("ไม่มีข้อมูลสำหรับส่งออก", "error");
      return;
    }
    const header = ["เลขบิล", "วันที่", "เวลา", "ประเภท", "รูปแบบ", "รายการ", "ลูกค้า", "ระยะทาง(กม.)", "ลิงก์แผนที่", "ชำระเงิน", "ยอดรวม(บาท)", "หมายเหตุ"];
    const rows = sales.map((s) => [
      s.id,
      s.date,
      s.time || "",
      s.type === "gas" ? "แก๊ส" : "เตา/อะไหล่",
      s.saleMode === "delivery" ? "ส่งถึงบ้าน" : "หน้าร้าน",
      s.items.map((it) => `${it.name} x${it.qty}`).join(" | "),
      s.customerName || "",
      s.distanceKm || "",
      s.mapUrl || "",
      s.paymentMethod,
      s.totalAmount,
      s.note || "",
    ]);
    const csv =
      "\uFEFF" +
      [header, ...rows]
        .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
        .join("\r\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `รายงานร้านอิศราพานิช_${key}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("ดาวน์โหลดไฟล์ Excel (CSV) แล้ว", "success");
  }

  // ---------- Receipt Modal ----------
  function showReceipt(sale) {
    const itemsHtml = sale.items
      .map(
        (it) => `
        <div class="summary-line">
          <span>${escapeHtml(it.name)} × ${it.qty}</span>
          <strong>฿${formatMoney(it.total)}</strong>
        </div>
      `
      )
      .join("");

    document.getElementById("receiptContent").innerHTML = `
      <div class="receipt-head">
        <h4>ร้าน${escapeHtml(state.settings.shopName)}</h4>
        <div>${escapeHtml(state.settings.shopPhone || "")}</div>
        <div style="margin-top:6px; font-weight:700;">เลขบิล: ${escapeHtml(sale.id)}</div>
        <div>วันที่: ${formatThaiDate(sale.date, true)} เวลา ${escapeHtml(sale.time)} น.</div>
      </div>
      <div style="margin-bottom:8px;">
        <strong>ประเภท:</strong> ${sale.type === "gas" ? (sale.saleMode === "delivery" ? "ขายแก๊ส (ส่งถึงบ้าน)" : "ขายแก๊ส (หน้าร้าน)") : "ขายเตา / อะไหล่"}<br/>
        <strong>ลูกค้า:</strong> ${escapeHtml(sale.customerName || "-")}<br/>
        ${sale.deliveryAddress ? `<strong>ที่อยู่:</strong> ${escapeHtml(sale.deliveryAddress)}<br/>` : ""}
        ${sale.distanceKm ? `<strong>ระยะทาง:</strong> ${Number(sale.distanceKm).toFixed(1)} กม.<br/>` : ""}
        <strong>วิธีชำระ:</strong> ${escapeHtml(sale.paymentMethod)}
      </div>
      ${itemsHtml}
      <div class="receipt-total">
        <span>ยอดรวมสุทธิ</span>
        <span>฿${formatMoney(sale.totalAmount)}</span>
      </div>
      ${sale.note ? `<div style="margin-top:8px; color:var(--text-muted);">หมายเหตุ: ${escapeHtml(sale.note)}</div>` : ""}
    `;
    document.getElementById("receiptModal").classList.add("open");
  }

  // ---------- Bind Events ----------
  function bindEvents() {
    // Font scale buttons
    document.querySelectorAll(".font-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyFontScale(btn.dataset.font));
    });

    // Global date
    document.getElementById("globalSaleDate").addEventListener("change", () => {
      syncHeaderAndDates();
      document.getElementById("stkDate").value = getSelectedDate();
    });

    // Navigation
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Gas mode toggle
    document.getElementById("modeWalkinBtn").addEventListener("click", () => {
      ui.saleMode = "walkin";
      ui.gasUnitPrice = getStandardGasPrice(getSelectedGas());
      renderGasPage();
    });
    document.getElementById("modeDeliveryBtn").addEventListener("click", () => {
      ui.saleMode = "delivery";
      const gas = getSelectedGas();
      const km = parseFloat(document.getElementById("delDistanceKm").value) || 0;
      ui.gasUnitPrice = getStandardGasPrice(gas) + computeSuggestedDeliveryFee(km);
      updateSuggestedFeeText();
      renderGasPage();
    });

    // Tank swap / new toggle
    document.getElementById("tankSwapBtn").addEventListener("click", () => {
      ui.tankMode = "swap";
      const gas = getSelectedGas();
      ui.gasUnitPrice =
        getStandardGasPrice(gas) +
        (ui.saleMode === "delivery" ? computeSuggestedDeliveryFee(ui.deliveryDistanceKm) : 0);
      renderGasPage();
    });
    document.getElementById("tankNewBtn").addEventListener("click", () => {
      ui.tankMode = "new";
      const gas = getSelectedGas();
      ui.gasUnitPrice =
        getStandardGasPrice(gas) +
        (ui.saleMode === "delivery" ? computeSuggestedDeliveryFee(ui.deliveryDistanceKm) : 0);
      renderGasPage();
    });
    document.getElementById("tankOweBtn").addEventListener("click", () => {
      ui.tankMode = "owe_tank";
      const gas = getSelectedGas();
      ui.gasUnitPrice =
        getStandardGasPrice(gas) +
        (ui.saleMode === "delivery" ? computeSuggestedDeliveryFee(ui.deliveryDistanceKm) : 0);
      renderGasPage();
    });

    // Gas qty
    document.getElementById("gasQtyMinus").addEventListener("click", () => {
      ui.gasQty = Math.max(1, ui.gasQty - 1);
      syncGasPriceInputs();
      updateGasSummary();
    });
    document.getElementById("gasQtyPlus").addEventListener("click", () => {
      ui.gasQty += 1;
      syncGasPriceInputs();
      updateGasSummary();
    });
    document.getElementById("gasQtyInput").addEventListener("input", (e) => {
      ui.gasQty = Math.max(1, Number(e.target.value) || 1);
      updateGasSummary();
    });

    // Gas price inputs (synced)
    const onPriceChange = (val) => {
      ui.gasUnitPrice = Math.max(0, Number(val) || 0);
      syncGasPriceInputs();
      updateGasSummary();
    };
    document.getElementById("gasUnitPriceInput").addEventListener("input", (e) => {
      ui.gasUnitPrice = Math.max(0, Number(e.target.value) || 0);
      document.getElementById("delManualPriceSync").value = ui.gasUnitPrice;
      const refPrice = getStandardGasPrice(getSelectedGas());
      const diff = ui.gasUnitPrice - refPrice;
      document.getElementById("deliveryDiffPrice").textContent = `${diff >= 0 ? "+" : ""}${formatMoney(diff)}`;
      updateGasSummary();
    });
    document.getElementById("delManualPriceSync").addEventListener("input", (e) => {
      ui.gasUnitPrice = Math.max(0, Number(e.target.value) || 0);
      document.getElementById("gasUnitPriceInput").value = ui.gasUnitPrice;
      const refPrice = getStandardGasPrice(getSelectedGas());
      const diff = ui.gasUnitPrice - refPrice;
      document.getElementById("deliveryDiffPrice").textContent = `${diff >= 0 ? "+" : ""}${formatMoney(diff)}`;
      updateGasSummary();
    });

    // Delivery inputs
    document.getElementById("delCustomerName").addEventListener("input", updateGasSummary);
    document.getElementById("delDistanceKm").addEventListener("input", () => {
      updateSuggestedFeeText();
      updateGasSummary();
    });

    document.getElementById("applySuggestedPriceBtn").addEventListener("click", () => {
      const km = parseFloat(document.getElementById("delDistanceKm").value) || 0;
      const fee = computeSuggestedDeliveryFee(km);
      onPriceChange(getStandardGasPrice(getSelectedGas()) + fee);
      showToast(`คำนวณราคาแนะนำ +ค่าส่ง ${formatMoney(fee)} บาทแล้ว`, "success");
    });

    document.getElementById("parseMapBtn").addEventListener("click", () => {
      const raw = document.getElementById("delMapUrl").value.trim();
      if (!raw) {
        showToast("กรุณาวางลิงก์ Google Map หรือพิกัดก่อน", "error");
        return;
      }
      const coords = parseCoordsFromText(raw);
      if (coords) {
        updateMapLocation(coords.lat, coords.lng);
        showToast(`ปักหมุดและคำนวณระยะทาง ${ui.deliveryDistanceKm.toFixed(1)} กม. แล้ว`, "success");
      } else {
        updateMapLocation(null, null, raw);
        showToast("แสดงตำแหน่งบนแผนที่แล้ว (ระบุระยะทาง กม. เพิ่มได้เอง)", "default");
      }
    });

    document.getElementById("useGpsBtn").addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("อุปกรณ์นี้ไม่รองรับการดึงพิกัด GPS", "error");
        return;
      }
      showToast("กำลังค้นหาตำแหน่งปัจจุบัน...");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          document.getElementById("delMapUrl").value = `https://www.google.com/maps?q=${lat},${lng}`;
          updateMapLocation(lat, lng);
          showToast("ดึงพิกัดปัจจุบันเรียบร้อยแล้ว", "success");
        },
        () => showToast("ไม่สามารถดึงพิกัดได้ กรุณาอนุญาตการเข้าถึงตำแหน่ง", "error")
      );
    });

    // Gas payment toggle
    document.querySelectorAll("[data-gas-pay]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.gasPayMethod = btn.dataset.gasPay;
        document.querySelectorAll("[data-gas-pay]").forEach((b) => {
          b.classList.toggle("active", b.dataset.gasPay === ui.gasPayMethod);
        });
        syncGasPendingCustomerBox();
      });
    });

    // Pending Tank / Unpaid Alert & Modal events
    document.getElementById("openPendingPopupBtn").addEventListener("click", () => openDailyPendingPopup(true));
    document.getElementById("closeDailyPopupBtn").addEventListener("click", () => closeDailyPendingPopup(false));
    document.getElementById("dismissDailyPopupBtn").addEventListener("click", () => closeDailyPendingPopup(true));
    document.getElementById("dailyPopupGoAddBtn").addEventListener("click", () => {
      closeDailyPendingPopup(false);
      openAddPendingModal();
    });

    document.getElementById("togglePendingHistoryBtn").addEventListener("click", () => {
      const box = document.getElementById("pendingHistoryBox");
      const open = box.style.display === "none";
      box.style.display = open ? "block" : "none";
      document.getElementById("togglePendingHistoryBtn").textContent = open
        ? "▲ ซ่อนประวัติการเคลียร์"
        : "📋 ดูประวัติการเคลียร์ (วันที่ยกเลิกค้าง)";
    });

    document.getElementById("openAddPendingBtn").addEventListener("click", openAddPendingModal);
    document.getElementById("closeAddPendingBtn").addEventListener("click", closeAddPendingModal);
    document.getElementById("cancelAddPendingBtn").addEventListener("click", closeAddPendingModal);
    document.getElementById("addPendOweTankCheck").addEventListener("change", (e) => {
      document.getElementById("addPendTankFields").style.display = e.target.checked ? "grid" : "none";
    });
    document.getElementById("addPendOweMoneyCheck").addEventListener("change", (e) => {
      document.getElementById("addPendMoneyFields").style.display = e.target.checked ? "flex" : "none";
    });

    document.getElementById("addPendingForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const oweTank = document.getElementById("addPendOweTankCheck").checked;
      const oweMoney = document.getElementById("addPendOweMoneyCheck").checked;
      if (!oweTank && !oweMoney) {
        showToast("กรุณาเลือกอย่างน้อย 1 อย่าง (ค้างถัง หรือ ค้างจ่าย)", "error");
        return;
      }
      const customerName = document.getElementById("addPendName").value.trim();
      if (!customerName) return;

      const date = document.getElementById("addPendDate").value || getSelectedDate();
      const customerPhone = document.getElementById("addPendPhone").value.trim();
      const note = document.getElementById("addPendNote").value.trim();
      const gasId = document.getElementById("addPendTankProduct").value;
      const gasProd = state.gasProducts.find((g) => g.id === gasId);
      const tankQty = Math.max(1, Number(document.getElementById("addPendTankQty").value) || 1);
      const oweAmount = Math.max(0, Number(document.getElementById("addPendAmount").value) || 0);

      if (oweMoney && oweAmount <= 0) {
        showToast("กรุณาระบุจำนวนเงินที่ค้างจ่าย", "error");
        return;
      }

      if (!Array.isArray(state.pendingDebts)) state.pendingDebts = [];
      state.pendingDebts.unshift({
        id: nextPendingId(),
        date,
        customerName,
        customerPhone,
        oweTank,
        oweTankProductId: oweTank && gasProd ? gasProd.id : "",
        oweTankName: oweTank && gasProd ? gasProd.name : "",
        oweTankQty: oweTank ? tankQty : 0,
        oweMoney,
        oweAmount: oweMoney ? oweAmount : 0,
        refBill: "",
        note,
        status: "pending",
        clearedDate: "",
        clearedMethod: "",
        clearedNote: "",
      });

      saveState();
      renderPendingSection();
      closeAddPendingModal();
      showToast(`บันทึกรายการค้างของ "${customerName}" แล้ว`, "success");
    });

    document.getElementById("closeClearPendingBtn").addEventListener("click", closeClearPendingModal);
    document.getElementById("cancelClearPendingBtn").addEventListener("click", closeClearPendingModal);
    document.getElementById("clearPendingForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("clearPendingId").value;
      const p = (state.pendingDebts || []).find((x) => x.id === id);
      if (!p) return;

      const clearedDate = document.getElementById("clearPendingDate").value || getSelectedDate();
      const clearedNote = document.getElementById("clearPendingNote").value.trim();
      const clearedMethod = p.oweMoney ? document.getElementById("clearPayMethod").value : "";

      p.status = "cleared";
      p.clearedDate = clearedDate;
      p.clearedMethod = clearedMethod;
      p.clearedNote = clearedNote;

      // Return empty tank to stock if owed tank
      if (p.oweTank && p.oweTankProductId) {
        const g = state.gasProducts.find((x) => x.id === p.oweTankProductId);
        if (g) {
          const qty = p.oweTankQty || 1;
          g.emptyStock = (g.emptyStock || 0) + qty;
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: clearedDate,
            action: "in",
            category: "gas",
            productId: g.id,
            productName: `${g.name} [ถังเปล่าคืน]`,
            qty,
            balanceAfter: g.stock,
            note: `ลูกค้า "${p.customerName}" คืนถังที่ค้าง (${clearedDate})`,
            refBill: p.refBill || "",
          });
        }
      }

      // Update linked sale bill paymentMethod if paid off
      if (p.oweMoney && p.refBill) {
        const sale = state.sales.find((s) => s.id === p.refBill);
        if (sale && sale.paymentMethod === "ค้างจ่าย") {
          sale.paymentMethod = clearedMethod || "เงินสด";
          sale.note = `${sale.note ? sale.note + " | " : ""}เคลียร์ค้างจ่ายเมื่อ ${formatThaiDate(clearedDate)}`;
        }
      }

      saveState();
      closeClearPendingModal();
      renderPendingSection();
      renderStockPage();
      renderReportPage();
      showToast(`เคลียร์รายการค้างของ "${p.customerName}" (${formatThaiDate(clearedDate)}) แล้ว`, "success");
    });

    document.getElementById("confirmGasSaleBtn").addEventListener("click", confirmGasSale);

    // Parts page
    document.getElementById("partSearchInput").addEventListener("input", renderPartsPage);
    document.getElementById("partCategoryFilter").addEventListener("change", renderPartsPage);
    document.getElementById("clearCartBtn").addEventListener("click", () => {
      ui.partCart = [];
      renderPartCart();
    });
    document.querySelectorAll("[data-part-pay]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.partPayMethod = btn.dataset.partPay;
        document.querySelectorAll("[data-part-pay]").forEach((b) => {
          b.classList.toggle("active", b.dataset.partPay === ui.partPayMethod);
        });
      });
    });
    document.getElementById("confirmPartSaleBtn").addEventListener("click", confirmPartSale);

    // Stock page
    document.getElementById("stkCategory").addEventListener("change", populateStockProductDropdown);
    document.getElementById("stockLogFilter").addEventListener("change", renderStockLogs);

    document.getElementById("stockInForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const date = document.getElementById("stkDate").value || getSelectedDate();
      const cat = document.getElementById("stkCategory").value;
      const prodId = document.getElementById("stkProduct").value;
      const qty = Math.max(1, Number(document.getElementById("stkQty").value) || 1);
      const emptyReturn = Math.max(0, Number(document.getElementById("stkEmptyReturn").value) || 0);
      const cost = Number(document.getElementById("stkCost").value) || 0;
      const note = document.getElementById("stkNote").value.trim();

      const list = cat === "gas" ? state.gasProducts : state.partProducts;
      const item = list.find((x) => x.id === prodId);
      if (!item) return;

      item.stock += qty;
      let fullNote = note || "รับของเข้าคลัง";
      if (cat === "gas" && emptyReturn > 0) {
        item.emptyStock = Math.max(0, (item.emptyStock || 0) - emptyReturn);
        fullNote += ` (คืนถังเปล่า ${emptyReturn} ใบ)`;
      }

      state.stockLogs.unshift({
        id: nextStockLogId(),
        date,
        action: "in",
        category: cat,
        productId: item.id,
        productName: item.name,
        qty,
        balanceAfter: item.stock,
        note: fullNote,
        costPerUnit: cost > 0 ? cost : null,
      });

      saveState();
      syncHeaderAndDates();
      renderStockPage();
      renderGasPage();
      document.getElementById("stkQty").value = 1;
      document.getElementById("stkEmptyReturn").value = 0;
      document.getElementById("stkCost").value = "";
      document.getElementById("stkNote").value = "";
      showToast(`รับ "${item.name}" เข้าคลัง +${qty} เรียบร้อยแล้ว`, "success");
    });

    // Stock sub-tabs & management shortcuts
    document.getElementById("subtabReceiveBtn").addEventListener("click", () => switchStockSubTab("receive"));
    document.getElementById("subtabManageBtn").addEventListener("click", () => switchStockSubTab("manage"));
    document.getElementById("jumpToManageGasBtn").addEventListener("click", () => switchStockSubTab("manage"));
    document.getElementById("jumpToManagePartsBtn").addEventListener("click", () => switchStockSubTab("manage"));
    document.getElementById("quickOpenManageBtn").addEventListener("click", () => switchStockSubTab("manage"));
    document.getElementById("quickAddGasBtn").addEventListener("click", () => openGasProductModal(null));
    document.getElementById("quickAddPartBtn").addEventListener("click", () => openPartProductModal(null));
    document.getElementById("addGasProductBtn").addEventListener("click", () => openGasProductModal(null));
    document.getElementById("addPartProductBtn").addEventListener("click", () => openPartProductModal(null));

    // Gas Product Modal controls
    document.getElementById("closeGasModalBtn").addEventListener("click", closeGasProductModal);
    document.getElementById("cancelGasModalBtn").addEventListener("click", closeGasProductModal);
    document.querySelectorAll("[data-quick-weight]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("editGasWeight").value = btn.dataset.quickWeight;
      });
    });
    document.querySelectorAll("#gasColorSwatches .color-swatch").forEach((sw) => {
      sw.addEventListener("click", () => setGasModalColor(sw.dataset.color));
    });
    document.getElementById("editGasColor").addEventListener("input", (e) => {
      setGasModalColor(e.target.value);
    });

    document.getElementById("gasProductForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("editGasId").value.trim();
      const weight = Math.max(0.5, Number(document.getElementById("editGasWeight").value) || 15);
      const brand = document.getElementById("editGasBrand").value.trim() || "ทั่วไป";
      const customName = document.getElementById("editGasName").value.trim();
      const shortName = `${weight} กก.`;
      const name = customName || `ถังแก๊ส ${shortName} (${brand})`;
      const color = document.getElementById("editGasColor").value || "#0284c7";
      const walkinPrice = Math.max(0, Number(document.getElementById("editGasWalkinPrice").value) || 0);
      const newCylinderAddon = Math.max(0, Number(document.getElementById("editGasAddon").value) || 0);
      const stock = Math.max(0, Math.round(Number(document.getElementById("editGasStock").value) || 0));
      const emptyStock = Math.max(0, Math.round(Number(document.getElementById("editGasEmpty").value) || 0));
      const lowThreshold = Math.max(0, Math.round(Number(document.getElementById("editGasLow").value) || 0));

      if (id) {
        const existing = state.gasProducts.find((g) => g.id === id);
        if (!existing) return;
        const oldStock = existing.stock;
        existing.weight = weight;
        existing.shortName = shortName;
        existing.brand = brand;
        existing.name = name;
        existing.color = color;
        existing.walkinPrice = walkinPrice;
        existing.newCylinderAddon = newCylinderAddon;
        existing.stock = stock;
        existing.emptyStock = emptyStock;
        existing.lowThreshold = lowThreshold;

        const diff = stock - oldStock;
        if (diff !== 0) {
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: getSelectedDate(),
            action: diff > 0 ? "in" : "out",
            category: "gas",
            productId: existing.id,
            productName: existing.name,
            qty: Math.abs(diff),
            balanceAfter: stock,
            note: "ปรับยอดสต๊อกจากการแก้ไขฐานข้อมูลสินค้า",
          });
        }
        if (ui.selectedGasId === existing.id && ui.saleMode === "walkin") {
          ui.gasUnitPrice = getStandardGasPrice(existing);
        }
        showToast(`บันทึกการแก้ไข "${name}" เรียบร้อยแล้ว`, "success");
      } else {
        const newGas = {
          id: `gas-${Date.now()}`,
          weight,
          shortName,
          brand,
          name,
          color,
          walkinPrice,
          newCylinderAddon,
          stock,
          emptyStock,
          lowThreshold,
        };
        state.gasProducts.push(newGas);
        // Keep sorted by weight for neat POS display
        state.gasProducts.sort((a, b) => Number(a.weight) - Number(b.weight));
        if (stock > 0) {
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: getSelectedDate(),
            action: "in",
            category: "gas",
            productId: newGas.id,
            productName: newGas.name,
            qty: stock,
            balanceAfter: stock,
            note: "เพิ่มถังแก๊ส/ยี่ห้อใหม่พร้อมจำนวนตั้งต้น",
          });
        }
        showToast(`เพิ่ม "${name}" เข้าระบบเรียบร้อยแล้ว`, "success");
      }

      saveState();
      syncHeaderAndDates();
      renderGasPage();
      renderStockPage();
      closeGasProductModal();
    });

    // Part Product Modal controls
    document.getElementById("closePartModalBtn").addEventListener("click", closePartProductModal);
    document.getElementById("cancelPartModalBtn").addEventListener("click", closePartProductModal);

    document.getElementById("partProductForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("editPartId").value.trim();
      const name = document.getElementById("editPartName").value.trim();
      const category = document.getElementById("editPartCat").value.trim() || "อะไหล่";
      const unit = document.getElementById("editPartUnit").value.trim() || "ชิ้น";
      const price = Math.max(0, Number(document.getElementById("editPartPrice").value) || 0);
      const stock = Math.max(0, Math.round(Number(document.getElementById("editPartStock").value) || 0));
      const lowThreshold = Math.max(0, Math.round(Number(document.getElementById("editPartLow").value) || 0));
      if (!name) return;

      if (id) {
        const existing = state.partProducts.find((p) => p.id === id);
        if (!existing) return;
        const oldStock = existing.stock;
        existing.name = name;
        existing.category = category;
        existing.unit = unit;
        existing.price = price;
        existing.stock = stock;
        existing.lowThreshold = lowThreshold;

        const diff = stock - oldStock;
        if (diff !== 0) {
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: getSelectedDate(),
            action: diff > 0 ? "in" : "out",
            category: "part",
            productId: existing.id,
            productName: existing.name,
            qty: Math.abs(diff),
            balanceAfter: stock,
            note: "ปรับยอดสต๊อกจากการแก้ไขฐานข้อมูลสินค้า",
          });
        }
        showToast(`บันทึกการแก้ไข "${name}" เรียบร้อยแล้ว`, "success");
      } else {
        const newProd = {
          id: `part-${Date.now()}`,
          category,
          name,
          price,
          stock,
          lowThreshold,
          unit,
        };
        state.partProducts.push(newProd);
        if (stock > 0) {
          state.stockLogs.unshift({
            id: nextStockLogId(),
            date: getSelectedDate(),
            action: "in",
            category: "part",
            productId: newProd.id,
            productName: newProd.name,
            qty: stock,
            balanceAfter: stock,
            note: "เพิ่มสินค้าใหม่พร้อมจำนวนตั้งต้น",
          });
        }
        showToast(`เพิ่มสินค้า "${name}" เข้าระบบเรียบร้อยแล้ว`, "success");
      }

      saveState();
      syncHeaderAndDates();
      renderPartsPage();
      renderStockPage();
      closePartProductModal();
    });

    // Reports
    document.querySelectorAll(".period-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        ui.reportPeriod = tab.dataset.period;
        renderReportPage();
      });
    });
    document.getElementById("repDayPicker").addEventListener("change", renderReportPage);
    document.getElementById("repMonthPicker").addEventListener("change", renderReportPage);
    document.getElementById("repYearPicker").addEventListener("change", renderReportPage);
    document.getElementById("printReportBtn").addEventListener("click", () => window.print());
    document.getElementById("exportCsvBtn").addEventListener("click", exportReportCsv);

    // Receipt modal
    const closeReceipt = () => document.getElementById("receiptModal").classList.remove("open");
    document.getElementById("closeReceiptBtn").addEventListener("click", closeReceipt);
    document.getElementById("doneReceiptBtn").addEventListener("click", closeReceipt);
    document.getElementById("printReceiptBtn").addEventListener("click", () => window.print());

    // Settings modal
    document.getElementById("openSettingsBtn").addEventListener("click", () => {
      document.getElementById("setShopName").value = state.settings.shopName || "อิศราพานิช";
      document.getElementById("setShopPhone").value = state.settings.shopPhone || "";
      document.getElementById("setShopMapInput").value = `${state.settings.shopLat}, ${state.settings.shopLng}`;
      document.getElementById("setRatePerKm").value = state.settings.ratePerKm ?? 10;
      document.getElementById("setMinFee").value = state.settings.minDeliveryFee ?? 20;
      document.getElementById("settingsModal").classList.add("open");
    });
    document.getElementById("closeSettingsBtn").addEventListener("click", () => {
      document.getElementById("settingsModal").classList.remove("open");
    });
    document.getElementById("settingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.settings.shopName = document.getElementById("setShopName").value.trim() || "อิศราพานิช";
      state.settings.shopPhone = document.getElementById("setShopPhone").value.trim();
      state.settings.ratePerKm = Math.max(0, Number(document.getElementById("setRatePerKm").value) || 0);
      state.settings.minDeliveryFee = Math.max(0, Number(document.getElementById("setMinFee").value) || 0);
      const coords = parseCoordsFromText(document.getElementById("setShopMapInput").value);
      if (coords) {
        state.settings.shopLat = coords.lat;
        state.settings.shopLng = coords.lng;
      }
      saveState();
      syncHeaderAndDates();
      updateSuggestedFeeText();
      document.getElementById("settingsModal").classList.remove("open");
      showToast("บันทึกการตั้งค่าร้านเรียบร้อยแล้ว", "success");
    });

    // Confirm modal
    document.getElementById("closeConfirmBtn").addEventListener("click", closeConfirm);
    document.getElementById("cancelConfirmBtn").addEventListener("click", closeConfirm);
    document.getElementById("okConfirmBtn").addEventListener("click", () => {
      const cb = ui.confirmCallback;
      closeConfirm();
      if (typeof cb === "function") cb();
    });

    // Reset mock data
    document.getElementById("resetMockBtn").addEventListener("click", () => {
      openConfirm(
        "รีเซ็ตข้อมูลตัวอย่าง",
        "ต้องการล้างข้อมูลที่ทดลองกรอก และกลับไปใช้ข้อมูลตัวอย่างเริ่มต้นทั้งหมดใช่ไหม?",
        () => {
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem(POPUP_DATE_KEY);
          state = window.ISARA_SEED_FACTORY();
          saveState();
          ui.partCart = [];
          ui.selectedGasId = "gas-15";
          ui.gasWeightFilter = "all";
          ui.stockSubTab = "receive";
          ui.tankMode = "swap";
          ui.gasPayMethod = "เงินสด";
          ui.gasUnitPrice = getStandardGasPrice(getSelectedGas());
          initReportPickers();
          syncHeaderAndDates();
          renderGasPage();
          renderPartsPage();
          renderStockPage();
          renderReportPage();
          openDailyPendingPopup(false);
          showToast("รีเซ็ตข้อมูลตัวอย่างเรียบร้อยแล้ว", "success");
        }
      );
    });
  }

  // ---------- Init ----------
  function init() {
    const savedFont = localStorage.getItem(FONT_KEY) || "normal";
    applyFontScale(savedFont);

    const today = todayISO();
    document.getElementById("globalSaleDate").value = today;
    document.getElementById("stkDate").value = today;

    ui.gasUnitPrice = getStandardGasPrice(getSelectedGas());

    initReportPickers();
    syncHeaderAndDates();
    renderGasPage();
    renderPartsPage();
    renderStockPage();
    renderReportPage();
    bindEvents();

    // Set initial map preview centered on shop
    const shopLat = state.settings.shopLat;
    const shopLng = state.settings.shopLng;
    document.getElementById("googleMapIframe").src =
      `https://maps.google.com/maps?q=${shopLat},${shopLng}&z=15&output=embed`;
    document.getElementById("openGmapsNavLink").href =
      `https://www.google.com/maps?q=${shopLat},${shopLng}`;

    // Show prominent daily popup reminder if there are pending tanks / unpaid bills
    openDailyPendingPopup(false);
  }

  init();
})();
