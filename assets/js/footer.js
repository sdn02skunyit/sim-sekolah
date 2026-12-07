(function () {
  async function loadPortalFooter() {
    const target = document.getElementById("portalFooter");
    if (!target) return;

    try {
      const response = await fetch("footer.html", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Gagal memuat footer.html (${response.status})`);
      }
      target.innerHTML = await response.text();
    } catch (err) {
      console.error(err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loadPortalFooter);
  } else {
    loadPortalFooter();
  }
})();
