(function () {
  const PAGE_SIZE_OPTIONS = [20, 30, 50, 70, 100, 150, 500];

  let arsipCache = [];
  let currentFilteredRows = [];
  let currentPage = 1;
  let pageSize = 20;
  let sortState = { key: "tanggal", dir: "desc" };
  let feedbackTimer = null;
  let isArsipLoading = false;
  let isActionGapInjected = false;

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateId(value, opts) {
    if (window.SuratModalUniversal && typeof window.SuratModalUniversal.formatDateId === "function") {
      return window.SuratModalUniversal.formatDateId(value, opts);
    }
    const options = opts || {};
    const emptyText = options.emptyText !== undefined ? options.emptyText : "-";
    const includeTime = Boolean(options.includeTime);
    const raw = String(value === null || value === undefined ? "" : value).trim();
    if (!raw || raw === "-") return emptyText;

    let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[3]) + "/" + pad2(m[2]) + "/" + m[1];
      return includeTime && m[4] ? dateStr + " " + m[4] : dateStr;
    }
    m = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[1]) + "/" + pad2(m[2]) + "/" + m[3];
      return includeTime && m[4] ? dateStr + " " + m[4] : dateStr;
    }
    return raw;
  }

  function getToken() {
    return window.PortalAuth && typeof window.PortalAuth.getToken === "function"
      ? window.PortalAuth.getToken() || ""
      : "";
  }

  function getUser() {
    return window.PortalAuth && typeof window.PortalAuth.getUser === "function"
      ? window.PortalAuth.getUser() || {}
      : {};
  }

  function isSuratMasukRow(row) {
    const rawJenis = String((row && (row.Jenis_Surat || row.jenisSurat)) || "").trim().toLowerCase();
    const rawSource = String((row && (row._sourceSheet || row.sourceSheet)) || "").trim().toLowerCase();
    return rawJenis.includes("masuk") || rawSource.includes("masuk") || Boolean(row && row.ID_Entry);
  }

  function normalizeJenisSurat(v) {
    const raw = String(v || "").trim().toLowerCase();
    if (raw.includes("tugas") || raw === "st") return "Surat Tugas";
    if (raw.includes("keputusan") || raw === "sk") return "Surat Keputusan";
    return "Surat Keluar";
  }

  function ensureActionGapHeader() {
    if (isActionGapInjected) return;
    const theadRow = document.querySelector(".surat-table thead tr");
    if (!theadRow) return;
    const lastTh = theadRow.lastElementChild;
    if (!lastTh) return;

    const gapTh = document.createElement("th");
    gapTh.className = "surat-col-gap";
    gapTh.setAttribute("aria-hidden", "true");
    theadRow.insertBefore(gapTh, lastTh);
    isActionGapInjected = true;
  }

  function getStatusBadgeClass(status) {
    const lower = String(status || "").trim().toLowerCase();
    if (
      lower.includes("selesai") ||
      lower === "final" ||
      lower === "arsip" ||
      lower === "terkirim" ||
      lower.includes("disetujui")
    ) {
      return "is-done";
    }
    if (
      lower.includes("batal") ||
      lower.includes("tolak") ||
      lower.includes("ditolak") ||
      lower.includes("gagal")
    ) {
      return "is-danger";
    }
    if (
      lower.includes("proses") ||
      lower.includes("review") ||
      lower.includes("verifikasi") ||
      lower.includes("paraf")
    ) {
      return "is-progress";
    }
    return "is-pending";
  }

  function buildSortSvg(state) {
    const stroke = state === "none" ? "currentColor" : "#fde047";
    const opUp = state === "desc" ? "0.38" : "1";
    const opDn = state === "asc" ? "0.38" : "1";
    return (
      '<svg class="surat-sort-svg" width="11" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M3.5 4.5L6 2L8.5 4.5" stroke="' + stroke + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="' + opUp + '"/>' +
      '<path d="M3.5 7.5L6 10L8.5 7.5" stroke="' + stroke + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="' + opDn + '"/>' +
      "</svg>"
    );
  }

  function setSync(text, spinner) {
    const txt = document.getElementById("persuratanSyncText");
    const sp = document.getElementById("persuratanSpinner");
    if (txt) txt.textContent = text;
    if (sp) sp.classList.toggle("hidden", spinner === false);
  }

  function setRefreshLoading(loading) {
    isArsipLoading = Boolean(loading);
    const btn = document.getElementById("btnRefreshArsip");
    if (!btn) return;
    btn.disabled = isArsipLoading;
    btn.classList.toggle("is-loading", isArsipLoading);
    btn.setAttribute("aria-busy", isArsipLoading ? "true" : "false");
  }

  function renderTableLoading(title, sub) {
    ensureActionGapHeader();
    const tbody = document.getElementById("arsipSuratBody");
    if (!tbody) return;
    hideAuditTooltip();
    tbody.textContent = "";

    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 8;

    const box = document.createElement("div");
    box.className = "rw-table-loading-box";

    const spinner = document.createElement("div");
    spinner.className = "rw-dual-spinner";

    const titleEl = document.createElement("div");
    titleEl.className = "rw-table-loading-title";
    titleEl.textContent = title || "Memuat data arsip surat...";

    const subEl = document.createElement("div");
    subEl.className = "rw-table-loading-sub";
    subEl.textContent = sub || "Menyiapkan daftar surat, status, dan metadata arsip";

    box.appendChild(spinner);
    box.appendChild(titleEl);
    box.appendChild(subEl);
    td.appendChild(box);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function setFeedback(message, durationMs) {
    const el = document.getElementById("persuratanFeedback");
    if (!el) return;
    if (feedbackTimer) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    el.textContent = message || "";
    if (message && durationMs > 0) {
      feedbackTimer = setTimeout(function () {
        el.textContent = "";
      }, durationMs);
    }
  }

  function getInitials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderUserHeader(user) {
    const u = user || {};
    const displayName = u.namaLengkap || u.nama || u.username || "Staf Sekolah";
    const nameEl = document.getElementById("persuratanUserName");
    const metaEl = document.getElementById("persuratanUserMeta");
    const avatarEl = document.getElementById("persuratanUserAvatar");
    if (nameEl) nameEl.textContent = displayName;
    if (metaEl) metaEl.textContent = u.jabatan || u.role || "PTK";

    if (avatarEl) {
      const avatarUrl = String(
        u.avatarUrl || u.avatar_url || u.fotoUrl || u.foto_url || u.photoUrl || u.photo_url || ""
      ).trim();
      avatarEl.textContent = "";
      if (avatarUrl) {
        const img = document.createElement("img");
        img.src = avatarUrl;
        img.alt = displayName;
        img.addEventListener("error", function () {
          avatarEl.textContent = "";
          const fb = document.createElement("span");
          fb.className = "surat-header-avatar-fallback";
          fb.textContent = getInitials(displayName);
          avatarEl.appendChild(fb);
        }, { once: true });
        avatarEl.appendChild(img);
      } else {
        const fb = document.createElement("span");
        fb.className = "surat-header-avatar-fallback";
        fb.textContent = getInitials(displayName);
        avatarEl.appendChild(fb);
      }
    }
  }

  function getActiveYearFilter() {
    return String(document.getElementById("filterTahunSurat")?.value || "").trim();
  }

  function extractYear(tanggal) {
    const match = String(tanggal || "").match(/\b(20\d{2})\b/);
    return match ? match[1] : "";
  }

  function getOutgoingRows(rows) {
    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      return !isSuratMasukRow(row);
    });
  }

  function getYearScopedRows(rows, yearFilter) {
    const list = getOutgoingRows(rows);
    if (!yearFilter) return list;
    return list.filter(function (row) {
      const tanggal = String(row.Tanggal_Surat || row.tanggalSurat || "");
      const yr = extractYear(tanggal);
      return yr ? yr === yearFilter : tanggal.indexOf(yearFilter) !== -1;
    });
  }

  function updateKpis(rows, yearFilter) {
    const scoped = getYearScopedRows(rows, yearFilter);
    const countBy = function (jenis) {
      return scoped.filter(function (r) { return normalizeJenisSurat(r.Jenis_Surat || r.jenisSurat) === jenis; }).length;
    };
    const setVal = function (id, n) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(n);
    };
    setVal("kpiTotalSurat", scoped.length);
    setVal("kpiSuratKeluar", countBy("Surat Keluar"));
    setVal("kpiSuratTugas", countBy("Surat Tugas"));
    setVal("kpiSuratKeputusan", countBy("Surat Keputusan"));

    const badge = document.getElementById("kpiYearBadge");
    if (badge) {
      badge.textContent = yearFilter ? ("Tahun " + yearFilter) : "Semua Tahun";
    }
  }

  function buildAuditItems(row) {
    const dibuatOleh = String(row.Dibuat_Oleh || row.dibuatOleh || row.Created_By || row.createdBy || "").trim();
    const diubahOleh = String(row.Diubah_Oleh || row.diubahOleh || row.Updated_By || row.updatedBy || "").trim();
    const dibuatAtRaw = String(row.Tanggal_Dibuat || row.Created_At || row.createdAt || "").trim();
    const diubahAtRaw = String(row.Terakhir_Diubah || row.Updated_At || row.updatedAt || "").trim();
    const dibuatAt = dibuatAtRaw ? formatDateId(dibuatAtRaw, { includeTime: true, emptyText: "" }) : "";
    const diubahAt = diubahAtRaw ? formatDateId(diubahAtRaw, { includeTime: true, emptyText: "" }) : "";

    const items = [];
    if (dibuatOleh || dibuatAt) {
      items.push({
        label: "Dibuat oleh",
        value: (dibuatOleh || "-") + (dibuatAt ? " · " + dibuatAt : "")
      });
    }
    if (diubahOleh || diubahAt) {
      items.push({
        label: "Diubah oleh",
        value: (diubahOleh || "-") + (diubahAt ? " · " + diubahAt : "")
      });
    }
    return items;
  }

  function parseNomorSuratKey(row) {
    const raw = String((row && (row.No_Surat_Resmi || row.noSuratResmi)) || "").trim();
    const explicitSeq = parseInt(String((row && (row.No_Urut || row.noUrut)) || "").replace(/\D+/g, ""), 10);

    const yearMatch = raw.match(/\b(20\d{2})\b/);
    const yearNum = yearMatch ? parseInt(yearMatch[1], 10) : 0;

    const firstSlash = raw.indexOf("/");
    const afterFirstSlash = firstSlash !== -1 ? raw.slice(firstSlash + 1) : raw;

    let seqMatch = afterFirstSlash.match(/(?:^|\/)0?(\d{1,4})(?=\/|$)/);
    if (!seqMatch) {
      seqMatch = afterFirstSlash.match(/\b0?(\d{1,4})\b/);
    }

    let seqNum = 0;
    if (seqMatch && seqMatch[1]) {
      seqNum = parseInt(seqMatch[1], 10);
    } else if (!Number.isNaN(explicitSeq) && explicitSeq > 0) {
      seqNum = explicitSeq;
    } else {
      const anyNum = raw.match(/(\d+)/);
      seqNum = anyNum ? parseInt(anyNum[1], 10) : 0;
    }

    const klas = firstSlash !== -1 ? raw.slice(0, firstSlash).trim().toLowerCase() : raw.toLowerCase();

    return {
      yearNum: yearNum,
      seqNum: Number.isNaN(seqNum) ? 0 : seqNum,
      klas: klas,
      rawLower: raw.toLowerCase()
    };
  }

  function compareNomorSuratKey(a, b) {
    const ka = parseNomorSuratKey(a);
    const kb = parseNomorSuratKey(b);
    if (ka.yearNum !== kb.yearNum) return ka.yearNum - kb.yearNum;
    if (ka.seqNum !== kb.seqNum) return ka.seqNum - kb.seqNum;
    if (ka.klas !== kb.klas) return ka.klas.localeCompare(kb.klas, "id", { sensitivity: "base" });
    return ka.rawLower.localeCompare(kb.rawLower, "id", { sensitivity: "base" });
  }

  function getRowSortValue(row, key) {
    switch (key) {
      case "noResmi":
        return String(row.No_Surat_Resmi || row.noSuratResmi || "").toLowerCase();
      case "jenis":
        return normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat).toLowerCase();
      case "tanggal":
        return String(row.Tanggal_Surat || row.tanggalSurat || "").toLowerCase();
      case "perihal":
        return String(row.Perihal || row.perihal || "").toLowerCase();
      case "tujuan":
        return String(row.Tujuan_Atau_Asal || row.tujuan || "").toLowerCase();
      case "status":
        return String(row.Status_Surat || row.statusSurat || "Draft").toLowerCase();
      default:
        return "";
    }
  }

  function sortRows(rows) {
    const key = sortState.key;
    const dir = sortState.dir === "asc" ? 1 : -1;
    return rows.slice().sort(function (a, b) {
      if (key === "noResmi") {
        return compareNomorSuratKey(a, b) * dir;
      }
      const av = getRowSortValue(a, key);
      const bv = getRowSortValue(b, key);
      if (av === bv) return 0;
      return av > bv ? dir : -dir;
    });
  }

  function updateSortIndicators() {
    document.querySelectorAll(".surat-sort-btn").forEach(function (btn) {
      const key = btn.getAttribute("data-sort-key");
      const ind = btn.querySelector(".surat-sort-ind");
      const active = key === sortState.key;
      btn.classList.toggle("is-sorted", active);
      if (ind) {
        ind.innerHTML = buildSortSvg(active ? sortState.dir : "none");
      }
    });
  }

  function computeFilteredRows() {
    const jenisFilter = String(document.getElementById("filterJenisSurat")?.value || "").trim();
    const tahunFilter = getActiveYearFilter();
    const cariFilter = String(document.getElementById("filterCariSurat")?.value || "").trim().toLowerCase();

    const yearRows = getYearScopedRows(arsipCache, tahunFilter);
    updateKpis(arsipCache, tahunFilter);

    const filtered = yearRows.filter(function (row) {
      const jenis = normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat);
      const noResmi = String(row.No_Surat_Resmi || row.noSuratResmi || "");
      const perihal = String(row.Perihal || row.perihal || "");
      const tujuan = String(row.Tujuan_Atau_Asal || row.tujuan || "");

      if (jenisFilter && jenis !== jenisFilter) return false;
      if (cariFilter) {
        const hay = (noResmi + " " + perihal + " " + tujuan + " " + jenis).toLowerCase();
        if (hay.indexOf(cariFilter) === -1) return false;
      }
      return true;
    });

    return sortRows(filtered);
  }

  function renderPagination(totalRows, totalPages) {
    const infoEl = document.getElementById("suratPaginationInfo");
    const pageEl = document.getElementById("suratPageIndicator");
    const prevBtn = document.getElementById("btnPrevPage");
    const nextBtn = document.getElementById("btnNextPage");

    if (infoEl) {
      if (totalRows === 0) {
        infoEl.textContent = "0 data";
      } else {
        const startIdx = (currentPage - 1) * pageSize + 1;
        const endIdx = Math.min(totalRows, currentPage * pageSize);
        infoEl.textContent = "Menampilkan " + startIdx + "–" + endIdx + " dari " + totalRows + " arsip";
      }
    }

    if (pageEl) {
      pageEl.textContent = "Hal. " + currentPage + " / " + totalPages;
    }
    if (prevBtn) prevBtn.disabled = currentPage <= 1 || totalRows === 0;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages || totalRows === 0;
  }

  function hideAuditTooltip() {
    const tip = document.getElementById("suratAuditTooltip");
    if (tip) tip.classList.add("hidden");
  }

  function showAuditTooltip(tr, items, clientX, clientY) {
    const tip = document.getElementById("suratAuditTooltip");
    if (!tip) return;

    const list = Array.isArray(items) && items.length
      ? items
      : [{ label: "Metadata audit", value: "Belum tercatat di sheet" }];

    tip.textContent = "";
    list.forEach(function (it) {
      const row = document.createElement("div");
      row.className = "surat-audit-row";
      const lbl = document.createElement("span");
      lbl.className = "surat-audit-label";
      lbl.textContent = it.label + ":";
      const val = document.createElement("span");
      val.className = "surat-audit-val";
      val.textContent = it.value;
      row.appendChild(lbl);
      row.appendChild(val);
      tip.appendChild(row);
    });

    tip.classList.remove("hidden");
    positionAuditTooltip(tr, clientX, clientY);
  }

  function positionAuditTooltip(tr, clientX, clientY) {
    const tip = document.getElementById("suratAuditTooltip");
    if (!tip || tip.classList.contains("hidden")) return;

    const pad = 12;
    const rect = tip.getBoundingClientRect();
    const baseX = typeof clientX === "number" && clientX > 0 ? clientX : (tr ? tr.getBoundingClientRect().left + 24 : pad);
    const baseY = typeof clientY === "number" && clientY > 0 ? clientY : (tr ? tr.getBoundingClientRect().top : pad);

    let left = baseX + 14;
    let top = baseY - rect.height - 10;

    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (top < pad) {
      top = Math.min(window.innerHeight - rect.height - pad, baseY + 18);
    }

    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(top) + "px";
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {}
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function renderArsipTable(resetPage) {
    ensureActionGapHeader();
    const tbody = document.getElementById("arsipSuratBody");
    if (!tbody) return;

    hideAuditTooltip();
    updateSortIndicators();

    currentFilteredRows = computeFilteredRows();
    const totalRows = currentFilteredRows.length;
    const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

    if (resetPage) currentPage = 1;
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * pageSize;
    const pageRows = currentFilteredRows.slice(startIdx, startIdx + pageSize);

    tbody.textContent = "";
    if (totalRows === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 8;
      td.className = "surat-combo-empty";
      td.textContent = getOutgoingRows(arsipCache).length === 0
        ? "Belum ada data arsip surat terbit dimuat."
        : "Tidak ada arsip yang cocok dengan filter.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      renderPagination(0, 1);
      return;
    }

    pageRows.forEach(function (row) {
      const tr = document.createElement("tr");
      const auditItems = buildAuditItems(row);

      tr.addEventListener("pointerenter", function (ev) {
        if (ev.target && ev.target.closest("td:last-child, .surat-row-actions")) {
          hideAuditTooltip();
          return;
        }
        showAuditTooltip(tr, auditItems, ev.clientX, ev.clientY);
      });
      tr.addEventListener("pointerleave", hideAuditTooltip);

      const noResmi = String(row.No_Surat_Resmi || row.noSuratResmi || "-");
      const jenis = normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat);
      const tanggal = formatDateId(row.Tanggal_Surat || row.tanggalSurat || "", { emptyText: "-" });
      const perihal = String(row.Perihal || row.perihal || "-");
      const tujuan = String(row.Tujuan_Atau_Asal || row.tujuan || "-");
      const status = String(row.Status_Surat || row.statusSurat || "Draft");
      const fileUrl = String(row.File_URL || row.fileUrl || "").trim();

      const cols = [
        { val: noResmi, cls: "" },
        { val: jenis, cls: "" },
        { val: tanggal, cls: "surat-col-date" },
        { val: perihal, cls: "" },
        { val: tujuan, cls: "" }
      ];

      cols.forEach(function (col) {
        const td = document.createElement("td");
        if (col.cls) td.className = col.cls;
        td.textContent = col.val;
        tr.appendChild(td);
      });

      const tdStatus = document.createElement("td");
      tdStatus.className = "surat-col-status";
      const badge = document.createElement("span");
      badge.className = "surat-badge " + getStatusBadgeClass(status);
      badge.textContent = status;
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      const tdGap = document.createElement("td");
      tdGap.className = "surat-col-gap";
      tdGap.setAttribute("aria-hidden", "true");
      tr.appendChild(tdGap);

      const tdAksi = document.createElement("td");
      tdAksi.className = "surat-col-aksi";
      tdAksi.addEventListener("pointerenter", function (ev) {
        ev.stopPropagation();
        hideAuditTooltip();
      });

      const wrap = document.createElement("div");
      wrap.className = "surat-row-actions";

      const btnCopy = document.createElement("button");
      btnCopy.type = "button";
      btnCopy.className = "surat-link-btn";
      btnCopy.textContent = "Salin No.";
      btnCopy.addEventListener("click", async function () {
        if (noResmi === "-") return;
        const ok = await copyToClipboard(noResmi);
        const orig = "Salin No.";
        btnCopy.textContent = ok ? "Tersalin ✓" : "Gagal";
        btnCopy.classList.toggle("is-copied", ok);
        setFeedback(ok ? ("Nomor surat disalin: " + noResmi) : "Gagal menyalin nomor surat.", 2200);
        setTimeout(function () {
          btnCopy.textContent = orig;
          btnCopy.classList.remove("is-copied");
        }, 1500);
      });
      wrap.appendChild(btnCopy);

      if (fileUrl) {
        const a = document.createElement("a");
        a.className = "surat-link-btn";
        a.href = fileUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "Buka";
        wrap.appendChild(a);
      }

      tdAksi.appendChild(wrap);
      tr.appendChild(tdAksi);
      tbody.appendChild(tr);
    });

    renderPagination(totalRows, totalPages);
  }

  async function loadArsipSurat(opts) {
    if (isArsipLoading) return;
    const isManualRefresh = Boolean(opts && opts.manual);
    const token = getToken();
    if (!token) return;

    setRefreshLoading(true);
    setSync(isManualRefresh ? "Memuat ulang arsip surat..." : "Memuat arsip surat...", true);
    renderTableLoading(
      isManualRefresh ? "Memuat ulang arsip surat..." : "Memuat data arsip surat...",
      "Menyiapkan daftar surat, status, dan metadata arsip"
    );
    if (isManualRefresh) {
      setFeedback("Sinkronisasi arsip sedang berjalan...", 0);
    }

    try {
      const res = await window.PortalApi.callModule("getArsipSurat", token, {
        limit: Math.max(pageSize, 500)
      });
      const rows = Array.isArray(res && res.data) ? res.data : (Array.isArray(res && res.rows) ? res.rows : []);
      arsipCache = getOutgoingRows(rows);
      renderArsipTable(true);
      setSync("Arsip siap (" + arsipCache.length + " surat terbit)", false);
      if (isManualRefresh) {
        setFeedback("Arsip diperbarui (" + arsipCache.length + " data).", 2500);
      }
    } catch (e) {
      arsipCache = [];
      renderArsipTable(true);
      setSync("Mode buat surat siap (arsip belum tersedia)", false);
      if (isManualRefresh) {
        setFeedback("Gagal memuat ulang arsip surat.", 3000);
      }
    } finally {
      setRefreshLoading(false);
    }
  }

  async function init() {
    if (!window.PortalAuth) return;
    const cached = getUser();
    if (!getToken() || !cached) {
      window.location.replace("index.html");
      return;
    }
    renderUserHeader(cached);
    ensureActionGapHeader();

    const tahunInput = document.getElementById("filterTahunSurat");
    if (tahunInput && tahunInput.value === "") {
      tahunInput.value = String(new Date().getFullYear());
    }

    const pageSizeSelect = document.getElementById("pageSizeSelect");
    if (pageSizeSelect) {
      const parsed = parseInt(pageSizeSelect.value, 10);
      pageSize = PAGE_SIZE_OPTIONS.indexOf(parsed) !== -1 ? parsed : 20;
      pageSizeSelect.addEventListener("change", function () {
        const nextVal = parseInt(pageSizeSelect.value, 10);
        pageSize = PAGE_SIZE_OPTIONS.indexOf(nextVal) !== -1 ? nextVal : 20;
        renderArsipTable(true);
      });
    }

    document.querySelectorAll(".surat-sort-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const key = btn.getAttribute("data-sort-key");
        if (!key) return;
        if (sortState.key === key) {
          sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
        } else {
          sortState.key = key;
          sortState.dir = key === "tanggal" ? "desc" : "asc";
        }
        renderArsipTable(true);
      });
    });

    document.getElementById("btnOpenBuatSurat")?.addEventListener("click", function () {
      if (window.SuratModalUniversal && typeof window.SuratModalUniversal.openSuratKeluarModal === "function") {
        window.SuratModalUniversal.openSuratKeluarModal({
          context: "PERSURATAN",
          jenisSurat: "Surat Keluar"
        });
      }
    });

    document.getElementById("btnRefreshArsip")?.addEventListener("click", function () {
      loadArsipSurat({ manual: true });
    });
    document.getElementById("filterJenisSurat")?.addEventListener("change", function () { renderArsipTable(true); });
    document.getElementById("filterTahunSurat")?.addEventListener("input", function () { renderArsipTable(true); });
    document.getElementById("filterCariSurat")?.addEventListener("input", function () { renderArsipTable(true); });
    document.getElementById("btnPrevPage")?.addEventListener("click", function () {
      if (currentPage > 1) {
        currentPage -= 1;
        renderArsipTable(false);
      }
    });
    document.getElementById("btnNextPage")?.addEventListener("click", function () {
      const totalPages = Math.max(1, Math.ceil(currentFilteredRows.length / pageSize));
      if (currentPage < totalPages) {
        currentPage += 1;
        renderArsipTable(false);
      }
    });
    document.getElementById("btnLogout")?.addEventListener("click", function () { window.PortalAuth.logout(); });

    window.addEventListener("scroll", hideAuditTooltip, { passive: true });
    document.querySelector(".surat-table-wrap")?.addEventListener("scroll", hideAuditTooltip, { passive: true });

    try {
      const verified = await window.PortalAuth.requireAuth(true);
      if (verified) renderUserHeader(verified);
    } catch (e) {}

    loadArsipSurat({ manual: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
