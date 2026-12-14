(function () {
  const ACTIVE_SURAT_KEY = "portal_active_surat";
  const DRAFT_PREFIX = "portal_surat_draft_";

  let currentDocInfo = {
    idSurat: "",
    noSuratResmi: "",
    namaFile: "",
    fileId: "",
    fileUrl: "",
    judulSurat: "",
    perihal: "",
    tanggalSurat: ""
  };

  function getCurrentUser() {
    if (window.PortalAuth && typeof window.PortalAuth.getUser === "function") {
      return window.PortalAuth.getUser() || {};
    }
    return {};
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

    currentDocInfo = {
      idSurat: qId || String(stored.idSurat || "").trim(),
      noSuratResmi: qNo || String(stored.noSuratResmi || "").trim(),
      namaFile: String(stored.namaFile || "").trim(),
      fileId: qDocId || String(stored.fileId || "").trim(),
      fileUrl: String(stored.fileUrl || "").trim(),
      judulSurat: String(stored.judulSurat || "").trim(),
      perihal: String(stored.perihal || "").trim(),
      tanggalSurat: String(stored.tanggalSurat || "").trim()
    };

    if (!currentDocInfo.fileUrl && currentDocInfo.fileId) {
      currentDocInfo.fileUrl = "https://docs.google.com/document/d/" + encodeURIComponent(currentDocInfo.fileId) + "/edit";
    }
  }

  function renderUserHeader(user) {
    const nameEl = document.getElementById("editorUserName");
    const roleEl = document.getElementById("editorUserRole");
    const u = user || {};

    if (nameEl) nameEl.textContent = u.namaLengkap || u.nama || u.username || "Staf Sekolah";
    if (roleEl) roleEl.textContent = u.jabatan || u.role || "PTK";
  }

  function renderSuratDetails() {
    const subtitleEl = document.getElementById("editorSubtitle");
    const noEl = document.getElementById("docNoSurat");
    const idEl = document.getElementById("docIdSurat");
    const namaFileEl = document.getElementById("docNamaFile");
    const fileIdEl = document.getElementById("docFileId");
    const openDocsBtn = document.getElementById("btnOpenGoogleDocs");
    const metaSummaryEl = document.getElementById("docMetaSummary");

    if (noEl) noEl.textContent = currentDocInfo.noSuratResmi || "-";
    if (idEl) idEl.textContent = currentDocInfo.idSurat || "-";
    if (namaFileEl) namaFileEl.textContent = currentDocInfo.namaFile || "-";
    if (fileIdEl) fileIdEl.textContent = currentDocInfo.fileId || "-";

    if (subtitleEl) {
      subtitleEl.textContent = currentDocInfo.judulSurat || currentDocInfo.perihal || "Ruang penyuntingan dokumen surat";
    }

    if (metaSummaryEl) {
      const parts = [];
      if (currentDocInfo.judulSurat) parts.push("Judul: " + currentDocInfo.judulSurat);
      if (currentDocInfo.perihal) parts.push("Perihal: " + currentDocInfo.perihal);
      if (currentDocInfo.tanggalSurat) parts.push("Tanggal: " + currentDocInfo.tanggalSurat);
      metaSummaryEl.textContent = parts.join(" • ");
    }

    if (openDocsBtn) {
      if (currentDocInfo.fileUrl) {
        openDocsBtn.href = currentDocInfo.fileUrl;
        openDocsBtn.classList.remove("hidden");
      } else {
        openDocsBtn.classList.add("hidden");
      }
    }
  }

  function getDraftStorageKey() {
    const keyPart = currentDocInfo.idSurat || currentDocInfo.fileId || "umum";
    return DRAFT_PREFIX + keyPart;
  }

  function updateDraftCounter() {
    const inputEl = document.getElementById("editorBodyInput");
    const counterEl = document.getElementById("editorBodyCounter");
    if (!inputEl || !counterEl) return;

    const len = String(inputEl.value || "").length;
    counterEl.textContent = len + " karakter";
  }

  function bindDraftEvents() {
    const inputEl = document.getElementById("editorBodyInput");
    if (!inputEl) return;

    try {
      const savedDraft = localStorage.getItem(getDraftStorageKey());
      if (savedDraft !== null) {
        inputEl.value = savedDraft;
      }
    } catch (e) {}

    updateDraftCounter();

    inputEl.addEventListener("input", function () {
      updateDraftCounter();
      try {
        localStorage.setItem(getDraftStorageKey(), inputEl.value);
      } catch (e) {}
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
    const btnCopyNo = document.getElementById("btnCopyNoSurat");
    const btnCopyFile = document.getElementById("btnCopyNamaFile");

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
    renderSuratDetails();
    bindDraftEvents();
    bindActionButtons();
    setSyncStatus("Memverifikasi sesi...", { spinner: true });

    if (!currentDocInfo.idSurat && !currentDocInfo.fileId) {
      setEditorStatus("Data dokumen surat belum ditemukan. Silakan buat surat terlebih dahulu dari Dashboard.", "error");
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
