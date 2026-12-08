window.PORTAL_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfycbwJMQ5l0h1bbari_4Q8NH0KuT-GazfVQOo8Uj1iHBIbxe9tx29oNb_G6OUQUu_pWgGg/exec",
  TOKEN_STORAGE_KEY: "sdn02_kepeg_token",
  USER_STORAGE_KEY: "sdn02_kepeg_user",
  FAVICON_URL: "assets/img/favicon.png"
};

(function () {
  const faviconUrl = window.PORTAL_CONFIG && window.PORTAL_CONFIG.FAVICON_URL;
  if (!faviconUrl || typeof document === "undefined") return;

  function ensureFavicon() {
    const head = document.head || document.getElementsByTagName("head")[0];
    if (!head) return;

    let link = head.querySelector('link[rel~="icon"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      head.appendChild(link);
    }

    link.type = "image/png";
    link.href = faviconUrl;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureFavicon, { once: true });
  } else {
    ensureFavicon();
  }
})();
