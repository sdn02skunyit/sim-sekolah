(function () {
  const DEFAULT_LOGO =
    "https://raw.githubusercontent.com/sdn02skunyit/Asset/refs/heads/main/%5BBorder%20Putih%5D%20Logo%20SDN%2002%20Sungai%20Kunyit%20%5BREVISI1%5D.png";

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

  function getSessionUser() {
    if (window.PortalAuth && typeof window.PortalAuth.requireAuth === "function") {
      window.PortalAuth.requireAuth(true);
    }
    if (window.PortalAuth && typeof window.PortalAuth.getSession === "function") {
      const session = window.PortalAuth.getSession();
      return session && session.user ? session.user : session;
    }
    try {
      const raw = sessionStorage.getItem("sim_session") || localStorage.getItem("sim_session");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed.user || parsed;
    } catch (_) {
      return null;
    }
  }

  function getInitials(name) {
    const parts = String(name || "PTK").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderAvatar(user) {
    const imgEl = document.getElementById("userAvatarImg");
    const fallbackEl = document.getElementById("userAvatarFallback");
    const displayName = user.namaLengkap || user.nama || user.username || "Pengguna";

    if (fallbackEl) {
      fallbackEl.textContent = getInitials(displayName);
    }

    if (!imgEl) return;

    const customUrl = (user.avatarUrl || user.avatar_url || "").trim();
    imgEl.alt = "Avatar " + displayName;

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

    grid.innerHTML = MENU_ITEMS.map(function (item) {
      return (
        '<a class="menu-card" href="' + item.href + '" data-menu="' + item.id + '">' +
          '<div class="menu-card-top">' +
            '<span class="menu-badge">' + item.badge + "</span>" +
          "</div>" +
          '<div class="menu-title">' + item.title + "</div>" +
          '<p class="menu-desc">' + item.desc + "</p>" +
        "</a>"
      );
    }).join("");
  }

  function bindLogout() {
    const btnLogout = document.getElementById("btnLogout");
    if (!btnLogout) return;

    btnLogout.addEventListener("click", function () {
      if (window.PortalAuth && typeof window.PortalAuth.logout === "function") {
        window.PortalAuth.logout();
      } else if (window.PortalAuth && typeof window.PortalAuth.clearSession === "function") {
        window.PortalAuth.clearSession();
        window.location.href = "index.html";
      } else {
        sessionStorage.removeItem("sim_session");
        localStorage.removeItem("sim_session");
        window.location.href = "index.html";
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    const user = getSessionUser();
    if (!user) {
      window.location.replace("index.html");
      return;
    }
    renderProfile(user);
    renderMenus();
    bindLogout();
  });
})();
