window.PortalAuth = (function () {
  const cfg = window.PORTAL_CONFIG || {};
  const TOKEN_KEY = cfg.TOKEN_STORAGE_KEY || "portal_session_token";
  const USER_KEY = cfg.USER_STORAGE_KEY || "portal_session_user";
  let isRedirecting = false;

  function saveSession(token, user) {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
    sessionStorage.setItem(USER_KEY, JSON.stringify(user || {}));
  }

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function getUser() {
    try {
      const raw = sessionStorage.getItem(USER_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && Object.keys(parsed).length > 0 ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function clearLocalSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  }

  function safeRedirect(targetUrl) {
    if (isRedirecting) return;
    const currentFile = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    const nextFile = String(targetUrl || "").toLowerCase();
    if (!nextFile || currentFile === nextFile) return;
    isRedirecting = true;
    window.location.replace(targetUrl);
  }

  async function requireAuth(redirectToLogin) {
    const shouldRedirect = redirectToLogin !== false;
    const token = getToken();
    const cachedUser = getUser();

    if (!token) {
      if (shouldRedirect) safeRedirect("index.html");
      return null;
    }

    try {
      const res = await window.PortalApi.checkSession(token);
      if (res && res.ok === false) {
        clearLocalSession();
        if (shouldRedirect) safeRedirect("index.html");
        return null;
      }
      const validUser = (res && res.user) || cachedUser;
      if (!validUser) {
        clearLocalSession();
        if (shouldRedirect) safeRedirect("index.html");
        return null;
      }
      saveSession(token, validUser);
      return validUser;
    } catch (e) {
      // Jika gagal jaringan sesaat dan sudah ada user lokal + token, pertahankan sesi agar tidak loop reload
      if (cachedUser && token) {
        return cachedUser;
      }
      clearLocalSession();
      if (shouldRedirect) safeRedirect("index.html");
      return null;
    }
  }

  async function logout() {
    const token = getToken();
    try {
      if (token && window.PortalApi && typeof window.PortalApi.logout === "function") {
        await window.PortalApi.logout(token);
      }
    } catch (e) {
      // Tetap bersihkan sesi lokal meskipun request logout jaringan gagal
    }
    clearLocalSession();
    safeRedirect("index.html");
  }

  return {
    saveSession: saveSession,
    getToken: getToken,
    getUser: getUser,
    clearLocalSession: clearLocalSession,
    requireAuth: requireAuth,
    logout: logout
  };
})();
