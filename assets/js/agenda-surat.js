(function () {
  const PAGE_SIZE_OPTIONS = [20, 30, 50, 70, 100, 150, 500, "ALL"];
  const TABS = ["SURAT_KELUAR", "SURAT_TUGAS", "SURAT_KEPUTUSAN", "SURAT_MASUK"];
  const ACTIVE_SURAT_KEY = "portal_active_surat";
  const TAB_CREATE_META = {
    SURAT_KELUAR: { label: "+ Buat Surat Keluar", jenisSurat: "Surat Keluar" },
    SURAT_TUGAS: { label: "+ Buat Surat Tugas", jenisSurat: "Surat Tugas" },
    SURAT_KEPUTUSAN: { label: "+ Buat SK", jenisSurat: "Surat Keputusan" },
    SURAT_MASUK: { label: "+ Tambah Surat Masuk", modal: true }
  };

  let allRows = [];
  let activeTab = "SURAT_KELUAR";
  let currentFilteredRows = [];
  let currentPage = 1;
  let pageSize = 20;
  let isLoading = false;
  let feedbackTimer = null;
  let tooltipEl = null;
  const generatingRowKeys = new Set();

  let sortState = {
    key: "default",
    dir: "desc"
  };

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

  function getInitials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderUserHeader(user) {
    const u = user || {};
    const displayName = u.namaLengkap || u.nama || u.username || "Staf Sekolah";
    const nameEl = document.getElementById("agendaUserName");
    const metaEl = document.getElementById("agendaUserMeta");
    const avatarEl = document.getElementById("agendaUserAvatar");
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

  function setSync(text, spinner) {
    const txt = document.getElementById("agendaSyncText");
    const sp = document.getElementById("agendaSpinner");
    if (txt) txt.textContent = text;
    if (sp) sp.classList.toggle("hidden", spinner === false);
  }

  function setRefreshLoading(loading) {
    isLoading = Boolean(loading);
    const btn = document.getElementById("btnRefreshAgenda");
    if (!btn) return;
    btn.disabled = isLoading;
    btn.classList.toggle("is-loading", isLoading);
    btn.setAttribute("aria-busy", isLoading ? "true" : "false");
  }

  function setFeedback(message, durationMs) {
    const el = document.getElementById("agendaFeedback");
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

  function syncTabCreateButton() {
    const btn = document.getElementById("btnTabCreateAgenda");
    if (!btn) return;
    const meta = TAB_CREATE_META[activeTab] || TAB_CREATE_META.SURAT_KELUAR;
    btn.textContent = meta.label;
    btn.setAttribute("data-action-tab", activeTab);
  }

  function formatShortName(rawName) {
    const cleaned = String(rawName || "").trim();
    if (!cleaned || cleaned === "-") return "-";

    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0];

    const first = parts[0];
    const initials = parts
      .slice(1)
      .map(function (part) {
        const match = part.match(/[A-Za-z0-9]/);
        return match ? match[0].toUpperCase() : "";
      })
      .filter(Boolean)
      .join("");

    return initials ? first + " " + initials : first;
  }

  function detectCategory(row) {
    const raw = String(
      row.Jenis_Surat || row.jenisSurat || row.Kategori_Surat || row.Arah_Surat || row.arahSurat || ""
    ).trim().toLowerCase();
    if (raw.includes("masuk")) return "SURAT_MASUK";
    if (raw.includes("tugas") || raw === "st") return "SURAT_TUGAS";
    if (raw.includes("keputusan") || raw === "sk") return "SURAT_KEPUTUSAN";
    return "SURAT_KELUAR";
  }

  function buildSenderInitials(sender) {
    const cleaned = String(sender || "")
      .replace(/[^A-Za-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .filter(function (w) {
        return !["dan", "di", "ke", "dari", "kab", "kabupaten", "kota", "prov", "provinsi", "sd", "sdn", "smp", "sma"].includes(w.toLowerCase());
      });
    if (!cleaned.length) return "INST";
    if (cleaned.length === 1) return cleaned[0].slice(0, 4).toUpperCase();
    return cleaned.slice(0, 4).map(function (w) { return w[0].toUpperCase(); }).join("");
  }

  function getRowIdEntry(row, fallbackIndex) {
    const raw = String(
      row.ID_Entry || row.idEntry || row.ID_Surat || row.idSurat || ""
    ).trim();
    return raw || String(fallbackIndex);
  }

  function getRowUniqueKey(row, fallbackIndex) {
    return String(
      row.ID_Surat ||
      row.idSurat ||
      row.ID_Entry ||
      row.idEntry ||
      row.No_Surat_Resmi ||
      row.noSuratResmi ||
      fallbackIndex
    ).trim();
  }

  function extractYear(text) {
    const m = String(text || "").match(/\b(20\d{2})\b/);
    return m ? m[1] : "";
  }

  function buildKodeArsip(row, fallbackIndex) {
    const existing = String(row.Kode_Arsip || row.kodeArsip || "").trim();
    if (existing) return existing;
    const sender = String(
      row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || row.tujuan || ""
    ).trim();
    const yr = extractYear(row.Tahun || row.Tanggal_Terima || row.Tanggal_Surat) || String(new Date().getFullYear());
    const idRaw = String(row.ID_Entry || row.idEntry || row.File_ID || row.ID_Surat || "");
    const numMatch = idRaw.match(/(\d+)(?!.*\d)/);
    const seq = numMatch ? parseInt(numMatch[1], 10) : fallbackIndex;
    const urut3 = ("000" + String(seq || 1)).slice(-3);
    return buildSenderInitials(sender) + "-" + yr + "-" + urut3;
  }

  function rTanggalTerima(row) {
    return String(row.Tanggal_Terima || row.tanggalTerima || "");
  }

  function getCreatedByRaw(row) {
    return String(row.Dibuat_Oleh || row.dibuatOleh || row.Created_By || row.createdBy || "-").trim() || "-";
  }

  function getUpdatedByRaw(row) {
    return String(row.Diubah_Oleh || row.diubahOleh || row.Updated_By || row.updatedBy || "").trim();
  }

  function getAuditPair(row) {
    const createdRaw = getCreatedByRaw(row);
    const updatedRaw = getUpdatedByRaw(row);
    const createdShort = formatShortName(createdRaw);
    const updatedShort = updatedRaw ? formatShortName(updatedRaw) : "";
    const isDifferent = Boolean(
      updatedRaw &&
      updatedRaw !== "-" &&
      createdRaw.toLowerCase() !== updatedRaw.toLowerCase()
    );
    return {
      createdRaw: createdRaw,
      updatedRaw: updatedRaw || createdRaw,
      createdShort: createdShort,
      updatedShort: updatedShort || createdShort,
      isDifferent: isDifferent
    };
  }

  function getStatusValue(row, tab) {
    if (tab === "SURAT_MASUK") {
      return String(row.Status || row.status || row.Status_Surat || "Belum Disposisi");
    }
    return String(row.Status_Surat || row.statusSurat || row.Status || "Draft");
  }

  function getRowDateValue(row) {
    const raw = String(
      row.Tanggal_Surat || row.tanggalSurat || rTanggalTerima(row) || row.Waktu_Dibuat || ""
    ).trim();
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function parseNomorSuratKey(row) {
    const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "").trim();
    const yearStr = extractYear(noSurat) || extractYear(row.Tanggal_Surat || row.Tanggal_Terima || row.Tahun || "");
    const yearNum = yearStr ? Number(yearStr) : 0;

    const directNoUrut = parseInt(row.No_Urut, 10);
    let seqNum = !Number.isNaN(directNoUrut) && directNoUrut > 0 ? directNoUrut : 0;

    if (!seqNum && noSurat) {
      const slashMatch = noSurat.match(/\/0?(\d{1,4})\//);
      if (slashMatch) {
        seqNum = Number(slashMatch[1]);
      } else {
        const anyNum = noSurat.match(/\b0?(\d{1,4})\b/);
        if (anyNum) seqNum = Number(anyNum[1]);
      }
    }

    const klas = noSurat.split("/")[0] || noSurat;
    return { yearNum: yearNum, seqNum: seqNum, klas: klas };
  }

  function getSortValue(row, key, idx) {
    switch (key) {
      case "id_entry":
        return getRowIdEntry(row, idx + 1);
      case "nomor_surat":
        return parseNomorSuratKey(row);
      case "tanggal_surat":
        return getRowDateValue(row);
      case "tanggal_terima": {
        const p = Date.parse(rTanggalTerima(row));
        return Number.isNaN(p) ? 0 : p;
      }
      case "tujuan":
        return String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "");
      case "pengirim":
        return String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "");
      case "perihal":
        return String(row.Perihal || row.perihal || "");
      case "uraian_tugas":
        return String(row.Uraian_Tugas || row.uraianTugas || row.Perihal || "");
      case "tanggal_berangkat":
        return String(row.Tanggal_Berangkat || row.tanggalBerangkat || "");
      case "tanggal_kembali":
        return String(row.Tanggal_Kembali || row.tanggalKembali || "");
      case "yang_ditugaskan":
        return String(row.Yang_Ditugaskan || row.yangDitugaskan || "");
      case "lokasi_tugas":
        return String(row.Lokasi_Tugas || row.lokasiTugas || "");
      case "kode_arsip":
        return buildKodeArsip(row, idx + 1);
      default:
        return idx;
    }
  }

  function compareValues(a, b, dir) {
    const mult = dir === "asc" ? 1 : -1;
    if (a && b && typeof a === "object" && typeof b === "object" && "yearNum" in a && "seqNum" in a) {
      if (a.yearNum !== b.yearNum) return (a.yearNum - b.yearNum) * mult;
      if (a.seqNum !== b.seqNum) return (a.seqNum - b.seqNum) * mult;
      return String(a.klas).localeCompare(String(b.klas), "id", { numeric: true, sensitivity: "base" }) * mult;
    }
    if (typeof a === "number" && typeof b === "number") {
      return (a - b) * mult;
    }
    return String(a).localeCompare(String(b), "id", { numeric: true, sensitivity: "base" }) * mult;
  }

  function updateTabCounts() {
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim();
    const scoped = yr
      ? allRows.filter(function (r) {
          const tgl = String(r.Tanggal_Surat || r.tanggalSurat || r.Tanggal_Terima || r.tanggalTerima || r.Tahun || "");
          const y = extractYear(tgl);
          return y ? y === yr : tgl.indexOf(yr) !== -1;
        })
      : allRows;

    const counts = { SURAT_KELUAR: 0, SURAT_TUGAS: 0, SURAT_KEPUTUSAN: 0, SURAT_MASUK: 0 };
    scoped.forEach(function (r) {
      const cat = detectCategory(r);
      counts[cat] = (counts[cat] || 0) + 1;
    });

    const setTxt = function (id, n) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(n);
    };
    setTxt("countTabKeluar", counts.SURAT_KELUAR);
    setTxt("countTabTugas", counts.SURAT_TUGAS);
    setTxt("countTabSk", counts.SURAT_KEPUTUSAN);
    setTxt("countTabMasuk", counts.SURAT_MASUK);
  }

  function computeFilteredRows() {
    updateTabCounts();
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim();
    const q = String(document.getElementById("filterCariAgenda")?.value || "").trim().toLowerCase();

    const filtered = allRows.filter(function (row) {
      if (detectCategory(row) !== activeTab) return false;
      if (yr) {
        const tgl = String(row.Tanggal_Surat || row.tanggalSurat || rTanggalTerima(row) || row.Tahun || "");
        const y = extractYear(tgl);
        if (y ? y !== yr : tgl.indexOf(yr) === -1) return false;
      }
      if (q) {
        const hay = JSON.stringify(row).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    const dir = sortState.dir;
    const key = sortState.key;

    return filtered
      .map(function (row, idx) {
        return { row: row, idx: idx };
      })
      .sort(function (a, b) {
        if (key === "default") {
          const ka = parseNomorSuratKey(a.row);
          const kb = parseNomorSuratKey(b.row);
          const numDiff = compareValues(ka, kb, dir);
          if (numDiff !== 0) return numDiff;
          const dateDiff = compareValues(getRowDateValue(a.row), getRowDateValue(b.row), dir);
          if (dateDiff !== 0) return dateDiff;
          return (a.idx - b.idx) * (dir === "asc" ? 1 : -1);
        }
        const diff = compareValues(getSortValue(a.row, key, a.idx), getSortValue(b.row, key, b.idx), dir);
        if (diff !== 0) return diff;
        return (a.idx - b.idx) * (dir === "asc" ? 1 : -1);
      })
      .map(function (item) {
        return item.row;
      });
  }

  function buildSortIconSvg(isSorted, dir) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "agenda-sort-svg");
    svg.setAttribute("width", "11");
    svg.setAttribute("height", "12");
    svg.setAttribute("viewBox", "0 0 12 12");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");

    const stroke = isSorted ? "#fde047" : "currentColor";
    const opUp = isSorted && dir === "desc" ? "0.38" : "1";
    const opDn = isSorted && dir === "asc" ? "0.38" : "1";

    const addChevron = function (d, opacity) {
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", d);
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", "1.5");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("opacity", opacity);
      svg.appendChild(path);
    };

    addChevron("M3.5 4.5L6 2L8.5 4.5", opUp);
    addChevron("M3.5 7.5L6 10L8.5 7.5", opDn);
    return svg;
  }

  function renderLabelLines(container, lines) {
    lines.forEach(function (line, i) {
      if (i > 0) container.appendChild(document.createElement("br"));
      container.appendChild(document.createTextNode(line));
    });
  }

  function makeSortableTh(labelOrLines, sortKey, opts) {
    const th = document.createElement("th");
    if (opts && opts.rowSpan) th.rowSpan = opts.rowSpan;
    if (opts && opts.colSpan) th.colSpan = opts.colSpan;
    if (opts && opts.className) th.className = opts.className;

    const lines = Array.isArray(labelOrLines) ? labelOrLines : [String(labelOrLines || "")];

    if (!sortKey) {
      th.classList.add("agenda-th-static");
      renderLabelLines(th, lines);
      return th;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "agenda-sort-btn";
    const isSorted = sortState.key === sortKey;
    if (isSorted) btn.classList.add("is-sorted");

    const txt = document.createElement("span");
    txt.className = "agenda-sort-label";
    renderLabelLines(txt, lines);

    const ind = document.createElement("span");
    ind.className = "agenda-sort-icon";
    ind.setAttribute("aria-hidden", "true");
    ind.appendChild(buildSortIconSvg(isSorted, sortState.dir));

    btn.appendChild(txt);
    btn.appendChild(ind);
    btn.addEventListener("click", function () {
      if (sortState.key === sortKey) {
        sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      } else {
        sortState.key = sortKey;
        sortState.dir = "asc";
      }
      renderTable(true);
    });

    th.appendChild(btn);
    return th;
  }

  function makeGapTh() {
    const th = document.createElement("th");
    th.rowSpan = 2;
    th.className = "agenda-col-gap agenda-no-print";
    th.setAttribute("aria-hidden", "true");
    return th;
  }

  function renderHead() {
    const thead = document.getElementById("agendaSuratHead");
    if (!thead) return;
    thead.textContent = "";

    const tr1 = document.createElement("tr");
    const tr2 = document.createElement("tr");
    const auditLabel = ["Dibuat Oleh", "Diubah Oleh"];

    if (activeTab === "SURAT_KELUAR") {
      tr1.appendChild(makeSortableTh("No.", "id_entry", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeSortableTh("Nomor Surat", "nomor_surat", { rowSpan: 2, className: "agenda-col-nowrap" }));
      tr1.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat", { rowSpan: 2, className: "agenda-col-date agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Tujuan", "tujuan", { rowSpan: 2, className: "agenda-col-flex" }));
      tr1.appendChild(makeSortableTh("Perihal", "perihal", { rowSpan: 2, className: "agenda-col-flex agenda-col-perihal" }));
      tr1.appendChild(makeSortableTh(auditLabel, null, { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeGapTh());
      tr1.appendChild(makeSortableTh("Aksi", null, { colSpan: 3, className: "agenda-th-center agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Status", null, { className: "agenda-col-status-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Edit", null, { className: "agenda-col-edit-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Doc", null, { className: "agenda-col-doc-sub agenda-no-print" }));
    } else if (activeTab === "SURAT_TUGAS") {
      tr1.appendChild(makeSortableTh("No.", "id_entry", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeSortableTh("Nomor Surat", "nomor_surat", { rowSpan: 2, className: "agenda-col-nowrap" }));
      tr1.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat", { rowSpan: 2, className: "agenda-col-date agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Uraian Tugas", "uraian_tugas", { rowSpan: 2, className: "agenda-col-flex agenda-col-perihal" }));
      tr1.appendChild(makeSortableTh("Tanggal", null, { colSpan: 2, className: "agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Yang Ditugaskan", "yang_ditugaskan", { rowSpan: 2, className: "agenda-col-flex" }));
      tr1.appendChild(makeSortableTh("Lokasi Tugas", "lokasi_tugas", { rowSpan: 2, className: "agenda-col-flex" }));
      tr1.appendChild(makeSortableTh(auditLabel, null, { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeGapTh());
      tr1.appendChild(makeSortableTh("Aksi", null, { colSpan: 3, className: "agenda-th-center agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Berangkat", "tanggal_berangkat", { className: "agenda-col-sub agenda-col-date agenda-th-center" }));
      tr2.appendChild(makeSortableTh("Kembali", "tanggal_kembali", { className: "agenda-col-sub agenda-col-date agenda-th-center" }));
      tr2.appendChild(makeSortableTh("Status", null, { className: "agenda-col-status-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Edit", null, { className: "agenda-col-edit-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Doc", null, { className: "agenda-col-doc-sub agenda-no-print" }));
    } else if (activeTab === "SURAT_KEPUTUSAN") {
      tr1.appendChild(makeSortableTh("No.", "id_entry", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeSortableTh("Nomor Surat", "nomor_surat", { rowSpan: 2, className: "agenda-col-nowrap" }));
      tr1.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat", { rowSpan: 2, className: "agenda-col-date agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Perihal", "perihal", { rowSpan: 2, className: "agenda-col-flex agenda-col-perihal" }));
      tr1.appendChild(makeSortableTh(auditLabel, null, { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeGapTh());
      tr1.appendChild(makeSortableTh("Aksi", null, { colSpan: 3, className: "agenda-th-center agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Status", null, { className: "agenda-col-status-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Edit", null, { className: "agenda-col-edit-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Doc", null, { className: "agenda-col-doc-sub agenda-no-print" }));
    } else {
      tr1.appendChild(makeSortableTh("No.", "id_entry", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeSortableTh("Tanggal Terima", "tanggal_terima", { rowSpan: 2, className: "agenda-col-date agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat", { rowSpan: 2, className: "agenda-col-date agenda-th-center" }));
      tr1.appendChild(makeSortableTh("Nomor Surat", "nomor_surat", { rowSpan: 2, className: "agenda-col-nowrap" }));
      tr1.appendChild(makeSortableTh("Pengirim", "pengirim", { rowSpan: 2, className: "agenda-col-flex" }));
      tr1.appendChild(makeSortableTh("Perihal", "perihal", { rowSpan: 2, className: "agenda-col-flex agenda-col-perihal" }));
      tr1.appendChild(makeSortableTh("Kode Arsip", "kode_arsip", { rowSpan: 2, className: "agenda-col-nowrap" }));
      tr1.appendChild(makeSortableTh(auditLabel, null, { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeGapTh());
      tr1.appendChild(makeSortableTh("Aksi", null, { colSpan: 2, className: "agenda-th-center agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Status", null, { className: "agenda-col-status-sub agenda-no-print" }));
      tr2.appendChild(makeSortableTh("Doc", null, { className: "agenda-col-doc-sub agenda-no-print" }));
    }

    thead.appendChild(tr1);
    thead.appendChild(tr2);
  }

  function ensureTooltipEl() {
    if (tooltipEl) return tooltipEl;
    tooltipEl = document.createElement("div");
    tooltipEl.className = "surat-audit-tooltip hidden";
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function showAuditTooltip(el, pair, createdDate, updatedDate) {
    const tip = ensureTooltipEl();
    const safeCreatedDate = formatDateId(createdDate, { includeTime: true, emptyText: "-" });
    const safeUpdatedDate = formatDateId(updatedDate, { includeTime: true, emptyText: "-" });
    tip.innerHTML =
      "<div class=\"surat-audit-row\"><span class=\"surat-audit-label\">Dibuat:</span><span class=\"surat-audit-val\">" + pair.createdRaw + " (" + safeCreatedDate + ")</span></div>" +
      "<div class=\"surat-audit-row\"><span class=\"surat-audit-label\">Diubah:</span><span class=\"surat-audit-val\">" + pair.updatedRaw + " (" + safeUpdatedDate + ")</span></div>";
    tip.classList.remove("hidden");

    const rect = el.getBoundingClientRect();
    const left = Math.min(window.innerWidth - 360, Math.max(12, rect.left));
    const top = rect.bottom + 6;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function hideAuditTooltip() {
    if (tooltipEl) tooltipEl.classList.add("hidden");
  }

  function addMergedAuditCell(tr, row) {
    const td = document.createElement("td");
    td.className = "agenda-col-audit";
    const pair = getAuditPair(row);

    const stack = document.createElement("div");
    stack.className = "agenda-audit-stack" + (pair.isDifferent ? " is-stacked" : " is-single");

    const primary = document.createElement("div");
    primary.className = "agenda-audit-primary";
    primary.textContent = pair.createdShort;
    stack.appendChild(primary);

    if (pair.isDifferent) {
      const secondary = document.createElement("div");
      secondary.className = "agenda-audit-secondary";
      secondary.textContent = "↺ " + pair.updatedShort;
      stack.appendChild(secondary);
    }

    td.appendChild(stack);
    td.addEventListener("mouseenter", function () {
      showAuditTooltip(
        td,
        pair,
        row.Tanggal_Dibuat || row.Waktu_Dibuat,
        row.Terakhir_Diubah || row.Waktu_Diubah
      );
    });
    td.addEventListener("mouseleave", hideAuditTooltip);
    tr.appendChild(td);
  }

  function addGapTd(tr) {
    const td = document.createElement("td");
    td.className = "agenda-col-gap agenda-no-print";
    tr.appendChild(td);
  }

  function openRowInEditor(row, fallbackIndex) {
    const idSurat = String(row.ID_Surat || row.idSurat || row.ID_Entry || row.idEntry || fallbackIndex || "").trim();
    const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "").trim();
    const fileId = String(row.File_ID || row.fileId || "").trim();
    const fileUrl = String(row.File_URL || row.fileUrl || "").trim();

    const payload = {
      idSurat: idSurat,
      noSuratResmi: noSurat,
      namaFile: String(row.Nama_File || row.namaFile || "").trim(),
      fileId: fileId,
      fileUrl: fileUrl,
      jenisSurat: String(row.Jenis_Surat || row.jenisSurat || "Surat Keluar").trim(),
      formatTemplate: String(row.Format_Template || row.formatTemplate || "STANDAR").trim(),
      judulSurat: String(row.Judul_Surat || row.judulSurat || "").trim(),
      perihal: String(row.Perihal || row.perihal || "").trim(),
      tujuan: String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "").trim(),
      tempatSurat: String(row.Tempat_Surat || row.tempatSurat || "Sungai Kunyit").trim(),
      tanggalSurat: String(row.Tanggal_Surat || row.tanggalSurat || "").trim(),
      tanggalBerangkat: String(row.Tanggal_Berangkat || row.tanggalBerangkat || "").trim(),
      tanggalKembali: String(row.Tanggal_Kembali || row.tanggalKembali || "").trim(),
      yangDitugaskan: String(row.Yang_Ditugaskan || row.yangDitugaskan || "").trim(),
      lokasiTugas: String(row.Lokasi_Tugas || row.lokasiTugas || "").trim()
    };

    try {
      sessionStorage.setItem(ACTIVE_SURAT_KEY, JSON.stringify(payload));
    } catch (e) {}

    const qs = new URLSearchParams();
    if (idSurat) qs.set("id", idSurat);
    if (noSurat) qs.set("no", noSurat);
    if (fileId) qs.set("docId", fileId);
    window.location.href = "editor-surat.html" + (qs.toString() ? "?" + qs.toString() : "");
  }

  async function retryGenerateDoc(row, fallbackIndex, btn) {
    const rowKey = getRowUniqueKey(row, fallbackIndex);
    if (generatingRowKeys.has(rowKey)) return;

    const token = getToken();
    if (!token) {
      setFeedback("Sesi tidak valid. Silakan login ulang.", 3000);
      return;
    }

    generatingRowKeys.add(rowKey);
    const origText = btn ? btn.textContent : "Generate";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Proses...";
    }
    setFeedback("Memproses generate Google Docs untuk " + (row.No_Surat_Resmi || rowKey) + "...", 0);

    const payload = {
      idSurat: String(row.ID_Surat || row.idSurat || row.ID_Entry || row.idEntry || "").trim(),
      noSuratResmi: String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "").trim(),
      fileId: String(row.File_ID || row.fileId || "").trim(),
      jenisSurat: String(row.Jenis_Surat || row.jenisSurat || "Surat Keluar").trim(),
      formatTemplate: String(row.Format_Template || row.formatTemplate || "STANDAR").trim(),
      perihal: String(row.Perihal || row.perihal || "").trim(),
      tujuan: String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "").trim(),
      tanggalSurat: String(row.Tanggal_Surat || row.tanggalSurat || "").trim()
    };

    try {
      const res = await window.PortalApi.callModule("generateDocSurat", token, payload);
      const data = (res && res.data) || res || {};
      const nextUrl = String(data.fileUrl || data.File_URL || "").trim();
      const nextId = String(data.fileId || data.File_ID || row.File_ID || "").trim();

      if (nextId) row.File_ID = nextId;
      if (nextUrl) {
        row.File_URL = nextUrl;
        row.Status_Doc = "OK";
        const user = getUser();
        if (user && (user.namaLengkap || user.username)) {
          row.Diubah_Oleh = user.namaLengkap || user.username;
          row.Terakhir_Diubah = new Date().toISOString().slice(0, 10);
        }
        setFeedback("Google Docs berhasil dibuat untuk " + (payload.noSuratResmi || rowKey) + ".", 3200);
      } else {
        row.Status_Doc = "Gagal";
        setFeedback("Generate Docs belum mengembalikan tautan file. Coba lagi atau edit di Editor.", 4200);
      }
    } catch (e) {
      row.Status_Doc = "Gagal";
      setFeedback("Gagal generate Google Docs (baris agenda tidak digandakan). Silakan coba lagi.", 4200);
    } finally {
      generatingRowKeys.delete(rowKey);
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
      renderTable(false);
    }
  }

  function addActionCells(tr, row, kodeArsip, rowIndex) {
    const tdStatus = document.createElement("td");
    tdStatus.className = "agenda-col-status-sub agenda-no-print";
    const statusVal = getStatusValue(row, activeTab);
    const lower = statusVal.toLowerCase();
    const isDone = lower.includes("selesai") || lower === "final" || lower === "arsip" || lower === "terkirim";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "agenda-status-btn " + (isDone ? "is-done" : "is-pending");
    btn.textContent = statusVal;
    btn.addEventListener("click", function () {
      window.SuratModalUniversal?.handleStatusOrActionClick?.(row, activeTab, kodeArsip, async function (newStatus) {
        row.Status = newStatus;
        row.Status_Surat = newStatus;
        const user = getUser();
        if (user && (user.namaLengkap || user.username)) {
          row.Diubah_Oleh = user.namaLengkap || user.username;
          row.Terakhir_Diubah = new Date().toISOString().slice(0, 10);
        }
        renderTable(false);
        setFeedback("Status diperbarui ke: " + newStatus, 2400);
      });
    });
    tdStatus.appendChild(btn);
    tr.appendChild(tdStatus);

    if (activeTab !== "SURAT_MASUK") {
      const tdEdit = document.createElement("td");
      tdEdit.className = "agenda-col-edit-sub agenda-no-print";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "surat-link-btn agenda-edit-btn";
      editBtn.textContent = "Edit";
      editBtn.title = "Edit isi surat di Rich Text Editor web";
      editBtn.addEventListener("click", function () {
        openRowInEditor(row, rowIndex);
      });
      tdEdit.appendChild(editBtn);
      tr.appendChild(tdEdit);
    }

    const tdDoc = document.createElement("td");
    tdDoc.className = "agenda-col-doc-sub agenda-no-print";
    const fileUrl = String(row.File_URL || row.fileUrl || "").trim();

    if (activeTab === "SURAT_MASUK") {
      if (fileUrl) {
        const a = document.createElement("a");
        a.className = "surat-link-btn";
        a.href = fileUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "Buka";
        tdDoc.appendChild(a);
      } else {
        tdDoc.textContent = "-";
      }
    } else if (fileUrl) {
      const a = document.createElement("a");
      a.className = "surat-link-btn agenda-doc-btn is-ready";
      a.href = fileUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Docs";
      a.title = "Buka hasil Google Docs di tab baru";
      tdDoc.appendChild(a);
    } else {
      const rowKey = getRowUniqueKey(row, rowIndex);
      const genBtn = document.createElement("button");
      genBtn.type = "button";
      genBtn.className = "surat-link-btn agenda-doc-btn is-generate";
      genBtn.textContent = generatingRowKeys.has(rowKey) ? "Proses..." : "Generate";
      genBtn.disabled = generatingRowKeys.has(rowKey);
      genBtn.title = "Generate Google Docs tanpa menambah baris agenda";
      genBtn.addEventListener("click", function () {
        retryGenerateDoc(row, rowIndex, genBtn);
      });
      tdDoc.appendChild(genBtn);
    }
    tr.appendChild(tdDoc);
  }

  function renderPagination(totalRows) {
    const infoEl = document.getElementById("agendaPaginationInfo");
    const pageEl = document.getElementById("agendaPageIndicator");
    const prevBtn = document.getElementById("btnAgendaPrevPage");
    const nextBtn = document.getElementById("btnAgendaNextPage");

    const effectiveSize = pageSize === "ALL" ? Math.max(1, totalRows) : pageSize;
    const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    if (infoEl) {
      if (totalRows === 0) {
        infoEl.textContent = "0 data";
      } else {
        const startIdx = (currentPage - 1) * effectiveSize + 1;
        const endIdx = Math.min(totalRows, currentPage * effectiveSize);
        infoEl.textContent = "Menampilkan " + startIdx + "–" + endIdx + " dari " + totalRows + " data";
      }
    }
    if (pageEl) pageEl.textContent = "Hal. " + currentPage + " / " + totalPages;
    if (prevBtn) prevBtn.disabled = currentPage <= 1 || totalRows === 0 || pageSize === "ALL";
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages || totalRows === 0 || pageSize === "ALL";
  }

  function updatePrintMeta(count) {
    const titles = {
      SURAT_KELUAR: "BUKU AGENDA SURAT KELUAR",
      SURAT_TUGAS: "BUKU AGENDA SURAT TUGAS",
      SURAT_KEPUTUSAN: "BUKU AGENDA SURAT KEPUTUSAN",
      SURAT_MASUK: "BUKU AGENDA SURAT MASUK"
    };
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim() || "Semua Tahun";
    const tEl = document.getElementById("agendaPrintTitle");
    const mEl = document.getElementById("agendaPrintMeta");
    if (tEl) tEl.textContent = titles[activeTab] || "BUKU AGENDA SURAT";
    if (mEl) mEl.textContent = "Tahun: " + yr + " • Urutan: " + sortState.dir.toUpperCase() + " • Jumlah baris: " + count;
  }

  function renderTable(resetPage) {
    renderHead();
    const tbody = document.getElementById("agendaSuratBody");
    if (!tbody) return;

    currentFilteredRows = computeFilteredRows();
    const totalRows = currentFilteredRows.length;
    if (resetPage) currentPage = 1;

    const effectiveSize = pageSize === "ALL" ? Math.max(1, totalRows) : pageSize;
    const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * effectiveSize;
    const pageRows = currentFilteredRows.slice(startIdx, startIdx + effectiveSize);
    updatePrintMeta(totalRows);

    tbody.textContent = "";
    const colCount = activeTab === "SURAT_TUGAS" ? 13 : (activeTab === "SURAT_MASUK" ? 10 : 11);

    if (!pageRows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = colCount;
      td.className = "surat-combo-empty";
      td.textContent = "Belum ada data agenda untuk kategori ini.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      renderPagination(0);
      return;
    }

    const addCell = function (tr, text, className) {
      const td = document.createElement("td");
      td.textContent = text;
      if (className) td.className = className;
      tr.appendChild(td);
      return td;
    };

    pageRows.forEach(function (row, idx) {
      const tr = document.createElement("tr");
      const noUrut = String(startIdx + idx + 1);
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = formatDateId(row.Tanggal_Surat || row.tanggalSurat || "", { emptyText: "-" });
      const perihal = String(row.Perihal || row.perihal || "-");
      const kodeArsip = buildKodeArsip(row, startIdx + idx + 1);

      if (activeTab === "SURAT_KELUAR") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, noSurat, "agenda-col-nowrap");
        addCell(tr, tglSurat, "agenda-col-date");
        addCell(tr, String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "-"), "agenda-col-flex");
        addCell(tr, perihal, "agenda-col-flex agenda-col-perihal");
      } else if (activeTab === "SURAT_TUGAS") {
        const tglBerangkat = formatDateId(row.Tanggal_Berangkat || row.tanggalBerangkat || "", { emptyText: "-" });
        const tglKembali = formatDateId(row.Tanggal_Kembali || row.tanggalKembali || "", { emptyText: "-" });
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, noSurat, "agenda-col-nowrap");
        addCell(tr, tglSurat, "agenda-col-date");
        addCell(tr, String(row.Uraian_Tugas || row.uraianTugas || row.Perihal || "-"), "agenda-col-flex agenda-col-perihal");
        addCell(tr, tglBerangkat, "agenda-col-sub agenda-col-date");
        addCell(tr, tglKembali, "agenda-col-sub agenda-col-date");
        addCell(tr, String(row.Yang_Ditugaskan || row.yangDitugaskan || "-"), "agenda-col-flex");
        addCell(tr, String(row.Lokasi_Tugas || row.lokasiTugas || "-"), "agenda-col-flex");
      } else if (activeTab === "SURAT_KEPUTUSAN") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, noSurat, "agenda-col-nowrap");
        addCell(tr, tglSurat, "agenda-col-date");
        addCell(tr, perihal, "agenda-col-flex agenda-col-perihal");
      } else {
        const pengirim = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "-");
        const tglTerima = formatDateId(row.Tanggal_Terima || row.tanggalTerima || "", { emptyText: "-" });
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, tglTerima, "agenda-col-date");
        addCell(tr, tglSurat, "agenda-col-date");
        addCell(tr, noSurat, "agenda-col-nowrap");
        addCell(tr, pengirim, "agenda-col-flex");
        addCell(tr, perihal, "agenda-col-flex agenda-col-perihal");
        addCell(tr, kodeArsip, "agenda-col-kode-arsip");
      }

      addMergedAuditCell(tr, row);
      addGapTd(tr);
      addActionCells(tr, row, kodeArsip, startIdx + idx + 1);
      tbody.appendChild(tr);
    });

    renderPagination(totalRows);
  }

  function formatTimestampForFilename(date) {
    const d = date instanceof Date ? date : new Date();
    return (
      d.getFullYear() +
      pad2(d.getMonth() + 1) +
      pad2(d.getDate()) +
      "-" +
      pad2(d.getHours()) +
      pad2(d.getMinutes())
    );
  }

  function exportExcelXml() {
    const rows = computeFilteredRows();
    if (!rows.length) {
      setFeedback("Tidak ada data untuk diunduh ke Excel.", 2500);
      return;
    }

    const esc = function (v) {
      return String(v === null || v === undefined ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    };

    const titles = {
      SURAT_KELUAR: "BUKU AGENDA SURAT KELUAR",
      SURAT_TUGAS: "BUKU AGENDA SURAT TUGAS",
      SURAT_KEPUTUSAN: "BUKU AGENDA SURAT KEPUTUSAN",
      SURAT_MASUK: "BUKU AGENDA SURAT MASUK"
    };
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim() || "Semua Tahun";
    const now = new Date();
    const stamp = formatTimestampForFilename(now);

    const headers = activeTab === "SURAT_KELUAR"
      ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Tujuan", "Perihal", "Dibuat Oleh", "Diubah Oleh", "Status", "Link Dokumen"]
      : activeTab === "SURAT_TUGAS"
        ? ["No.", "Nomor Surat", "Tanggal Surat", "Uraian Tugas", "Tanggal Berangkat", "Tanggal Kembali", "Yang Ditugaskan", "Lokasi Tugas", "Dibuat Oleh", "Diubah Oleh", "Status"]
        : activeTab === "SURAT_KEPUTUSAN"
          ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Perihal", "Dibuat Oleh", "Diubah Oleh", "Status"]
          : ["No.", "Tanggal Terima", "Tanggal Surat", "Nomor Surat", "Pengirim", "Perihal", "Kode Arsip", "Dibuat Oleh", "Diubah Oleh", "Status"];

    const stylesXml =
      "<Styles>" +
      "<Style ss:ID=\"Default\" ss:Name=\"Normal\"><Alignment ss:Vertical=\"Center\" ss:WrapText=\"1\"/><Font ss:FontName=\"Calibri\" ss:Size=\"10\" ss:Color=\"#0F172A\"/></Style>" +
      "<Style ss:ID=\"TitleStyle\"><Alignment ss:Horizontal=\"Left\" ss:Vertical=\"Center\"/><Font ss:FontName=\"Calibri\" ss:Size=\"14\" ss:Bold=\"1\" ss:Color=\"#172554\"/></Style>" +
      "<Style ss:ID=\"MetaStyle\"><Alignment ss:Horizontal=\"Left\" ss:Vertical=\"Center\"/><Font ss:FontName=\"Calibri\" ss:Size=\"9.5\" ss:Italic=\"1\" ss:Color=\"#475569\"/></Style>" +
      "<Style ss:ID=\"HeaderStyle\"><Alignment ss:Horizontal=\"Center\" ss:Vertical=\"Center\" ss:WrapText=\"1\"/><Font ss:FontName=\"Calibri\" ss:Size=\"10\" ss:Bold=\"1\" ss:Color=\"#FFFFFF\"/><Interior ss:Color=\"#172554\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"2\" ss:Color=\"#EAB308\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#334155\"/></Borders></Style>" +
      "<Style ss:ID=\"CellEven\"><Alignment ss:Vertical=\"Center\" ss:WrapText=\"1\"/><Interior ss:Color=\"#FFFFFF\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "<Style ss:ID=\"CellOdd\"><Alignment ss:Vertical=\"Center\" ss:WrapText=\"1\"/><Interior ss:Color=\"#F8FAFC\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "<Style ss:ID=\"CenterEven\"><Alignment ss:Horizontal=\"Center\" ss:Vertical=\"Center\"/><Interior ss:Color=\"#FFFFFF\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "<Style ss:ID=\"CenterOdd\"><Alignment ss:Horizontal=\"Center\" ss:Vertical=\"Center\"/><Interior ss:Color=\"#F8FAFC\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "<Style ss:ID=\"StatusPending\"><Alignment ss:Horizontal=\"Center\" ss:Vertical=\"Center\"/><Font ss:FontName=\"Calibri\" ss:Size=\"9.5\" ss:Bold=\"1\" ss:Color=\"#92400E\"/><Interior ss:Color=\"#FEF3C7\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "<Style ss:ID=\"StatusDone\"><Alignment ss:Horizontal=\"Center\" ss:Vertical=\"Center\"/><Font ss:FontName=\"Calibri\" ss:Size=\"9.5\" ss:Bold=\"1\" ss:Color=\"#166534\"/><Interior ss:Color=\"#DCFCE7\" ss:Pattern=\"Solid\"/><Borders><Border ss:Position=\"Bottom\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#CBD5E1\"/><Border ss:Position=\"Right\" ss:LineStyle=\"Continuous\" ss:Weight=\"1\" ss:Color=\"#E2E8F0\"/></Borders></Style>" +
      "</Styles>";

    const colsXml = headers.map(function (h) {
      const lower = h.toLowerCase();
      const width = lower.includes("no.") ? 42
        : lower.includes("perihal") || lower.includes("uraian") ? 240
        : lower.includes("nomor") || lower.includes("kode") ? 145
        : lower.includes("tanggal") ? 95
        : lower.includes("status") ? 115
        : 135;
      return "<Column ss:AutoFitWidth=\"0\" ss:Width=\"" + width + "\"/>";
    }).join("");

    const xmlRows = [
      "<Row ss:Height=\"26\"><Cell ss:MergeAcross=\"" + (headers.length - 1) + "\" ss:StyleID=\"TitleStyle\"><Data ss:Type=\"String\">SD NEGERI 02 SUNGAI KUNYIT — " + esc(titles[activeTab] || "AGENDA SURAT") + "</Data></Cell></Row>",
      "<Row ss:Height=\"18\"><Cell ss:MergeAcross=\"" + (headers.length - 1) + "\" ss:StyleID=\"MetaStyle\"><Data ss:Type=\"String\">Tahun: " + esc(yr) + " | Diunduh: " + esc(now.toLocaleString("id-ID")) + " | Jumlah: " + rows.length + " data</Data></Cell></Row>",
      "<Row ss:Height=\"28\">" + headers.map(function (h) {
        return "<Cell ss:StyleID=\"HeaderStyle\"><Data ss:Type=\"String\">" + esc(h) + "</Data></Cell>";
      }).join("") + "</Row>"
    ];

    rows.forEach(function (row, i) {
      const isOdd = i % 2 === 1;
      const noUrut = String(i + 1);
      const kodeKlas = String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "-");
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = formatDateId(row.Tanggal_Surat || row.tanggalSurat || "", { emptyText: "-" });
      const perihal = String(row.Perihal || row.perihal || "-");
      const dibuat = formatShortName(getCreatedByRaw(row));
      const diubah = formatShortName(getUpdatedByRaw(row) || getCreatedByRaw(row));
      const statusVal = getStatusValue(row, activeTab);
      const lowerSt = statusVal.toLowerCase();
      const isDone = lowerSt.includes("selesai") || lowerSt === "final" || lowerSt === "arsip" || lowerSt === "terkirim";
      const statusStyle = isDone ? "StatusDone" : "StatusPending";

      const vals = activeTab === "SURAT_KELUAR"
        ? [noUrut, kodeKlas, noSurat, tglSurat, String(row.Tujuan_Atau_Asal || row.tujuan || "-"), perihal, dibuat, diubah, statusVal, String(row.File_URL || "")]
        : activeTab === "SURAT_TUGAS"
          ? [
              noUrut,
              noSurat,
              tglSurat,
              String(row.Uraian_Tugas || perihal),
              formatDateId(row.Tanggal_Berangkat || row.tanggalBerangkat || "", { emptyText: "-" }),
              formatDateId(row.Tanggal_Kembali || row.tanggalKembali || "", { emptyText: "-" }),
              String(row.Yang_Ditugaskan || "-"),
              String(row.Lokasi_Tugas || "-"),
              dibuat,
              diubah,
              statusVal
            ]
          : activeTab === "SURAT_KEPUTUSAN"
            ? [noUrut, kodeKlas, noSurat, tglSurat, perihal, dibuat, diubah, statusVal]
            : [
                noUrut,
                formatDateId(row.Tanggal_Terima || row.tanggalTerima || "", { emptyText: "-" }),
                tglSurat,
                noSurat,
                String(row.Pengirim || row.Asal_Surat || "-"),
                perihal,
                buildKodeArsip(row, i + 1),
                dibuat,
                diubah,
                statusVal
              ];

      const cellsXml = vals.map(function (v, idxCol) {
        let styleId = isOdd ? "CellOdd" : "CellEven";
        if (idxCol === vals.length - 1 && activeTab !== "SURAT_KELUAR") {
          styleId = statusStyle;
        } else if (idxCol === vals.length - 2 && activeTab === "SURAT_KELUAR") {
          styleId = statusStyle;
        } else if (idxCol === 0 || headers[idxCol].toLowerCase().includes("tanggal")) {
          styleId = isOdd ? "CenterOdd" : "CenterEven";
        }
        return "<Cell ss:StyleID=\"" + styleId + "\"><Data ss:Type=\"String\">" + esc(v) + "</Data></Cell>";
      }).join("");

      xmlRows.push("<Row ss:Height=\"22\">" + cellsXml + "</Row>");
    });

    const xml =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
      "<Workbook xmlns=\"urn:schemas-microsoft-com:office:spreadsheet\" xmlns:ss=\"urn:schemas-microsoft-com:office:spreadsheet\">" +
      stylesXml +
      "<Worksheet ss:Name=\"" + esc(activeTab.slice(0, 31)) + "\"><Table>" + colsXml + xmlRows.join("") + "</Table></Worksheet></Workbook>";

    const blob = new Blob(["\ufeff" + xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Agenda_" + activeTab + "_" + stamp + ".xls";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  async function loadAgenda(opts) {
    if (isLoading) return;
    const isManual = Boolean(opts && opts.manual);
    const token = getToken();
    if (!token) return;

    setRefreshLoading(true);
    setSync(isManual ? "Memuat ulang agenda..." : "Memuat agenda...", true);

    try {
      const res = await window.PortalApi.callModule("getArsipSurat", token, { limit: 500 });
      allRows = Array.isArray(res && res.data) ? res.data : (Array.isArray(res && res.rows) ? res.rows : []);
      renderTable(true);
      setSync("Agenda siap (" + allRows.length + " total data)", false);
      if (isManual) setFeedback("Agenda diperbarui.", 2200);
    } catch (e) {
      allRows = [];
      renderTable(true);
      setSync("Mode agenda siap (arsip belum tersedia)", false);
      if (isManual) setFeedback("Gagal memuat ulang agenda.", 2800);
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
    syncTabCreateButton();

    window.SuratModalUniversal?.setAfterMutationCallback?.(function (msg, isError) {
      setFeedback(msg || (isError ? "Terjadi kesalahan." : "Perubahan tersimpan."), isError ? 4000 : 2800);
      if (!isError) loadAgenda({ manual: false });
    });

    const yrEl = document.getElementById("filterTahunAgenda");
    if (yrEl && !yrEl.value) yrEl.value = String(new Date().getFullYear());

    document.querySelectorAll(".agenda-tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const tab = btn.getAttribute("data-tab");
        if (!TABS.includes(tab)) return;
        activeTab = tab;
        sortState = { key: "default", dir: "desc" };
        document.querySelectorAll(".agenda-tab-btn").forEach(function (b) {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        syncTabCreateButton();
        renderTable(true);
      });
    });

    document.getElementById("btnTabCreateAgenda")?.addEventListener("click", function () {
      const meta = TAB_CREATE_META[activeTab] || TAB_CREATE_META.SURAT_KELUAR;
      if (meta.modal) {
        window.SuratModalUniversal?.openSuratMasukModal?.();
      } else {
        window.SuratModalUniversal?.openSuratKeluarModal?.({
          context: "AGENDA",
          jenisSurat: meta.jenisSurat
        });
      }
    });

    const pageSizeSelect = document.getElementById("agendaPageSizeSelect");
    pageSizeSelect?.addEventListener("change", function () {
      const raw = pageSizeSelect.value;
      if (raw === "ALL") {
        pageSize = "ALL";
      } else {
        const n = parseInt(raw, 10);
        pageSize = PAGE_SIZE_OPTIONS.indexOf(n) !== -1 ? n : 20;
      }
      renderTable(true);
    });

    document.getElementById("btnAgendaPrevPage")?.addEventListener("click", function () {
      if (currentPage > 1) {
        currentPage -= 1;
        renderTable(false);
      }
    });
    document.getElementById("btnAgendaNextPage")?.addEventListener("click", function () {
      const effectiveSize = pageSize === "ALL" ? Math.max(1, currentFilteredRows.length) : pageSize;
      const totalPages = Math.max(1, Math.ceil(currentFilteredRows.length / effectiveSize));
      if (currentPage < totalPages) {
        currentPage += 1;
        renderTable(false);
      }
    });

    document.getElementById("btnRefreshAgenda")?.addEventListener("click", function () { loadAgenda({ manual: true }); });
    document.getElementById("filterTahunAgenda")?.addEventListener("input", function () { renderTable(true); });
    document.getElementById("filterCariAgenda")?.addEventListener("input", function () { renderTable(true); });
    document.getElementById("btnPrintAgenda")?.addEventListener("click", function () { window.print(); });
    document.getElementById("btnExcelAgenda")?.addEventListener("click", exportExcelXml);
    document.getElementById("btnLogout")?.addEventListener("click", function () { window.PortalAuth.logout(); });

    try {
      const verified = await window.PortalAuth.requireAuth(true);
      if (verified) renderUserHeader(verified);
    } catch (e) {}

    loadAgenda({ manual: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
