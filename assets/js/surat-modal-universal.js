(function () {
  const EDITOR_PAGE_URL = "editor-surat.html";
  const DEFAULT_SD_KODE = "400.3.5";
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];

  const MASTER_PIHAK_STORAGE_KEY = "portal_master_pihak_tujuan_v1";
  const MASTER_PIHAK_TTL_MS = 5 * 60 * 1000;

  const JENIS_SCHEMA = {
    "Surat Keluar": {
      showTugasFields: false,
      tujuanOptional: false,
      tujuanLabel: "Tujuan Surat",
      tujuanPlaceholder: "Instansi / penerima / keperluan"
    },
    "Surat Tugas": {
      showTugasFields: true,
      tujuanOptional: true,
      tujuanLabel: "Tujuan Surat (Opsional)",
      tujuanPlaceholder: "Instansi / penerima (jika ada)"
    },
    "Surat Keputusan": {
      showTugasFields: false,
      tujuanOptional: true,
      tujuanLabel: "Tujuan / Unit Terkait (Opsional)",
      tujuanPlaceholder: "Instansi / unit terkait (jika ada)"
    }
  };

  let activeContext = "PERSURATAN";
  let currentMasukFileBase64 = "";
  let currentMasukFileName = "";
  let currentMasukMimeType = "";
  let currentMasukObjectUrl = "";
  let currentMasukIsPdf = false;
  let currentMasukPdfBytes = null;
  let masukRenderSeq = 0;
  let masukZoomScale = 1;
  let onAfterMutation = null;

  let kodeSuratCache = null;
  let serverDefaultSdKode = DEFAULT_SD_KODE;
  let filteredKodeOptions = [];
  let previewDebounceTimer = null;
  let previewRequestSeq = 0;
  let isSuratCreating = false;
  let isBusyModal = false;
  let pickerInitialized = false;

  let masterPihakMemoryCache = null;
  let masterPihakLoadingPromise = null;
  const pihakComboBindings = {};
  const comboPortalAnchors = new Map();

  let activeSchemaJenis = "Surat Keluar";
  const draftByJenis = {
    "Surat Keluar": {},
    "Surat Tugas": {},
    "Surat Keputusan": {}
  };

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateId(value, opts) {
    const options = opts || {};
    const emptyText = options.emptyText !== undefined ? options.emptyText : "-";
    const includeTime = Boolean(options.includeTime);
    const raw = String(value === null || value === undefined ? "" : value).trim();
    if (!raw || raw === "-") return emptyText;

    let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[3]) + "/" + pad2(m[2]) + "/" + m[1];
      if (includeTime && m[4]) return dateStr + " " + m[4];
      return dateStr;
    }

    m = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[1]) + "/" + pad2(m[2]) + "/" + m[3];
      if (includeTime && m[4]) return dateStr + " " + m[4];
      return dateStr;
    }

    const d = value instanceof Date ? value : new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      const dateStr = pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "/" + d.getFullYear();
      if (includeTime) {
        const hasTime = /\d{1,2}:\d{2}/.test(raw) || value instanceof Date;
        if (hasTime) {
          return dateStr + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
        }
      }
      return dateStr;
    }

    return raw;
  }

  function sanitizeSegment(text) {
    return String(text || "")
      .trim()
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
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

  function getTodayLocalIso() {
    const d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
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

  function getApiCaller() {
    if (window.PortalApi && typeof window.PortalApi.callModule === "function") {
      return window.PortalApi.callModule.bind(window.PortalApi);
    }
    if (window.PortalApi && typeof window.PortalApi.post === "function") {
      return function (action, token, payload) {
        return window.PortalApi.post({ action: action, token: token, payload: payload });
      };
    }
    return null;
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

  function revokeMasukPreviewUrl() {
    if (currentMasukObjectUrl) {
      try { URL.revokeObjectURL(currentMasukObjectUrl); } catch (e) {}
      currentMasukObjectUrl = "";
    }
  }

  function positionComboListFixed(listEl, anchorEl) {
    if (!listEl || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 800;
    const gap = 4;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    const maxH = Math.max(120, Math.min(240, openUp ? spaceAbove : spaceBelow));

    listEl.style.position = "fixed";
    listEl.style.left = Math.max(8, rect.left) + "px";
    listEl.style.right = "auto";
    listEl.style.width = Math.max(160, rect.width) + "px";
    listEl.style.maxHeight = maxH + "px";
    listEl.style.zIndex = "99999";

    if (openUp) {
      listEl.style.top = "auto";
      listEl.style.bottom = Math.max(8, viewportH - rect.top + gap) + "px";
    } else {
      listEl.style.bottom = "auto";
      listEl.style.top = Math.max(8, rect.bottom + gap) + "px";
    }
  }

  function portalComboList(listEl) {
    if (!listEl) return;
    let anchor = comboPortalAnchors.get(listEl);
    if (!anchor) {
      const parent = listEl.parentNode;
      if (!parent) return;
      const anchorEl =
        parent.querySelector(".surat-select-trigger, .surat-combo-input, input") || parent;
      anchor = { parent: parent, nextSibling: listEl.nextSibling, anchorEl: anchorEl };
      comboPortalAnchors.set(listEl, anchor);
    }
    if (listEl.parentNode !== document.body) {
      document.body.appendChild(listEl);
    }
    positionComboListFixed(listEl, anchor.anchorEl);
  }

  function unportalComboList(listEl) {
    if (!listEl) return;
    const anchor = comboPortalAnchors.get(listEl);
    if (anchor && anchor.parent && listEl.parentNode === document.body) {
      if (anchor.nextSibling && anchor.nextSibling.parentNode === anchor.parent) {
        anchor.parent.insertBefore(listEl, anchor.nextSibling);
      } else {
        anchor.parent.appendChild(listEl);
      }
    }
    listEl.style.position = "";
    listEl.style.left = "";
    listEl.style.right = "";
    listEl.style.top = "";
    listEl.style.bottom = "";
    listEl.style.width = "";
    listEl.style.maxHeight = "";
    listEl.style.zIndex = "";
  }

  function setComboWrapOpenState(listEl, isOpen) {
    const anchor = comboPortalAnchors.get(listEl);
    const wrap = (anchor && anchor.parent && anchor.parent.closest)
      ? anchor.parent.closest(".surat-combo-wrap, .surat-select-wrap")
      : listEl?.closest(".surat-combo-wrap, .surat-select-wrap");

    if (isOpen) {
      if (wrap) wrap.setAttribute("data-combo-open", "true");
      portalComboList(listEl);
    } else {
      if (wrap) wrap.removeAttribute("data-combo-open");
      unportalComboList(listEl);
    }
  }

  function readSessionMasterPihakCache() {
    const now = Date.now();
    if (masterPihakMemoryCache && masterPihakMemoryCache.expiresAt > now) {
      return masterPihakMemoryCache.items;
    }
    try {
      const raw = sessionStorage.getItem(MASTER_PIHAK_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items) || Number(parsed.expiresAt || 0) <= now) {
        sessionStorage.removeItem(MASTER_PIHAK_STORAGE_KEY);
        return null;
      }
      masterPihakMemoryCache = parsed;
      return parsed.items;
    } catch (e) {
      return null;
    }
  }

  function writeSessionMasterPihakCache(items) {
    const payload = {
      items: Array.isArray(items) ? items : [],
      expiresAt: Date.now() + MASTER_PIHAK_TTL_MS
    };
    masterPihakMemoryCache = payload;
    try {
      sessionStorage.setItem(MASTER_PIHAK_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function normalizePihakItem(raw) {
    const it = raw || {};
    const idEntitas = String(it.idEntitas || it.ID_Entitas || "").trim();
    const kategori = String(it.kategori || it.Kategori || "UMUM").trim().toUpperCase();
    const namaResmi = String(it.namaResmi || it.Nama_Resmi || "").trim();
    const singkatanResmi = String(it.singkatanResmi || it.Singkatan_Resmi || "").trim();
    const modeTampilRaw = String(it.modeTampil || it.Mode_Tampil || "").trim();
    const modeTampil = /^singkatan/i.test(modeTampilRaw) ? "Singkatan_Resmi" : "Nama_Resmi";
    const labelTampil = String(
      it.labelTampil ||
      (modeTampil === "Singkatan_Resmi" ? (singkatanResmi || namaResmi) : (namaResmi || singkatanResmi))
    ).trim();
    const searchText = String(
      it.searchText ||
      [idEntitas, kategori, namaResmi, singkatanResmi, labelTampil].filter(Boolean).join(" ")
    ).toLowerCase();

    return {
      idEntitas: idEntitas,
      kategori: kategori,
      namaResmi: namaResmi || singkatanResmi,
      singkatanResmi: singkatanResmi,
      modeTampil: modeTampil,
      labelTampil: labelTampil,
      searchText: searchText
    };
  }

  async function loadMasterPihakTujuan(opts) {
    const forceRefresh = Boolean(opts && opts.forceRefresh);
    if (!forceRefresh) {
      const cached = readSessionMasterPihakCache();
      if (cached) return cached;
    }

    if (masterPihakLoadingPromise && !forceRefresh) {
      return masterPihakLoadingPromise;
    }

    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) {
      return readSessionMasterPihakCache() || [];
    }

    masterPihakLoadingPromise = (async function () {
      try {
        const res = await callApi("getMasterPihakTujuan", token, {
          payload: { forceRefresh: forceRefresh }
        });
        const list = Array.isArray(res && res.data) ? res.data.map(normalizePihakItem) : [];
        writeSessionMasterPihakCache(list);
        return list;
      } catch (e) {
        return readSessionMasterPihakCache() || [];
      } finally {
        masterPihakLoadingPromise = null;
      }
    })();

    return masterPihakLoadingPromise;
  }

  function closePihakComboLists(exceptInputId) {
    Object.keys(pihakComboBindings).forEach(function (inputId) {
      if (exceptInputId && inputId === exceptInputId) return;
      const b = pihakComboBindings[inputId];
      if (b && b.listEl) {
        b.listEl.classList.add("hidden");
        setComboWrapOpenState(b.listEl, false);
      }
    });
  }

  function ensureFlexiblePihakCombobox(inputId, opts) {
    const input = document.getElementById(inputId);
    if (!input) return null;

    const cfg = opts || {};
    const categories = Array.isArray(cfg.categories) && cfg.categories.length
      ? cfg.categories.map(function (c) { return String(c).toUpperCase(); })
      : null;

    if (pihakComboBindings[inputId]) {
      pihakComboBindings[inputId].categories = categories;
      return pihakComboBindings[inputId];
    }

    const parent = input.parentNode;
    if (!parent) return null;

    const wrapper = document.createElement("div");
    wrapper.className = "surat-combo-wrap surat-pihak-combo-wrap";
    wrapper.style.position = "relative";

    parent.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    const listEl = document.createElement("ul");
    listEl.id = inputId + "MasterList";
    listEl.className = "surat-combo-list hidden";
    listEl.setAttribute("role", "listbox");
    wrapper.appendChild(listEl);

    const binding = {
      inputId: inputId,
      inputEl: input,
      listEl: listEl,
      categories: categories,
      selectedMeta: null,
      render: function (query) {
        const items = readSessionMasterPihakCache() || [];
        const q = String(query || "").trim().toLowerCase();

        const scoped = items.filter(function (it) {
          if (!it.labelTampil) return false;
          if (binding.categories && binding.categories.indexOf(it.kategori) === -1) return false;
          if (!q) return true;
          return it.searchText.indexOf(q) !== -1;
        });

        listEl.textContent = "";
        if (!scoped.length) {
          const emptyLi = document.createElement("li");
          emptyLi.className = "surat-combo-empty";
          emptyLi.textContent = q
            ? "Tidak ada di master — ketikan bebas tetap dipakai."
            : "Master kosong — ketik manual tetap bisa.";
          listEl.appendChild(emptyLi);
          return;
        }

        scoped.slice(0, 30).forEach(function (it, idx) {
          const li = document.createElement("li");
          li.className = "surat-combo-option" + (idx === 0 ? " is-active" : "");

          const main = document.createElement("div");
          main.textContent = it.labelTampil;
          li.appendChild(main);

          const metaParts = [];
          if (it.kategori) metaParts.push(it.kategori);
          if (it.idEntitas) metaParts.push(it.idEntitas);
          if (it.modeTampil === "Singkatan_Resmi" && it.namaResmi && it.namaResmi !== it.labelTampil) {
            metaParts.push(it.namaResmi);
          } else if (it.singkatanResmi && it.singkatanResmi !== it.labelTampil) {
            metaParts.push(it.singkatanResmi);
          }

          if (metaParts.length) {
            const sub = document.createElement("small");
            sub.className = "surat-combo-sub";
            sub.textContent = metaParts.join(" • ");
            li.appendChild(sub);
          }

          li.addEventListener("mousedown", function (ev) {
            ev.preventDefault();
            input.value = it.labelTampil;
            binding.selectedMeta = {
              idEntitas: it.idEntitas,
              kategori: it.kategori,
              modeTampil: it.modeTampil,
              labelTampil: it.labelTampil
            };
            listEl.classList.add("hidden");
            setComboWrapOpenState(listEl, false);
            input.dispatchEvent(new Event("change", { bubbles: true }));
            if (typeof binding.onSelect === "function") {
              binding.onSelect(it);
            }
          });

          listEl.appendChild(li);
        });
      }
    };

    input.setAttribute("autocomplete", "off");
    input.addEventListener("focus", async function () {
      closeCustomPickerLists(null);
      closePihakComboLists(inputId);
      binding.render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
      await loadMasterPihakTujuan({ forceRefresh: false });
      if (document.activeElement === input) {
        binding.render(input.value);
        portalComboList(listEl);
      }
    });

    input.addEventListener("input", function () {
      const currentVal = String(input.value || "").trim();
      if (
        binding.selectedMeta &&
        binding.selectedMeta.labelTampil.toLowerCase() !== currentVal.toLowerCase()
      ) {
        binding.selectedMeta = null;
      }
      binding.render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
    });

    input.addEventListener("blur", function () {
      setTimeout(function () {
        listEl.classList.add("hidden");
        setComboWrapOpenState(listEl, false);
      }, 150);
    });

    pihakComboBindings[inputId] = binding;
    return binding;
  }

  function initFlexiblePihakComboboxes() {
    ensureFlexiblePihakCombobox("pickerTujuan", {
      categories: ["INSTANSI", "PEGAWAI", "TOKOH", "UMUM"]
    });
    const tugasCombo = ensureFlexiblePihakCombobox("pickerYangDitugaskan", {
      categories: ["PEGAWAI"]
    });
    if (tugasCombo) {
      tugasCombo.onSelect = function (it) {
        const tujuanEl = document.getElementById("pickerTujuan");
        if (tujuanEl && !String(tujuanEl.value || "").trim()) {
          tujuanEl.value = it.labelTampil;
        }
      };
    }
    const masukCombo = ensureFlexiblePihakCombobox("masukPengirim", {
      categories: ["INSTANSI", "TOKOH", "UMUM", "PEGAWAI"]
    });
    if (masukCombo) {
      masukCombo.onSelect = function () {
        computeMasukRenamePreview();
      };
    }
  }

  function closeCustomPickerLists(exceptId) {
    [
      { list: "pickerJenisSuratList", trigger: "pickerJenisSuratTrigger" },
      { list: "pickerFormatTemplateList", trigger: "pickerFormatTemplateTrigger" },
      { list: "pickerKodeList", trigger: "pickerKodeInput" }
    ].forEach(function (cfg) {
      const listEl = document.getElementById(cfg.list);
      if (exceptId && cfg.list === exceptId) return;
      listEl?.classList.add("hidden");
      setComboWrapOpenState(listEl, false);
      document.getElementById(cfg.trigger)?.setAttribute("aria-expanded", "false");
    });
  }

  function closeAll(force) {
    if ((isBusyModal || isSuratCreating) && !force) return;
    closeCustomPickerLists(null);
    closePihakComboLists(null);
    ["suratPickerModal", "suratMasukModal", "disposisiModal", "statusPickerModal"].forEach(function (id) {
      document.getElementById(id)?.classList.add("hidden");
    });
  }

  function openModalById(id) {
    closeAll(true);
    document.getElementById(id)?.classList.remove("hidden");
  }

  function ensureSuratTugasFieldsInDom() {
    const form = document.getElementById("formPilihSurat");
    if (!form) return null;

    let group = document.getElementById("fieldSuratTugasGroup");
    if (!group) {
      group = document.createElement("div");
      group.id = "fieldSuratTugasGroup";
      group.className = "surat-tugas-fields hidden";
      group.innerHTML =
        "<div class=\"surat-field\" id=\"fieldTanggalBerangkat\">" +
          "<label for=\"pickerTanggalBerangkat\" class=\"profile-bio-label\">Tanggal Berangkat</label>" +
          "<input type=\"date\" id=\"pickerTanggalBerangkat\" name=\"tanggalBerangkat\" class=\"surat-control\">" +
        "</div>" +
        "<div class=\"surat-field\" id=\"fieldTanggalKembali\">" +
          "<label for=\"pickerTanggalKembali\" class=\"profile-bio-label\">Tanggal Kembali</label>" +
          "<input type=\"date\" id=\"pickerTanggalKembali\" name=\"tanggalKembali\" class=\"surat-control\">" +
        "</div>" +
        "<div class=\"surat-field\" id=\"fieldYangDitugaskan\">" +
          "<label for=\"pickerYangDitugaskan\" class=\"profile-bio-label\">Yang Ditugaskan</label>" +
          "<input type=\"text\" id=\"pickerYangDitugaskan\" name=\"yangDitugaskan\" class=\"surat-control\" placeholder=\"Nama pegawai / tim yang ditugaskan\">" +
        "</div>" +
        "<div class=\"surat-field\" id=\"fieldLokasiTugas\">" +
          "<label for=\"pickerLokasiTugas\" class=\"profile-bio-label\">Lokasi Tugas</label>" +
          "<input type=\"text\" id=\"pickerLokasiTugas\" name=\"lokasiTugas\" class=\"surat-control\" placeholder=\"Hotel / gedung / instansi pelaksanaan\">" +
        "</div>";
    }

    const previewBox = form.querySelector(".surat-preview-box--soft");
    const perihalField = document.getElementById("fieldPerihalSurat");
    const modalBody = form.querySelector(".account-modal-body") || form;

    if (previewBox && previewBox.parentNode) {
      if (previewBox.nextElementSibling !== group) {
        previewBox.insertAdjacentElement("afterend", group);
      }
    } else if (perihalField && perihalField.parentNode) {
      if (perihalField.previousElementSibling !== group) {
        perihalField.insertAdjacentElement("beforebegin", group);
      }
    } else if (group.parentNode !== modalBody) {
      modalBody.appendChild(group);
    }

    return group;
  }

  function findTujuanLabelEl() {
    const input = document.getElementById("pickerTujuan");
    if (!input) return null;
    if (input.id) {
      const explicit = document.querySelector("label[for='" + input.id + "']");
      if (explicit) return explicit;
    }
    const wrap = input.closest(".surat-field, .form-group, .mb-3, div");
    return wrap ? wrap.querySelector("label") : null;
  }

  function snapshotDraftForJenis(jenis) {
    const norm = normalizeJenisSurat(jenis);
    draftByJenis[norm] = {
      judulSurat: String(document.getElementById("pickerJudulSurat")?.value || ""),
      perihal: String(document.getElementById("pickerPerihal")?.value || ""),
      tujuan: String(document.getElementById("pickerTujuan")?.value || ""),
      tempatSurat: String(document.getElementById("pickerTempatSurat")?.value || ""),
      tanggalBerangkat: String(document.getElementById("pickerTanggalBerangkat")?.value || ""),
      tanggalKembali: String(document.getElementById("pickerTanggalKembali")?.value || ""),
      yangDitugaskan: String(document.getElementById("pickerYangDitugaskan")?.value || ""),
      lokasiTugas: String(document.getElementById("pickerLokasiTugas")?.value || "")
    };
  }

  function restoreDraftForJenis(jenis) {
    const norm = normalizeJenisSurat(jenis);
    const snap = draftByJenis[norm] || {};
    const setIfPresent = function (id, val) {
      const el = document.getElementById(id);
      if (el && typeof val === "string" && val !== "") {
        el.value = val;
      }
    };
    setIfPresent("pickerJudulSurat", snap.judulSurat);
    setIfPresent("pickerPerihal", snap.perihal);
    setIfPresent("pickerTujuan", snap.tujuan);
    setIfPresent("pickerTempatSurat", snap.tempatSurat);
    setIfPresent("pickerTanggalBerangkat", snap.tanggalBerangkat);
    setIfPresent("pickerTanggalKembali", snap.tanggalKembali);
    setIfPresent("pickerYangDitugaskan", snap.yangDitugaskan);
    setIfPresent("pickerLokasiTugas", snap.lokasiTugas);
  }

  function applyJenisSuratSchema(jenis) {
    const norm = normalizeJenisSurat(jenis);
    const schema = JENIS_SCHEMA[norm] || JENIS_SCHEMA["Surat Keluar"];
    activeSchemaJenis = norm;

    const tugasGroup = ensureSuratTugasFieldsInDom();
    if (tugasGroup) {
      tugasGroup.classList.toggle("hidden", !schema.showTugasFields);
    }

    const tglBerangkat = document.getElementById("pickerTanggalBerangkat");
    const tglKembali = document.getElementById("pickerTanggalKembali");
    const yangDitugaskan = document.getElementById("pickerYangDitugaskan");
    const lokasiTugas = document.getElementById("pickerLokasiTugas");

    [tglBerangkat, tglKembali, yangDitugaskan, lokasiTugas].forEach(function (el) {
      if (!el) return;
      el.required = false;
      el.disabled = !schema.showTugasFields;
    });

    const tujuanEl = document.getElementById("pickerTujuan");
    const tujuanLabel = findTujuanLabelEl();
    if (tujuanEl) {
      tujuanEl.required = !schema.tujuanOptional;
      tujuanEl.placeholder = schema.tujuanPlaceholder;
    }
    if (tujuanLabel) {
      tujuanLabel.textContent = schema.tujuanLabel;
    }
  }

  function ensurePdfCanvasStage() {
    const frameWrap = document.getElementById("masukPreviewFrameWrap");
    if (!frameWrap) return null;
    let stage = document.getElementById("masukPdfCanvasStage");
    if (!stage) {
      stage = document.createElement("div");
      stage.id = "masukPdfCanvasStage";
      stage.className = "surat-pdf-canvas-stage hidden";
      frameWrap.appendChild(stage);
    }
    return stage;
  }

  async function renderPdfPagesToCanvas(pdfBytes, scale) {
    const pdfjsLib = window.pdfjsLib;
    const frameWrap = document.getElementById("masukPreviewFrameWrap");
    const pdfEl = document.getElementById("masukPreviewPdf");
    const stage = ensurePdfCanvasStage();
    if (!pdfjsLib || !pdfBytes || !stage || !frameWrap) return false;

    const seq = ++masukRenderSeq;
    stage.textContent = "";
    stage.classList.remove("hidden");
    if (pdfEl) pdfEl.classList.add("hidden");

    try {
      const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice(0) });
      const pdfDoc = await loadingTask.promise;
      if (seq !== masukRenderSeq) return true;

      const wrapWidth = Math.max(260, (frameWrap.clientWidth || 520) - 24);
      const pageCount = Math.min(pdfDoc.numPages || 1, 15);

      for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        if (seq !== masukRenderSeq) return true;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = wrapWidth / baseViewport.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderScale = fitScale * scale;
        const viewport = page.getViewport({ scale: renderScale * dpr });

        const canvas = document.createElement("canvas");
        canvas.className = "surat-pdf-page-canvas";
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = Math.floor(viewport.width / dpr) + "px";
        canvas.style.height = Math.floor(viewport.height / dpr) + "px";

        const ctx = canvas.getContext("2d");
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        if (seq !== masukRenderSeq) return true;

        stage.appendChild(canvas);
      }
      return true;
    } catch (e) {
      stage.classList.add("hidden");
      if (pdfEl) pdfEl.classList.remove("hidden");
      return false;
    }
  }

  function applyMasukPreviewZoom() {
    const img = document.getElementById("masukPreviewImg");
    const pdf = document.getElementById("masukPreviewPdf");
    const stage = document.getElementById("masukPdfCanvasStage");
    const label = document.getElementById("masukZoomLabel");
    const pct = Math.round(masukZoomScale * 100);

    if (img) {
      img.style.transform = "scale(" + masukZoomScale.toFixed(2) + ")";
      img.style.transformOrigin = "top center";
    }

    if (currentMasukIsPdf && currentMasukPdfBytes && window.pdfjsLib) {
      renderPdfPagesToCanvas(currentMasukPdfBytes, masukZoomScale);
    } else if (pdf) {
      pdf.classList.remove("hidden");
      if (stage) stage.classList.add("hidden");
      if (masukZoomScale === 1) {
        pdf.style.width = "100%";
        pdf.style.height = "100%";
        pdf.style.transform = "";
        pdf.style.transformOrigin = "";
      } else {
        const inv = (100 / masukZoomScale).toFixed(2);
        pdf.style.width = inv + "%";
        pdf.style.height = inv + "%";
        pdf.style.transform = "scale(" + masukZoomScale.toFixed(2) + ")";
        pdf.style.transformOrigin = "top left";
      }
    }

    if (label) {
      label.textContent = pct + "%";
    }
  }

  function renderMasukFilePreview(file) {
    const emptyEl = document.getElementById("masukPreviewEmpty");
    const frameWrap = document.getElementById("masukPreviewFrameWrap");
    const pdfEl = document.getElementById("masukPreviewPdf");
    const stage = document.getElementById("masukPdfCanvasStage");
    const imgWrap = document.getElementById("masukPreviewImgWrap");
    const imgEl = document.getElementById("masukPreviewImg");
    const zoomBar = document.getElementById("masukPreviewZoomBar");

    masukRenderSeq++;
    revokeMasukPreviewUrl();
    currentMasukIsPdf = false;
    currentMasukPdfBytes = null;
    masukZoomScale = 1;

    if (!file) {
      if (stage) {
        stage.textContent = "";
        stage.classList.add("hidden");
      }
      if (pdfEl) {
        pdfEl.src = "about:blank";
        pdfEl.style.width = "100%";
        pdfEl.style.height = "100%";
        pdfEl.style.transform = "";
        pdfEl.classList.remove("hidden");
      }
      if (imgEl) {
        imgEl.removeAttribute("src");
        imgEl.style.transform = "";
      }
      frameWrap?.classList.add("hidden");
      imgWrap?.classList.add("hidden");
      zoomBar?.classList.add("hidden");
      emptyEl?.classList.remove("hidden");
      if (document.getElementById("masukZoomLabel")) {
        document.getElementById("masukZoomLabel").textContent = "100%";
      }
      return;
    }

    currentMasukObjectUrl = URL.createObjectURL(file);
    const mime = String(file.type || "").toLowerCase();
    const isPdf = mime === "application/pdf" || /\.pdf$/i.test(file.name || "");
    currentMasukIsPdf = isPdf;

    emptyEl?.classList.add("hidden");
    if (isPdf) {
      imgWrap?.classList.add("hidden");
      frameWrap?.classList.remove("hidden");
      zoomBar?.classList.remove("hidden");

      if (pdfEl) {
        pdfEl.src = currentMasukObjectUrl + "#view=FitH";
        pdfEl.classList.remove("hidden");
      }
      if (stage) {
        stage.textContent = "";
        stage.classList.add("hidden");
      }

      file.arrayBuffer().then(function (buf) {
        currentMasukPdfBytes = new Uint8Array(buf);
        if (window.pdfjsLib) {
          renderPdfPagesToCanvas(currentMasukPdfBytes, masukZoomScale);
        }
      }).catch(function () {});
    } else {
      frameWrap?.classList.add("hidden");
      if (pdfEl) pdfEl.src = "about:blank";
      if (imgEl) {
        imgEl.src = currentMasukObjectUrl;
        imgEl.style.transform = "scale(1)";
      }
      imgWrap?.classList.remove("hidden");
      zoomBar?.classList.remove("hidden");
    }

    if (document.getElementById("masukZoomLabel")) {
      document.getElementById("masukZoomLabel").textContent = "100%";
    }
  }

  function computeMasukRenamePreview() {
    const tahun = String(document.getElementById("masukTahun")?.value || new Date().getFullYear()).trim();
    const tgl = String(document.getElementById("masukTanggalTerima")?.value || getTodayLocalIso()).trim();
    const pengirim = document.getElementById("masukPengirim")?.value || "";
    const perihal = sanitizeSegment(document.getElementById("masukPerihal")?.value || "Surat-Masuk") || "Surat-Masuk";
    const kode = buildSenderInitials(pengirim);
    const kodeArsip = kode + "-" + tahun + "-AUTO";

    const extMatch = currentMasukFileName.match(/(\.[A-Za-z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : ".pdf";

    const previewEl = document.getElementById("masukRenamedPreview");
    if (previewEl) {
      previewEl.textContent = tgl + "_" + kodeArsip + "_" + perihal + ext;
    }

    const kodeEl = document.getElementById("masukKodeArsipPreview");
    if (kodeEl) {
      kodeEl.value = kodeArsip;
    }
  }

  function syncPickerPrefix() {
    const jenis = normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value);
    const prefix = getDefaultPrefixByJenis(jenis);
    const hidden = document.getElementById("pickerPrefixFile");
    const label = document.getElementById("pickerPrefixReadonly");
    if (hidden) hidden.value = prefix;
    if (label) label.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function syncPickerJudulVisibility() {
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
        setComboWrapOpenState(list, false);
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

  async function fetchPreviewNomorSurat() {
    const kode = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim() || "[Kode]";
    const tgl = String(document.getElementById("pickerTanggalSurat")?.value || "").trim() || getTodayLocalIso();
    const tahun = /^\d{4}-\d{2}-\d{2}$/.test(tgl) ? tgl.slice(0, 4) : String(new Date().getFullYear());
    const fallbackNext = kode + "/00X/[Instansi]/" + tahun;
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) {
      renderPreview("Belum login", fallbackNext);
      return;
    }
    const reqId = ++previewRequestSeq;
    renderPreview("Memuat...", "Memuat...");
    try {
      const res = await callApi("getPreviewNomorSurat", token, {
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

  function schedulePreviewNomorSurat() {
    if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
    previewDebounceTimer = setTimeout(fetchPreviewNomorSurat, 180);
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
        document.getElementById("pickerKodeKlasifikasi").value = String(it.kode || "");
        document.getElementById("pickerKodeInput").value = li.textContent;
        closeCustomPickerLists(null);
        schedulePreviewNomorSurat();
      });
      list.appendChild(li);
    });
  }

  async function loadKodeSurat() {
    if (Array.isArray(kodeSuratCache)) {
      renderKodeList("");
      return;
    }
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) return;
    try {
      const res = await callApi("getKodeSurat", token, {});
      if (res && res.defaultKodeSd) serverDefaultSdKode = String(res.defaultKodeSd).trim() || DEFAULT_SD_KODE;
      kodeSuratCache = Array.isArray(res && res.data) ? res.data : [];
    } catch (e) {
      kodeSuratCache = [];
    }
    renderKodeList("");
  }

  function initPickerControlsOnce() {
    if (pickerInitialized) return;
    const modal = document.getElementById("suratPickerModal");
    if (!modal) return;
    pickerInitialized = true;

    ensureSuratTugasFieldsInDom();
    initFlexiblePihakComboboxes();

    const jenisCfg = {
      selectId: "pickerJenisSurat",
      listId: "pickerJenisSuratList",
      triggerId: "pickerJenisSuratTrigger",
      labelId: "pickerJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
    };
    const fmtCfg = {
      selectId: "pickerFormatTemplate",
      listId: "pickerFormatTemplateList",
      triggerId: "pickerFormatTemplateTrigger",
      labelId: "pickerFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    };
    renderSelectList(jenisCfg);
    renderSelectList(fmtCfg);

    document.getElementById("pickerJenisSuratTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("pickerJenisSuratList");
      const open = list.classList.contains("hidden");
      closeCustomPickerLists(open ? "pickerJenisSuratList" : null);
      closePihakComboLists(null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.getElementById("pickerFormatTemplateTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("pickerFormatTemplateList");
      const open = list.classList.contains("hidden");
      closeCustomPickerLists(open ? "pickerFormatTemplateList" : null);
      closePihakComboLists(null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.getElementById("pickerJenisSurat")?.addEventListener("change", function () {
      snapshotDraftForJenis(activeSchemaJenis);
      const nextJenis = normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value);
      renderSelectList(jenisCfg);
      applyJenisSuratSchema(nextJenis);
      restoreDraftForJenis(nextJenis);
      syncPickerPrefix();
      syncPickerJudulVisibility();
      schedulePreviewNomorSurat();
    });

    document.getElementById("pickerFormatTemplate")?.addEventListener("change", function () {
      renderSelectList(fmtCfg);
      syncPickerJudulVisibility();
    });

    document.getElementById("pickerTanggalSurat")?.addEventListener("change", schedulePreviewNomorSurat);

    const kodeInput = document.getElementById("pickerKodeInput");
    kodeInput?.addEventListener("focus", function () {
      renderKodeList(kodeInput.value);
      closeCustomPickerLists("pickerKodeList");
      closePihakComboLists(null);
      const list = document.getElementById("pickerKodeList");
      list?.classList.remove("hidden");
      setComboWrapOpenState(list, true);
      kodeInput.setAttribute("aria-expanded", "true");
    });
    kodeInput?.addEventListener("input", function () {
      document.getElementById("pickerKodeKlasifikasi").value = "";
      renderKodeList(kodeInput.value);
      const list = document.getElementById("pickerKodeList");
      if (list && !list.classList.contains("hidden")) portalComboList(list);
    });
    document.getElementById("btnToggleKodeList")?.addEventListener("click", function () {
      const list = document.getElementById("pickerKodeList");
      const open = list.classList.contains("hidden");
      closeCustomPickerLists(open ? "pickerKodeList" : null);
      closePihakComboLists(null);
      if (open) renderKodeList("");
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      kodeInput?.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.getElementById("btnPresetKodeSd")?.addEventListener("click", function () {
      document.getElementById("pickerKodeKlasifikasi").value = serverDefaultSdKode;
      document.getElementById("pickerKodeInput").value = serverDefaultSdKode + " — Pendidikan Dasar dan Menengah Pertama";
      closeCustomPickerLists(null);
      schedulePreviewNomorSurat();
    });

    document.getElementById("formPilihSurat")?.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (isSuratCreating) return;
      const callApi = getApiCaller();
      const token = getToken();
      if (!callApi || !token) return;

      const jenisSurat = normalizeJenisSurat(document.getElementById("pickerJenisSurat")?.value);
      const schema = JENIS_SCHEMA[jenisSurat] || JENIS_SCHEMA["Surat Keluar"];
      const formatTemplate = normalizeFormatTemplate(document.getElementById("pickerFormatTemplate")?.value);
      const tanggalSurat = String(document.getElementById("pickerTanggalSurat")?.value || "").trim();
      const typedKode = String(document.getElementById("pickerKodeInput")?.value || "").trim();
      const kodeKlasifikasi = String(document.getElementById("pickerKodeKlasifikasi")?.value || "").trim() || (typedKode.split("—")[0] || typedKode).trim();
      const judulVisible = formatTemplate === "JUDUL_TENGAH" || jenisSurat === "Surat Keputusan";

      const tanggalBerangkat = schema.showTugasFields
        ? String(document.getElementById("pickerTanggalBerangkat")?.value || "").trim()
        : "";
      const tanggalKembali = schema.showTugasFields
        ? String(document.getElementById("pickerTanggalKembali")?.value || "").trim()
        : "";
      const yangDitugaskan = schema.showTugasFields
        ? String(document.getElementById("pickerYangDitugaskan")?.value || "").trim()
        : "";
      const lokasiTugas = schema.showTugasFields
        ? String(document.getElementById("pickerLokasiTugas")?.value || "").trim()
        : "";

      const tujuanBinding = pihakComboBindings.pickerTujuan;
      const tujuanMeta = tujuanBinding && tujuanBinding.selectedMeta ? tujuanBinding.selectedMeta : null;

      const payload = {
        jenisSurat: jenisSurat,
        formatTemplate: formatTemplate,
        tanggalSurat: tanggalSurat,
        kodeKlasifikasi: kodeKlasifikasi,
        prefixFile: syncPickerPrefix(),
        judulSurat: judulVisible ? String(document.getElementById("pickerJudulSurat")?.value || "").trim() : "",
        perihal: String(document.getElementById("pickerPerihal")?.value || "").trim(),
        tujuan: String(document.getElementById("pickerTujuan")?.value || "").trim(),
        tujuanIdEntitas: tujuanMeta ? tujuanMeta.idEntitas : "",
        tempatSurat: String(document.getElementById("pickerTempatSurat")?.value || "").trim(),
        tanggalBerangkat: tanggalBerangkat,
        tanggalKembali: tanggalKembali,
        yangDitugaskan: yangDitugaskan,
        lokasiTugas: lokasiTugas
      };

      if (!payload.kodeKlasifikasi || !payload.tanggalSurat || !payload.perihal) {
        setPickerStatus("Tanggal surat, kode klasifikasi, dan perihal wajib diisi.", "error");
        return;
      }

      if (schema.showTugasFields && tanggalBerangkat && tanggalKembali && tanggalKembali < tanggalBerangkat) {
        setPickerStatus("Tanggal kembali tidak boleh lebih awal dari tanggal berangkat.", "error");
        return;
      }

      isSuratCreating = true;
      isBusyModal = true;
      const submitBtn = document.getElementById("btnBuatSuratKeEditor");
      const cancelBtn = document.getElementById("btnBatalPilihSurat");
      const closeBtn = document.getElementById("btnCloseSuratPickerModal");
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "MEMBUAT SURAT..."; }
      if (cancelBtn) cancelBtn.disabled = true;
      if (closeBtn) closeBtn.disabled = true;
      setPickerStatus("Menyiapkan nomor surat & dokumen di server...", "neutral");

      try {
        const res = await callApi("buatSuratKeluar", token, { payload: payload });
        const info = (res && res.data) || {};
        try { sessionStorage.setItem("portal_active_surat", JSON.stringify(info)); } catch (err) {}
        const params = new URLSearchParams();
        if (info.idSurat) params.set("id", info.idSurat);
        if (info.fileId) params.set("docId", info.fileId);
        if (info.noSuratResmi) params.set("no", info.noSuratResmi);
        window.location.href = params.toString() ? EDITOR_PAGE_URL + "?" + params.toString() : EDITOR_PAGE_URL;
      } catch (err) {
        setPickerStatus(err?.message || "Gagal membuat surat.", "error");
        isSuratCreating = false;
        isBusyModal = false;
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "BUAT SURAT"; }
        if (cancelBtn) cancelBtn.disabled = false;
        if (closeBtn) closeBtn.disabled = false;
      }
    });
  }

  function openSuratKeluarModal(opts) {
    const cfg = opts || {};
    activeContext = cfg.context || "AGENDA";
    const jenis = normalizeJenisSurat(cfg.jenisSurat || "Surat Keluar");
    const defaultFmt = cfg.formatTemplate || (jenis === "Surat Keputusan" || jenis === "Surat Tugas" ? "JUDUL_TENGAH" : "STANDAR");

    const modal = document.getElementById("suratPickerModal");
    if (!modal) {
      window.location.href =
        "persuratan.html?create=" + encodeURIComponent(jenis.toUpperCase().replace(/\s+/g, "_")) +
        "&src=" + encodeURIComponent(activeContext);
      return;
    }

    initPickerControlsOnce();
    document.getElementById("formPilihSurat")?.reset();
    if (pihakComboBindings.pickerTujuan) pihakComboBindings.pickerTujuan.selectedMeta = null;
    if (pihakComboBindings.pickerYangDitugaskan) pihakComboBindings.pickerYangDitugaskan.selectedMeta = null;
    document.getElementById("pickerJenisSurat").value = jenis;
    document.getElementById("pickerFormatTemplate").value = normalizeFormatTemplate(defaultFmt);
    document.getElementById("pickerTanggalSurat").value = getTodayLocalIso();
    document.getElementById("pickerKodeInput").value = "";
    document.getElementById("pickerKodeKlasifikasi").value = "";
    setPickerStatus("Periksa pilihan surat lalu klik BUAT SURAT untuk membuka laman editor.", "neutral");

    renderSelectList({
      selectId: "pickerJenisSurat",
      listId: "pickerJenisSuratList",
      triggerId: "pickerJenisSuratTrigger",
      labelId: "pickerJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
    });
    renderSelectList({
      selectId: "pickerFormatTemplate",
      listId: "pickerFormatTemplateList",
      triggerId: "pickerFormatTemplateTrigger",
      labelId: "pickerFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    });

    applyJenisSuratSchema(jenis);
    restoreDraftForJenis(jenis);
    syncPickerPrefix();
    syncPickerJudulVisibility();
    openModalById("suratPickerModal");
    loadMasterPihakTujuan({ forceRefresh: false });
    loadKodeSurat();
    schedulePreviewNomorSurat();
  }

  function openSuratMasukModal() {
    initFlexiblePihakComboboxes();
    const now = new Date();
    const todayIso = getTodayLocalIso();
    const form = document.getElementById("formSuratMasuk");
    if (form) form.reset();
    if (pihakComboBindings.masukPengirim) pihakComboBindings.masukPengirim.selectedMeta = null;

    masukZoomScale = 1;
    currentMasukFileBase64 = "";
    currentMasukFileName = "";
    currentMasukMimeType = "";
    renderMasukFilePreview(null);

    const yrEl = document.getElementById("masukTahun");
    const tglTerimaEl = document.getElementById("masukTanggalTerima");
    const tglSuratEl = document.getElementById("masukTanggalSurat");
    const statusEl = document.getElementById("masukStatus");
    const sifatEl = document.getElementById("masukSifat");

    if (yrEl) yrEl.value = String(now.getFullYear());
    if (tglTerimaEl) tglTerimaEl.value = todayIso;
    if (tglSuratEl) tglSuratEl.value = todayIso;
    if (statusEl) statusEl.value = "Belum Disposisi";
    if (sifatEl) sifatEl.value = "Biasa";

    computeMasukRenamePreview();
    openModalById("suratMasukModal");
    loadMasterPihakTujuan({ forceRefresh: false });
  }

  function openDisposisiModal(row, kodeArsip) {
    const data = row || {};
    const setVal = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };

    const rawTglTerima = String(data.Tanggal_Terima || data.tanggalTerima || "");
    const rawTglSurat = String(data.Tanggal_Surat || data.tanggalSurat || "");

    setVal("dispIdEntry", String(data.ID_Entry || data.idEntry || ""));
    setVal("dispKodeArsip", kodeArsip || String(data.Kode_Arsip || ""));
    setVal("dispTanggalTerima", formatDateId(rawTglTerima, { emptyText: "-" }));
    setVal("dispNoSurat", String(data.No_Surat_Resmi || data.noSuratResmi || data.Nomor_Surat || "-"));
    setVal("dispTanggalSurat", formatDateId(rawTglSurat, { emptyText: "-" }));
    setVal("dispPengirim", String(data.Pengirim || data.pengirim || data.Asal_Surat || data.Tujuan_Atau_Asal || "-"));
    setVal("dispPerihal", String(data.Perihal || data.perihal || "-"));
    setVal("dispDiteruskan", String(data.Diteruskan_Kepada || data.diteruskanKepada || ""));
    setVal("dispSifat", String(data.Sifat_Surat || data.sifatSurat || "Biasa"));
    setVal("dispInstruksi", String(data.Catatan_Disposisi || data.catatanDisposisi || ""));

    openModalById("disposisiModal");
  }

  function openStatusPicker(row, tab, kodeArsip, onApplyStatus) {
    const item = row || {};
    const currentStatus = String(
      item.Status || item.status || item.Status_Surat || (tab === "SURAT_MASUK" ? "Belum Disposisi" : "Draft")
    );
    const isMasuk = tab === "SURAT_MASUK";
    const options = isMasuk
      ? ["Belum Disposisi", "Selesai Disposisi", "Arsip"]
      : ["Draft", "Final", "Arsip"];

    const subEl = document.getElementById("statusPickerSub");
    if (subEl) {
      subEl.textContent = (item.No_Surat_Resmi || item.Nomor_Surat || "-") + " • Saat ini: " + currentStatus;
    }

    const sel = document.getElementById("statusPickerSelect");
    if (sel) {
      sel.innerHTML = options.map(function (opt) {
        const selected = opt.toLowerCase() === currentStatus.toLowerCase() ? " selected" : "";
        return "<option value=\"" + opt + "\"" + selected + ">" + opt + "</option>";
      }).join("");
    }

    const reopenBtn = document.getElementById("btnReopenDisposisi");
    if (reopenBtn) {
      if (isMasuk) {
        reopenBtn.classList.remove("hidden");
        reopenBtn.onclick = function () {
          openDisposisiModal(item, kodeArsip);
        };
      } else {
        reopenBtn.classList.add("hidden");
        reopenBtn.onclick = null;
      }
    }

    const applyBtn = document.getElementById("btnApplyStatusPicker");
    if (applyBtn) {
      applyBtn.onclick = async function () {
        const nextStatus = sel ? sel.value : currentStatus;
        const callApi = getApiCaller();
        const token = getToken();

        isBusyModal = true;
        applyBtn.disabled = true;
        try {
          if (callApi && token) {
            const payload = {
              tab: tab,
              ID_Entry: String(item.ID_Entry || item.idEntry || "").trim(),
              Kode_Arsip: String(kodeArsip || item.Kode_Arsip || item.kodeArsip || "").trim(),
              Nomor_Surat: String(item.Nomor_Surat || item.nomorSurat || item.No_Surat_Resmi || item.noSuratResmi || "").trim(),
              ID_Surat: String(item.ID_Surat || item.idSurat || "").trim(),
              No_Surat_Resmi: String(item.No_Surat_Resmi || item.noSuratResmi || item.Nomor_Surat || "").trim(),
              Status: nextStatus
            };
            const res = await callApi("updateStatusSurat", token, payload);
            if (res && res.ok === false) {
              throw new Error(res.message || "Gagal memperbarui status surat di server.");
            }
          }

          if (typeof onApplyStatus === "function") {
            await onApplyStatus(nextStatus);
          }
          isBusyModal = false;
          closeAll(true);
        } catch (err) {
          isBusyModal = false;
          if (typeof onAfterMutation === "function") {
            onAfterMutation(err?.message || "Gagal memperbarui status surat.", true);
          }
        } finally {
          applyBtn.disabled = false;
        }
      };
    }

    openModalById("statusPickerModal");
  }

  function handleStatusOrActionClick(row, tab, kodeArsip, onApplyStatus) {
    const st = String(row.Status || row.status || row.Status_Surat || "").trim().toLowerCase();
    if (tab === "SURAT_MASUK") {
      const sudahDisposisi = st.includes("selesai") || (st.includes("disposisi") && !st.includes("belum"));
      if (!sudahDisposisi) {
        openDisposisiModal(row, kodeArsip);
      } else {
        openStatusPicker(row, tab, kodeArsip, onApplyStatus);
      }
      return;
    }
    openStatusPicker(row, tab, kodeArsip, onApplyStatus);
  }

  function bindEvents() {
    [
      ["suratPickerModal", "btnCloseSuratPickerModal", "btnBatalPilihSurat"],
      ["suratMasukModal", "btnCloseSuratMasukModal", "btnBatalSuratMasuk"],
      ["disposisiModal", "btnCloseDisposisiModal", "btnBatalDisposisi"],
      ["statusPickerModal", "btnCloseStatusPicker", "btnBatalStatusPicker"]
    ].forEach(function (group) {
      const modal = document.getElementById(group[0]);
      if (!modal) return;
      [group[1], group[2]].forEach(function (btnId) {
        document.getElementById(btnId)?.addEventListener("click", function () {
          closeAll(false);
        });
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (isBusyModal || isSuratCreating) return;
        closeCustomPickerLists(null);
        closePihakComboLists(null);
        closeAll(false);
      }
    });

    function repositionOpenPortaledLists() {
      comboPortalAnchors.forEach(function (anchor, listEl) {
        if (listEl && !listEl.classList.contains("hidden") && listEl.parentNode === document.body) {
          positionComboListFixed(listEl, anchor.anchorEl);
        }
      });
    }

    window.addEventListener("resize", repositionOpenPortaledLists);
    document.addEventListener("scroll", repositionOpenPortaledLists, true);

    document.getElementById("masukZoomOut")?.addEventListener("click", function () {
      masukZoomScale = Math.max(0.5, Number((masukZoomScale - 0.15).toFixed(2)));
      applyMasukPreviewZoom();
    });
    document.getElementById("masukZoomReset")?.addEventListener("click", function () {
      masukZoomScale = 1;
      applyMasukPreviewZoom();
    });
    document.getElementById("masukZoomIn")?.addEventListener("click", function () {
      masukZoomScale = Math.min(2.5, Number((masukZoomScale + 0.15).toFixed(2)));
      applyMasukPreviewZoom();
    });

    ["masukTahun", "masukTanggalTerima", "masukPengirim", "masukPerihal"].forEach(function (id) {
      document.getElementById(id)?.addEventListener("input", computeMasukRenamePreview);
    });

    document.getElementById("masukFileInput")?.addEventListener("change", function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) {
        currentMasukFileBase64 = "";
        currentMasukFileName = "";
        currentMasukMimeType = "";
        renderMasukFilePreview(null);
        computeMasukRenamePreview();
        return;
      }
      currentMasukFileName = file.name;
      currentMasukMimeType = file.type || "application/octet-stream";
      renderMasukFilePreview(file);
      const reader = new FileReader();
      reader.onload = function () {
        const res = String(reader.result || "");
        currentMasukFileBase64 = res.indexOf(",") !== -1 ? res.split(",")[1] : res;
        computeMasukRenamePreview();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById("formSuratMasuk")?.addEventListener("submit", async function (e) {
      e.preventDefault();
      const callApi = getApiCaller();
      const token = getToken();
      if (!callApi || !token) return;

      const user = getUser();
      const actor = user.namaLengkap || user.nama || user.username || "PTK";
      const submitBtn = document.getElementById("btnSimpanSuratMasuk");
      isBusyModal = true;
      if (submitBtn) submitBtn.disabled = true;

      try {
        const pengirimBinding = pihakComboBindings.masukPengirim;
        const pengirimMeta = pengirimBinding && pengirimBinding.selectedMeta ? pengirimBinding.selectedMeta : null;

        const payload = {
          Tahun: Number(document.getElementById("masukTahun")?.value || new Date().getFullYear()),
          Tanggal_Terima: String(document.getElementById("masukTanggalTerima")?.value || "").trim(),
          Tanggal_Surat: String(document.getElementById("masukTanggalSurat")?.value || "").trim(),
          Nomor_Surat: String(document.getElementById("masukNomorSurat")?.value || "").trim(),
          Pengirim: String(document.getElementById("masukPengirim")?.value || "").trim(),
          Pengirim_ID_Entitas: pengirimMeta ? pengirimMeta.idEntitas : "",
          Perihal: String(document.getElementById("masukPerihal")?.value || "").trim(),
          Sifat_Surat: String(document.getElementById("masukSifat")?.value || "Biasa").trim(),
          Status: String(document.getElementById("masukStatus")?.value || "Belum Disposisi").trim(),
          File_Base64: currentMasukFileBase64,
          File_Name: currentMasukFileName,
          File_Mime_Type: currentMasukMimeType,
          Dibuat_Oleh: actor,
          Diubah_Oleh: actor
        };

        if (!payload.Nomor_Surat || !payload.Pengirim || !payload.Perihal) {
          throw new Error("Nomor surat, pengirim, dan perihal wajib diisi.");
        }

        const res = await callApi("saveSuratMasuk", token, { data: payload });
        if (res && res.ok === false) {
          throw new Error(res.message || "Gagal menyimpan surat masuk.");
        }
        isBusyModal = false;
        revokeMasukPreviewUrl();
        closeAll(true);
        if (typeof onAfterMutation === "function") {
          onAfterMutation(res?.message || "Surat masuk berhasil disimpan.");
        }
      } catch (err) {
        isBusyModal = false;
        if (typeof onAfterMutation === "function") {
          onAfterMutation(err?.message || "Gagal menyimpan surat masuk.", true);
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("formDisposisi")?.addEventListener("submit", async function (e) {
      e.preventDefault();
      const callApi = getApiCaller();
      const token = getToken();
      if (!callApi || !token) return;

      const submitBtn = document.getElementById("btnSimpanDisposisi");
      isBusyModal = true;
      if (submitBtn) submitBtn.disabled = true;

      try {
        const payload = {
          ID_Entry: String(document.getElementById("dispIdEntry")?.value || "").trim(),
          Kode_Arsip: String(document.getElementById("dispKodeArsip")?.value || "").trim(),
          Nomor_Surat: String(document.getElementById("dispNoSurat")?.value || "").trim(),
          Diteruskan_Kepada: String(document.getElementById("dispDiteruskan")?.value || "").trim(),
          Sifat_Surat: String(document.getElementById("dispSifat")?.value || "Biasa").trim(),
          Catatan_Disposisi: String(document.getElementById("dispInstruksi")?.value || "").trim(),
          Status: "Selesai Disposisi"
        };

        const res = await callApi("saveDisposisiSuratMasuk", token, payload);
        if (res && res.ok === false) {
          throw new Error(res.message || "Gagal menyimpan disposisi.");
        }
        isBusyModal = false;
        closeAll(true);
        if (typeof onAfterMutation === "function") {
          onAfterMutation(res?.message || "Disposisi berhasil disimpan.");
        }
      } catch (err) {
        isBusyModal = false;
        if (typeof onAfterMutation === "function") {
          onAfterMutation(err?.message || "Gagal menyimpan disposisi.", true);
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("btnCetakDisposisi")?.addEventListener("click", function () {
      const win = window.open("", "_blank", "width=820,height=920");
      if (!win) {
        if (typeof onAfterMutation === "function") {
          onAfterMutation("Pop-up diblokir browser. Izinkan pop-up untuk mencetak lembar disposisi.", true);
        }
        return;
      }

      const esc = function (s) {
        return String(s || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      };
      const val = function (id) { return esc(document.getElementById(id)?.value || "-"); };
      const valDate = function (id) { return esc(formatDateId(document.getElementById(id)?.value || "", { emptyText: "-" })); };

      win.document.write(
        "<!DOCTYPE html><html lang='id'><head><meta charset='UTF-8'><title>Lembar Disposisi</title>" +
        "<style>body{font-family:Arial,sans-serif;margin:28px;color:#0f172a}.hdr{border-bottom:3px solid #172554;padding-bottom:10px;margin-bottom:16px}" +
        ".inst{font-weight:800;font-size:15px;color:#172554}.title{font-size:18px;font-weight:800;margin-top:4px}" +
        "table{width:100%;border-collapse:collapse;font-size:13px}td,th{border:1px solid #334155;padding:9px 11px;vertical-align:top;text-align:left}" +
        "th{width:28%;background:#f1f5f9}.box{min-height:110px;white-space:pre-wrap}@media print{button{display:none}}</style></head><body>" +
        "<div class='hdr'><div class='inst'>SD NEGERI 02 SUNGAI KUNYIT</div><div class='title'>LEMBAR DISPOSISI SURAT MASUK</div></div>" +
        "<table><tr><th>Kode Arsip</th><td>" + val("dispKodeArsip") + "</td></tr>" +
        "<tr><th>Tanggal Terima / Sifat</th><td>" + valDate("dispTanggalTerima") + " &mdash; <strong>" + val("dispSifat") + "</strong></td></tr>" +
        "<tr><th>Nomor &amp; Tanggal Surat</th><td>" + val("dispNoSurat") + " (" + valDate("dispTanggalSurat") + ")</td></tr>" +
        "<tr><th>Pengirim</th><td>" + val("dispPengirim") + "</td></tr>" +
        "<tr><th>Perihal</th><td>" + val("dispPerihal") + "</td></tr>" +
        "<tr><th>Diteruskan Kepada</th><td>" + val("dispDiteruskan") + "</td></tr>" +
        "<tr><th>Isi Disposisi / Catatan</th><td><div class='box'>" + val("dispInstruksi") + "</div></td></tr></table>" +
        "<p style='margin-top:18px'><button onclick='window.print()'>Cetak Sekarang</button></p></body></html>"
      );
      win.document.close();
      win.focus();
      setTimeout(function () { win.print(); }, 250);
    });
  }

  bindEvents();

  window.SuratModalUniversal = {
    formatDateId: formatDateId,
    setAfterMutationCallback: function (cb) { onAfterMutation = cb; },
    openSuratKeluarModal: openSuratKeluarModal,
    openSuratMasukModal: openSuratMasukModal,
    openDisposisiModal: openDisposisiModal,
    openStatusPicker: openStatusPicker,
    handleStatusOrActionClick: handleStatusOrActionClick,
    refreshMasterPihakTujuan: function () { return loadMasterPihakTujuan({ forceRefresh: true }); },
    closeAll: function () { closeAll(false); }
  };
})();
