(function () {
  const DEFAULT_LOGO = "assets/img/logo-sdn02.png";
  const AVATAR_SIZE = 256;
  const JPEG_QUALITY = 0.84;
  const MAX_RAW_BYTES = 5 * 1024 * 1024;

  let pendingBase64 = "";
  let pendingFileName = "";
  let isBusy = false;

  function getInitials(name) {
    const parts = String(name || "PTK").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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

  function setStatusMessage(message, state) {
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

  function setBusyState(busy) {
    isBusy = Boolean(busy);
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");
    const closeBtn = document.getElementById("btnCloseAccountModal");

    if (fileInput) fileInput.disabled = isBusy;
    if (resetBtn) resetBtn.disabled = isBusy;
    if (closeBtn) closeBtn.disabled = isBusy;
    if (saveBtn) {
      saveBtn.disabled = isBusy || !pendingBase64;
    }
  }

  function renderModalPreview(user, overrideUrl) {
    const imgEl = document.getElementById("modalAvatarPreviewImg");
    const fallbackEl = document.getElementById("modalAvatarPreviewFallback");
    const current = user || getCurrentUser();
    const displayName = current.namaLengkap || current.nama || current.username || "Pengguna";

    if (fallbackEl) {
      fallbackEl.textContent = getInitials(displayName);
    }

    if (!imgEl) return;

    const urlToShow = overrideUrl !== undefined
      ? String(overrideUrl || "").trim()
      : String(current.avatarUrl || current.avatar_url || "").trim();

    imgEl.alt = "Pratinjau avatar " + displayName;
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

    if (urlToShow) {
      imgEl.src = urlToShow;
    } else {
      imgEl.dataset.triedLogo = "1";
      imgEl.src = DEFAULT_LOGO;
    }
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

  function switchTab(tabKey) {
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

  function openModal(initialTab) {
    const modal = document.getElementById("accountSettingsModal");
    if (!modal) return;

    pendingBase64 = "";
    pendingFileName = "";

    const fileInput = document.getElementById("avatarFileInput");
    if (fileInput) fileInput.value = "";

    const user = getCurrentUser();
    renderModalPreview(user);
    renderAccountSummary(user);
    setStatusMessage("Pilih gambar baru untuk mengganti avatar atau klik reset untuk kembali ke avatar default.", "neutral");
    setBusyState(false);

    switchTab(initialTab || "avatar");
    modal.classList.remove("hidden");
  }

  function closeModal() {
    if (isBusy) return;
    const modal = document.getElementById("accountSettingsModal");
    if (!modal) return;
    modal.classList.add("hidden");
  }

  async function resizeImageFile(file) {
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    const mime = String(file.type || "").toLowerCase();

    if (allowed.indexOf(mime) === -1) {
      throw new Error("Format file harus JPG, PNG, atau WebP.");
    }

    if (file.size > MAX_RAW_BYTES) {
      throw new Error("Ukuran file melebihi batas 5 MB.");
    }

    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = AVATAR_SIZE;
      canvas.height = AVATAR_SIZE;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Kanvas browser tidak tersedia.");
      }

      const side = Math.min(bitmap.width, bitmap.height);
      const sx = Math.floor((bitmap.width - side) / 2);
      const sy = Math.floor((bitmap.height - side) / 2);

      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    } finally {
      if (typeof bitmap.close === "function") {
        bitmap.close();
      }
    }
  }

  async function postAvatarAction(payload) {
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

  function syncLocalSessionUser(newAvatarUrl, serverUser) {
    const current = getCurrentUser();
    const merged = Object.assign({}, current, serverUser || {}, {
      avatarUrl: newAvatarUrl,
      avatar_url: newAvatarUrl
    });

    if (window.PortalAuth && typeof window.PortalAuth.setUser === "function") {
      window.PortalAuth.setUser(merged);
    } else if (window.PortalAuth && typeof window.PortalAuth.saveSession === "function") {
      window.PortalAuth.saveSession(getCurrentToken(), merged);
    }

    if (window.PortalDashboard && typeof window.PortalDashboard.refreshUser === "function") {
      window.PortalDashboard.refreshUser(merged);
    }

    renderModalPreview(merged);
    renderAccountSummary(merged);
  }

  async function handleFileSelected(event) {
    const input = event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;

    setBusyState(true);
    setStatusMessage("Memproses dan menyesuaikan ukuran gambar (256x256)...", "neutral");

    try {
      const dataUrl = await resizeImageFile(file);
      pendingBase64 = dataUrl;
      pendingFileName = file.name || "avatar.jpg";
      renderModalPreview(getCurrentUser(), dataUrl);
      setStatusMessage("Gambar siap disimpan. Klik 'Simpan Avatar' untuk mengunggah.", "neutral");
    } catch (err) {
      pendingBase64 = "";
      pendingFileName = "";
      setStatusMessage(err.message || "Gagal memproses gambar.", "error");
    } finally {
      setBusyState(false);
    }
  }

  async function handleSaveAvatar() {
    if (!pendingBase64 || isBusy) return;

    const token = getCurrentToken();
    if (!token) {
      setStatusMessage("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    setBusyState(true);
    setStatusMessage("Mengunggah avatar ke Google Drive...", "neutral");

    try {
      const response = await postAvatarAction({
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
      pendingBase64 = "";
      pendingFileName = "";

      const fileInput = document.getElementById("avatarFileInput");
      if (fileInput) fileInput.value = "";

      syncLocalSessionUser(finalUrl, response.user);
      setStatusMessage(response.message || "Avatar berhasil diperbarui.", "success");
    } catch (err) {
      setStatusMessage(err.message || "Terjadi kesalahan saat menyimpan avatar.", "error");
    } finally {
      setBusyState(false);
    }
  }

  async function handleResetAvatar() {
    if (isBusy) return;

    const token = getCurrentToken();
    if (!token) {
      setStatusMessage("Sesi tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    setBusyState(true);
    setStatusMessage("Mereset avatar ke default...", "neutral");

    try {
      const response = await postAvatarAction({
        action: "resetAvatar",
        token: token
      });

      if (!response || !response.ok) {
        throw new Error((response && response.message) || "Reset avatar gagal.");
      }

      pendingBase64 = "";
      pendingFileName = "";

      const fileInput = document.getElementById("avatarFileInput");
      if (fileInput) fileInput.value = "";

      syncLocalSessionUser("", response.user);
      setStatusMessage(response.message || "Avatar berhasil direset ke default.", "success");
    } catch (err) {
      setStatusMessage(err.message || "Terjadi kesalahan saat mereset avatar.", "error");
    } finally {
      setBusyState(false);
    }
  }

  function bindEvents() {
    const openBtn = document.getElementById("btnOpenAccountModal");
    const closeBtn = document.getElementById("btnCloseAccountModal");
    const backdrop = document.getElementById("accountSettingsModal");
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");

    if (openBtn) {
      openBtn.addEventListener("click", function () {
        openModal("avatar");
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", closeModal);
    }

    if (backdrop) {
      backdrop.addEventListener("click", function (event) {
        if (event.target === backdrop) {
          closeModal();
        }
      });
    }

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        const modal = document.getElementById("accountSettingsModal");
        if (modal && !modal.classList.contains("hidden")) {
          closeModal();
        }
      }
    });

    document.querySelectorAll("[data-account-tab]").forEach(function (tabBtn) {
      tabBtn.addEventListener("click", function () {
        const key = tabBtn.getAttribute("data-account-tab");
        switchTab(key);
      });
    });

    if (fileInput) {
      fileInput.addEventListener("change", handleFileSelected);
    }

    if (saveBtn) {
      saveBtn.addEventListener("click", handleSaveAvatar);
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", handleResetAvatar);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindEvents);
  } else {
    bindEvents();
  }

  window.PortalAccountSettings = {
    open: openModal,
    close: closeModal
  };
})();
