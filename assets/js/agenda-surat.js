(function () {
  const PAGE_SIZE_OPTIONS = [20, 30, 50, 70, 100, 150, 500, "ALL"];
  const TABS = ["SURAT_KELUAR", "SURAT_TUGAS", "SURAT_KEPUTUSAN", "SURAT_MASUK"];
  const TAB_CREATE_META = {
    SURAT_KELUAR: { label: "+ Buat Surat Keluar", href: "persuratan.html?create=SURAT_KELUAR&template=STANDAR" },
    SURAT_TUGAS: { label: "+ Buat Surat Tugas", href: "persuratan.html?create=SURAT_TUGAS&template=TENGAH" },
    SURAT_KEPUTUSAN: { label: "+ Buat SK", href: "persuratan.html?create=SURAT_KEPUTUSAN&template=TENGAH" },
    SURAT_MASUK: { label: "+ Tambah Surat Masuk", modal: true }
  };

  let allRows = [];
  let activeTab = "SURAT_KELUAR";
  let currentFilteredRows = [];
  let currentPage = 1;
  let pageSize = 20;
  let isLoading = false;
  let isSavingMasuk = false;
  let isPrintMode = false;
  let feedbackTimer = null;

  let sortState = {
    key: "default",
    dir: "desc"
  };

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
        return !["dan", "di", "ke", "dari", "kab", "kabupaten", "kota", "prov", "provinsi"].includes(w.toLowerCase());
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

  function buildKodeArsip(row, fallbackIndex) {
    const existing = String(row.Kode_Arsip || row.kodeArsip || "").trim();
    if (existing) return existing;
    const sender = String(
      row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || row.tujuan || ""
    ).trim();
    const idEntry = getRowIdEntry(row, fallbackIndex);
    return buildSenderInitials(sender) + "-" + idEntry;
  }

  function extractYear(text) {
    const m = String(text || "").match(/\b(20\d{2})\b/);
    return m ? m[1] : "";
  }

  function rTanggalTerima(row) {
    return String(row.Tanggal_Terima || row.tanggalTerima || "");
  }

  function getCreatedByRaw(row) {
    return String(row.Dibuat_Oleh || row.dibuatOleh || row.Created_By || row.createdBy || "-");
  }

  function getUpdatedByRaw(row) {
    return String(row.Diubah_Oleh || row.diubahOleh || row.Updated_By || row.updatedBy || "-");
  }

  function getStatusValue(row, tab) {
    if (tab === "SURAT_MASUK") {
      return String(row.Status || row.status || row.Status_Surat || "Diterima");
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

  function getSortValue(row, key, idx) {
    switch (key) {
      case "id_entry":
        return getRowIdEntry(row, idx + 1);
      case "kode_klasifikasi":
        return String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "");
      case "nomor_surat":
        return String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "");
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
      case "diteruskan":
        return String(row.Diteruskan_Kepada || row.diteruskanKepada || "");
      case "kode_arsip":
        return buildKodeArsip(row, idx + 1);
      case "dibuat_oleh":
        return formatShortName(getCreatedByRaw(row));
      case "diubah_oleh":
        return formatShortName(getUpdatedByRaw(row));
      case "status":
        return getStatusValue(row, activeTab);
      default:
        return idx;
    }
  }

  function compareValues(a, b, dir) {
    const mult = dir === "asc" ? 1 : -1;
    if (typeof a === "number" && typeof b === "number") {
      return (a - b) * mult;
    }
    return String(a).localeCompare(String(b), "id", { numeric: true, sensitivity: "base" }) * mult;
  }

  function getEffectiveSortDir() {
    if (isPrintMode) {
      if (sortState.key === "default") return "asc";
      return sortState.dir === "desc" ? "asc" : "desc";
    }
    return sortState.dir;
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

    const dir = getEffectiveSortDir();
    const key = sortState.key;

    return filtered
      .map(function (row, idx) {
        return { row: row, idx: idx };
      })
      .sort(function (a, b) {
        if (key === "default") {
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

  function makeSortableTh(label, sortKey, opts) {
    const th = document.createElement("th");
    if (opts && opts.rowSpan) th.rowSpan = opts.rowSpan;
    if (opts && opts.colSpan) th.colSpan = opts.colSpan;
    if (opts && opts.className) th.className = opts.className;

    if (!sortKey) {
      th.textContent = label;
      return th;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "agenda-sort-btn";
    const isSorted = sortState.key === sortKey;
    if (isSorted) btn.classList.add("is-sorted");

    const txt = document.createElement("span");
    txt.textContent = label;

    const ind = document.createElement("span");
    ind.className = "agenda-sort-indicator";
    ind.textContent = isSorted ? (sortState.dir === "asc" ? "▲" : "▼") : "⇅";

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

  function renderHead() {
    const thead = document.getElementById("agendaSuratHead");
    if (!thead) return;
    thead.textContent = "";

    if (activeTab === "SURAT_KELUAR") {
      const tr = document.createElement("tr");
      tr.appendChild(makeSortableTh("No.", "id_entry", { className: "agenda-col-no" }));
      tr.appendChild(makeSortableTh("Kode Klasifikasi", "kode_klasifikasi"));
      tr.appendChild(makeSortableTh("Nomor Surat", "nomor_surat"));
      tr.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat"));
      tr.appendChild(makeSortableTh("Tujuan", "tujuan"));
      tr.appendChild(makeSortableTh("Perihal", "perihal"));
      tr.appendChild(makeSortableTh("Dibuat Oleh", "dibuat_oleh", { className: "agenda-col-audit" }));
      tr.appendChild(makeSortableTh("Diubah Oleh", "diubah_oleh", { className: "agenda-col-audit" }));
      tr.appendChild(makeSortableTh("Status", "status", { className: "agenda-col-status" }));
      tr.appendChild(makeSortableTh("Dokumen", null, { className: "agenda-col-doc" }));
      tr.appendChild(makeSortableTh("Aksi", null, { className: "agenda-col-aksi agenda-no-print" }));
      thead.appendChild(tr);
      return;
    }

    if (activeTab === "SURAT_TUGAS") {
      const tr1 = document.createElement("tr");
      tr1.appendChild(makeSortableTh("No.", "id_entry", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeSortableTh("Nomor Surat", "nomor_surat", { rowSpan: 2 }));
      tr1.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat", { rowSpan: 2 }));
      tr1.appendChild(makeSortableTh("Uraian Tugas", "uraian_tugas", { rowSpan: 2 }));
      tr1.appendChild(makeSortableTh("Tanggal", null, { colSpan: 2 }));
      tr1.appendChild(makeSortableTh("Yang Ditugaskan", "yang_ditugaskan", { rowSpan: 2 }));
      tr1.appendChild(makeSortableTh("Lokasi Tugas", "lokasi_tugas", { rowSpan: 2 }));
      tr1.appendChild(makeSortableTh("Dibuat Oleh", "dibuat_oleh", { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeSortableTh("Diubah Oleh", "diubah_oleh", { rowSpan: 2, className: "agenda-col-audit" }));
      tr1.appendChild(makeSortableTh("Status", "status", { rowSpan: 2, className: "agenda-col-status" }));
      tr1.appendChild(makeSortableTh("Aksi", null, { rowSpan: 2, className: "agenda-col-aksi agenda-no-print" }));

      const tr2 = document.createElement("tr");
      tr2.appendChild(makeSortableTh("Berangkat", "tanggal_berangkat", { className: "agenda-col-sub" }));
      tr2.appendChild(makeSortableTh("Kembali", "tanggal_kembali", { className: "agenda-col-sub" }));

      thead.appendChild(tr1);
      thead.appendChild(tr2);
      return;
    }

    if (activeTab === "SURAT_KEPUTUSAN") {
      const tr = document.createElement("tr");
      tr.appendChild(makeSortableTh("No.", "id_entry", { className: "agenda-col-no" }));
      tr.appendChild(makeSortableTh("Kode Klasifikasi", "kode_klasifikasi"));
      tr.appendChild(makeSortableTh("Nomor Surat", "nomor_surat"));
      tr.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat"));
      tr.appendChild(makeSortableTh("Perihal", "perihal"));
      tr.appendChild(makeSortableTh("Dibuat Oleh", "dibuat_oleh", { className: "agenda-col-audit" }));
      tr.appendChild(makeSortableTh("Diubah Oleh", "diubah_oleh", { className: "agenda-col-audit" }));
      tr.appendChild(makeSortableTh("Status", "status", { className: "agenda-col-status" }));
      tr.appendChild(makeSortableTh("Aksi", null, { className: "agenda-col-aksi agenda-no-print" }));
      thead.appendChild(tr);
      return;
    }

    const tr = document.createElement("tr");
    tr.appendChild(makeSortableTh("No.", "id_entry", { className: "agenda-col-no" }));
    tr.appendChild(makeSortableTh("Tanggal Terima", "tanggal_terima"));
    tr.appendChild(makeSortableTh("Tanggal Surat", "tanggal_surat"));
    tr.appendChild(makeSortableTh("Nomor Surat", "nomor_surat"));
    tr.appendChild(makeSortableTh("Pengirim", "pengirim"));
    tr.appendChild(makeSortableTh("Perihal", "perihal"));
    tr.appendChild(makeSortableTh("Diteruskan Kepada", "diteruskan"));
    tr.appendChild(makeSortableTh("Kode Arsip", "kode_arsip"));
    tr.appendChild(makeSortableTh("Dibuat Oleh", "dibuat_oleh", { className: "agenda-col-audit" }));
    tr.appendChild(makeSortableTh("Diubah Oleh", "diubah_oleh", { className: "agenda-col-audit" }));
    tr.appendChild(makeSortableTh("Status", "status", { className: "agenda-col-status" }));
    tr.appendChild(makeSortableTh("Aksi", null, { className: "agenda-col-aksi agenda-no-print" }));
    thead.appendChild(tr);
  }

  function updateMasukKodePreview() {
    const input = document.getElementById("masukKodeArsipPreview");
    if (!input) return;
    const pengirim = document.getElementById("masukPengirim")?.value || "";
    const tahun = document.getElementById("masukTahun")?.value || new Date().getFullYear();
    const prefix = buildSenderInitials(pengirim);
    input.value = prefix + "-" + tahun + "-AUTO";
  }

  function openSuratMasukModal() {
    const modal = document.getElementById("suratMasukModal");
    if (!modal) return;
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const yrEl = document.getElementById("masukTahun");
    const tglTerimaEl = document.getElementById("masukTanggalTerima");
    const tglSuratEl = document.getElementById("masukTanggalSurat");
    const statusEl = document.getElementById("masukStatus");
    const sifatEl = document.getElementById("masukSifat");

    if (yrEl) yrEl.value = String(now.getFullYear());
    if (tglTerimaEl) tglTerimaEl.value = todayIso;
    if (tglSuratEl) tglSuratEl.value = todayIso;
    if (statusEl) statusEl.value = "Diterima";
    if (sifatEl) sifatEl.value = "Biasa";
    updateMasukKodePreview();
    modal.classList.remove("hidden");
  }

  function closeSuratMasukModal() {
    document.getElementById("suratMasukModal")?.classList.add("hidden");
  }

  async function submitSuratMasuk(e) {
    e.preventDefault();
    if (isSavingMasuk) return;

    const token = getToken();
    const user = getUser();
    const actor = user.namaLengkap || user.nama || user.username || "PTK";

    const payload = {
      Tahun: Number(document.getElementById("masukTahun")?.value || new Date().getFullYear()),
      Tanggal_Terima: String(document.getElementById("masukTanggalTerima")?.value || "").trim(),
      Tanggal_Surat: String(document.getElementById("masukTanggalSurat")?.value || "").trim(),
      Nomor_Surat: String(document.getElementById("masukNomorSurat")?.value || "").trim(),
      Pengirim: String(document.getElementById("masukPengirim")?.value || "").trim(),
      Perihal: String(document.getElementById("masukPerihal")?.value || "").trim(),
      Sifat_Surat: String(document.getElementById("masukSifat")?.value || "Biasa").trim(),
      Diteruskan_Kepada: String(document.getElementById("masukDiteruskan")?.value || "").trim(),
      Catatan_Disposisi: String(document.getElementById("masukCatatanDisposisi")?.value || "").trim(),
      Status: String(document.getElementById("masukStatus")?.value || "Diterima").trim(),
      File_URL: String(document.getElementById("masukFileUrl")?.value || "").trim(),
      Dibuat_Oleh: actor,
      Diubah_Oleh: actor
    };

    if (!payload.Nomor_Surat || !payload.Pengirim || !payload.Perihal) {
      setFeedback("Nomor surat, pengirim, dan perihal wajib diisi.", 3000);
      return;
    }

    const btnSave = document.getElementById("btnSimpanSuratMasuk");
    isSavingMasuk = true;
    if (btnSave) btnSave.disabled = true;
    setSync("Menyimpan surat masuk...", true);

    try {
      await window.PortalApi.callModule("saveSuratMasuk", token, { data: payload });
      closeSuratMasukModal();
      document.getElementById("formSuratMasuk")?.reset();
      setFeedback("Surat masuk berhasil disimpan.", 3000);
      await loadAgenda({ manual: false });
    } catch (err) {
      setFeedback((err && err.message) || "Gagal menyimpan surat masuk.", 4000);
      setSync("Gagal menyimpan surat masuk", false);
    } finally {
      isSavingMasuk = false;
      if (btnSave) btnSave.disabled = false;
    }
  }

  function openDisposisiModal(row, kodeArsip) {
    document.getElementById("dispKodeArsip").value = kodeArsip;
    document.getElementById("dispTanggalTerima").value = String(row.Tanggal_Terima || row.tanggalTerima || "-");
    document.getElementById("dispNoSurat").value = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
    document.getElementById("dispTanggalSurat").value = String(row.Tanggal_Surat || row.tanggalSurat || "-");
    document.getElementById("dispPengirim").value = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "-");
    document.getElementById("dispPerihal").value = String(row.Perihal || row.perihal || "-");
    document.getElementById("dispDiteruskan").value = String(row.Diteruskan_Kepada || row.diteruskanKepada || "");
    document.getElementById("dispSifat").value = String(row.Sifat_Surat || row.sifatSurat || "Biasa");
    document.getElementById("dispInstruksi").value = String(row.Catatan_Disposisi || row.catatanDisposisi || "");
    document.getElementById("disposisiModal").classList.remove("hidden");
  }

  function closeDisposisiModal() {
    document.getElementById("disposisiModal").classList.add("hidden");
  }

  function printDisposisiWindow(e) {
    e.preventDefault();
    const data = {
      kodeArsip: document.getElementById("dispKodeArsip").value,
      tglTerima: document.getElementById("dispTanggalTerima").value,
      noSurat: document.getElementById("dispNoSurat").value,
      tglSurat: document.getElementById("dispTanggalSurat").value,
      pengirim: document.getElementById("dispPengirim").value,
      perihal: document.getElementById("dispPerihal").value,
      diteruskan: document.getElementById("dispDiteruskan").value,
      sifat: document.getElementById("dispSifat").value,
      instruksi: document.getElementById("dispInstruksi").value
    };

    const win = window.open("", "_blank", "width=820,height=920");
    if (!win) {
      setFeedback("Pop-up diblokir browser. Izinkan pop-up untuk mencetak lembar disposisi.", 3500);
      return;
    }

    const esc = function (s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    };

    win.document.write(
      "<!DOCTYPE html><html lang='id'><head><meta charset='UTF-8'><title>Lembar Disposisi</title>" +
      "<style>body{font-family:Arial,sans-serif;margin:28px;color:#0f172a}.hdr{border-bottom:3px solid #172554;padding-bottom:10px;margin-bottom:16px}" +
      ".inst{font-weight:800;font-size:15px;color:#172554}.title{font-size:18px;font-weight:800;margin-top:4px}" +
      "table{width:100%;border-collapse:collapse;font-size:13px}td,th{border:1px solid #334155;padding:9px 11px;vertical-align:top;text-align:left}" +
      "th{width:28%;background:#f1f5f9}.box{min-height:110px;white-space:pre-wrap}@media print{button{display:none}}</style></head><body>" +
      "<div class='hdr'><div class='inst'>SD NEGERI 02 SUNGAI KUNYIT</div><div class='title'>LEMBAR DISPOSISI SURAT MASUK</div></div>" +
      "<table><tr><th>Kode Arsip</th><td>" + esc(data.kodeArsip) + "</td></tr>" +
      "<tr><th>Tanggal Terima / Sifat</th><td>" + esc(data.tglTerima) + " &mdash; <strong>" + esc(data.sifat) + "</strong></td></tr>" +
      "<tr><th>Nomor &amp; Tanggal Surat</th><td>" + esc(data.noSurat) + " (" + esc(data.tglSurat) + ")</td></tr>" +
      "<tr><th>Pengirim</th><td>" + esc(data.pengirim) + "</td></tr>" +
      "<tr><th>Perihal</th><td>" + esc(data.perihal) + "</td></tr>" +
      "<tr><th>Diteruskan Kepada</th><td>" + esc(data.diteruskan || "-") + "</td></tr>" +
      "<tr><th>Isi Disposisi / Catatan</th><td><div class='box'>" + esc(data.instruksi || "-") + "</div></td></tr></table>" +
      "<p style='margin-top:18px'><button onclick='window.print()'>Cetak Sekarang</button></p></body></html>"
    );
    win.document.close();
    win.focus();
    setTimeout(function () { win.print(); }, 250);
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
    if (mEl) mEl.textContent = "Tahun: " + yr + " • Urutan: " + getEffectiveSortDir().toUpperCase() + " • Jumlah baris: " + count;
  }

  function addAuditCell(tr, rawName) {
    const td = document.createElement("td");
    td.className = "agenda-col-audit";
    const clean = String(rawName || "-").trim() || "-";
    td.textContent = formatShortName(clean);
    if (clean !== "-") td.title = clean;
    tr.appendChild(td);
  }

  function addStatusCell(tr, statusText) {
    const td = document.createElement("td");
    td.className = "agenda-col-status";
    const badge = document.createElement("span");
    badge.className = "surat-badge";
    badge.textContent = statusText || "-";
    td.appendChild(badge);
    tr.appendChild(td);
  }

  function addActionCell(tr, row, kodeArsip) {
    const td = document.createElement("td");
    td.className = "agenda-col-aksi agenda-no-print";
    const group = document.createElement("div");
    group.className = "agenda-aksi-group";

    if (activeTab === "SURAT_MASUK") {
      const btnDisp = document.createElement("button");
      btnDisp.type = "button";
      btnDisp.className = "surat-link-btn";
      btnDisp.textContent = "Disposisi";
      btnDisp.addEventListener("click", function () {
        openDisposisiModal(row, kodeArsip);
      });
      group.appendChild(btnDisp);
    } else {
      const fileUrl = String(row.File_URL || row.fileUrl || "").trim();
      if (fileUrl) {
        const a = document.createElement("a");
        a.className = "surat-link-btn";
        a.href = fileUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "Buka";
        group.appendChild(a);
      } else {
        const span = document.createElement("span");
        span.textContent = "-";
        group.appendChild(span);
      }
    }

    td.appendChild(group);
    tr.appendChild(td);
  }

  function renderTable(resetPage) {
    renderHead();
    const tbody = document.getElementById("agendaSuratBody");
    if (!tbody) return;

    currentFilteredRows = computeFilteredRows();
    const totalRows = currentFilteredRows.length;
    if (resetPage) currentPage = 1;

    const effectiveSize = isPrintMode || pageSize === "ALL" ? Math.max(1, totalRows) : pageSize;
    const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = isPrintMode ? 0 : (currentPage - 1) * effectiveSize;
    const pageRows = isPrintMode ? currentFilteredRows : currentFilteredRows.slice(startIdx, startIdx + effectiveSize);
    updatePrintMeta(totalRows);

    tbody.textContent = "";
    const colCount = activeTab === "SURAT_KEPUTUSAN" ? 9 : activeTab === "SURAT_KELUAR" ? 11 : 12;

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
      const kodeKlas = String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "-");
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const dibuatRaw = getCreatedByRaw(row);
      const diubahRaw = getUpdatedByRaw(row);
      const statusVal = getStatusValue(row, activeTab);
      const kodeArsip = buildKodeArsip(row, startIdx + idx + 1);

      if (activeTab === "SURAT_KELUAR") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, kodeKlas);
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "-"));
        addCell(tr, perihal);
        addAuditCell(tr, dibuatRaw);
        addAuditCell(tr, diubahRaw);
        addStatusCell(tr, statusVal);

        const tdDoc = document.createElement("td");
        tdDoc.className = "agenda-col-doc";
        const fileUrl = String(row.File_URL || row.fileUrl || "").trim();
        if (fileUrl) {
          const a = document.createElement("a");
          a.className = "surat-link-btn";
          a.href = fileUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "Dokumen";
          tdDoc.appendChild(a);
        } else {
          tdDoc.textContent = "-";
        }
        tr.appendChild(tdDoc);
        addActionCell(tr, row, kodeArsip);
      } else if (activeTab === "SURAT_TUGAS") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, String(row.Uraian_Tugas || row.uraianTugas || row.Perihal || "-"));
        addCell(tr, String(row.Tanggal_Berangkat || row.tanggalBerangkat || "-"), "agenda-col-sub");
        addCell(tr, String(row.Tanggal_Kembali || row.tanggalKembali || "-"), "agenda-col-sub");
        addCell(tr, String(row.Yang_Ditugaskan || row.yangDitugaskan || "-"));
        addCell(tr, String(row.Lokasi_Tugas || row.lokasiTugas || "-"));
        addAuditCell(tr, dibuatRaw);
        addAuditCell(tr, diubahRaw);
        addStatusCell(tr, statusVal);
        addActionCell(tr, row, kodeArsip);
      } else if (activeTab === "SURAT_KEPUTUSAN") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, kodeKlas);
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, perihal);
        addAuditCell(tr, dibuatRaw);
        addAuditCell(tr, diubahRaw);
        addStatusCell(tr, statusVal);
        addActionCell(tr, row, kodeArsip);
      } else {
        const pengirim = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "-");
        const diteruskan = String(row.Diteruskan_Kepada || row.diteruskanKepada || "").trim();

        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, String(row.Tanggal_Terima || row.tanggalTerima || "-"));
        addCell(tr, tglSurat);
        addCell(tr, noSurat);
        addCell(tr, pengirim);
        addCell(tr, perihal);

        const tdDisp = document.createElement("td");
        if (diteruskan) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "agenda-disposisi-trigger";
          btn.textContent = diteruskan;
          btn.title = "Buka Lembar Disposisi";
          btn.addEventListener("click", function () {
            openDisposisiModal(row, kodeArsip);
          });
          tdDisp.appendChild(btn);
        } else {
          tdDisp.textContent = "-";
        }
        tr.appendChild(tdDisp);

        addCell(tr, kodeArsip, "agenda-col-kode-arsip");
        addAuditCell(tr, dibuatRaw);
        addAuditCell(tr, diubahRaw);
        addStatusCell(tr, statusVal);
        addActionCell(tr, row, kodeArsip);
      }

      tbody.appendChild(tr);
    });

    renderPagination(totalRows);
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

    const headers = activeTab === "SURAT_KELUAR"
      ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Tujuan", "Perihal", "Dibuat Oleh", "Diubah Oleh", "Status", "Link Dokumen"]
      : activeTab === "SURAT_TUGAS"
        ? ["No.", "Nomor Surat", "Tanggal Surat", "Uraian Tugas", "Tanggal Berangkat", "Tanggal Kembali", "Yang Ditugaskan", "Lokasi Tugas", "Dibuat Oleh", "Diubah Oleh", "Status"]
        : activeTab === "SURAT_KEPUTUSAN"
          ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Perihal", "Dibuat Oleh", "Diubah Oleh", "Status"]
          : ["No.", "Tanggal Terima", "Tanggal Surat", "Nomor Surat", "Pengirim", "Perihal", "Diteruskan Kepada", "Kode Arsip", "Dibuat Oleh", "Diubah Oleh", "Status"];

    const xmlRows = [
      "<Row>" + headers.map(function (h) { return "<Cell><Data ss:Type=\"String\">" + esc(h) + "</Data></Cell>"; }).join("") + "</Row>"
    ];

    rows.forEach(function (row, i) {
      const noUrut = String(i + 1);
      const kodeKlas = String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "-");
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const dibuat = formatShortName(getCreatedByRaw(row));
      const diubah = formatShortName(getUpdatedByRaw(row));
      const statusVal = getStatusValue(row, activeTab);

      const vals = activeTab === "SURAT_KELUAR"
        ? [noUrut, kodeKlas, noSurat, tglSurat, String(row.Tujuan_Atau_Asal || row.tujuan || "-"), perihal, dibuat, diubah, statusVal, String(row.File_URL || "")]
        : activeTab === "SURAT_TUGAS"
          ? [noUrut, noSurat, tglSurat, String(row.Uraian_Tugas || perihal), String(row.Tanggal_Berangkat || "-"), String(row.Tanggal_Kembali || "-"), String(row.Yang_Ditugaskan || "-"), String(row.Lokasi_Tugas || "-"), dibuat, diubah, statusVal]
          : activeTab === "SURAT_KEPUTUSAN"
            ? [noUrut, kodeKlas, noSurat, tglSurat, perihal, dibuat, diubah, statusVal]
            : [noUrut, String(row.Tanggal_Terima || "-"), tglSurat, noSurat, String(row.Pengirim || row.Asal_Surat || "-"), perihal, String(row.Diteruskan_Kepada || "-"), buildKodeArsip(row, i + 1), dibuat, diubah, statusVal];

      xmlRows.push(
        "<Row>" + vals.map(function (v) { return "<Cell><Data ss:Type=\"String\">" + esc(v) + "</Data></Cell>"; }).join("") + "</Row>"
      );
    });

    const xml =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
      "<Workbook xmlns=\"urn:schemas-microsoft-com:office:spreadsheet\" xmlns:ss=\"urn:schemas-microsoft-com:office:spreadsheet\">" +
      "<Worksheet ss:Name=\"" + esc(activeTab.slice(0, 31)) + "\"><Table>" + xmlRows.join("") + "</Table></Worksheet></Workbook>";

    const blob = new Blob(["\ufeff" + xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Agenda_" + activeTab + ".xls";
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
        openSuratMasukModal();
      } else if (meta.href) {
        window.location.href = meta.href;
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

    document.getElementById("btnCloseSuratMasukModal")?.addEventListener("click", closeSuratMasukModal);
    document.getElementById("btnBatalSuratMasuk")?.addEventListener("click", closeSuratMasukModal);
    document.getElementById("formSuratMasuk")?.addEventListener("submit", submitSuratMasuk);
    document.getElementById("masukPengirim")?.addEventListener("input", updateMasukKodePreview);
    document.getElementById("masukTahun")?.addEventListener("input", updateMasukKodePreview);

    document.getElementById("btnCloseDisposisiModal")?.addEventListener("click", closeDisposisiModal);
    document.getElementById("btnBatalDisposisi")?.addEventListener("click", closeDisposisiModal);
    document.getElementById("formDisposisi")?.addEventListener("submit", printDisposisiWindow);
    document.getElementById("btnLogout")?.addEventListener("click", function () { window.PortalAuth.logout(); });

    window.addEventListener("beforeprint", function () {
      isPrintMode = true;
      renderTable(false);
    });
    window.addEventListener("afterprint", function () {
      isPrintMode = false;
      renderTable(false);
    });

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
