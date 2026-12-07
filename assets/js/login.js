(function () {
  let isSubmitting = false;

  async function initLoginPage() {
    if (!window.PortalAuth || !window.PortalApi) return;

    const form = document.getElementById("loginForm");
    const usernameInput = document.getElementById("username");
    const btn = document.getElementById("btnLogin");
    const errBox = document.getElementById("errorBox");
    const errText = document.getElementById("errorText");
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

    // Cek hanya jika sudah ada token di sessionStorage (hindari request checkSession yang tidak perlu)
    if (window.PortalAuth.getToken() && window.PortalAuth.getUser()) {
      const existingUser = await window.PortalAuth.requireAuth(false);
      if (existingUser) {
        window.location.replace("dashboard.html");
        return;
      }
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

      const username = usernameInput ? usernameInput.value.trim() : "";
      const password = pwInput ? pwInput.value : "";

      if (!username || !password) {
        showError("Username dan password wajib diisi.");
        return;
      }

      isSubmitting = true;
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Memeriksa kredensial...";
      }

      try {
        const res = await window.PortalApi.login(username, password);
        if (!res || res.ok === false || !res.token) {
          throw new Error((res && res.message) || "Username atau password salah.");
        }

        window.PortalAuth.saveSession(res.token, res.user || {});
        window.location.replace("dashboard.html");
      } catch (err) {
        showError((err && err.message) || "Gagal login.");
        isSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Masuk";
        }
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLoginPage);
  } else {
    initLoginPage();
  }
})();
