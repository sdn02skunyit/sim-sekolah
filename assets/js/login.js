(function () {
  async function initLoginPage() {
    if (!window.PortalAuth || !window.PortalApi) return;

    const existingUser = await window.PortalAuth.requireAuth(false);
    if (existingUser) {
      window.location.replace("dashboard.html");
      return;
    }

    const form = document.getElementById("loginForm");
    const usernameInput = document.getElementById("username");
    const btn = document.getElementById("btnLogin");
    const errBox = document.getElementById("errorBox");
    const errText = document.getElementById("errorText");
    const pwInput = document.getElementById("password");
    const togglePwBtn = document.getElementById("togglePassword");
    const iconEyeOpen = document.getElementById("iconEyeOpen");
    const iconEyeClosed = document.getElementById("iconEyeClosed");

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
      if (errBox) errBox.classList.add("hidden");
      if (errText) errText.textContent = "";

      const username = usernameInput ? usernameInput.value.trim() : "";
      const password = pwInput ? pwInput.value : "";

      if (btn) {
        btn.disabled = true;
        btn.textContent = "Memeriksa kredensial...";
      }

      try {
        const res = await window.PortalApi.login(username, password);
        window.PortalAuth.saveSession(res.token, res.user);
        window.location.replace("dashboard.html");
      } catch (err) {
        if (errText) errText.textContent = (err && err.message) || "Gagal login.";
        if (errBox) errBox.classList.remove("hidden");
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
