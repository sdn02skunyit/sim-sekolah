window.PortalAuth = (function () {
  const cfg = window.PORTAL_CONFIG;

  function saveSession(token, user) {
    sessionStorage.setItem(cfg.TOKEN_STORAGE_KEY, token);
    sessionStorage.setItem(cfg.USER_STORAGE_KEY, JSON.stringify(user || {}));
  }

  function getToken() {
    return sessionStorage.getItem(cfg.TOKEN_STORAGE_KEY) || "";
  }

  function getUser() {
    try {
      const raw = sessionStorage.getItem(cfg.USER_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function clearLocalSession() {
    sessionStorage.removeItem(cfg.TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(cfg.USER_STORAGE_KEY);
  }

  async function requireAuth(redirectToLogin) {
    const token = getToken();
    if (!token) {
      if (redirectToLogin !== false) window.location.replace("index.html");
      return null;
    }
    try {
      const res = await window.PortalApi.checkSession(token);
      if (res.user) saveSession(token, res.user);
      return res.user;
    } catch (e) {
      clearLocalSession();
      if (redirectToLogin !== false) window.location.replace("index.html");
      return null;
    }
  }

  async function logout() {
    const token = getToken();
    try {
      if (token) await window.PortalApi.logout(token);
    } catch (e) {
      // Tetap bersihkan sesi lokal meskipun request logout jaringan gagal
    }
    clearLocalSession();
    window.location.replace("index.html");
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
