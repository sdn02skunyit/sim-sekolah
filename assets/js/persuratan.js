(function () {
  const EDITOR_PAGE_URL = "editor-surat.html";
  const DEFAULT_SD_KODE = "400.3.5";
  const PAGE_SIZE_OPTIONS = [20, 30, 50, 70, 100, 150, 500];
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];

  let arsipCache = [];
  let currentFilteredRows = [];
  let currentPage = 1;
  let pageSize = 20;
  let sortState = { key: "tanggal", dir: "desc" };
  let kodeSuratCache = null;
  let serverDefaultSdKode = DEFAULT_SD_KODE;
  let filteredKodeOptions = [];
  let activeKodeIndex = -1;
  let selectedKodeItem = null;
  let previewDebounceTimer = null;
  let previewRequestSeq = 0;
  let feedbackTimer = null;
  let isSuratCreating = false;
  let isArsipLoading = false;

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

  function getTodayLocalIso() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function normalizeJenisSurat(v) {
    const raw = String(v || "").trim().toLowerCase();
    if (raw.includes("tugas") || raw === "st") return "Surat Tugas";
    if (raw.includes("keputusan") || raw === "sk") return "Surat Keputusan";
    return "Surat Keluar";
  }

  function normalizeFormatTemplate(v) {
    const raw = String(v || "").trim().toUpperCase();
    return (raw === "STANDAR" || raw === "SURAT_STANDAR" || raw === "STANDARD") ? "STANDAR" : "JUDUL_TENGAH";
  }

  function getDefaultPrefixByJenis(jenis) {
    const norm = normalizeJenisSurat(jenis);
    if (norm === "Surat Tugas") return "ST";
    if (norm === "Surat Keputusan") return "SK";
    return "SKL";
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
    const tbody = document.getElementById("arsipSuratBody");
    if (!tbody) return;
    hideAuditTooltip();
    tbody.textContent = "";

    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;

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

  function getYearScopedRows(rows, yearFilter) {
    const list = Array.isArray(rows) ? rows : [];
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
    const dibuatAt = String(row.Tanggal_Dibuat || row.Created_At || row.createdAt || "").trim();
    const diubahAt = String(row.Terakhir_Diubah || row.Updated_At || row.updatedAt || "").trim();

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
        ind.textContent = active ? (sortState.dir === "asc" ? "▲" : "▼") : "⇅";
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
      td.colSpan = 7;
      td.className = "surat-combo-empty";
      td.textContent = arsipCache.length === 0
        ? "Belum ada data arsip dimuat (atau endpoint getArsipSurat belum tersedia di backend)."
        : "Tidak ada arsip yang cocok dengan filter.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      renderPagination(0, 1);
      return;
    }

    pageRows.forEach(function (row) {
      const tr = document.createElement("tr");
      const auditItems = buildAuditItems(row);

      tr.addEventListener("mouseenter", function (ev) {
        if (ev.target && ev.target.closest("td:last-child, .surat-row-actions")) {
          hideAuditTooltip();
          return;
        }
        showAuditTooltip(tr, auditItems, ev.clientX, ev.clientY);
      });
      tr.addEventListener("mousemove", function (ev) {
        if (ev.target && ev.target.closest("td:last-child, .surat-row-actions")) {
          hideAuditTooltip();
          return;
        }
        positionAuditTooltip(tr, ev.clientX, ev.clientY);
      });
      tr.addEventListener("mouseleave", hideAuditTooltip);

      const noResmi = String(row.No_Surat_Resmi || row.noSuratResmi || "-");
      const jenis = normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat);
      const tanggal = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const tujuan = String(row.Tujuan_Atau_Asal || row.tujuan || "-");
      const status = String(row.Status_Surat || row.statusSurat || "Draft");
      const fileUrl = String(row.File_URL || row.fileUrl || "").trim();

      [noResmi, jenis, tanggal, perihal, tujuan].forEach(function (val) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.appendChild(td);
      });

      const tdStatus = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "surat-badge";
      badge.textContent = status;
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      const tdAksi = document.createElement("td");
      tdAksi.addEventListener("mouseenter", function (ev) {
        ev.stopPropagation();
        hideAuditTooltip();
      });
      tdAksi.addEventListener("mousemove", function (ev) {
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
      arsipCache = rows;
      renderArsipTable(true);
      setSync("Arsip siap (" + rows.length + " total data)", false);
      if (isManualRefresh) {
        setFeedback("Arsip diperbarui (" + rows.length + " data).", 2500);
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

  function syncPrefix() {
    const jenis = normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value);
    const prefix = getDefaultPrefixByJenis(jenis);
    const hidden = document.getElementById("pickerPrefixFile");
    const label = document.getElementById("pickerPrefixReadonly");
    if (hidden) hidden.value = prefix;
    if (label) label.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function syncJudulVisibility() {
    const jenis = normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value);
    const format = normalizeFormatTemplate(document.getElementById("pickerFormatTemplate")?.value);
    const visible = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    const fieldJudul = document.getElementById("fieldJudulSurat");
    const fieldPerihal = document.getElementById("fieldPerihalSurat");
    const inputJudul = document.getElementById("pickerJudulSurat");
    if (fieldJudul) fieldJudul.classList.toggle("hidden", !visible);
    if (fieldPerihal) fieldPerihal.classList.toggle("surat-field--full", !visible);
    if (inputJudul) {
      inputJudul.required = visible;
      if (!visible) inputJudul.value = "";
    }
  }

  function closeCustomLists(exceptId) {
    [
      { list: "pickerJenisSuratList", trigger: "pickerJenisSuratTrigger" },
      { list: "pickerFormatTemplateList", trigger: "pickerFormatTemplateTrigger" },
      { list: "pickerKodeList", trigger: "pickerKodeInput" }
    ].forEach(function (cfg) {
      if (exceptId && cfg.list === exceptId) return;
      document.getElementById(cfg.list)?.classList.add("hidden");
      document.getElementById(cfg.trigger)?.setAttribute("aria-expanded", "false");
    });
    activeKodeIndex = -1;
  }

  function renderSelectList(cfg) {
    const sel = document.getElementById(cfg.selectId);
    const list = document.getElementById(cfg.listId);
    const lbl = document.getElementById(cfg.labelId);
    if (!sel || !list) return;
    const active = cfg.options.find(function (o) { return o.value === sel.value; }) || cfg.options[0];
    if (lbl && active) lbl.textContent = active.label;
    list.textContent = "";
    cfg.options.forEach(function (opt) {
      const li = document.createElement("li");
      li.className = "surat-combo-option" + (opt.value === sel.value ? " is-active" : "");
      li.textContent = opt.label;
      li.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        sel.value = opt.value;
        renderSelectList(cfg);
        list.classList.add("hidden");
        document.getElementById(cfg.triggerId)?.setAttribute("aria-expanded", "false");
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      });
      list.appendChild(li);
    });
  }

  function setPickerStatus(msg, state) {
    const el = document.getElementById("suratPickerStatus");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("is-error", "is-success");
    if (state === "error") el.classList.add("is-error");
    if (state === "success") el.classList.add("is-success");
  }

  function renderPreview(lastText, nextText) {
    const lastEl = document.getElementById("pickerNomorTerakhir");
    const nextEl = document.getElementById("pickerNomorBerikutnya");
    if (lastEl) lastEl.textContent = lastText;
    if (nextEl) nextEl.textContent = nextText;
  }

  async function fetchPreview() {
    const kode = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim() || "[Kode]";
    const tgl = String(document.getElementById("pickerTanggalSurat")?.value || "").trim() || getTodayLocalIso();
    const tahun = /^\d{4}-\d{2}-\d{2}$/.test(tgl) ? tgl.slice(0, 4) : String(new Date().getFullYear());
    const fallbackNext = kode + "/00X/[Instansi]/" + tahun;
    const token = getToken();
    if (!token) {
      renderPreview("Belum login", fallbackNext);
      return;
    }
    const reqId = ++previewRequestSeq;
    renderPreview("Memuat...", "Memuat...");
    try {
      const res = await window.PortalApi.callModule("getPreviewNomorSurat", token, {
        payload: {
          jenisSurat: normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value),
          tanggalSurat: tgl,
          kodeKlasifikasi: kode === "[Kode]" ? "" : kode
        }
      });
      if (reqId !== previewRequestSeq) return;
      const d = res && res.data;
      if (!d) {
        renderPreview("Tidak tersedia", fallbackNext);
        return;
      }
      renderPreview(
        d.hasArchive && d.lastNoSuratResmi ? d.lastNoSuratResmi : ("Belum ada arsip tahun " + (d.tahun || tahun)),
        d.nextNoSuratResmi || fallbackNext
      );
    } catch (e) {
      if (reqId === previewRequestSeq) renderPreview("Gagal memuat arsip", fallbackNext);
    }
  }

  function schedulePreview() {
    if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
    previewDebounceTimer = setTimeout(fetchPreview, 180);
  }

  function renderKodeList(query) {
    const list = document.getElementById("pickerKodeList");
    if (!list) return;
    const q = String(query || "").trim().toLowerCase();
    const items = Array.isArray(kodeSuratCache) && kodeSuratCache.length > 0
      ? kodeSuratCache
      : [{ kode: serverDefaultSdKode, uraian: "Pendidikan Dasar dan Menengah Pertama" }];

    filteredKodeOptions = q
      ? items.filter(function (it) { return (String(it.kode || "") + " " + String(it.uraian || "")).toLowerCase().includes(q); })
      : items.slice();

    list.textContent = "";
    if (!filteredKodeOptions.length) {
      const li = document.createElement("li");
      li.className = "surat-combo-empty";
      li.textContent = "Tidak ada kode klasifikasi yang cocok.";
      list.appendChild(li);
      return;
    }

    filteredKodeOptions.forEach(function (it, idx) {
      const li = document.createElement("li");
      li.className = "surat-combo-option" + (idx === 0 ? " is-active" : "");
      li.textContent = it.uraian ? (it.kode + " — " + it.uraian) : String(it.kode || "");
      li.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        selectedKodeItem = it;
        document.getElementById("pickerKodeKlasifikasi").value = String(it.kode || "");
        document.getElementById("pickerKodeInput").value = li.textContent;
        closeCustomLists(null);
        schedulePreview();
      });
      list.appendChild(li);
    });
  }

  async function loadKode() {
    if (Array.isArray(kodeSuratCache)) {
      renderKodeList("");
      return;
    }
    const token = getToken();
    if (!token) return;
    try {
      const res = await window.PortalApi.callModule("getKodeSurat", token, {});
      if (res && res.defaultKodeSd) serverDefaultSdKode = String(res.defaultKodeSd).trim() || DEFAULT_SD_KODE;
      kodeSuratCache = Array.isArray(res && res.data) ? res.data : [];
    } catch (e) {
      kodeSuratCache = [];
    }
    renderKodeList("");
  }

  function openModal() {
    document.getElementById("pickerJenisSurat").value = "Surat Keluar";
    document.getElementById("pickerFormatTemplate").value = "STANDAR";
    if (!document.getElementById("pickerTanggalSurat").value) {
      document.getElementById("pickerTanggalSurat").value = getTodayLocalIso();
    }
    document.getElementById("pickerKodeInput").value = "";
    document.getElementById("pickerKodeKlasifikasi").value = "";
    syncPrefix();
    syncJudulVisibility();
    document.getElementById("suratPickerModal").classList.remove("hidden");
    loadKode();
    schedulePreview();
  }

  function closeModal() {
    if (isSuratCreating) return;
    closeCustomLists(null);
    document.getElementById("suratPickerModal").classList.add("hidden");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSuratCreating) return;
    const token = getToken();
    if (!token) return;

    const jenisSurat = normalizeJenisSurat(document.getElementById("pickerJenisSurat").value);
    const formatTemplate = normalizeFormatTemplate(document.getElementById("pickerFormatTemplate").value);
    const tanggalSurat = String(document.getElementById("pickerTanggalSurat").value || "").trim();
    const typedKode = String(document.getElementById("pickerKodeInput").value || "").trim();
    const kodeKlasifikasi = String(document.getElementById("pickerKodeKlasifikasi").value || "").trim() || (typedKode.split("—")[0] || typedKode).trim();
    const judulVisible = formatTemplate === "JUDUL_TENGAH" || jenisSurat === "Surat Keputusan";
    const payload = {
      jenisSurat: jenisSurat,
      formatTemplate: formatTemplate,
      tanggalSurat: tanggalSurat,
      kodeKlasifikasi: kodeKlasifikasi,
      prefixFile: syncPrefix(),
      judulSurat: judulVisible ? String(document.getElementById("pickerJudulSurat").value || "").trim() : "",
      perihal: String(document.getElementById("pickerPerihal").value || "").trim(),
      tujuan: String(document.getElementById("pickerTujuan").value || "").trim(),
      tempatSurat: String(document.getElementById("pickerTempatSurat").value || "").trim()
    };

    if (!payload.kodeKlasifikasi || !payload.tanggalSurat || !payload.perihal) {
      setPickerStatus("Tanggal surat, kode klasifikasi, dan perihal wajib diisi.", "error");
      return;
    }

    isSuratCreating = true;
    const submitBtn = document.getElementById("btnBuatSuratKeEditor");
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "MEMBUAT SURAT..."; }
    setPickerStatus("Menyiapkan nomor surat & dokumen di server...", "neutral");

    try {
      const res = await window.PortalApi.callModule("buatSuratKeluar", token, { payload: payload });
      const info = (res && res.data) || {};
      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(info)); } catch (err) {}
      const params = new URLSearchParams();
      if (info.idSurat) params.set("id", info.idSurat);
      if (info.fileId) params.set("docId", info.fileId);
      if (info.noSuratResmi) params.set("no", info.noSuratResmi);
      window.location.href = params.toString() ? EDITOR_PAGE_URL + "?" + params.toString() : EDITOR_PAGE_URL;
    } catch (err) {
      setPickerStatus(err.message || "Gagal membuat surat.", "error");
      isSuratCreating = false;
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "BUAT SURAT"; }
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

    const jenisCfg = { selectId: "pickerJenisSurat", listId: "pickerJenisSuratList", triggerId: "pickerJenisSuratTrigger", labelId: "pickerJenisSuratLabel", options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; }) };
    const fmtCfg = { selectId: "pickerFormatTemplate", listId: "pickerFormatTemplateList", triggerId: "pickerFormatTemplateTrigger", labelId: "pickerFormatTemplateLabel", options: FORMAT_TEMPLATE_OPTIONS };
    renderSelectList(jenisCfg);
    renderSelectList(fmtCfg);

    document.getElementById("pickerJenisSuratTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("pickerJenisSuratList");
      const open = list.classList.contains("hidden");
      closeCustomLists(open ? "pickerJenisSuratList" : null);
      list.classList.toggle("hidden", !open);
    });
    document.getElementById("pickerFormatTemplateTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("pickerFormatTemplateList");
      const open = list.classList.contains("hidden");
      closeCustomLists(open ? "pickerFormatTemplateList" : null);
      list.classList.toggle("hidden", !open);
    });

    document.getElementById("pickerJenisSurat")?.addEventListener("change", function () { syncPrefix(); syncJudulVisibility(); schedulePreview(); });
    document.getElementById("pickerFormatTemplate")?.addEventListener("change", syncJudulVisibility);
    document.getElementById("pickerTanggalSurat")?.addEventListener("change", schedulePreview);

    const kodeInput = document.getElementById("pickerKodeInput");
    kodeInput?.addEventListener("focus", function () { renderKodeList(kodeInput.value); closeCustomLists("pickerKodeList"); document.getElementById("pickerKodeList").classList.remove("hidden"); });
    kodeInput?.addEventListener("input", function () { document.getElementById("pickerKodeKlasifikasi").value = ""; renderKodeList(kodeInput.value); });
    document.getElementById("btnToggleKodeList")?.addEventListener("click", function () {
      const list = document.getElementById("pickerKodeList");
      const open = list.classList.contains("hidden");
      closeCustomLists(open ? "pickerKodeList" : null);
      if (open) renderKodeList("");
      list.classList.toggle("hidden", !open);
    });
    document.getElementById("btnPresetKodeSd")?.addEventListener("click", function () {
      document.getElementById("pickerKodeKlasifikasi").value = serverDefaultSdKode;
      document.getElementById("pickerKodeInput").value = serverDefaultSdKode + " — Pendidikan Dasar dan Menengah Pertama";
      closeCustomLists(null);
      schedulePreview();
    });

    document.getElementById("btnOpenBuatSurat")?.addEventListener("click", openModal);
    document.getElementById("btnCloseSuratPickerModal")?.addEventListener("click", closeModal);
    document.getElementById("btnBatalPilihSurat")?.addEventListener("click", closeModal);
    document.getElementById("formPilihSurat")?.addEventListener("submit", handleSubmit);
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
