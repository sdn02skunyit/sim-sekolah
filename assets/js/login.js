(function () {
  let isSubmitting = false;

  function setLoginStatus(msgEl, text, opts) {
    if (!msgEl) return;
    const options = opts || {};
    msgEl.textContent = "";
    msgEl.style.color = options.color || "#1e3a8a";

    if (!text) return;

    if (options.spinner) {
      const spin = document.createElement("span");
      spin.className = "mini-spinner";
      spin.setAttribute("aria-hidden", "true");
      msgEl.appendChild(spin);
    }

    const span = document.createElement("span");
    span.textContent = text;
    msgEl.appendChild(span);
  }

  function setButtonLoading(buttonEl, isLoading, labelText) {
    if (!buttonEl) return;
    buttonEl.disabled = Boolean(isLoading);
    buttonEl.textContent = "";

    if (isLoading) {
      const spin = document.createElement("span");
      spin.className = "mini-spinner";
      spin.setAttribute("aria-hidden", "true");
      buttonEl.appendChild(spin);
    }

    const label = document.createElement("span");
    label.textContent = labelText;
    buttonEl.appendChild(label);
  }

  async function initLoginPage() {
    if (!window.PortalAuth || !window.PortalApi) return;

    const form = document.getElementById("loginForm");
    const usernameInput = document.getElementById("username");
    const btn = document.getElementById("btnLogin");
    const errBox = document.getElementById("errorBox");
    const errText = document.getElementById("errorText");
    const loginMsg = document.getElementById("loginMsg");
    const pwInput = document.getElementById("password");
    const togglePwBtn = document.getElementById("togglePassword");
    const iconEyeOpen = document.getElementById("iconEyeOpen");
    const iconEyeClosed = document.getElementById("iconEyeClosed");

    function showError(msg) {
      if (errText) errText.textContent = msg || "Gagal login.";
      if (errBox) errBox.classList.remove("hidden");
    }

    function hideError() {
      if (errText) errText.textContent = "";
      if (errBox) errBox.classList.add("hidden");
    }

    if (usernameInput) {
      usernameInput.addEventListener("input", hideError);
    }

    if (pwInput) {
      pwInput.addEventListener("input", hideError);
    }

    if (window.PortalAuth.getToken() && window.PortalAuth.getUser()) {
      setLoginStatus(loginMsg, "Memeriksa sesi aktif...", { spinner: true, color: "#1e3a8a" });
      const existingUser = await window.PortalAuth.requireAuth(false);
      if (existingUser) {
        window.location.replace("dashboard.html");
        return;
      }
      setLoginStatus(loginMsg, "");
    }

    if (togglePwBtn && pwInput) {
      togglePwBtn.addEventListener("click", function () {
        const isHidden = pwInput.type === "password";
        pwInput.type = isHidden ? "text" : "password";
        togglePwBtn.setAttribute("aria-pressed", String(isHidden));

        const nextLabel = isHidden ? "Sembunyikan password" : "Tampilkan password";
        togglePwBtn.setAttribute("aria-label", nextLabel);
        togglePwBtn.setAttribute("title", nextLabel);

        if (iconEyeOpen) iconEyeOpen.classList.toggle("hidden", isHidden);
        if (iconEyeClosed) iconEyeClosed.classList.toggle("hidden", !isHidden);
      });
    }

    if (!form) return;

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (isSubmitting) return;

      hideError();
      setLoginStatus(loginMsg, "");

      const username = usernameInput ? usernameInput.value.trim() : "";
      const password = pwInput ? pwInput.value : "";

      if (!username || !password) {
        showError("Username dan password wajib diisi.");
        return;
      }

      isSubmitting = true;
      setButtonLoading(btn, true, "Sedang masuk...");

      try {
        const res = await window.PortalApi.login(username, password);
        if (!res || res.ok === false || !res.token) {
          throw new Error((res && res.message) || "Username atau password salah.");
        }

        window.PortalAuth.saveSession(res.token, res.user || {});
        window.location.replace("dashboard.html");
      } catch (err) {
        setLoginStatus(loginMsg, "");
        showError((err && err.message) || "Gagal login.");
        isSubmitting = false;
        setButtonLoading(btn, false, "Masuk");
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLoginPage);
  } else {
    initLoginPage();
  }
})();
