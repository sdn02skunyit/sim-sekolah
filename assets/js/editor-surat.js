(function () {
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];
  const MASTER_PIHAK_STORAGE_KEY = "portal_master_pihak_tujuan_v1";
  const MASTER_PIHAK_TTL_MS = 5 * 60 * 1000;

  let currentDoc = null;
  let isDirty = false;
  let isSyncingDoc = false;
  let lastSavedText = "Belum ada perubahan";
  let masterPihakMemoryCache = null;
  let masterPihakLoadingPromise = null;
  const comboPortalAnchors = new Map();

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

  function buildGoogleDocsUrl(fileId) {
    const cleanId = String(fileId || "").trim();
    if (!cleanId) return "";
    return "https://docs.google.com/document/d/" + encodeURIComponent(cleanId) + "/edit";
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

  function setStatus(msg, isError) {
    const el = document.getElementById("editorStatusMsg");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isError));
  }

  function renderSaveMeta() {
    const el = document.getElementById("editorSaveMeta");
    if (!el) return;
    const docState = currentDoc && currentDoc.fileId ? "Docs: OK" : "Docs: Pending";
    el.textContent = (isDirty ? "Ada perubahan belum disimpan" : lastSavedText) + " • " + docState;
    el.classList.toggle("is-dirty", isDirty);
  }

  function markDirty() {
    isDirty = true;
    renderSaveMeta();
  }

  function getEditorBodyPlainText() {
    const body = document.getElementById("suratBodyEditor");
    if (!body) return "";
    return String(body.innerText || body.textContent || "").trim();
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
    if (!callApi || !token) return readSessionMasterPihakCache() || [];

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

  function bindFlexiblePihakCombobox(inputId, categories) {
    const input = document.getElementById(inputId);
    if (!input || input.dataset.pihakBound === "true") return;
    input.dataset.pihakBound = "true";

    const parent = input.parentNode;
    if (!parent) return;

    const wrapper = document.createElement("div");
    wrapper.className = "surat-combo-wrap surat-pihak-combo-wrap";
    wrapper.style.position = "relative";
    parent.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    const listEl = document.createElement("ul");
    listEl.className = "surat-combo-list hidden";
    listEl.setAttribute("role", "listbox");
    wrapper.appendChild(listEl);

    const render = function (query) {
      const items = readSessionMasterPihakCache() || [];
      const q = String(query || "").trim().toLowerCase();
      const scoped = items.filter(function (it) {
        if (!it.labelTampil) return false;
        if (categories && categories.indexOf(it.kategori) === -1) return false;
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
        if (metaParts.length) {
          const sub = document.createElement("small");
          sub.className = "surat-combo-sub";
          sub.textContent = metaParts.join(" • ");
          li.appendChild(sub);
        }

        li.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          input.value = it.labelTampil;
          listEl.classList.add("hidden");
          setComboWrapOpenState(listEl, false);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        listEl.appendChild(li);
      });
    };

    input.setAttribute("autocomplete", "off");
    input.addEventListener("focus", async function () {
      closeCustomDropdowns(null);
      render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
      await loadMasterPihakTujuan({ forceRefresh: false });
      if (document.activeElement === input) {
        render(input.value);
        portalComboList(listEl);
      }
    });
    input.addEventListener("input", function () {
      render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        listEl.classList.add("hidden");
        setComboWrapOpenState(listEl, false);
      }, 150);
    });
  }

  function closeCustomDropdowns(exceptId) {
    [
      { list: "editorJenisSuratList", trigger: "editorJenisSuratTrigger" },
      { list: "editorFormatTemplateList", trigger: "editorFormatTemplateTrigger" }
    ].forEach(function (cfg) {
      if (exceptId && cfg.list === exceptId) return;
      const list = document.getElementById(cfg.list);
      list?.classList.add("hidden");
      setComboWrapOpenState(list, false);
      document.getElementById(cfg.trigger)?.setAttribute("aria-expanded", "false");
    });
  }

  function renderSelectDropdown(cfg) {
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
        renderSelectDropdown(cfg);
        closeCustomDropdowns(null);
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      });
      list.appendChild(li);
    });
  }

  function syncEditorPrefix() {
    const jenis = normalizeJenisSurat(document.getElementById("editorJenisSurat")?.value);
    const prefix = getDefaultPrefixByJenis(jenis);
    const hidden = document.getElementById("editorPrefixFile");
    const badge = document.getElementById("editorPrefixReadonly");
    if (hidden) hidden.value = prefix;
    if (badge) badge.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function syncEditorJudulVisibility() {
    const jenis = normalizeJenisSurat(document.getElementById("editorJenisSurat")?.value);
    const format = normalizeFormatTemplate(document.getElementById("editorFormatTemplate")?.value);
    const showJudul = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    const fieldJudul = document.getElementById("editorFieldJudulSurat");
    const inputJudul = document.getElementById("editorJudulSurat");
    if (fieldJudul) fieldJudul.classList.toggle("hidden", !showJudul);
    if (inputJudul && !showJudul) inputJudul.value = "";
  }

  function syncEditorTugasVisibility() {
    const jenis = normalizeJenisSurat(document.getElementById("editorJenisSurat")?.value);
    const isTugas = jenis === "Surat Tugas";
    const group = document.getElementById("editorTugasFields");
    if (group) group.classList.toggle("hidden", !isTugas);
    ["editorTanggalBerangkat", "editorTanggalKembali", "editorLokasiTugas", "editorYangDitugaskan"].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.disabled = !isTugas;
    });
  }

  function syncGoogleDocsActionUI() {
    const fileId = String((currentDoc && currentDoc.fileId) || "").trim();
    const docsUrl = fileId
      ? (String((currentDoc && currentDoc.fileUrl) || "").trim() || buildGoogleDocsUrl(fileId))
      : "";

    if (currentDoc) {
      currentDoc.fileId = fileId;
      currentDoc.fileUrl = docsUrl;
      currentDoc.statusDoc = fileId ? "OK" : "Pending";
    }

    const openBtn = document.getElementById("btnOpenInGoogleDocs");
    if (openBtn) {
      if (docsUrl) {
        openBtn.href = docsUrl;
        openBtn.classList.remove("is-disabled");
        openBtn.removeAttribute("aria-disabled");
      } else {
        openBtn.href = "#";
        openBtn.classList.add("is-disabled");
        openBtn.setAttribute("aria-disabled", "true");
      }
    }

    const syncBtn = document.getElementById("btnSyncGoogleDocs");
    if (syncBtn) {
      syncBtn.disabled = isSyncingDoc;
      syncBtn.textContent = isSyncingDoc
        ? "MENYINKRONKAN..."
        : (fileId ? "Sinkron Ulang Docs" : "Buat / Sinkron Docs");
    }

    renderSaveMeta();
  }

  function syncPaperPreview() {
    const jenis = normalizeJenisSurat(document.getElementById("editorJenisSurat")?.value);
    const format = normalizeFormatTemplate(document.getElementById("editorFormatTemplate")?.value);
    const nomor = String(document.getElementById("editorNoSurat")?.value || "").trim() || "-";
    const tanggal = formatDateId(document.getElementById("editorTanggalSurat")?.value || "", { emptyText: "-" });
    const tujuan = String(document.getElementById("editorTujuan")?.value || "").trim() || "-";
    const perihal = String(document.getElementById("editorPerihal")?.value || "").trim() || "-";
    const judul = String(document.getElementById("editorJudulSurat")?.value || "").trim() || jenis.toUpperCase();
    const tempat = String(document.getElementById("editorTempatSurat")?.value || "").trim() || "Sungai Kunyit";
    const tglBerangkat = formatDateId(document.getElementById("editorTanggalBerangkat")?.value || "", { emptyText: "-" });
    const tglKembali = formatDateId(document.getElementById("editorTanggalKembali")?.value || "", { emptyText: "-" });
    const lokasiTugas = String(document.getElementById("editorLokasiTugas")?.value || "").trim() || "-";
    const yangDitugaskan = String(document.getElementById("editorYangDitugaskan")?.value || "").trim() || "-";

    const showJudul = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    const paperTengah = document.getElementById("paperHeaderTengah");
    const paperStandar = document.getElementById("paperHeaderStandar");
    const paperTugas = document.getElementById("paperTugasMeta");

    if (paperTengah) paperTengah.classList.toggle("hidden", !showJudul);
    if (paperStandar) paperStandar.classList.toggle("hidden", showJudul);
    if (paperTugas) paperTugas.classList.toggle("hidden", jenis !== "Surat Tugas");

    const setText = function (id, txt) {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };

    setText("paperJudulSurat", judul);
    setText("paperNoSuratTengah", "Nomor: " + nomor);
    setText("paperNoSuratStandar", nomor);
    setText("paperTanggalStandar", tanggal);
    setText("paperPerihalStandar", perihal);
    setText("paperTujuanStandar", tujuan);
    setText("paperRentangTugas", tglBerangkat + " s.d. " + tglKembali);
    setText("paperLokasiTugas", lokasiTugas);
    setText("paperYangDitugaskan", yangDitugaskan);
    setText("paperTempatTanggal", tempat + ", " + tanggal);
    setText("editorDocTitle", (currentDoc && currentDoc.noSuratResmi) || nomor || "Editor Surat");
  }

  function applyDocToForm(doc) {
    currentDoc = Object.assign({}, doc || {});
    const jenis = normalizeJenisSurat(currentDoc.jenisSurat || currentDoc.Jenis_Surat || "Surat Keluar");
    const format = normalizeFormatTemplate(
      currentDoc.formatTemplate || (jenis === "Surat Keputusan" || jenis === "Surat Tugas" ? "JUDUL_TENGAH" : "STANDAR")
    );
    const fileId = String(currentDoc.fileId || currentDoc.File_ID || "").trim();

    currentDoc.jenisSurat = jenis;
    currentDoc.formatTemplate = format;
    currentDoc.fileId = fileId;
    currentDoc.fileUrl = fileId
      ? (String(currentDoc.fileUrl || currentDoc.File_URL || "").trim() || buildGoogleDocsUrl(fileId))
      : "";
    currentDoc.statusDoc = fileId ? "OK" : "Pending";

    const setVal = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };

    setVal("editorJenisSurat", jenis);
    setVal("editorFormatTemplate", format);
    setVal("editorNoSurat", String(currentDoc.noSuratResmi || currentDoc.No_Surat_Resmi || ""));
    setVal("editorTanggalSurat", String(currentDoc.tanggalSurat || currentDoc.Tanggal_Surat || "").slice(0, 10));
    setVal("editorTujuan", String(currentDoc.tujuan || currentDoc.Tujuan_Atau_Asal || ""));
    setVal("editorPerihal", String(currentDoc.perihal || currentDoc.Perihal || ""));
    setVal("editorJudulSurat", String(currentDoc.judulSurat || currentDoc.Judul_Surat || ""));
    setVal("editorTempatSurat", String(currentDoc.tempatSurat || "Sungai Kunyit"));
    setVal("editorStatusSurat", String(currentDoc.statusSurat || currentDoc.Status_Surat || "Draft"));
    setVal("editorTanggalBerangkat", String(currentDoc.tanggalBerangkat || currentDoc.Tanggal_Berangkat || "").slice(0, 10));
    setVal("editorTanggalKembali", String(currentDoc.tanggalKembali || currentDoc.Tanggal_Kembali || "").slice(0, 10));
    setVal("editorLokasiTugas", String(currentDoc.lokasiTugas || currentDoc.Lokasi_Tugas || ""));
    setVal("editorYangDitugaskan", String(currentDoc.yangDitugaskan || currentDoc.Yang_Ditugaskan || ""));

    renderSelectDropdown({
      selectId: "editorJenisSurat",
      listId: "editorJenisSuratList",
      triggerId: "editorJenisSuratTrigger",
      labelId: "editorJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
    });
    renderSelectDropdown({
      selectId: "editorFormatTemplate",
      listId: "editorFormatTemplateList",
      triggerId: "editorFormatTemplateTrigger",
      labelId: "editorFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    });

    syncEditorPrefix();
    syncEditorJudulVisibility();
    syncEditorTugasVisibility();
    syncGoogleDocsActionUI();
    syncPaperPreview();

    isDirty = false;
    lastSavedText = "Siap diedit";
    renderSaveMeta();
  }

  function collectPayload() {
    const user = getUser();
    const actor = user.namaLengkap || user.nama || user.username || "PTK";
    const jenis = normalizeJenisSurat(document.getElementById("editorJenisSurat")?.value);
    const fileId = String((currentDoc && currentDoc.fileId) || "").trim();

    return {
      idSurat: String((currentDoc && currentDoc.idSurat) || "").trim(),
      fileId: fileId,
      fileUrl: fileId ? buildGoogleDocsUrl(fileId) : "",
      jenisSurat: jenis,
      formatTemplate: normalizeFormatTemplate(document.getElementById("editorFormatTemplate")?.value),
      prefixFile: syncEditorPrefix(),
      noSuratResmi: String(document.getElementById("editorNoSurat")?.value || "").trim(),
      tanggalSurat: String(document.getElementById("editorTanggalSurat")?.value || "").trim(),
      tujuan: String(document.getElementById("editorTujuan")?.value || "").trim(),
      perihal: String(document.getElementById("editorPerihal")?.value || "").trim(),
      judulSurat: String(document.getElementById("editorJudulSurat")?.value || "").trim(),
      tempatSurat: String(document.getElementById("editorTempatSurat")?.value || "").trim(),
      statusSurat: String(document.getElementById("editorStatusSurat")?.value || "Draft").trim(),
      tanggalBerangkat: jenis === "Surat Tugas" ? String(document.getElementById("editorTanggalBerangkat")?.value || "").trim() : "",
      tanggalKembali: jenis === "Surat Tugas" ? String(document.getElementById("editorTanggalKembali")?.value || "").trim() : "",
      lokasiTugas: jenis === "Surat Tugas" ? String(document.getElementById("editorLokasiTugas")?.value || "").trim() : "",
      yangDitugaskan: jenis === "Surat Tugas" ? String(document.getElementById("editorYangDitugaskan")?.value || "").trim() : "",
      bodyPlainText: getEditorBodyPlainText(),
      Diubah_Oleh: actor
    };
  }

  async function saveDraft(opts) {
    const silent = Boolean(opts && opts.silent);
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) return false;

    const payload = collectPayload();
    const btnSave = document.getElementById("btnSaveDraft");
    if (btnSave) btnSave.disabled = true;
    try {
      const res = await callApi("simpanDrafSurat", token, { data: payload });
      if (res && res.ok === false) {
        throw new Error(res.message || "Gagal menyimpan draf surat.");
      }
      currentDoc = Object.assign({}, currentDoc || {}, payload);
      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(currentDoc)); } catch (e) {}
      isDirty = false;
      const now = new Date();
      lastSavedText = "Tersimpan " + pad2(now.getHours()) + ":" + pad2(now.getMinutes()) + ":" + pad2(now.getSeconds());
      renderSaveMeta();
      if (!silent) setStatus("Draf surat berhasil disimpan.", false);
      return true;
    } catch (err) {
      if (!silent) setStatus(err?.message || "Gagal menyimpan draf surat.", true);
      return false;
    } finally {
      if (btnSave) btnSave.disabled = false;
    }
  }

  async function syncGoogleDocIfNeeded(opts) {
    const forceSync = Boolean(opts && opts.force);
    const existingId = String((currentDoc && currentDoc.fileId) || "").trim();
    if (existingId && !forceSync) {
      syncGoogleDocsActionUI();
      return currentDoc;
    }

    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) {
      setStatus("Sesi login tidak ditemukan untuk membuat Google Docs.", true);
      return null;
    }

    const payload = collectPayload();
    isSyncingDoc = true;
    syncGoogleDocsActionUI();
    setStatus(existingId ? "Menyinkronkan metadata ke Google Docs..." : "Membuat Google Docs dari template...", false);

    try {
      const res = await callApi("generateDocSurat", token, { data: payload });
      if (res && res.ok === false) {
        throw new Error(res.message || "Gagal membuat/sinkronisasi Google Docs.");
      }
      const data = (res && res.data) || {};
      const fileId = String(data.fileId || existingId || "").trim();
      const fileUrl = String(data.fileUrl || "").trim() || buildGoogleDocsUrl(fileId);

      currentDoc = Object.assign({}, currentDoc || {}, payload, {
        fileId: fileId,
        fileUrl: fileUrl,
        namaFile: String(data.namaFile || (currentDoc && currentDoc.namaFile) || "").trim(),
        statusDoc: fileId ? "OK" : "Pending"
      });

      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(currentDoc)); } catch (e) {}

      const url = new URL(window.location.href);
      if (fileId) url.searchParams.set("docId", fileId);
      if (currentDoc.idSurat) url.searchParams.set("id", currentDoc.idSurat);
      window.history.replaceState({}, "", url.toString());

      setStatus(existingId ? "Metadata Google Docs tersinkronisasi." : "Google Docs berhasil dibuat.", false);
      return currentDoc;
    } catch (err) {
      setStatus(err?.message || "Gagal menyinkronkan Google Docs.", true);
      return null;
    } finally {
      isSyncingDoc = false;
      syncGoogleDocsActionUI();
    }
  }

  function resolveInitialDoc() {
    const params = new URLSearchParams(window.location.search);
    const qId = String(params.get("id") || "").trim();
    const qDocId = String(params.get("docId") || "").trim();
    const qNo = String(params.get("no") || "").trim();

    let sessionDoc = null;
    try {
      const raw = sessionStorage.getItem("portal_active_surat");
      if (raw) sessionDoc = JSON.parse(raw);
    } catch (e) {}

    if (sessionDoc && (!qId || sessionDoc.idSurat === qId || !sessionDoc.idSurat)) {
      if (qDocId && !sessionDoc.fileId) sessionDoc.fileId = qDocId;
      return sessionDoc;
    }
    return {
      idSurat: qId,
      fileId: qDocId,
      noSuratResmi: qNo,
      jenisSurat: "Surat Keluar",
      formatTemplate: "STANDAR",
      statusSurat: "Draft"
    };
  }

  function bindEditorEvents() {
    bindFlexiblePihakCombobox("editorTujuan", ["INSTANSI", "PEGAWAI", "TOKOH", "UMUM"]);
    bindFlexiblePihakCombobox("editorYangDitugaskan", ["PEGAWAI"]);

    renderSelectDropdown({
      selectId: "editorJenisSurat",
      listId: "editorJenisSuratList",
      triggerId: "editorJenisSuratTrigger",
      labelId: "editorJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
    });
    renderSelectDropdown({
      selectId: "editorFormatTemplate",
      listId: "editorFormatTemplateList",
      triggerId: "editorFormatTemplateTrigger",
      labelId: "editorFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    });

    document.getElementById("editorJenisSuratTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("editorJenisSuratList");
      const open = list.classList.contains("hidden");
      closeCustomDropdowns(open ? "editorJenisSuratList" : null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.getElementById("editorFormatTemplateTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("editorFormatTemplateList");
      const open = list.classList.contains("hidden");
      closeCustomDropdowns(open ? "editorFormatTemplateList" : null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.getElementById("editorJenisSurat")?.addEventListener("change", function () {
      syncEditorPrefix();
      syncEditorJudulVisibility();
      syncEditorTugasVisibility();
      syncPaperPreview();
      markDirty();
    });

    document.getElementById("editorFormatTemplate")?.addEventListener("change", function () {
      syncEditorJudulVisibility();
      syncPaperPreview();
      markDirty();
    });

    [
      "editorNoSurat", "editorTanggalSurat", "editorTujuan", "editorPerihal",
      "editorJudulSurat", "editorTempatSurat", "editorStatusSurat",
      "editorTanggalBerangkat", "editorTanggalKembali", "editorLokasiTugas", "editorYangDitugaskan"
    ].forEach(function (id) {
      document.getElementById(id)?.addEventListener("input", function () {
        syncPaperPreview();
        markDirty();
      });
      document.getElementById(id)?.addEventListener("change", function () {
        syncPaperPreview();
        markDirty();
      });
    });

    document.getElementById("suratBodyEditor")?.addEventListener("input", markDirty);

    document.querySelectorAll("[data-cmd]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const cmd = btn.getAttribute("data-cmd");
        if (!cmd) return;
        document.execCommand(cmd, false, null);
        markDirty();
      });
    });

    document.getElementById("btnSaveDraft")?.addEventListener("click", function () {
      saveDraft({ silent: false });
    });

    document.getElementById("btnSyncGoogleDocs")?.addEventListener("click", async function () {
      await saveDraft({ silent: true });
      await syncGoogleDocIfNeeded({ force: true });
    });

    document.getElementById("btnOpenInGoogleDocs")?.addEventListener("click", async function (e) {
      const existingId = String((currentDoc && currentDoc.fileId) || "").trim();
      if (existingId) return;
      e.preventDefault();
      await saveDraft({ silent: true });
      const synced = await syncGoogleDocIfNeeded({ force: false });
      if (synced && synced.fileUrl) {
        window.open(synced.fileUrl, "_blank", "noopener");
      }
    });

    document.getElementById("btnPrintSurat")?.addEventListener("click", function () {
      window.print();
    });

    function repositionOpenLists() {
      comboPortalAnchors.forEach(function (anchor, listEl) {
        if (listEl && !listEl.classList.contains("hidden") && listEl.parentNode === document.body) {
          positionComboListFixed(listEl, anchor.anchorEl);
        }
      });
    }
    window.addEventListener("resize", repositionOpenLists);
    document.addEventListener("scroll", repositionOpenLists, true);
  }

  document.addEventListener("DOMContentLoaded", async function () {
    if (window.PortalAuth && typeof window.PortalAuth.requireAuth === "function") {
      const ok = await window.PortalAuth.requireAuth({ moduleKey: "PERSURATAN" });
      if (!ok) return;
    }

    bindEditorEvents();
    const initial = resolveInitialDoc();
    applyDocToForm(initial);
    loadMasterPihakTujuan({ forceRefresh: false });
  });
})();
