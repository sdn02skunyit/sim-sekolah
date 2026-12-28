window.PortalApi = (function () {
  const DEFAULT_TIMEOUT_MS = 25000;

  async function postAction(action, payload) {
    const url = window.PORTAL_CONFIG && window.PORTAL_CONFIG.API_URL;
    if (!url || url.indexOf("GANTI_DENGAN_URL") === 0) {
      throw new Error("URL Web App Google Apps Script belum diatur di assets/js/config.js.");
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(function () { controller.abort(); }, DEFAULT_TIMEOUT_MS)
      : null;

    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: action, ...(payload || {}) }),
        signal: controller ? controller.signal : undefined
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Permintaan ke server melewati batas waktu (" + Math.round(DEFAULT_TIMEOUT_MS / 1000) + " detik).");
      }
      throw err;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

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
