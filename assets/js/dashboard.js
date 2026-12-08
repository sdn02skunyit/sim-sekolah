(function () {
  const DEFAULT_LOGO = "assets/img/logo-sdn02.png";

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

  function getInitials(name) {
    const parts = String(name || "PTK").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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

  window.PortalDashboard = {
    refreshUser: function (updatedUser) {
      if (updatedUser) {
        renderProfile(updatedUser);
      }
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDashboard);
  } else {
    initDashboard();
  }
})();
