window.PortalApi = (function () {
  async function postAction(action, payload) {
    const url = window.PORTAL_CONFIG && window.PORTAL_CONFIG.API_URL;
    if (!url || url.indexOf("GANTI_DENGAN_URL") === 0) {
      throw new Error("URL Web App Google Apps Script belum diatur di assets/js/config.js.");
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: action, ...(payload || {}) })
    });

    if (!res.ok) {
      throw new Error("Koneksi ke server gagal (HTTP " + res.status + ").");
    }

    const data = await res.json();
    if (!data || data.ok === false) {
      throw new Error((data && data.message) || "Permintaan ditolak oleh server.");
    }
    return data;
  }

  return {
    login: function (username, password) {
      return postAction("login", { username: username, password: password });
    },
    checkSession: function (token) {
      return postAction("checkSession", { token: token });
    },
    logout: function (token) {
      return postAction("logout", { token: token });
    },
    callModule: function (action, token, extraPayload) {
      return postAction(action, { token: token, ...(extraPayload || {}) });
    }
  };
})();
