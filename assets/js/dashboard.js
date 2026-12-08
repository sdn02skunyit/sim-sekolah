(function () {
  const DEFAULT_LOGO = "assets/img/logo-sdn02.png";
  const AVATAR_SIZE = 256;
  const JPEG_QUALITY = 0.84;
  const MAX_RAW_BYTES = 5 * 1024 * 1024;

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

  let pendingBase64 = "";
  let pendingFileName = "";
  let isAccountBusy = false;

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

  function setSyncStatus(text, options) {
    const opts = options || {};
    const textEl = document.getElementById("sessionSyncText");
    const spinnerEl = document.getElementById("dashSpinner");

    if (textEl && typeof text === "string") {
      textEl.textContent = text;
    }

    if (spinnerEl) {
      spinnerEl.classList.toggle("hidden", opts.spinner === false);
    }
  }

  function renderAvatar(user) {
    const imgEl = document.getElementById("userAvatarImg");
    const fallbackEl = document.getElementById("userAvatarFallback");
    const displayName = user.namaLengkap || user.nama || user.username || "Pengguna";

    if (fallbackEl) {
      fallbackEl.textContent = getInitials(displayName);
    }

    if (!imgEl) return;

    const customUrl = String(user.avatarUrl || user.avatar_url || "").trim();
    imgEl.alt = "Avatar " + displayName;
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

    if (customUrl) {
      imgEl.src = customUrl;
    } else {
      imgEl.dataset.triedLogo = "1";
      imgEl.src = DEFAULT_LOGO;
    }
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

    renderAvatar(user);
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

  function setAccountBusy(busy) {
    isAccountBusy = Boolean(busy);
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");
    const closeBtn = document.getElementById("btnCloseAccountModal");

    if (fileInput) fileInput.disabled = isAccountBusy;
    if (resetBtn) resetBtn.disabled = isAccountBusy;
    if (closeBtn) closeBtn.disabled = isAccountBusy;
    if (saveBtn) {
      saveBtn.disabled = isAccountBusy || !pendingBase64;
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

    pendingBase64 = "";
    pendingFileName = "";

    const fileInput = document.getElementById("avatarFileInput");
    if (fileInput) fileInput.value = "";

    const user = getCurrentUser();
    renderModalPreview(user);
    renderAccountSummary(user);
    setAccountStatus("Pilih gambar baru untuk mengganti avatar atau klik reset untuk kembali ke avatar default.", "neutral");
    setAccountBusy(false);

    switchAccountTab(initialTab || "avatar");
    modal.classList.remove("hidden");
  }

  function closeAccountModal() {
    if (isAccountBusy) return;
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

    renderProfile(merged);
    renderModalPreview(merged);
    renderAccountSummary(merged);
  }

  async function handleAvatarFileSelected(event) {
    const input = event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;

    setAccountBusy(true);
    setAccountStatus("Memproses dan menyesuaikan ukuran gambar (256x256)...", "neutral");

    try {
      const dataUrl = await resizeImageFile(file);
      pendingBase64 = dataUrl;
      pendingFileName = file.name || "avatar.jpg";
      renderModalPreview(getCurrentUser(), dataUrl);
      setAccountStatus("Gambar siap disimpan. Klik 'Simpan Avatar' untuk mengunggah.", "neutral");
    } catch (err) {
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
    setAccountStatus("Mengunggah avatar ke Google Drive...", "neutral");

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
      setAccountStatus(response.message || "Avatar berhasil direset ke default.", "success");
    } catch (err) {
      setAccountStatus(err.message || "Terjadi kesalahan saat mereset avatar.", "error");
    } finally {
      setAccountBusy(false);
    }
  }

  function bindAccountEvents() {
    const openBtn = document.getElementById("btnOpenAccountModal");
    const closeBtn = document.getElementById("btnCloseAccountModal");
    const backdrop = document.getElementById("accountSettingsModal");
    const fileInput = document.getElementById("avatarFileInput");
    const saveBtn = document.getElementById("btnSaveAvatar");
    const resetBtn = document.getElementById("btnResetAvatar");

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

    if (fileInput) {
      fileInput.addEventListener("change", handleAvatarFileSelected);
    }

    if (saveBtn) {
      saveBtn.addEventListener("click", handleSaveAvatar);
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", handleResetAvatar);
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
