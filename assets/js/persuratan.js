(function () {
  const EDITOR_PAGE_URL = "editor-surat.html";
  const DEFAULT_SD_KODE = "400.3.5";
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];

  let arsipCache = [];
  let kodeSuratCache = null;
  let serverDefaultSdKode = DEFAULT_SD_KODE;
  let filteredKodeOptions = [];
  let activeKodeIndex = -1;
  let selectedKodeItem = null;
  let previewDebounceTimer = null;
  let previewRequestSeq = 0;
  let isSuratCreating = false;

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

  function renderUserHeader(user) {
    const nameEl = document.getElementById("persuratanUserName");
    const metaEl = document.getElementById("persuratanUserMeta");
    if (nameEl) nameEl.textContent = user.namaLengkap || user.nama || user.username || "Staf Sekolah";
    if (metaEl) metaEl.textContent = user.jabatan || user.role || "PTK";
  }

  function updateKpis(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const countBy = function (jenis) {
      return list.filter(function (r) { return normalizeJenisSurat(r.Jenis_Surat || r.jenisSurat) === jenis; }).length;
    };
    const setVal = function (id, n) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(n);
    };
    setVal("kpiTotalSurat", list.length);
    setVal("kpiSuratKeluar", countBy("Surat Keluar"));
    setVal("kpiSuratTugas", countBy("Surat Tugas"));
    setVal("kpiSuratKeputusan", countBy("Surat Keputusan"));
  }

  function renderArsipTable() {
    const tbody = document.getElementById("arsipSuratBody");
    if (!tbody) return;

    const jenisFilter = String(document.getElementById("filterJenisSurat")?.value || "").trim();
    const tahunFilter = String(document.getElementById("filterTahunSurat")?.value || "").trim();
    const cariFilter = String(document.getElementById("filterCariSurat")?.value || "").trim().toLowerCase();

    const filtered = arsipCache.filter(function (row) {
      const jenis = normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat);
      const tanggal = String(row.Tanggal_Surat || row.tanggalSurat || "");
      const noResmi = String(row.No_Surat_Resmi || row.noSuratResmi || "");
      const perihal = String(row.Perihal || row.perihal || "");
      const tujuan = String(row.Tujuan_Atau_Asal || row.tujuan || "");

      if (jenisFilter && jenis !== jenisFilter) return false;
      if (tahunFilter && tanggal.indexOf(tahunFilter) === -1) return false;
      if (cariFilter) {
        const hay = (noResmi + " " + perihal + " " + tujuan + " " + jenis).toLowerCase();
        if (hay.indexOf(cariFilter) === -1) return false;
      }
      return true;
    });

    tbody.textContent = "";
    if (filtered.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.className = "surat-combo-empty";
      td.textContent = arsipCache.length === 0
        ? "Belum ada data arsip dimuat (atau endpoint getArsipSurat belum tersedia di backend)."
        : "Tidak ada arsip yang cocok dengan filter.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    filtered.forEach(function (row) {
      const tr = document.createElement("tr");
      const noResmi = String(row.No_Surat_Resmi || row.noSuratResmi || "-");
      const jenis = normalizeJenisSurat(row.Jenis_Surat || row.jenisSurat);
      const tanggal = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const tujuan = String(row.Tujuan_Atau_Asal || row.tujuan || "-");
      const status = String(row.Status_Surat || row.statusSurat || "Draft");
      const fileUrl = String(row.File_URL || row.fileUrl || "").trim();

      const cells = [noResmi, jenis, tanggal, perihal, tujuan];
      cells.forEach(function (val) {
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
      const wrap = document.createElement("div");
      wrap.className = "surat-row-actions";

      const btnCopy = document.createElement("button");
      btnCopy.type = "button";
      btnCopy.className = "surat-link-btn";
      btnCopy.textContent = "Salin No.";
      btnCopy.addEventListener("click", function () {
        if (navigator.clipboard && noResmi !== "-") {
          navigator.clipboard.writeText(noResmi).catch(function () {});
        }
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
  }

  async function loadArsipSurat() {
    const token = getToken();
    if (!token) return;
    setSync("Memuat arsip surat...", true);
    try {
      const res = await window.PortalApi.callModule("getArsipSurat", token, {});
      const rows = Array.isArray(res && res.data) ? res.data : (Array.isArray(res && res.rows) ? res.rows : []);
      arsipCache = rows;
      updateKpis(rows);
      renderArsipTable();
      setSync("Arsip siap (" + rows.length + " data)", false);
    } catch (e) {
      arsipCache = [];
      updateKpis([]);
      renderArsipTable();
      setSync("Mode buat surat siap (arsip belum tersedia)", false);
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
    document.getElementById("btnRefreshArsip")?.addEventListener("click", loadArsipSurat);
    document.getElementById("filterJenisSurat")?.addEventListener("change", renderArsipTable);
    document.getElementById("filterTahunSurat")?.addEventListener("input", renderArsipTable);
    document.getElementById("filterCariSurat")?.addEventListener("input", renderArsipTable);
    document.getElementById("btnLogout")?.addEventListener("click", function () { window.PortalAuth.logout(); });

    try {
      const verified = await window.PortalAuth.requireAuth(true);
      if (verified) renderUserHeader(verified);
    } catch (e) {}

    loadArsipSurat();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
