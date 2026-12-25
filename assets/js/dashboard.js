(function () {
  const DEFAULT_LOGO = "assets/img/logo-sdn02.png";
  const DEFAULT_BG_COLOR = "#ffffff";
  const EDITOR_PAGE_URL = "editor-surat.html";
  const DEFAULT_SD_KODE = "400.3.5";
  const MAX_BIO_CHARS = 300;
  const AVATAR_SIZE = 256;
  const JPEG_QUALITY = 0.84;
  const MAX_RAW_BYTES = 5 * 1024 * 1024;
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];

  const MENU_ITEMS = [
    {
      id: "persuratan",
      title: "Administrasi & Surat",
      desc: "Kelola surat masuk/keluar, agenda, dan arsip dokumen.",
      badge: "Modul",
      href: "#persuratan"
    },
    {
      id: "kepegawaian",
      title: "Data PTK & Kepegawaian",
      desc: "Rekap data guru/tenaga kependidikan dan berkas pendukung.",
      badge: "Modul",
      href: "#kepegawaian"
    },
    {
      id: "kesiswaan",
      title: "Data Peserta Didik",
      desc: "Pemantauan data siswa, mutasi, dan administrasi kelas.",
      badge: "Modul",
      href: "#kesiswaan"
    },
    {
      id: "sarpras",
      title: "Sarpras & Inventaris",
      desc: "Pendataan aset sekolah, kondisi barang, dan pemeliharaan.",
      badge: "Modul",
      href: "#sarpras"
    }
  ];

  let sourceBitmap = null;
  let pendingBase64 = "";
  let pendingFileName = "";
  let isAccountBusy = false;
  let isBioSaving = false;
  let isSuratCreating = false;
  let kodeSuratCache = null;
  let serverDefaultSdKode = DEFAULT_SD_KODE;
  let filteredKodeOptions = [];
  let activeKodeIndex = -1;
  let selectedKodeItem = null;
  let previewDebounceTimer = null;
  let previewRequestSeq = 0;
  let cropState = { x: 50, y: 50, zoom: 1, bgColor: DEFAULT_BG_COLOR };

  function clamp(val, min, max, fallback) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function normalizeHexColor(rawColor) {
    const cleaned = String(rawColor || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
      return cleaned.toLowerCase();
    }
    if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
      const r = cleaned[1];
      const g = cleaned[2];
      const b = cleaned[3];
      return ("#" + r + r + g + g + b + b).toLowerCase();
    }
    return DEFAULT_BG_COLOR;
  }

  function getInitials(name) {
    const parts = String(name || "PTK").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function resolveUserBio(user) {
    const current = user || {};
    const rawBio = current.bio !== undefined && current.bio !== null
      ? current.bio
      : (current.quote !== undefined && current.quote !== null ? current.quote : "");
    return String(rawBio).replace(/\r\n/g, "\n").trim();
  }

  function getCurrentUser() {
    if (window.PortalAuth && typeof window.PortalAuth.getUser === "function") {
      return window.PortalAuth.getUser() || {};
    }
    return {};
  }

  function getCurrentToken() {
    if (window.PortalAuth && typeof window.PortalAuth.getToken === "function") {
      return window.PortalAuth.getToken() || "";
    }
    return "";
  }

  function clearSourceBitmap() {
    if (sourceBitmap && typeof sourceBitmap.close === "function") {
      sourceBitmap.close();
    }
    sourceBitmap = null;
  }

  function setSyncStatus(text, options) {
    const opts = options || {};
    const textEl = document.getElementById("sessionSyncText");
    const spinnerEl = document.getElementById("dashSpinner");

    if (textEl && typeof textEl.textContent === "string" && typeof text === "string") {
      textEl.textContent = text;
    }

    if (spinnerEl) {
      spinnerEl.classList.toggle("hidden", opts.spinner === false);
    }
  }

  function bindAvatarSource(imgEl, fallbackEl, displayName, customUrl, altPrefix) {
    if (fallbackEl) {
      fallbackEl.textContent = getInitials(displayName);
    }

    if (!imgEl) return;

    const cleanedUrl = String(customUrl || "").trim();
    imgEl.alt = (altPrefix || "Avatar ") + displayName;
    imgEl.dataset.triedLogo = "";

    imgEl.onload = function () {
      imgEl.classList.remove("hidden");
      if (fallbackEl) fallbackEl.classList.add("hidden");
    };

    imgEl.onerror = function () {
      if (imgEl.dataset.triedLogo !== "1") {
        imgEl.dataset.triedLogo = "1";
        imgEl.src = DEFAULT_LOGO;
      } else {
        imgEl.classList.add("hidden");
        if (fallbackEl) fallbackEl.classList.remove("hidden");
      }
    };

    if (cleanedUrl) {
      imgEl.src = cleanedUrl;
    } else {
      imgEl.dataset.triedLogo = "1";
      imgEl.src = DEFAULT_LOGO;
    }
  }

  function renderBannerIdentity(user) {
    const quoteEl = document.getElementById("bannerQuoteText");
    const imgEl = document.getElementById("bannerAvatarImg");
    const fallbackEl = document.getElementById("bannerAvatarFallback");
    const displayName = user.namaLengkap || user.nama || user.username || "Pengguna";
    const customUrl = String(user.avatarUrl || user.avatar_url || "").trim();
    const bioText = resolveUserBio(user);

    if (quoteEl) {
      quoteEl.textContent = bioText ? "\u201C" + bioText + "\u201D" : "";
    }

    bindAvatarSource(imgEl, fallbackEl, displayName, customUrl, "");
  }

  function renderProfile(user) {
    const nameEl = document.getElementById("userNameDisplay");
    const metaEl = document.getElementById("userMetaDisplay");
    const greetEl = document.getElementById("welcomeName");

    const nama = user.namaLengkap || user.nama || user.username || "Staf Sekolah";
    const role = user.jabatan || user.role || "PTK";

    if (nameEl) nameEl.textContent = nama;
    if (metaEl) metaEl.textContent = role;
    if (greetEl) greetEl.textContent = nama;

    renderBannerIdentity(user);
  }

  function renderMenus() {
    const grid = document.getElementById("menuGrid");
    if (!grid) return;

    const fragment = document.createDocumentFragment();

    MENU_ITEMS.forEach(function (item) {
      const card = document.createElement("a");
      card.className = "menu-card";
      card.href = item.href || "#";
      card.dataset.menu = item.id || "";

      const top = document.createElement("div");
      top.className = "menu-card-top";

      const badge = document.createElement("span");
      badge.className = "menu-badge";
      badge.textContent = item.badge || "Modul";
      top.appendChild(badge);

      const title = document.createElement("div");
      title.className = "menu-title";
      title.textContent = item.title || "";

      const desc = document.createElement("p");
      desc.className = "menu-desc";
      desc.textContent = item.desc || "";

      card.appendChild(top);
      card.appendChild(title);
      card.appendChild(desc);
      fragment.appendChild(card);
    });

    grid.textContent = "";
    grid.appendChild(fragment);
  }

  function getTodayLocalIso() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd;
  }

  function normalizeJenisSuratClient(jenisSurat) {
    const raw = String(jenisSurat || "").trim().toLowerCase();
    if (raw.includes("tugas") || raw === "st") return "Surat Tugas";
    if (raw.includes("keputusan") || raw === "sk") return "Surat Keputusan";
    return "Surat Keluar";
  }

  function normalizeFormatTemplateClient(rawFormat) {
    const raw = String(rawFormat || "").trim().toUpperCase();
    if (raw === "STANDAR" || raw === "SURAT_STANDAR" || raw === "STANDARD") {
      return "STANDAR";
    }
    return "JUDUL_TENGAH";
  }

  // Lapis 1: prefix terkunci ke kategori Jenis Surat
  function getDefaultPrefixByJenis_(jenisSurat) {
    const jenis = normalizeJenisSuratClient(jenisSurat);
    if (jenis === "Surat Tugas") return "ST";
    if (jenis === "Surat Keputusan") return "SK";
    return "SKL";
  }

  function syncPrefixByJenisSurat_() {
    const jenisEl = document.getElementById("pickerJenisSurat");
    const prefixHiddenEl = document.getElementById("pickerPrefixFile");
    const prefixReadonlyEl = document.getElementById("pickerPrefixReadonly");

    const jenis = normalizeJenisSuratClient(jenisEl ? jenisEl.value : "Surat Keluar");
    const prefix = getDefaultPrefixByJenis_(jenis);

    if (prefixHiddenEl) prefixHiddenEl.value = prefix;
    if (prefixReadonlyEl) prefixReadonlyEl.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function shouldShowJudulSurat_() {
    const jenisEl = document.getElementById("pickerJenisSurat");
    const formatEl = document.getElementById("pickerFormatTemplate");

    const jenis = normalizeJenisSuratClient(jenisEl ? jenisEl.value : "Surat Keluar");
    const format = normalizeFormatTemplateClient(formatEl ? formatEl.value : "STANDAR");

    return format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
  }

  function syncJudulSuratVisibility_() {
    const fieldJudul = document.getElementById("fieldJudulSurat");
    const fieldPerihal = document.getElementById("fieldPerihalSurat");
    const inputJudul = document.getElementById("pickerJudulSurat");

    const visible = shouldShowJudulSurat_();
    if (fieldJudul) fieldJudul.classList.toggle("hidden", !visible);
    if (fieldPerihal) fieldPerihal.classList.toggle("surat-field--full", !visible);
    if (inputJudul) {
      inputJudul.required = visible;
      if (!visible) inputJudul.value = "";
    }
  }

  function getFormatTemplateLabel_(value) {
    const normalized = normalizeFormatTemplateClient(value);
    const hit = FORMAT_TEMPLATE_OPTIONS.find(function (o) { return o.value === normalized; });
    return hit ? hit.label : "Surat Standar";
  }

  function closeAllCustomDropdowns_(exceptListId) {
    const configs = [
      { listId: "pickerJenisSuratList", triggerId: "pickerJenisSuratTrigger" },
      { listId: "pickerFormatTemplateList", triggerId: "pickerFormatTemplateTrigger" },
      { listId: "pickerKodeList", triggerId: "pickerKodeInput" }
    ];

    configs.forEach(function (cfg) {
      if (exceptListId && cfg.listId === exceptListId) return;
      const listEl = document.getElementById(cfg.listId);
      const triggerEl = document.getElementById(cfg.triggerId);
      if (listEl) listEl.classList.add("hidden");
      if (triggerEl) triggerEl.setAttribute("aria-expanded", "false");
    });
    activeKodeIndex = -1;
  }

  function renderCustomSelectList_(config) {
    const selectEl = document.getElementById(config.selectId);
    const listEl = document.getElementById(config.listId);
    const labelEl = document.getElementById(config.labelId);
    if (!selectEl || !listEl) return;

    const currentVal = selectEl.value;
    const activeItem = config.options.find(function (opt) { return opt.value === currentVal; }) || config.options[0];
    if (labelEl && activeItem) {
      labelEl.textContent = activeItem.label;
    }

    listEl.textContent = "";
    config.options.forEach(function (opt) {
      const li = document.createElement("li");
      li.className = "surat-combo-option" + (opt.value === currentVal ? " is-active" : "");
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", opt.value === currentVal ? "true" : "false");
      li.textContent = opt.label;

      li.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        selectEl.value = opt.value;
        renderCustomSelectList_(config);
        listEl.classList.add("hidden");
        const triggerEl = document.getElementById(config.triggerId);
        if (triggerEl) {
          triggerEl.setAttribute("aria-expanded", "false");
          triggerEl.focus();
        }
        selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      });

      listEl.appendChild(li);
    });
  }

  function initCustomDropdowns_() {
    const jenisSelect = document.getElementById("pickerJenisSurat");
    const jenisTrigger = document.getElementById("pickerJenisSuratTrigger");
    const jenisList = document.getElementById("pickerJenisSuratList");

    const formatSelect = document.getElementById("pickerFormatTemplate");
    const formatTrigger = document.getElementById("pickerFormatTemplateTrigger");
    const formatList = document.getElementById("pickerFormatTemplateList");

    const jenisConfig = {
      selectId: "pickerJenisSurat",
      listId: "pickerJenisSuratList",
      triggerId: "pickerJenisSuratTrigger",
      labelId: "pickerJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (val) { return { value: val, label: val }; })
    };

    const formatConfig = {
      selectId: "pickerFormatTemplate",
      listId: "pickerFormatTemplateList",
      triggerId: "pickerFormatTemplateTrigger",
      labelId: "pickerFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    };

    if (jenisSelect) {
      jenisSelect.value = normalizeJenisSuratClient(jenisSelect.value);
      renderCustomSelectList_(jenisConfig);
    }
    if (formatSelect) {
      formatSelect.value = normalizeFormatTemplateClient(formatSelect.value);
      renderCustomSelectList_(formatConfig);
    }

    if (jenisTrigger && jenisList) {
      jenisTrigger.addEventListener("click", function () {
        if (jenisTrigger.disabled) return;
        const willOpen = jenisList.classList.contains("hidden");
        closeAllCustomDropdowns_(willOpen ? jenisConfig.listId : null);
        renderCustomSelectList_(jenisConfig);
        jenisList.classList.toggle("hidden", !willOpen);
        jenisTrigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      });
    }

    if (formatTrigger && formatList) {
      formatTrigger.addEventListener("click", function () {
        if (formatTrigger.disabled) return;
        const willOpen = formatList.classList.contains("hidden");
        closeAllCustomDropdowns_(willOpen ? formatConfig.listId : null);
        renderCustomSelectList_(formatConfig);
        formatList.classList.toggle("hidden", !willOpen);
        formatTrigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      });
    }

    window.__portalSyncCustomDropdowns = function () {
      if (jenisSelect) {
        jenisSelect.value = normalizeJenisSuratClient(jenisSelect.value);
        renderCustomSelectList_(jenisConfig);
      }
      if (formatSelect) {
        formatSelect.value = normalizeFormatTemplateClient(formatSelect.value);
        renderCustomSelectList_(formatConfig);
      }
    };
  }

  function syncJenisSuratSelectOptions() {
    const jenisEl = document.getElementById("pickerJenisSurat");
    const formatEl = document.getElementById("pickerFormatTemplate");
    if (jenisEl) {
      jenisEl.value = normalizeJenisSuratClient(jenisEl.value);
    }
    if (formatEl) {
      formatEl.value = normalizeFormatTemplateClient(formatEl.value);
    }
    if (typeof window.__portalSyncCustomDropdowns === "function") {
      window.__portalSyncCustomDropdowns();
    }
    syncPrefixByJenisSurat_();
    syncJudulSuratVisibility_();
  }

  function renderNomorSuratPreview(lastText, nextText) {
    const previewEl = document.getElementById("pickerNomorPreview");
    if (!previewEl) return;

    const lastEl = document.getElementById("pickerNomorTerakhir");
    const nextEl = document.getElementById("pickerNomorBerikutnya");

    if (lastEl && nextEl) {
      lastEl.textContent = lastText;
      nextEl.textContent = nextText;
      previewEl.textContent = nextText;
    } else {
      previewEl.textContent = "Terakhir: " + lastText + " | Prediksi: " + nextText;
    }
  }

  function getLocalFallbackPreview() {
    const kode = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim() || "[Kode]";
    const tglRaw = String(document.getElementById("pickerTanggalSurat")?.value || "").trim();
    const tahun = /^\d{4}-\d{2}-\d{2}$/.test(tglRaw)
      ? tglRaw.slice(0, 4)
      : String(new Date().getFullYear());

    return {
      tahun: tahun,
      nextPreview: kode + "/00X/[Instansi]/" + tahun
    };
  }

  async function fetchAndRenderNomorSuratPreview() {
    const previewEl = document.getElementById("pickerNomorPreview");
    if (!previewEl) return;

    const fallback = getLocalFallbackPreview();
    const token = getCurrentToken();
    const jenisSurat = normalizeJenisSuratClient(document.getElementById("pickerJenisSurat")?.value);
    const tanggalSurat = String(document.getElementById("pickerTanggalSurat")?.value || "").trim() || getTodayLocalIso();
    const kodeKlasifikasi = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim();

    if (!token) {
      renderNomorSuratPreview("Belum login", fallback.nextPreview);
      return;
    }

    const reqId = ++previewRequestSeq;
    renderNomorSuratPreview("Memuat...", "Memuat...");

    try {
      const response = await postAccountAction({
        action: "getPreviewNomorSurat",
        token: token,
        payload: {
          jenisSurat: jenisSurat,
          tanggalSurat: tanggalSurat,
          kodeKlasifikasi: kodeKlasifikasi
        }
      });

      if (reqId !== previewRequestSeq) return;

      if (!response || !response.ok || !response.data) {
        renderNomorSuratPreview("Tidak tersedia", fallback.nextPreview);
        return;
      }

      const data = response.data;
      const lastLabel = data.hasArchive && data.lastNoSuratResmi
        ? data.lastNoSuratResmi
        : ("Belum ada arsip tahun " + (data.tahun || fallback.tahun));
      const nextLabel = data.nextNoSuratResmi || fallback.nextPreview;

      renderNomorSuratPreview(lastLabel, nextLabel);
    } catch (err) {
      if (reqId !== previewRequestSeq) return;
      renderNomorSuratPreview("Gagal memuat arsip", fallback.nextPreview);
    }
  }

  function updateNomorSuratPreview() {
    const fallback = getLocalFallbackPreview();
    renderNomorSuratPreview("Memeriksa...", fallback.nextPreview);

    if (previewDebounceTimer) {
      clearTimeout(previewDebounceTimer);
    }
    previewDebounceTimer = setTimeout(function () {
      previewDebounceTimer = null;
      fetchAndRenderNomorSuratPreview();
    }, 180);
  }

  function setSuratPickerStatus(message, state) {
    const statusEl = document.getElementById("suratPickerStatus");
    if (!statusEl) return;

    statusEl.textContent = message;
    statusEl.classList.remove("is-error", "is-success");
    if (state === "error") statusEl.classList.add("is-error");
    if (state === "success") statusEl.classList.add("is-success");
  }

  function setSuratCreating(creating) {
    isSuratCreating = Boolean(creating);
    const submitBtn = document.getElementById("btnBuatSuratKeEditor");
    const cancelBtn = document.getElementById("btnBatalPilihSurat");
    const closeBtn = document.getElementById("btnCloseSuratPickerModal");
    const toggleBtn = document.getElementById("btnToggleKodeList");
    const presetSdBtn = document.getElementById("btnPresetKodeSd");
    const jenisTrigger = document.getElementById("pickerJenisSuratTrigger");
    const formatTrigger = document.getElementById("pickerFormatTemplateTrigger");
    const formEl = document.getElementById("formPilihSurat");

    if (submitBtn) {
      submitBtn.disabled = isSuratCreating;
      submitBtn.textContent = isSuratCreating ? "MEMBUAT SURAT..." : "BUAT SURAT";
    }
    if (cancelBtn) cancelBtn.disabled = isSuratCreating;
    if (closeBtn) closeBtn.disabled = isSuratCreating;
    if (toggleBtn) toggleBtn.disabled = isSuratCreating;
    if (presetSdBtn) presetSdBtn.disabled = isSuratCreating;
    if (jenisTrigger) jenisTrigger.disabled = isSuratCreating;
    if (formatTrigger) formatTrigger.disabled = isSuratCreating;
    if (formEl) {
      formEl.querySelectorAll("input, select, textarea").forEach(function (el) {
        if (el.id === "pickerKodeKlasifikasi" || el.id === "pickerPrefixFile") return;
        el.disabled = isSuratCreating;
      });
    }
  }

  function formatKodeLabel_(item) {
    if (!item) return "";
    return item.uraian ? (item.kode + " — " + item.uraian) : String(item.kode || "");
  }

  function getKodeDepth_(kode) {
    const clean = String(kode || "").trim();
    if (!clean) return 0;
    const parts = clean.split(".").filter(Boolean);
    return Math.max(0, Math.min(3, parts.length - 2));
  }

  function openKodeList_() {
    const listEl = document.getElementById("pickerKodeList");
    const inputEl = document.getElementById("pickerKodeInput");
    if (!listEl || !inputEl) return;
    closeAllCustomDropdowns_("pickerKodeList");
    listEl.classList.remove("hidden");
    inputEl.setAttribute("aria-expanded", "true");
  }

  function closeKodeList_() {
    const listEl = document.getElementById("pickerKodeList");
    const inputEl = document.getElementById("pickerKodeInput");
    if (!listEl || !inputEl) return;
    listEl.classList.add("hidden");
    inputEl.setAttribute("aria-expanded", "false");
    activeKodeIndex = -1;
  }

  function selectKodeItem_(item, shouldClose) {
    const hiddenEl = document.getElementById("pickerKodeKlasifikasi");
    const inputEl = document.getElementById("pickerKodeInput");

    selectedKodeItem = item || null;
    if (hiddenEl) hiddenEl.value = item ? String(item.kode || "") : "";
    if (inputEl && item) inputEl.value = formatKodeLabel_(item);

    syncPrefixByJenisSurat_();
    if (shouldClose) closeKodeList_();
    updateNomorSuratPreview();
  }

  function applyPresetKodeSd_() {
    const targetKode = String(serverDefaultSdKode || DEFAULT_SD_KODE).trim() || DEFAULT_SD_KODE;
    const allItems = Array.isArray(kodeSuratCache) ? kodeSuratCache : [];
    const found = allItems.find(function (it) {
      return String(it.kode || "").trim() === targetKode;
    });

    if (found) {
      selectKodeItem_(found, true);
    } else {
      selectKodeItem_({
        kode: targetKode,
        uraian: "Pendidikan Dasar dan Menengah Pertama"
      }, true);
    }
    setSuratPickerStatus("Kode SD (" + targetKode + ") diterapkan.", "neutral");
  }

  function renderKodeListOptions_(queryText) {
    const listEl = document.getElementById("pickerKodeList");
    const hiddenEl = document.getElementById("pickerKodeKlasifikasi");
    if (!listEl) return;

    const allItems = Array.isArray(kodeSuratCache) ? kodeSuratCache : [];
    const q = String(queryText || "").trim().toLowerCase();
    const targetKode = String(serverDefaultSdKode || DEFAULT_SD_KODE).trim() || DEFAULT_SD_KODE;

    const sourceList = allItems.length > 0
      ? allItems
      : [{
          kode: targetKode,
          uraian: "Pendidikan Dasar dan Menengah Pertama"
        }];

    filteredKodeOptions = q
      ? sourceList.filter(function (item) {
          const hay = (String(item.kode || "") + " " + String(item.uraian || "")).toLowerCase();
          return hay.indexOf(q) !== -1;
        })
      : sourceList.slice();

    listEl.textContent = "";

    if (filteredKodeOptions.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "surat-combo-empty";
      emptyLi.textContent = "Tidak ada kode klasifikasi yang cocok.";
      listEl.appendChild(emptyLi);
      activeKodeIndex = -1;
      return;
    }

    const currentKode = hiddenEl ? String(hiddenEl.value || "").trim() : "";
    activeKodeIndex = filteredKodeOptions.findIndex(function (it) { return String(it.kode) === currentKode; });
    if (activeKodeIndex === -1) activeKodeIndex = 0;

    filteredKodeOptions.forEach(function (item, idx) {
      const li = document.createElement("li");
      li.className = "surat-combo-option" + (idx === activeKodeIndex ? " is-active" : "");
      li.style.setProperty("--kode-depth", String(getKodeDepth_(item.kode)));
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", idx === activeKodeIndex ? "true" : "false");
      li.textContent = formatKodeLabel_(item);

      li.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        selectKodeItem_(item, true);
      });

      listEl.appendChild(li);
    });
  }

  async function loadKodeSuratOptions(forceRefresh) {
    const inputEl = document.getElementById("pickerKodeInput");

    if (!forceRefresh && Array.isArray(kodeSuratCache)) {
      renderKodeListOptions_("");
      if (inputEl && selectedKodeItem) {
        inputEl.value = formatKodeLabel_(selectedKodeItem);
      }
      return;
    }

    const token = getCurrentToken();
    if (!token) {
      kodeSuratCache = [];
      if (inputEl) inputEl.placeholder = "Ketik kode klasifikasi (contoh: 400.3.5)...";
      renderKodeListOptions_("");
      return;
    }

    if (inputEl) {
      inputEl.disabled = true;
      inputEl.placeholder = "Memuat kode klasifikasi...";
    }

    try {
      const response = await postAccountAction({
        action: "getKodeSurat",
        token: token
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Gagal memuat Master_Kode_Surat.");
      }

      if (response.defaultKodeSd) {
        serverDefaultSdKode = String(response.defaultKodeSd).trim() || DEFAULT_SD_KODE;
      }

      kodeSuratCache = Array.isArray(response.data) ? response.data : [];
      if (inputEl) {
        inputEl.placeholder = "Ketik kode atau uraian (contoh: " + serverDefaultSdKode + ", BOS, cuti)...";
      }

      if (kodeSuratCache.length === 0) {
        setSuratPickerStatus("Master_Kode_Surat masih kosong. Silakan isi kode klasifikasi atau klik Kode SD.", "neutral");
      }

      renderKodeListOptions_("");
    } catch (err) {
      kodeSuratCache = [];
      if (inputEl) inputEl.placeholder = "Ketik kode klasifikasi (contoh: " + serverDefaultSdKode + ")...";
      renderKodeListOptions_("");
      setSuratPickerStatus("Gagal memuat Master_Kode_Surat (" + err.message + ").", "error");
    } finally {
      if (inputEl && !isSuratCreating) {
        inputEl.disabled = false;
      }
    }
  }

  function openSuratPickerModal() {
    const modal = document.getElementById("suratPickerModal");
    if (!modal) return;

    const tglInput = document.getElementById("pickerTanggalSurat");
    const jenisInput = document.getElementById("pickerJenisSurat");
    const formatInput = document.getElementById("pickerFormatTemplate");
    const kodeInput = document.getElementById("pickerKodeInput");
    const hiddenKode = document.getElementById("pickerKodeKlasifikasi");
    const judulInput = document.getElementById("pickerJudulSurat");
    const perihalInput = document.getElementById("pickerPerihal");

    selectedKodeItem = null;
    if (jenisInput) jenisInput.value = "Surat Keluar";
    if (formatInput) formatInput.value = "STANDAR";
    syncJenisSuratSelectOptions();

    if (tglInput && !tglInput.value) tglInput.value = getTodayLocalIso();
    if (kodeInput) kodeInput.value = "";
    if (hiddenKode) hiddenKode.value = "";
    if (judulInput) judulInput.value = "";
    if (perihalInput) perihalInput.value = "";
    closeAllCustomDropdowns_(null);

    updateNomorSuratPreview();
    setSuratPickerStatus("Memuat kode klasifikasi dari database...", "neutral");
    setSuratCreating(false);
    modal.classList.remove("hidden");

    loadKodeSuratOptions(false).then(function () {
      if (!isSuratCreating) {
        setSuratPickerStatus("Periksa pilihan surat lalu klik BUAT SURAT untuk membuka laman editor.", "neutral");
      }
    });
  }

  function closeSuratPickerModal() {
    if (isSuratCreating) return;
    closeAllCustomDropdowns_(null);
    if (previewDebounceTimer) {
      clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    const modal = document.getElementById("suratPickerModal");
    if (modal) modal.classList.add("hidden");
  }

  async function handleSubmitPilihSurat(event) {
    event.preventDefault();
    if (isSuratCreating) return;

    const token = getCurrentToken();
    if (!token) {
      setSuratPickerStatus("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    const jenisSurat = normalizeJenisSuratClient(document.getElementById("pickerJenisSurat")?.value);
    const hiddenKode = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim();
    const typedKode = String(document.getElementById("pickerKodeInput")?.value || "").trim();
    const parsedKode = hiddenKode || (typedKode.split("—")[0] || typedKode).trim();
    const finalPrefix = syncPrefixByJenisSurat_();
    const formatTemplate = normalizeFormatTemplateClient(document.getElementById("pickerFormatTemplate")?.value);
    const judulVisible = shouldShowJudulSurat_();
    const judulSurat = judulVisible
      ? String(document.getElementById("pickerJudulSurat")?.value || "").trim()
      : "";

    const payload = {
      jenisSurat: jenisSurat,
      formatTemplate: formatTemplate,
      tanggalSurat: String(document.getElementById("pickerTanggalSurat")?.value || "").trim(),
      kodeKlasifikasi: parsedKode,
      prefixFile: finalPrefix,
      judulSurat: judulSurat,
      perihal: String(document.getElementById("pickerPerihal")?.value || "").trim(),
      tujuan: String(document.getElementById("pickerTujuan")?.value || "").trim(),
      tempatSurat: String(document.getElementById("pickerTempatSurat")?.value || "").trim()
    };

    if (!payload.kodeKlasifikasi || !payload.tanggalSurat || !payload.perihal) {
      setSuratPickerStatus("Tanggal surat, kode klasifikasi, dan perihal wajib diisi.", "error");
      return;
    }

    if (judulVisible && !payload.judulSurat) {
      setSuratPickerStatus("Judul surat wajib diisi untuk format ini.", "error");
      return;
    }

    setSuratCreating(true);
    setSuratPickerStatus("Menyiapkan nomor surat & dokumen di server...", "neutral");

    try {
      const response = await postAccountAction({
        action: "buatSuratKeluar",
        token: token,
        payload: payload
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Gagal membuat surat.");
      }

      const info = response.data || {};
      try {
        sessionStorage.setItem("portal_active_surat", JSON.stringify(info));
      } catch (e) {}

      setSuratPickerStatus("Surat berhasil dibuat. Mengarahkan ke laman editor...", "success");

      const params = new URLSearchParams();
      if (info.idSurat) params.set("id", info.idSurat);
      if (info.fileId) params.set("docId", info.fileId);
      if (info.noSuratResmi) params.set("no", info.noSuratResmi);

      const queryString = params.toString();
      const targetUrl = queryString ? EDITOR_PAGE_URL + "?" + queryString : EDITOR_PAGE_URL;
      window.location.href = targetUrl;
    } catch (err) {
      setSuratPickerStatus(err.message || "Terjadi kesalahan saat membuat surat.", "error");
      setSuratCreating(false);
    }
  }

  function highlightKodeOption_(newIndex) {
    const listEl = document.getElementById("pickerKodeList");
    if (!listEl || filteredKodeOptions.length === 0) return;

    activeKodeIndex = (newIndex + filteredKodeOptions.length) % filteredKodeOptions.length;
    const nodes = listEl.querySelectorAll(".surat-combo-option");
    nodes.forEach(function (node, idx) {
      const isAct = idx === activeKodeIndex;
      node.classList.toggle("is-active", isAct);
      node.setAttribute("aria-selected", isAct ? "true" : "false");
      if (isAct) node.scrollIntoView({ block: "nearest" });
    });
  }

  function bindSuratPickerEvents() {
    const menuGrid = document.getElementById("menuGrid");
    const closeBtn = document.getElementById("btnCloseSuratPickerModal");
    const cancelBtn = document.getElementById("btnBatalPilihSurat");
    const backdrop = document.getElementById("suratPickerModal");
    const formEl = document.getElementById("formPilihSurat");
    const jenisEl = document.getElementById("pickerJenisSurat");
    const formatEl = document.getElementById("pickerFormatTemplate");
    const presetSdBtn = document.getElementById("btnPresetKodeSd");
    const kodeInputEl = document.getElementById("pickerKodeInput");
    const toggleKodeBtn = document.getElementById("btnToggleKodeList");
    const tglEl = document.getElementById("pickerTanggalSurat");

    initCustomDropdowns_();
    syncJenisSuratSelectOptions();

    if (menuGrid) {
      menuGrid.addEventListener("click", function (event) {
        const card = event.target.closest(".menu-card");
        if (!card) return;
        if (card.dataset.menu === "persuratan") {
          event.preventDefault();
          openSuratPickerModal();
        }
      });
    }

    if (closeBtn) closeBtn.addEventListener("click", closeSuratPickerModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeSuratPickerModal);

    if (backdrop) {
      backdrop.addEventListener("click", function (event) {
        if (event.target === backdrop) {
          closeSuratPickerModal();
        } else if (!event.target.closest(".surat-combo-wrap") && !event.target.closest(".surat-select-wrap")) {
          closeAllCustomDropdowns_(null);
        }
      });
    }

    if (jenisEl) {
      jenisEl.addEventListener("change", function () {
        jenisEl.value = normalizeJenisSuratClient(jenisEl.value);
        syncPrefixByJenisSurat_();
        syncJudulSuratVisibility_();
        updateNomorSuratPreview();
      });
    }

    if (formatEl) {
      formatEl.addEventListener("change", function () {
        formatEl.value = normalizeFormatTemplateClient(formatEl.value);
        syncJudulSuratVisibility_();
      });
    }

    if (presetSdBtn) {
      presetSdBtn.addEventListener("click", applyPresetKodeSd_);
    }

    if (kodeInputEl) {
      kodeInputEl.addEventListener("focus", function () {
        renderKodeListOptions_(kodeInputEl.value);
        openKodeList_();
      });
      kodeInputEl.addEventListener("input", function () {
        const hiddenEl = document.getElementById("pickerKodeKlasifikasi");
        if (hiddenEl) hiddenEl.value = "";
        selectedKodeItem = null;
        renderKodeListOptions_(kodeInputEl.value);
        openKodeList_();
      });
      kodeInputEl.addEventListener("keydown", function (ev) {
        const listEl = document.getElementById("pickerKodeList");
        const isOpen = listEl && !listEl.classList.contains("hidden");
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          if (!isOpen) {
            renderKodeListOptions_(kodeInputEl.value);
            openKodeList_();
          } else {
            highlightKodeOption_(activeKodeIndex + 1);
          }
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          if (isOpen) highlightKodeOption_(activeKodeIndex - 1);
        } else if (ev.key === "Enter" && isOpen && filteredKodeOptions[activeKodeIndex]) {
          ev.preventDefault();
          selectKodeItem_(filteredKodeOptions[activeKodeIndex], true);
        } else if (ev.key === "Escape" && isOpen) {
          ev.stopPropagation();
          closeKodeList_();
        }
      });
    }

    if (toggleKodeBtn) {
      toggleKodeBtn.addEventListener("click", function () {
        const listEl = document.getElementById("pickerKodeList");
        if (listEl && !listEl.classList.contains("hidden")) {
          closeKodeList_();
        } else if (kodeInputEl && !kodeInputEl.disabled) {
          kodeInputEl.focus();
          renderKodeListOptions_("");
          openKodeList_();
        }
      });
    }

    if (tglEl) tglEl.addEventListener("change", updateNomorSuratPreview);
    if (formEl) formEl.addEventListener("submit", handleSubmitPilihSurat);

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        const openCustomList = document.querySelector("#suratPickerModal .surat-combo-list:not(.hidden)");
        if (openCustomList) {
          closeAllCustomDropdowns_(null);
          return;
        }
        const modal = document.getElementById("suratPickerModal");
        if (modal && !modal.classList.contains("hidden")) {
          closeSuratPickerModal();
        }
      }
    });
  }

  function setAccountStatus(message, state) {
    const statusEl = document.getElementById("avatarModalStatus");
    if (!statusEl) return;

    statusEl.textContent = message;
    statusEl.classList.remove("is-error", "is-success");

    if (state === "error") {
      statusEl.classList.add("is-error");
    } else if (state === "success") {
      statusEl.classList.add("is-success");
    }
  }

  function setBioStatus(message, state) {
    const statusEl = document.getElementById("bioModalStatus");
    if (!statusEl) return;

    statusEl.textContent = message;
    statusEl.classList.remove("is-error", "is-success");

    if (state === "error") {
      statusEl.classList.add("is-error");
    } else if (state === "success") {
      statusEl.classList.add("is-success");
    }
  }

  function updateBioCharCounter() {
    const inputEl = document.getElementById("profileBioInput");
    const countEl = document.getElementById("bioCharCount");
    if (!inputEl || !countEl) return;

    const len = String(inputEl.value || "").length;
    countEl.textContent = len + " / " + MAX_BIO_CHARS;
    countEl.classList.toggle("is-limit", len > MAX_BIO_CHARS);
  }

  function setBioSaving(saving) {
    isBioSaving = Boolean(saving);
    const inputEl = document.getElementById("profileBioInput");
    const saveBtn = document.getElementById("btnSaveBio");
    const closeBtn = document.getElementById("btnCloseAccountModal");

    if (inputEl) inputEl.disabled = isBioSaving;
    if (saveBtn) saveBtn.disabled = isBioSaving;
    if (closeBtn && !isAccountBusy) closeBtn.disabled = isBioSaving;
  }

  function syncBioEditor(user) {
    const inputEl = document.getElementById("profileBioInput");
    const currentBio = resolveUserBio(user || getCurrentUser());
    if (inputEl) {
      inputEl.value = currentBio;
    }
    updateBioCharCounter();
    setBioStatus("Ubah teks bio/quote lalu klik Simpan Bio untuk memperbarui tampilan banner.", "neutral");
  }

  function syncBgColorControls() {
    const colorHex = normalizeHexColor(cropState.bgColor);
    cropState.bgColor = colorHex;

    const pickerEl = document.getElementById("avatarBgColorPicker");
    const hexEl = document.getElementById("avatarBgHex");

    if (pickerEl) pickerEl.value = colorHex;
    if (hexEl) hexEl.textContent = colorHex.toUpperCase();

    document.querySelectorAll("[data-bg-color]").forEach(function (swatchBtn) {
      const swatchHex = normalizeHexColor(swatchBtn.getAttribute("data-bg-color"));
      swatchBtn.classList.toggle("is-selected", swatchHex === colorHex);
    });
  }

  function setAccountBusy(busy) {
    isAccountBusy = Boolean(busy);
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");
    const centerBtn = document.getElementById("btnCenterCrop");
    const closeBtn = document.getElementById("btnCloseAccountModal");
    const pickerEl = document.getElementById("avatarBgColorPicker");
    const inputs = document.querySelectorAll(".avatar-crop-num, .avatar-crop-range");
    const swatches = document.querySelectorAll("[data-bg-color]");

    if (fileInput) fileInput.disabled = isAccountBusy;
    if (resetBtn) resetBtn.disabled = isAccountBusy;
    if (centerBtn) centerBtn.disabled = isAccountBusy;
    if (closeBtn && !isBioSaving) closeBtn.disabled = isAccountBusy;
    if (pickerEl) pickerEl.disabled = isAccountBusy;
    if (saveBtn) {
      saveBtn.disabled = isAccountBusy || !pendingBase64;
    }
    inputs.forEach(function (el) {
      el.disabled = isAccountBusy || !sourceBitmap;
    });
    swatches.forEach(function (btn) {
      btn.disabled = isAccountBusy;
    });
  }

  function syncCropInputs() {
    const xNum = document.getElementById("cropXNum");
    const xRange = document.getElementById("cropXRange");
    const yNum = document.getElementById("cropYNum");
    const yRange = document.getElementById("cropYRange");
    const zNum = document.getElementById("cropZoomNum");
    const zRange = document.getElementById("cropZoomRange");

    const xVal = Math.round(cropState.x);
    const yVal = Math.round(cropState.y);
    const zVal = Number(cropState.zoom.toFixed(2));

    if (xNum) xNum.value = String(xVal);
    if (xRange) xRange.value = String(xVal);
    if (yNum) yNum.value = String(yVal);
    if (yRange) yRange.value = String(yVal);
    if (zNum) zNum.value = String(zVal);
    if (zRange) zRange.value = String(zVal);
  }

  function renderCroppedDataUrl(bitmap, state) {
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Kanvas browser tidak tersedia.");
    }

    const bgColor = normalizeHexColor(state.bgColor);
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);

    const zoom = clamp(state.zoom, 1, 2.5, 1);
    const xRatio = clamp(state.x, 0, 100, 50) / 100;
    const yRatio = clamp(state.y, 0, 100, 50) / 100;

    const baseSide = Math.min(bitmap.width, bitmap.height);
    const cropSize = baseSide / zoom;
    const maxOffsetX = Math.max(0, bitmap.width - cropSize);
    const maxOffsetY = Math.max(0, bitmap.height - cropSize);

    const sx = maxOffsetX * xRatio;
    const sy = maxOffsetY * yRatio;

    ctx.drawImage(bitmap, sx, sy, cropSize, cropSize, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  }

  function refreshCropPreview() {
    if (!sourceBitmap) return;
    pendingBase64 = renderCroppedDataUrl(sourceBitmap, cropState);
    renderModalPreview(getCurrentUser(), pendingBase64);
    const saveBtn = document.getElementById("btnSaveAvatar");
    if (saveBtn) saveBtn.disabled = isAccountBusy || !pendingBase64;
  }

  function updateCropValue(field, rawValue) {
    if (field === "x") {
      cropState.x = clamp(rawValue, 0, 100, 50);
    } else if (field === "y") {
      cropState.y = clamp(rawValue, 0, 100, 50);
    } else if (field === "zoom") {
      cropState.zoom = clamp(rawValue, 1, 2.5, 1);
    }
    syncCropInputs();
    if (sourceBitmap) {
      refreshCropPreview();
      setAccountStatus(
        "Posisi X: " + Math.round(cropState.x) + "%, Y: " + Math.round(cropState.y) + "%, Zoom: " + cropState.zoom.toFixed(2) + "x, Latar: " + cropState.bgColor.toUpperCase() + ".",
        "neutral"
      );
    }
  }

  function updateBgColor(rawColor) {
    cropState.bgColor = normalizeHexColor(rawColor);
    syncBgColorControls();
    if (sourceBitmap) {
      refreshCropPreview();
      setAccountStatus(
        "Warna latar transparansi diatur ke " + cropState.bgColor.toUpperCase() + ".",
        "neutral"
      );
    }
  }

  function renderModalPreview(user, overrideUrl) {
    const imgEl = document.getElementById("modalAvatarPreviewImg");
    const fallbackEl = document.getElementById("modalAvatarPreviewFallback");
    const current = user || getCurrentUser();
    const displayName = current.namaLengkap || current.nama || current.username || "Pengguna";

    const urlToShow = overrideUrl !== undefined
      ? String(overrideUrl || "").trim()
      : String(current.avatarUrl || current.avatar_url || "").trim();

    bindAvatarSource(imgEl, fallbackEl, displayName, urlToShow, "Pratinjau avatar ");
  }

  function renderAccountSummary(user) {
    const current = user || getCurrentUser();
    const namaEl = document.getElementById("summaryNama");
    const userEl = document.getElementById("summaryUsername");
    const roleEl = document.getElementById("summaryRole");

    if (namaEl) namaEl.textContent = current.namaLengkap || current.nama || "-";
    if (userEl) userEl.textContent = current.username || "-";

    const jabatan = current.jabatan || "";
    const role = current.role || "";
    if (roleEl) {
      roleEl.textContent = jabatan && role ? jabatan + " (" + role + ")" : (jabatan || role || "-");
    }
  }

  function switchAccountTab(tabKey) {
    const tabs = document.querySelectorAll("[data-account-tab]");
    const panels = document.querySelectorAll("[data-account-panel]");

    tabs.forEach(function (btn) {
      const isMatch = btn.getAttribute("data-account-tab") === tabKey;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-selected", isMatch ? "true" : "false");
    });

    panels.forEach(function (panel) {
      const isMatch = panel.getAttribute("data-account-panel") === tabKey;
      panel.classList.toggle("hidden", !isMatch);
    });
  }

  function openAccountModal(initialTab) {
    const modal = document.getElementById("accountSettingsModal");
    if (!modal) return;

    clearSourceBitmap();
    pendingBase64 = "";
    pendingFileName = "";
    cropState = { x: 50, y: 50, zoom: 1, bgColor: DEFAULT_BG_COLOR };
    syncCropInputs();
    syncBgColorControls();

    const fileInput = document.getElementById("avatarFileInput");
    if (fileInput) fileInput.value = "";

    const user = getCurrentUser();
    renderModalPreview(user);
    renderAccountSummary(user);
    syncBioEditor(user);
    setAccountStatus("Pilih gambar baru untuk mengatur posisi dan mengganti avatar, atau klik reset untuk kembali ke avatar default.", "neutral");
    setAccountBusy(false);
    setBioSaving(false);

    switchAccountTab(initialTab || "avatar");
    modal.classList.remove("hidden");
  }

  function closeAccountModal() {
    if (isAccountBusy || isBioSaving) return;
    clearSourceBitmap();
    const modal = document.getElementById("accountSettingsModal");
    if (!modal) return;
    modal.classList.add("hidden");
  }

  async function loadImageBitmap(file) {
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    const mime = String(file.type || "").toLowerCase();

    if (allowed.indexOf(mime) === -1) {
      throw new Error("Format file harus JPG, PNG, atau WebP.");
    }

    if (file.size > MAX_RAW_BYTES) {
      throw new Error("Ukuran file melebihi batas 5 MB.");
    }

    return await createImageBitmap(file);
  }

  async function postAccountAction(payload) {
    if (window.PortalApi && typeof window.PortalApi.post === "function") {
      return await window.PortalApi.post(payload);
    }

    const endpoint = window.PORTAL_CONFIG && window.PORTAL_CONFIG.API_URL
      ? window.PORTAL_CONFIG.API_URL
      : "";

    if (!endpoint) {
      throw new Error("URL API backend belum dikonfigurasi.");
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error("Permintaan jaringan gagal (" + res.status + ").");
    }

    return await res.json();
  }

  function syncLocalSessionUser(patchObj, serverUser) {
    const current = getCurrentUser();
    const merged = Object.assign({}, current, serverUser || {}, patchObj || {});

    if (patchObj && Object.prototype.hasOwnProperty.call(patchObj, "avatarUrl")) {
      merged.avatar_url = patchObj.avatarUrl;
    }

    if (window.PortalAuth && typeof window.PortalAuth.setUser === "function") {
      window.PortalAuth.setUser(merged);
    } else if (window.PortalAuth && typeof window.PortalAuth.saveSession === "function") {
      window.PortalAuth.saveSession(getCurrentToken(), merged);
    }

    renderProfile(merged);
    renderModalPreview(merged);
    renderAccountSummary(merged);
  }

  async function handleSaveBio() {
    if (isBioSaving) return;

    const token = getCurrentToken();
    if (!token) {
      setBioStatus("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    const inputEl = document.getElementById("profileBioInput");
    const rawVal = inputEl ? String(inputEl.value || "") : "";
    const cleanedBio = rawVal.replace(/\r\n/g, "\n").trim();

    if (cleanedBio.length > MAX_BIO_CHARS) {
      setBioStatus("Bio maksimal " + MAX_BIO_CHARS + " karakter.", "error");
      return;
    }

    setBioSaving(true);
    setBioStatus(cleanedBio ? "Menyimpan bio/quote..." : "Mengosongkan bio/quote...", "neutral");

    try {
      const response = await postAccountAction({
        action: "updateBio",
        token: token,
        bio: cleanedBio
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Gagal menyimpan bio.");
      }

      const finalBio = response.bio !== undefined && response.bio !== null
        ? String(response.bio)
        : cleanedBio;

      if (inputEl) {
        inputEl.value = finalBio;
      }
      updateBioCharCounter();
      syncLocalSessionUser({ bio: finalBio }, response.user);
      setBioStatus(
        response.message || (finalBio ? "Bio/quote berhasil disimpan." : "Bio/quote berhasil dikosongkan."),
        "success"
      );
    } catch (err) {
      setBioStatus(err.message || "Terjadi kesalahan saat menyimpan bio.", "error");
    } finally {
      setBioSaving(false);
    }
  }

  async function handleAvatarFileSelected(event) {
    const input = event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;

    setAccountBusy(true);
    setAccountStatus("Memuat gambar dan menyiapkan pratinjau...", "neutral");

    try {
      clearSourceBitmap();
      sourceBitmap = await loadImageBitmap(file);
      pendingFileName = file.name || "avatar.jpg";
      cropState = { x: 50, y: 50, zoom: 1, bgColor: normalizeHexColor(cropState.bgColor) };
      syncCropInputs();
      syncBgColorControls();
      pendingBase64 = renderCroppedDataUrl(sourceBitmap, cropState);
      renderModalPreview(getCurrentUser(), pendingBase64);
      setAccountStatus("Gambar dimuat. Sesuaikan X, Y, Zoom, atau warna latar bila perlu, lalu klik 'Simpan Avatar'.", "neutral");
    } catch (err) {
      clearSourceBitmap();
      pendingBase64 = "";
      pendingFileName = "";
      setAccountStatus(err.message || "Gagal memproses gambar.", "error");
    } finally {
      setAccountBusy(false);
    }
  }

  async function handleSaveAvatar() {
    if (!pendingBase64 || isAccountBusy) return;

    const token = getCurrentToken();
    if (!token) {
      setAccountStatus("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    setAccountBusy(true);
    setAccountStatus("Mengunggah avatar hasil crop ke Google Drive...", "neutral");

    try {
      const response = await postAccountAction({
        action: "uploadAvatar",
        token: token,
        base64Data: pendingBase64,
        mimeType: "image/jpeg",
        fileName: pendingFileName
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Upload avatar gagal.");
      }

      const finalUrl = String(response.avatarUrl || "").trim();
      clearSourceBitmap();
      pendingBase64 = "";
      pendingFileName = "";

      const fileInput = document.getElementById("avatarFileInput");
      if (fileInput) fileInput.value = "";

      syncLocalSessionUser({ avatarUrl: finalUrl }, response.user);
      setAccountStatus(response.message || "Avatar berhasil diperbarui.", "success");
    } catch (err) {
      setAccountStatus(err.message || "Terjadi kesalahan saat menyimpan avatar.", "error");
    } finally {
      setAccountBusy(false);
    }
  }

  async function handleResetAvatar() {
    if (isAccountBusy) return;

    const token = getCurrentToken();
    if (!token) {
      setAccountStatus("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    setAccountBusy(true);
    setAccountStatus("Mereset avatar ke default...", "neutral");

    try {
      const response = await postAccountAction({
        action: "resetAvatar",
        token: token
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Reset avatar gagal.");
      }

      clearSourceBitmap();
      pendingBase64 = "";
      pendingFileName = "";
      cropState = { x: 50, y: 50, zoom: 1, bgColor: DEFAULT_BG_COLOR };
      syncCropInputs();
      syncBgColorControls();

      const fileInput = document.getElementById("avatarFileInput");
      if (fileInput) fileInput.value = "";

      syncLocalSessionUser({ avatarUrl: "" }, response.user);
      setAccountStatus(response.message || "Avatar berhasil direset ke default.", "success");
    } catch (err) {
      setAccountStatus(err.message || "Terjadi kesalahan saat mereset avatar.", "error");
    } finally {
      setAccountBusy(false);
    }
  }

  function bindCropPair(numId, rangeId, field) {
    const numEl = document.getElementById(numId);
    const rangeEl = document.getElementById(rangeId);

    if (rangeEl) {
      rangeEl.addEventListener("input", function () {
        updateCropValue(field, rangeEl.value);
      });
    }

    if (numEl) {
      numEl.addEventListener("input", function () {
        if (numEl.value === "") return;
        updateCropValue(field, numEl.value);
      });
      numEl.addEventListener("change", function () {
        updateCropValue(field, numEl.value);
      });
    }
  }

  function bindAccountEvents() {
    const openBtn = document.getElementById("btnOpenAccountModal");
    const closeBtn = document.getElementById("btnCloseAccountModal");
    const backdrop = document.getElementById("accountSettingsModal");
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");
    const centerBtn = document.getElementById("btnCenterCrop");
    const bioInput = document.getElementById("profileBioInput");
    const saveBioBtn = document.getElementById("btnSaveBio");
    const bgPickerEl = document.getElementById("avatarBgColorPicker");

    if (openBtn) {
      openBtn.addEventListener("click", function () {
        openAccountModal("avatar");
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", closeAccountModal);
    }

    if (backdrop) {
      backdrop.addEventListener("click", function (event) {
        if (event.target === backdrop) {
          closeAccountModal();
        }
      });
    }

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        const modal = document.getElementById("accountSettingsModal");
        if (modal && !modal.classList.contains("hidden")) {
          closeAccountModal();
        }
      }
    });

    document.querySelectorAll("[data-account-tab]").forEach(function (tabBtn) {
      tabBtn.addEventListener("click", function () {
        const key = tabBtn.getAttribute("data-account-tab");
        switchAccountTab(key);
      });
    });

    bindCropPair("cropXNum", "cropXRange", "x");
    bindCropPair("cropYNum", "cropYRange", "y");
    bindCropPair("cropZoomNum", "cropZoomRange", "zoom");

    if (bgPickerEl) {
      bgPickerEl.addEventListener("input", function () {
        updateBgColor(bgPickerEl.value);
      });
      bgPickerEl.addEventListener("change", function () {
        updateBgColor(bgPickerEl.value);
      });
    }

    document.querySelectorAll("[data-bg-color]").forEach(function (swatchBtn) {
      swatchBtn.addEventListener("click", function () {
        updateBgColor(swatchBtn.getAttribute("data-bg-color"));
      });
    });

    if (centerBtn) {
      centerBtn.addEventListener("click", function () {
        cropState.x = 50;
        cropState.y = 50;
        cropState.zoom = 1;
        syncCropInputs();
        if (sourceBitmap) {
          refreshCropPreview();
          setAccountStatus("Posisi dikembalikan ke tengah (X: 50%, Y: 50%, Zoom: 1.00x).", "neutral");
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", handleAvatarFileSelected);
    }

    if (saveBtn) {
      saveBtn.addEventListener("click", handleSaveAvatar);
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", handleResetAvatar);
    }

    if (bioInput) {
      bioInput.addEventListener("input", updateBioCharCounter);
    }

    if (saveBioBtn) {
      saveBioBtn.addEventListener("click", handleSaveBio);
    }
  }

  function bindLogout() {
    const btnLogout = document.getElementById("btnLogout");
    if (!btnLogout) return;

    btnLogout.addEventListener("click", function () {
      if (window.PortalAuth && typeof window.PortalAuth.logout === "function") {
        window.PortalAuth.logout();
      } else {
        sessionStorage.clear();
        window.location.replace("index.html");
      }
    });
  }

  async function initDashboard() {
    if (!window.PortalAuth) return;

    const cachedUser = typeof window.PortalAuth.getUser === "function" ? window.PortalAuth.getUser() : null;
    if (!window.PortalAuth.getToken() || !cachedUser) {
      window.location.replace("index.html");
      return;
    }

    renderProfile(cachedUser);
    renderMenus();
    bindAccountEvents();
    bindSuratPickerEvents();
    bindLogout();
    setSyncStatus("Memverifikasi sesi...", { spinner: true });

    try {
      const verifiedUser = await window.PortalAuth.requireAuth(true);
      if (verifiedUser) {
        renderProfile(verifiedUser);
        setSyncStatus("Sesi terverifikasi", { spinner: false });
      } else if (window.PortalAuth.getToken() && window.PortalAuth.getUser()) {
        setSyncStatus("Mode sesi lokal", { spinner: false });
      }
    } catch (err) {
      setSyncStatus("Verifikasi sesi tertunda", { spinner: false });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDashboard);
  } else {
    initDashboard();
  }
})();
