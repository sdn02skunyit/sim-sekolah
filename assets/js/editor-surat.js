(function () {
  const ACTIVE_SURAT_KEY = "portal_active_surat";
  const DRAFT_PREFIX = "portal_surat_draft_";
  const FREE_DRAFT_SESSION_KEY = "portal_editor_free_draft_key";
  const AUTOSAVE_DELAY_MS = 600;

  let autosaveTimer = null;
  let savedSelectionRange = null;
  let activeDraftKey = "";
  let isFinalizingDoc = false;

  let currentDocInfo = {
    idSurat: "",
    noSuratResmi: "",
    namaFile: "",
    fileId: "",
    fileUrl: "",
    statusSurat: "Draft",
    jenisSurat: "Surat Keluar",
    formatTemplate: "STANDAR",
    judulSurat: "",
    perihal: "",
    tujuan: "",
    tempatSurat: "Sungai Kunyit",
    tanggalSurat: "",
    tanggalBerangkat: "",
    tanggalKembali: "",
    yangDitugaskan: "",
    lokasiTugas: "",
    namaKepsek: "",
    nipKepsek: "",
    bodyHtml: "",
    paperSize: "A4",
    fontName: "Times New Roman, Times, serif",
    fontSize: "3",
    updatedAt: ""
  };

  function getCurrentUser() {
    if (window.PortalAuth && typeof window.PortalAuth.getUser === "function") {
      return window.PortalAuth.getUser() || {};
    }
    return {};
  }

  function getToken() {
    if (window.PortalAuth && typeof window.PortalAuth.getToken === "function") {
      return window.PortalAuth.getToken() || "";
    }
    return "";
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayIso() {
    const d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function normalizeFormatTemplate(v) {
    const raw = String(v || "").trim().toUpperCase();
    if (raw === "STANDAR" || raw === "SURAT_STANDAR" || raw === "STANDARD") return "STANDAR";
    if (raw === "JUDUL_TENGAH" || raw === "JUDUL-TENGAH") return "JUDUL_TENGAH";
    return "STANDAR";
  }

  function buildGoogleDocsUrl(fileId) {
    const cleanId = String(fileId || "").trim();
    if (!cleanId) return "";
    return "https://docs.google.com/document/d/" + encodeURIComponent(cleanId) + "/edit";
  }

  function formatDateId(raw) {
    const s = String(raw || "").trim();
    if (!s) return "-";
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return s;
    const months = [
      "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ];
    const idx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
    return parseInt(m[3], 10) + " " + months[idx] + " " + m[1];
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/`/g, "&#96;");
  }

  function setSyncStatus(text, options) {
    const opts = options || {};
    const textEl = document.getElementById("editorSyncText");
    const spinnerEl = document.getElementById("editorSpinner");

    if (textEl && typeof text === "string") {
      textEl.textContent = text;
    }
    if (spinnerEl) {
      spinnerEl.classList.toggle("hidden", opts.spinner === false);
    }
  }

  function setEditorStatus(message, state) {
    const box = document.getElementById("editorStatusBox");
    if (!box) return;

    box.textContent = message;
    box.classList.remove("is-error", "is-success");
    if (state === "error") box.classList.add("is-error");
    if (state === "success") box.classList.add("is-success");
  }

  function resolveDraftStorageKey() {
    const docKey =
      currentDocInfo.idSurat ||
      currentDocInfo.fileId ||
      currentDocInfo.noSuratResmi;

    if (docKey) {
      return DRAFT_PREFIX + encodeURIComponent(String(docKey).trim());
    }

    let freeKey = "";
    try {
      freeKey = String(sessionStorage.getItem(FREE_DRAFT_SESSION_KEY) || "").trim();
      if (!freeKey) {
        freeKey = "free_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        sessionStorage.setItem(FREE_DRAFT_SESSION_KEY, freeKey);
      }
    } catch (e) {
      freeKey = "free_session";
    }
    return DRAFT_PREFIX + freeKey;
  }

  function readStoredDraft() {
    try {
      const raw = localStorage.getItem(activeDraftKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
      return { bodyHtml: String(raw) };
    } catch (e) {
      return null;
    }
  }

  function buildDefaultBodyHtml(info) {
    const jenis = String(info.jenisSurat || "Surat Keluar");
    const perihal = escapeHtml(info.perihal || "hal tersebut");
    const tujuan = escapeHtml(info.tujuan || "Bapak/Ibu/Saudara");

    if (jenis === "Surat Tugas") {
      const orang = escapeHtml(info.yangDitugaskan || "1. Nama Pegawai — NIP/Jabatan");
      const lokasi = escapeHtml(info.lokasiTugas || "Tempat pelaksanaan tugas");
      const brg = escapeHtml(formatDateId(info.tanggalBerangkat));
      const kbl = escapeHtml(formatDateId(info.tanggalKembali));
      return (
        "<p>Yang bertanda tangan di bawah ini, Kepala SD Negeri 02 Sungai Kunyit, menugaskan kepada:</p>" +
        "<table>" +
        "<thead><tr><th style=\"width:44px\">No.</th><th>Nama / Jabatan</th><th>Keterangan</th></tr></thead>" +
        "<tbody><tr><td>1</td><td>" + orang + "</td><td>Melaksanakan tugas</td></tr></tbody>" +
        "</table>" +
        "<p>Untuk melaksanakan tugas: <strong>" + perihal + "</strong>, yang akan dilaksanakan pada tanggal <strong>" + brg + "</strong> s.d. <strong>" + kbl + "</strong> di <strong>" + lokasi + "</strong>.</p>" +
        "<p>Demikian surat tugas ini dibuat untuk dilaksanakan dengan penuh tanggung jawab dan melaporkan hasilnya setelah selesai.</p>"
      );
    }

    if (jenis === "Surat Keputusan") {
      return (
        "<p><strong>Menimbang:</strong> bahwa dalam rangka kelancaran administrasi dan kegiatan di SD Negeri 02 Sungai Kunyit, perlu ditetapkan keputusan tentang " + perihal + ".</p>" +
        "<p><strong>Mengingat:</strong> ketentuan peraturan perundang-undangan yang berlaku di bidang pendidikan dasar.</p>" +
        "<p style=\"text-align:center\"><strong>MEMUTUSKAN:</strong></p>" +
        "<p><strong>Menetapkan:</strong> Keputusan Kepala SD Negeri 02 Sungai Kunyit tentang " + perihal + " sebagaimana terlampir/tercantum dalam diktum berikut.</p>"
      );
    }

    return (
      "<p>Dengan hormat,</p>" +
      "<p>Sehubungan dengan " + perihal + ", kami sampaikan kepada " + tujuan + " untuk dapat diperhatikan dan ditindaklanjuti sebagaimana mestinya.</p>" +
      "<p>Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.</p>"
    );
  }

  function loadSuratContext() {
    let stored = {};
    try {
      const raw = sessionStorage.getItem(ACTIVE_SURAT_KEY);
      if (raw) stored = JSON.parse(raw) || {};
    } catch (e) {
      stored = {};
    }

    const params = new URLSearchParams(window.location.search);
    const qId = String(params.get("id") || "").trim();
    const qDocId = String(params.get("docId") || "").trim();
    const qNo = String(params.get("no") || "").trim();

    const matchesStored =
      (!qId || String(stored.idSurat || "").trim() === qId) &&
      (!qDocId || String(stored.fileId || "").trim() === qDocId) &&
      (!qNo || String(stored.noSuratResmi || stored.nomorSurat || "").trim() === qNo);
    const base = matchesStored ? stored : {};

    const jenisAwal = String(base.jenisSurat || "Surat Keluar").trim() || "Surat Keluar";
    const defaultFormat =
      jenisAwal === "Surat Keputusan" || jenisAwal === "Surat Tugas" ? "JUDUL_TENGAH" : "STANDAR";

    currentDocInfo = {
      idSurat: qId || String(base.idSurat || "").trim(),
      noSuratResmi: qNo || String(base.noSuratResmi || base.nomorSurat || "").trim(),
      namaFile: String(base.namaFile || "").trim(),
      fileId: qDocId || String(base.fileId || "").trim(),
      fileUrl: String(base.fileUrl || "").trim(),
      statusSurat: String(base.statusSurat || base.Status || "Draft").trim() || "Draft",
      jenisSurat: jenisAwal,
      formatTemplate: normalizeFormatTemplate(base.formatTemplate || defaultFormat),
      judulSurat: String(base.judulSurat || "").trim(),
      perihal: String(base.perihal || "").trim(),
      tujuan: String(base.tujuan || "").trim(),
      tempatSurat: String(base.tempatSurat || "Sungai Kunyit").trim() || "Sungai Kunyit",
      tanggalSurat: String(base.tanggalSurat || todayIso()).trim(),
      tanggalBerangkat: String(base.tanggalBerangkat || "").trim(),
      tanggalKembali: String(base.tanggalKembali || "").trim(),
      yangDitugaskan: String(base.yangDitugaskan || "").trim(),
      lokasiTugas: String(base.lokasiTugas || "").trim(),
      namaKepsek: String(base.namaKepsek || "").trim(),
      nipKepsek: String(base.nipKepsek || "").trim(),
      bodyHtml: String(base.bodyHtml || "").trim(),
      paperSize: String(base.paperSize || "A4").trim() || "A4",
      fontName: String(base.fontName || "Times New Roman, Times, serif").trim(),
      fontSize: String(base.fontSize || "3").trim(),
      updatedAt: String(base.updatedAt || "").trim()
    };

    if (!currentDocInfo.fileUrl && currentDocInfo.fileId) {
      currentDocInfo.fileUrl = buildGoogleDocsUrl(currentDocInfo.fileId);
    }

    activeDraftKey = resolveDraftStorageKey();
    const draft = readStoredDraft();
    if (draft) {
      currentDocInfo.jenisSurat = draft.jenisSurat || currentDocInfo.jenisSurat;
      currentDocInfo.formatTemplate = normalizeFormatTemplate(
        draft.formatTemplate || currentDocInfo.formatTemplate
      );
      currentDocInfo.statusSurat = draft.statusSurat || currentDocInfo.statusSurat;
      currentDocInfo.noSuratResmi = draft.noSuratResmi || currentDocInfo.noSuratResmi;
      currentDocInfo.tanggalSurat = draft.tanggalSurat || currentDocInfo.tanggalSurat;
      currentDocInfo.perihal = draft.perihal !== undefined ? draft.perihal : currentDocInfo.perihal;
      currentDocInfo.judulSurat = draft.judulSurat !== undefined ? draft.judulSurat : currentDocInfo.judulSurat;
      currentDocInfo.tujuan = draft.tujuan !== undefined ? draft.tujuan : currentDocInfo.tujuan;
      currentDocInfo.tempatSurat = draft.tempatSurat || currentDocInfo.tempatSurat;
      currentDocInfo.tanggalBerangkat = draft.tanggalBerangkat || currentDocInfo.tanggalBerangkat;
      currentDocInfo.tanggalKembali = draft.tanggalKembali || currentDocInfo.tanggalKembali;
      currentDocInfo.yangDitugaskan = draft.yangDitugaskan || currentDocInfo.yangDitugaskan;
      currentDocInfo.lokasiTugas = draft.lokasiTugas || currentDocInfo.lokasiTugas;
      currentDocInfo.namaKepsek = draft.namaKepsek || currentDocInfo.namaKepsek;
      currentDocInfo.nipKepsek = draft.nipKepsek || currentDocInfo.nipKepsek;
      currentDocInfo.paperSize = draft.paperSize || currentDocInfo.paperSize;
      currentDocInfo.fontName = draft.fontName || currentDocInfo.fontName;
      currentDocInfo.fontSize = draft.fontSize || currentDocInfo.fontSize;
      if (draft.bodyHtml) currentDocInfo.bodyHtml = draft.bodyHtml;
      if (draft.updatedAt) currentDocInfo.updatedAt = draft.updatedAt;
    }
  }

  function renderUserHeader(user) {
    const nameEl = document.getElementById("editorUserName");
    const roleEl = document.getElementById("editorUserRole");
    const u = user || {};

    if (nameEl) nameEl.textContent = u.namaLengkap || u.nama || u.username || "Staf Sekolah";
    if (roleEl) roleEl.textContent = u.jabatan || u.role || "PTK";
  }

  function syncSidebarFromContext() {
    const setVal = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.value = val || "";
    };
    setVal("metaJenisSurat", currentDocInfo.jenisSurat);
    setVal("metaFormatTemplate", normalizeFormatTemplate(currentDocInfo.formatTemplate));
    setVal("metaNoSurat", currentDocInfo.noSuratResmi);
    setVal("metaTanggalSurat", currentDocInfo.tanggalSurat);
    setVal("metaPerihal", currentDocInfo.perihal);
    setVal("metaJudulSurat", currentDocInfo.judulSurat);
    setVal("metaTujuan", currentDocInfo.tujuan);
    setVal("metaTempatSurat", currentDocInfo.tempatSurat);
    setVal("metaYangDitugaskan", currentDocInfo.yangDitugaskan);
    setVal("metaLokasiTugas", currentDocInfo.lokasiTugas);
    setVal("metaTglBerangkat", currentDocInfo.tanggalBerangkat);
    setVal("metaTglKembali", currentDocInfo.tanggalKembali);
    setVal("metaKepsek", currentDocInfo.namaKepsek);
    setVal("metaNipKepsek", currentDocInfo.nipKepsek);
    setVal("rtePaperSize", currentDocInfo.paperSize);
    setVal("rteFontName", currentDocInfo.fontName);
    setVal("rteFontSize", currentDocInfo.fontSize);

    const tugasGroup = document.getElementById("metaTugasGroup");
    if (tugasGroup) {
      tugasGroup.classList.toggle("hidden", currentDocInfo.jenisSurat !== "Surat Tugas");
    }
  }

  function readSidebarIntoContext() {
    const getVal = function (id, fallback) {
      const el = document.getElementById(id);
      return el ? String(el.value || "").trim() : fallback;
    };
    currentDocInfo.jenisSurat = getVal("metaJenisSurat", "Surat Keluar") || "Surat Keluar";
    currentDocInfo.formatTemplate = normalizeFormatTemplate(
      getVal("metaFormatTemplate", currentDocInfo.formatTemplate || "STANDAR")
    );
    currentDocInfo.noSuratResmi = getVal("metaNoSurat", currentDocInfo.noSuratResmi);
    currentDocInfo.tanggalSurat = getVal("metaTanggalSurat", currentDocInfo.tanggalSurat);
    currentDocInfo.perihal = getVal("metaPerihal", "");
    currentDocInfo.judulSurat = getVal("metaJudulSurat", "");
    currentDocInfo.tujuan = getVal("metaTujuan", "");
    currentDocInfo.tempatSurat = getVal("metaTempatSurat", "Sungai Kunyit") || "Sungai Kunyit";
    currentDocInfo.yangDitugaskan = getVal("metaYangDitugaskan", "");
    currentDocInfo.lokasiTugas = getVal("metaLokasiTugas", "");
    currentDocInfo.tanggalBerangkat = getVal("metaTglBerangkat", "");
    currentDocInfo.tanggalKembali = getVal("metaTglKembali", "");
    currentDocInfo.namaKepsek = getVal("metaKepsek", "");
    currentDocInfo.nipKepsek = getVal("metaNipKepsek", "");
    currentDocInfo.paperSize = getVal("rtePaperSize", "A4") || "A4";
    currentDocInfo.fontName = getVal("rteFontName", "Times New Roman, Times, serif");
    currentDocInfo.fontSize = getVal("rteFontSize", "3");

    const tugasGroup = document.getElementById("metaTugasGroup");
    if (tugasGroup) {
      tugasGroup.classList.toggle("hidden", currentDocInfo.jenisSurat !== "Surat Tugas");
    }
  }

  function renderSuratDetails() {
    const subtitleEl = document.getElementById("editorSubtitle");
    const noEl = document.getElementById("docNoSurat");
    const idEl = document.getElementById("docIdSurat");
    const statusEl = document.getElementById("docStatusSurat");
    const namaFileEl = document.getElementById("docNamaFile");
    const fileIdEl = document.getElementById("docFileId");
    const openDocsBtn = document.getElementById("btnOpenGoogleDocs");
    const finalizeBtn = document.getElementById("btnFinalizeSurat");
    const metaSummaryEl = document.getElementById("docMetaSummary");

    if (noEl) noEl.textContent = currentDocInfo.noSuratResmi || "-";
    if (idEl) idEl.textContent = currentDocInfo.idSurat || "-";
    if (statusEl) statusEl.textContent = currentDocInfo.statusSurat || "Draft";
    if (namaFileEl) namaFileEl.textContent = currentDocInfo.namaFile || "-";
    if (fileIdEl) fileIdEl.textContent = currentDocInfo.fileId || "-";

    if (subtitleEl) {
      subtitleEl.textContent =
        currentDocInfo.perihal ||
        currentDocInfo.judulSurat ||
        currentDocInfo.jenisSurat ||
        "Ruang penyuntingan dokumen surat";
    }

    if (metaSummaryEl) {
      const parts = [currentDocInfo.jenisSurat, "Status: " + (currentDocInfo.statusSurat || "Draft")];
      if (currentDocInfo.perihal) parts.push("Perihal: " + currentDocInfo.perihal);
      if (currentDocInfo.tujuan) parts.push("Tujuan: " + currentDocInfo.tujuan);
      if (currentDocInfo.tanggalSurat) parts.push("Tanggal: " + formatDateId(currentDocInfo.tanggalSurat));
      metaSummaryEl.textContent = parts.join(" • ");
    }

    if (openDocsBtn) {
      if (currentDocInfo.fileUrl) {
        openDocsBtn.href = currentDocInfo.fileUrl;
        openDocsBtn.textContent = "Docs";
        openDocsBtn.classList.remove("hidden");
      } else {
        openDocsBtn.classList.add("hidden");
      }
    }

    if (finalizeBtn) {
      const isFinal = String(currentDocInfo.statusSurat || "").toLowerCase() === "final";
      finalizeBtn.textContent = isFinal ? "Final (Sinkron Ulang)" : "Finalkan";
    }

    const isJudulTengah = normalizeFormatTemplate(currentDocInfo.formatTemplate) === "JUDUL_TENGAH";
    const judulWrap = document.getElementById("rteJudulTengah");
    const metaStandar = document.getElementById("rteMetaStandar");
    const judulText = document.getElementById("rteJudulTengahText");
    const judulNo = document.getElementById("rteJudulTengahNomor");

    if (judulWrap) judulWrap.classList.toggle("hidden", !isJudulTengah);
    if (metaStandar) metaStandar.classList.toggle("hidden", isJudulTengah);
    if (judulText) {
      judulText.textContent =
        currentDocInfo.judulSurat ||
        (currentDocInfo.jenisSurat === "Surat Keputusan" ? "SURAT KEPUTUSAN" : "SURAT KETERANGAN");
    }
    if (judulNo) judulNo.textContent = "Nomor: " + (currentDocInfo.noSuratResmi || "-");

    const setText = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.textContent = val || "-";
    };
    setText("rteViewNomor", currentDocInfo.noSuratResmi);
    setText("rteViewTanggal", formatDateId(currentDocInfo.tanggalSurat));
    setText("rteViewPerihal", currentDocInfo.perihal);
    setText("rteViewTujuan", currentDocInfo.tujuan);
    setText("rteViewTempat", currentDocInfo.tempatSurat || "Sungai Kunyit");
    setText("rteViewTtdTanggal", formatDateId(currentDocInfo.tanggalSurat));
    setText("rteViewKepsek", currentDocInfo.namaKepsek || "_______________________");
    setText("rteViewNip", currentDocInfo.nipKepsek || "-");

    const pageEl = document.getElementById("rtePage");
    if (pageEl) {
      pageEl.classList.toggle("is-f4", currentDocInfo.paperSize === "F4");
      pageEl.style.fontFamily = currentDocInfo.fontName || "Times New Roman, Times, serif";
    }
  }

  function updateDraftCounter() {
    const inputEl = document.getElementById("editorBodyInput");
    const counterEl = document.getElementById("editorBodyCounter");
    const savedEl = document.getElementById("editorLastSaved");
    if (!inputEl || !counterEl) return;

    const plain = String(inputEl.innerText || "").replace(/\s+/g, " ").trim();
    counterEl.textContent = plain.length + " karakter";
    if (savedEl && currentDocInfo.updatedAt) {
      savedEl.textContent = "Tersimpan: " + currentDocInfo.updatedAt;
    }
  }

  function persistLocalAndSession(markSaved) {
    const inputEl = document.getElementById("editorBodyInput");
    readSidebarIntoContext();
    currentDocInfo.bodyHtml = inputEl ? inputEl.innerHTML : "";
    if (markSaved) {
      const now = new Date();
      currentDocInfo.updatedAt =
        pad2(now.getHours()) + ":" + pad2(now.getMinutes()) + ":" + pad2(now.getSeconds());
    }

    activeDraftKey = resolveDraftStorageKey();
    try {
      localStorage.setItem(activeDraftKey, JSON.stringify(currentDocInfo));
    } catch (e) {}

    try {
      sessionStorage.setItem(ACTIVE_SURAT_KEY, JSON.stringify(currentDocInfo));
    } catch (e) {}

    updateDraftCounter();
  }

  function scheduleAutosave() {
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      persistLocalAndSession(true);
    }, AUTOSAVE_DELAY_MS);
  }

  async function saveDraftToServer(manual) {
    persistLocalAndSession(true);

    const token = getToken();
    const api = window.PortalApi;
    if (!token || !api || typeof api.callModule !== "function") {
      if (manual) {
        setEditorStatus("Draf tersimpan di browser (lokal & sesi).", "success");
      }
      return;
    }

    setSyncStatus("Menyimpan draf...", { spinner: true });
    try {
      await api.callModule("simpanDrafSurat", token, {
        idSurat: currentDocInfo.idSurat,
        noSuratResmi: currentDocInfo.noSuratResmi,
        fileId: currentDocInfo.fileId,
        statusSurat: currentDocInfo.statusSurat,
        jenisSurat: currentDocInfo.jenisSurat,
        formatTemplate: currentDocInfo.formatTemplate,
        judulSurat: currentDocInfo.judulSurat,
        perihal: currentDocInfo.perihal,
        tujuan: currentDocInfo.tujuan,
        tempatSurat: currentDocInfo.tempatSurat,
        tanggalSurat: currentDocInfo.tanggalSurat,
        tanggalBerangkat: currentDocInfo.tanggalBerangkat,
        tanggalKembali: currentDocInfo.tanggalKembali,
        yangDitugaskan: currentDocInfo.yangDitugaskan,
        lokasiTugas: currentDocInfo.lokasiTugas,
        namaKepsek: currentDocInfo.namaKepsek,
        nipKepsek: currentDocInfo.nipKepsek,
        paperSize: currentDocInfo.paperSize,
        bodyHtml: currentDocInfo.bodyHtml
      });
      setSyncStatus("Draf tersinkron", { spinner: false });
      if (manual) {
        setEditorStatus("Draf berhasil disimpan ke server & browser.", "success");
      }
    } catch (e) {
      setSyncStatus("Mode draf lokal", { spinner: false });
      if (manual) {
        setEditorStatus("Draf tersimpan di browser (endpoint server belum aktif).", "success");
      }
    }
  }

  async function finalizeAndSyncSurat() {
    if (isFinalizingDoc) return;
    persistLocalAndSession(true);

    const token = getToken();
    const api = window.PortalApi;
    const user = getCurrentUser();
    const actor = user.namaLengkap || user.nama || user.username || "PTK";

    const finalizeBtn = document.getElementById("btnFinalizeSurat");
    const saveBtn = document.getElementById("btnSaveDraftNow");
    isFinalizingDoc = true;
    if (finalizeBtn) finalizeBtn.disabled = true;
    if (saveBtn) saveBtn.disabled = true;

    try {
      setSyncStatus("1/2 Menyimpan draf & status Final...", { spinner: true });
      setEditorStatus("Menyimpan isi surat dan memperbarui status menjadi Final...", "neutral");

      if (token && api && typeof api.callModule === "function") {
        await api.callModule("simpanDrafSurat", token, {
          idSurat: currentDocInfo.idSurat,
          noSuratResmi: currentDocInfo.noSuratResmi,
          fileId: currentDocInfo.fileId,
          statusSurat: "Final",
          jenisSurat: currentDocInfo.jenisSurat,
          formatTemplate: currentDocInfo.formatTemplate,
          judulSurat: currentDocInfo.judulSurat,
          perihal: currentDocInfo.perihal,
          tujuan: currentDocInfo.tujuan,
          tempatSurat: currentDocInfo.tempatSurat,
          tanggalSurat: currentDocInfo.tanggalSurat,
          tanggalBerangkat: currentDocInfo.tanggalBerangkat,
          tanggalKembali: currentDocInfo.tanggalKembali,
          yangDitugaskan: currentDocInfo.yangDitugaskan,
          lokasiTugas: currentDocInfo.lokasiTugas,
          namaKepsek: currentDocInfo.namaKepsek,
          nipKepsek: currentDocInfo.nipKepsek,
          paperSize: currentDocInfo.paperSize,
          bodyHtml: currentDocInfo.bodyHtml,
          Diubah_Oleh: actor
        });

        await api.callModule("updateStatusSurat", token, {
          ID_Surat: currentDocInfo.idSurat,
          No_Surat_Resmi: currentDocInfo.noSuratResmi,
          Status: "Final",
          Diubah_Oleh: actor
        });

        setSyncStatus("2/2 Menyinkronkan Google Docs...", { spinner: true });
        const docRes = await api.callModule("generateDocSurat", token, {
          idSurat: currentDocInfo.idSurat,
          noSuratResmi: currentDocInfo.noSuratResmi,
          fileId: currentDocInfo.fileId,
          jenisSurat: currentDocInfo.jenisSurat,
          formatTemplate: currentDocInfo.formatTemplate,
          judulSurat: currentDocInfo.judulSurat,
          perihal: currentDocInfo.perihal,
          tujuan: currentDocInfo.tujuan,
          tempatSurat: currentDocInfo.tempatSurat,
          tanggalSurat: currentDocInfo.tanggalSurat,
          tanggalBerangkat: currentDocInfo.tanggalBerangkat,
          tanggalKembali: currentDocInfo.tanggalKembali,
          yangDitugaskan: currentDocInfo.yangDitugaskan,
          lokasiTugas: currentDocInfo.lokasiTugas,
          namaKepsek: currentDocInfo.namaKepsek,
          nipKepsek: currentDocInfo.nipKepsek,
          paperSize: currentDocInfo.paperSize,
          bodyHtml: currentDocInfo.bodyHtml
        });

        const docData = (docRes && docRes.data) || {};
        if (docData.fileId) currentDocInfo.fileId = String(docData.fileId).trim();
        if (docData.namaFile) currentDocInfo.namaFile = String(docData.namaFile).trim();
        currentDocInfo.fileUrl =
          String(docData.fileUrl || currentDocInfo.fileUrl || "").trim() ||
          buildGoogleDocsUrl(currentDocInfo.fileId);
      }

      currentDocInfo.statusSurat = "Final";
      persistLocalAndSession(true);
      renderSuratDetails();
      setSyncStatus("Final & tersinkron", { spinner: false });
      setEditorStatus("Surat berhasil difinalkan dan disinkronkan ke Google Docs.", "success");
    } catch (err) {
      setSyncStatus("Finalisasi tertunda", { spinner: false });
      setEditorStatus(err?.message || "Gagal memfinalkan surat di server.", "error");
    } finally {
      isFinalizingDoc = false;
      if (finalizeBtn) finalizeBtn.disabled = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function saveSelection() {
    const editor = document.getElementById("editorBodyInput");
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedSelectionRange = range.cloneRange();
    }
  }

  function restoreSelection() {
    const editor = document.getElementById("editorBodyInput");
    if (!editor) return;
    editor.focus();
    if (!savedSelectionRange) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(savedSelectionRange);
  }

  function execRichCommand(cmd, value) {
    restoreSelection();
    try {
      document.execCommand(cmd, false, value || null);
    } catch (e) {}
    saveSelection();
    persistLocalAndSession(true);
  }

  function insertTableIntoEditor() {
    const rows = Math.max(1, Math.min(20, parseInt(prompt("Jumlah baris tabel:", "3") || "0", 10)));
    const cols = Math.max(1, Math.min(8, parseInt(prompt("Jumlah kolom tabel:", "3") || "0", 10)));
    if (!rows || !cols) return;

    let html = "<table><thead><tr>";
    for (let c = 0; c < cols; c++) html += "<th>Kolom " + (c + 1) + "</th>";
    html += "</tr></thead><tbody>";
    for (let r = 0; r < rows; r++) {
      html += "<tr>";
      for (let c = 0; c < cols; c++) html += "<td>&nbsp;</td>";
      html += "</tr>";
    }
    html += "</tbody></table><p><br></p>";
    execRichCommand("insertHTML", html);
  }

  function bindToolbarEvents() {
    const editor = document.getElementById("editorBodyInput");
    if (editor) {
      editor.addEventListener("mouseup", saveSelection);
      editor.addEventListener("keyup", saveSelection);
      editor.addEventListener("input", function () {
        saveSelection();
        updateDraftCounter();
        scheduleAutosave();
      });
    }

    document.querySelectorAll(".rte-toolbar [data-cmd]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const cmd = btn.getAttribute("data-cmd");
        if (!cmd) return;
        execRichCommand(cmd);
      });
    });

    const fontSelect = document.getElementById("rteFontName");
    if (fontSelect) {
      fontSelect.addEventListener("change", function () {
        currentDocInfo.fontName = fontSelect.value;
        renderSuratDetails();
        persistLocalAndSession(true);
      });
    }

    const sizeSelect = document.getElementById("rteFontSize");
    if (sizeSelect) {
      sizeSelect.addEventListener("change", function () {
        execRichCommand("fontSize", sizeSelect.value);
      });
    }

    const foreColor = document.getElementById("rteForeColor");
    if (foreColor) {
      foreColor.addEventListener("input", function () {
        execRichCommand("foreColor", foreColor.value);
      });
    }

    const hiliteColor = document.getElementById("rteHiliteColor");
    if (hiliteColor) {
      hiliteColor.addEventListener("input", function () {
        const ok = document.execCommand("hiliteColor", false, hiliteColor.value);
        if (!ok) document.execCommand("backColor", false, hiliteColor.value);
        persistLocalAndSession(true);
      });
    }

    const paperSelect = document.getElementById("rtePaperSize");
    if (paperSelect) {
      paperSelect.addEventListener("change", function () {
        currentDocInfo.paperSize = paperSelect.value;
        renderSuratDetails();
        persistLocalAndSession(true);
      });
    }

    const btnTable = document.getElementById("btnInsertTable");
    if (btnTable) {
      btnTable.addEventListener("click", insertTableIntoEditor);
    }
  }

  function bindSidebarEvents() {
    const ids = [
      "metaJenisSurat",
      "metaFormatTemplate",
      "metaNoSurat",
      "metaTanggalSurat",
      "metaPerihal",
      "metaJudulSurat",
      "metaTujuan",
      "metaTempatSurat",
      "metaYangDitugaskan",
      "metaLokasiTugas",
      "metaTglBerangkat",
      "metaTglKembali",
      "metaKepsek",
      "metaNipKepsek"
    ];

    ids.forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      const evt = el.tagName === "SELECT" || el.type === "date" ? "change" : "input";
      el.addEventListener(evt, function () {
        readSidebarIntoContext();
        renderSuratDetails();
        scheduleAutosave();
      });
    });
  }

  async function copyText(text, label) {
    const clean = String(text || "").trim();
    if (!clean || clean === "-") {
      setEditorStatus(label + " belum tersedia untuk disalin.", "error");
      return;
    }

    try {
      await navigator.clipboard.writeText(clean);
      setEditorStatus(label + " berhasil disalin ke clipboard.", "success");
    } catch (e) {
      setEditorStatus("Gagal menyalin " + label.toLowerCase() + " secara otomatis.", "error");
    }
  }

  function bindActionButtons() {
    const btnSave = document.getElementById("btnSaveDraftNow");
    const btnFinalize = document.getElementById("btnFinalizeSurat");
    const btnPrint = document.getElementById("btnPrintSurat");
    const btnCopyNo = document.getElementById("btnCopyNoSurat");
    const btnCopyFile = document.getElementById("btnCopyNamaFile");

    if (btnSave) {
      btnSave.addEventListener("click", function () {
        saveDraftToServer(true);
      });
    }
    if (btnFinalize) {
      btnFinalize.addEventListener("click", function () {
        finalizeAndSyncSurat();
      });
    }
    if (btnPrint) {
      btnPrint.addEventListener("click", function () {
        persistLocalAndSession(true);
        window.print();
      });
    }
    if (btnCopyNo) {
      btnCopyNo.addEventListener("click", function () {
        copyText(currentDocInfo.noSuratResmi, "Nomor surat");
      });
    }
    if (btnCopyFile) {
      btnCopyFile.addEventListener("click", function () {
        copyText(currentDocInfo.namaFile, "Nama file");
      });
    }
  }

  async function initEditorSurat() {
    if (!window.PortalAuth) return;

    const cachedUser = typeof window.PortalAuth.getUser === "function" ? window.PortalAuth.getUser() : null;
    if (!window.PortalAuth.getToken() || !cachedUser) {
      window.location.replace("index.html");
      return;
    }

    loadSuratContext();
    renderUserHeader(cachedUser);
    syncSidebarFromContext();
    renderSuratDetails();

    const editorEl = document.getElementById("editorBodyInput");
    if (editorEl) {
      editorEl.innerHTML = currentDocInfo.bodyHtml || buildDefaultBodyHtml(currentDocInfo);
    }

    updateDraftCounter();
    bindToolbarEvents();
    bindSidebarEvents();
    bindActionButtons();
    setSyncStatus("Memverifikasi sesi...", { spinner: true });

    if (!currentDocInfo.idSurat && !currentDocInfo.fileId) {
      setEditorStatus(
        "Mode draf bebas aktif. Anda tetap bisa menyusun surat dan mencetaknya, atau buat nomor resmi dari Buku Agenda.",
        "success"
      );
    }

    try {
      const verifiedUser = await window.PortalAuth.requireAuth(true);
      if (verifiedUser) {
        renderUserHeader(verifiedUser);
        setSyncStatus("Sesi terverifikasi", { spinner: false });
      } else {
        setSyncStatus("Mode sesi lokal", { spinner: false });
      }
    } catch (err) {
      setSyncStatus("Verifikasi sesi tertunda", { spinner: false });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initEditorSurat);
  } else {
    initEditorSurat();
  }
})();
