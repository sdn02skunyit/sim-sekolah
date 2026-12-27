(function () {
  let activeContext = "AGENDA";
  let currentMasukRow = null;
  let currentMasukKodeArsip = "";
  let currentMasukFileBase64 = "";
  let currentMasukFileName = "";
  let currentMasukMimeType = "";
  let onAfterMutation = null;

  function sanitizeSegment(text) {
    return String(text || "")
      .trim()
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function buildSenderCode(sender) {
    const stop = [
      "dan", "di", "ke", "dari", "kab", "kabupaten", "kota",
      "prov", "provinsi", "sd", "sdn", "smp", "sma"
    ];
    const words = String(sender || "")
      .replace(/[^A-Za-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .filter(function (w) { return stop.indexOf(w.toLowerCase()) === -1; });
    if (!words.length) return "INST";
    if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
    return words.slice(0, 4).map(function (w) { return w[0].toUpperCase(); }).join("");
  }

  function getApiCaller() {
    if (window.PortalApi && typeof window.PortalApi.callModule === "function") {
      return window.PortalApi.callModule.bind(window.PortalApi);
    }
    if (window.PortalApi && typeof window.PortalApi.post === "function") {
      return function (action, token, payload) {
        return window.PortalApi.post({ action: action, token: token, payload: payload });
      };
    }
    return null;
  }

  function getToken() {
    return window.PortalAuth?.getToken?.() || localStorage.getItem("portal_token") || "";
  }

  function getUser() {
    return window.PortalAuth?.getUser?.() || {};
  }

  function closeAll() {
    ["suratMasukModal", "disposisiModal", "statusPickerModal"].forEach(function (id) {
      document.getElementById(id)?.classList.add("hidden");
    });
  }

  function openModalById(id) {
    closeAll();
    document.getElementById(id)?.classList.remove("hidden");
  }

  function computeMasukRenamePreview() {
    const tahun = String(document.getElementById("masukTahun")?.value || new Date().getFullYear()).trim();
    const tgl = String(document.getElementById("masukTanggalTerima")?.value || new Date().toISOString().slice(0, 10)).trim();
    const pengirim = document.getElementById("masukPengirim")?.value || "";
    const perihal = sanitizeSegment(document.getElementById("masukPerihal")?.value || "Surat-Masuk");
    const kode = buildSenderCode(pengirim);

    const extMatch = currentMasukFileName.match(/(\.[A-Za-z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : ".pdf";

    const previewEl = document.getElementById("masukRenamedPreview");
    if (previewEl) {
      previewEl.textContent = kode + "-" + tahun + "-AUTO_" + perihal + "_" + tgl + ext;
    }

    const kodeEl = document.getElementById("masukKodeArsipPreview");
    if (kodeEl) {
      kodeEl.value = kode + "-" + tahun + "-AUTO";
    }
  }

  function openSuratKeluarModal(opts) {
    const cfg = opts || {};
    activeContext = cfg.context || "AGENDA";
    const jenis = cfg.jenisSurat || "Surat Keluar";

    // Jika halaman Persuratan punya modal native-nya sendiri, delegasikan ke sana
    if (activeContext === "PERSURATAN") {
      const btnPersuratan = document.getElementById("btnBukaModalSurat");
      if (btnPersuratan) {
        btnPersuratan.click();
        return;
      }
    }

    // Fallback aman ke halaman Persuratan dengan query konteks jika modal universal belum dipasang
    const targetUrl = "persuratan.html?jenis=" + encodeURIComponent(jenis) + "&src=" + encodeURIComponent(activeContext);
    window.location.href = targetUrl;
  }

  function openSuratMasukModal() {
    const today = new Date().toISOString().slice(0, 10);
    const form = document.getElementById("formSuratMasuk");
    if (form) form.reset();

    currentMasukFileBase64 = "";
    currentMasukFileName = "";
    currentMasukMimeType = "";

    const thnEl = document.getElementById("masukTahun");
    const tglTerimaEl = document.getElementById("masukTanggalTerima");
    const tglSuratEl = document.getElementById("masukTanggalSurat");
    const statusEl = document.getElementById("masukStatus");

    if (thnEl) thnEl.value = String(new Date().getFullYear());
    if (tglTerimaEl) tglTerimaEl.value = today;
    if (tglSuratEl) tglSuratEl.value = today;
    if (statusEl) statusEl.value = "Belum Disposisi";

    computeMasukRenamePreview();
    openModalById("suratMasukModal");
  }

  function openDisposisiModal(row, kodeArsip) {
    const data = row || {};
    currentMasukRow = data;
    currentMasukKodeArsip = kodeArsip || String(data.Kode_Arsip || "");

    const setVal = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };

    setVal("dispIdEntry", String(data.ID_Entry || data.idEntry || ""));
    setVal("dispKodeArsip", currentMasukKodeArsip);
    setVal("dispTanggalTerima", String(data.Tanggal_Terima || "-"));
    setVal("dispNoSurat", String(data.Nomor_Surat || data.No_Surat_Resmi || "-"));
    setVal("dispTanggalSurat", String(data.Tanggal_Surat || "-"));
    setVal("dispPengirim", String(data.Pengirim || data.Tujuan_Atau_Asal || "-"));
    setVal("dispPerihal", String(data.Perihal || "-"));
    setVal("dispDiteruskan", String(data.Diteruskan_Kepada || ""));
    setVal("dispSifat", String(data.Sifat_Surat || "Biasa"));
    setVal("dispInstruksi", String(data.Catatan_Disposisi || ""));

    openModalById("disposisiModal");
  }

  function openStatusPicker(row, tab, kodeArsip, onApplyStatus) {
    const currentStatus = String(row.Status || row.Status_Surat || (tab === "SURAT_MASUK" ? "Belum Disposisi" : "Draft"));
    const isMasuk = tab === "SURAT_MASUK";
    const options = isMasuk
      ? ["Belum Disposisi", "Selesai Disposisi", "Arsip"]
      : ["Draft", "Final", "Terkirim", "Arsip"];

    const subEl = document.getElementById("statusPickerSub");
    if (subEl) {
      subEl.textContent = (row.No_Surat_Resmi || row.Nomor_Surat || "-") + " • Saat ini: " + currentStatus;
    }

    const sel = document.getElementById("statusPickerSelect");
    if (sel) {
      sel.innerHTML = options.map(function (opt) {
        const selected = opt.toLowerCase() === currentStatus.toLowerCase() ? " selected" : "";
        return "<option value=\"" + opt + "\"" + selected + ">" + opt + "</option>";
      }).join("");
    }

    const reopenBtn = document.getElementById("btnReopenDisposisi");
    if (reopenBtn) {
      if (isMasuk) {
        reopenBtn.classList.remove("hidden");
        reopenBtn.onclick = function () {
          openDisposisiModal(row, kodeArsip);
        };
      } else {
        reopenBtn.classList.add("hidden");
        reopenBtn.onclick = null;
      }
    }

    const applyBtn = document.getElementById("btnApplyStatusPicker");
    if (applyBtn) {
      applyBtn.onclick = async function () {
        const nextStatus = sel ? sel.value : currentStatus;
        if (typeof onApplyStatus === "function") {
          await onApplyStatus(nextStatus);
        }
        closeAll();
      };
    }

    openModalById("statusPickerModal");
  }

  function handleStatusOrActionClick(row, tab, kodeArsip, onApplyStatus) {
    const st = String(row.Status || row.Status_Surat || "").trim().toLowerCase();
    if (tab === "SURAT_MASUK") {
      const sudahDisposisi = st.includes("selesai") || (st.includes("disposisi") && !st.includes("belum"));
      if (!sudahDisposisi) {
        openDisposisiModal(row, kodeArsip);
      } else {
        openStatusPicker(row, tab, kodeArsip, onApplyStatus);
      }
      return;
    }
    openStatusPicker(row, tab, kodeArsip, onApplyStatus);
  }

  function bindEvents() {
    // Tutup modal via tombol X, Batal, atau klik backdrop
    [
      ["suratMasukModal", "btnCloseSuratMasukModal", "btnBatalSuratMasuk"],
      ["disposisiModal", "btnCloseDisposisiModal", "btnBatalDisposisi"],
      ["statusPickerModal", "btnCloseStatusPicker", "btnBatalStatusPicker"]
    ].forEach(function (group) {
      const modal = document.getElementById(group[0]);
      if (!modal) return;
      modal.addEventListener("click", function (e) {
        if (e.target === modal) closeAll();
      });
      [group[1], group[2]].forEach(function (btnId) {
        document.getElementById(btnId)?.addEventListener("click", closeAll);
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeAll();
    });

    ["masukTahun", "masukTanggalTerima", "masukPengirim", "masukPerihal"].forEach(function (id) {
      document.getElementById(id)?.addEventListener("input", computeMasukRenamePreview);
    });

    document.getElementById("masukFileInput")?.addEventListener("change", function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) {
        currentMasukFileBase64 = "";
        currentMasukFileName = "";
        currentMasukMimeType = "";
        computeMasukRenamePreview();
        return;
      }
      currentMasukFileName = file.name;
      currentMasukMimeType = file.type || "application/octet-stream";
      const reader = new FileReader();
      reader.onload = function () {
        const res = String(reader.result || "");
        currentMasukFileBase64 = res.indexOf(",") !== -1 ? res.split(",")[1] : res;
        computeMasukRenamePreview();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById("formSuratMasuk")?.addEventListener("submit", async function (e) {
      e.preventDefault();
      const callApi = getApiCaller();
      const token = getToken();
      if (!callApi || !token) return;

      const user = getUser();
      const actor = user.namaLengkap || user.nama || user.username || "PTK";
      const submitBtn = document.getElementById("btnSimpanSuratMasuk");
      if (submitBtn) submitBtn.disabled = true;

      try {
        const data = {
          Tahun: Number(document.getElementById("masukTahun")?.value || new Date().getFullYear()),
          Tanggal_Terima: document.getElementById("masukTanggalTerima")?.value || "",
          Tanggal_Surat: document.getElementById("masukTanggalSurat")?.value || "",
          Nomor_Surat: (document.getElementById("masukNomorSurat")?.value || "").trim(),
          Pengirim: (document.getElementById("masukPengirim")?.value || "").trim(),
          Perihal: (document.getElementById("masukPerihal")?.value || "").trim(),
          Sifat_Surat: document.getElementById("masukSifat")?.value || "Biasa",
          Status: document.getElementById("masukStatus")?.value || "Belum Disposisi",
          File_Base64: currentMasukFileBase64,
          File_Name: currentMasukFileName,
          File_Mime_Type: currentMasukMimeType,
          Dibuat_Oleh: actor,
          Diubah_Oleh: actor
        };

        const res = await callApi("saveSuratMasuk", token, { data: data });
        if (res && res.ok === false) {
          throw new Error(res.message || "Gagal menyimpan surat masuk.");
        }
        closeAll();
        if (typeof onAfterMutation === "function") {
          onAfterMutation(res?.message || "Surat masuk berhasil disimpan.");
        }
      } catch (err) {
        alert(err.message || "Terjadi kesalahan saat menyimpan surat masuk.");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("formDisposisi")?.addEventListener("submit", async function (e) {
      e.preventDefault();
      const callApi = getApiCaller();
      const token = getToken();
      if (!callApi || !token) return;

      const submitBtn = document.getElementById("btnSimpanDisposisi");
      if (submitBtn) submitBtn.disabled = true;

      try {
        const payload = {
          ID_Entry: document.getElementById("dispIdEntry")?.value || "",
          Kode_Arsip: document.getElementById("dispKodeArsip")?.value || "",
          Diteruskan_Kepada: (document.getElementById("dispDiteruskan")?.value || "").trim(),
          Sifat_Surat: document.getElementById("dispSifat")?.value || "Biasa",
          Catatan_Disposisi: (document.getElementById("dispInstruksi")?.value || "").trim(),
          Status: "Selesai Disposisi"
        };

        const res = await callApi("saveDisposisiSuratMasuk", token, payload);
        if (res && res.ok === false) {
          throw new Error(res.message || "Gagal menyimpan disposisi.");
        }
        closeAll();
        if (typeof onAfterMutation === "function") {
          onAfterMutation(res?.message || "Disposisi berhasil disimpan.");
        }
      } catch (err) {
        alert(err.message || "Terjadi kesalahan saat menyimpan disposisi.");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("btnCetakDisposisi")?.addEventListener("click", function () {
      const win = window.open("", "_blank", "width=820,height=900");
      if (!win) return;
      const esc = function (s) {
        return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      };
      const val = function (id) { return esc(document.getElementById(id)?.value || "-"); };

      win.document.write(
        "<!DOCTYPE html><html><head><title>Lembar Disposisi</title><style>" +
        "body{font-family:Arial,sans-serif;margin:24px;color:#0f172a}" +
        "h3{margin:0 0 12px;border-bottom:2px solid #172554;padding-bottom:6px}" +
        "table{width:100%;border-collapse:collapse}th,td{border:1px solid #334155;padding:8px;text-align:left;vertical-align:top}" +
        "th{width:28%;background:#f1f5f9}</style></head><body>" +
        "<h3>LEMBAR DISPOSISI SURAT MASUK</h3><table>" +
        "<tr><th>Kode Arsip</th><td>" + val("dispKodeArsip") + "</td></tr>" +
        "<tr><th>Tanggal Terima</th><td>" + val("dispTanggalTerima") + "</td></tr>" +
        "<tr><th>Nomor Surat</th><td>" + val("dispNoSurat") + "</td></tr>" +
        "<tr><th>Tanggal Surat</th><td>" + val("dispTanggalSurat") + "</td></tr>" +
        "<tr><th>Pengirim</th><td>" + val("dispPengirim") + "</td></tr>" +
        "<tr><th>Perihal</th><td>" + val("dispPerihal") + "</td></tr>" +
        "<tr><th>Diteruskan Kepada</th><td>" + val("dispDiteruskan") + "</td></tr>" +
        "<tr><th>Sifat Surat</th><td>" + val("dispSifat") + "</td></tr>" +
        "<tr><th>Catatan Disposisi</th><td>" + val("dispInstruksi") + "</td></tr>" +
        "</table></body></html>"
      );
      win.document.close();
      win.focus();
      setTimeout(function () { win.print(); }, 200);
    });
  }

  bindEvents();

  window.SuratModalUniversal = {
    setAfterMutationCallback: function (cb) { onAfterMutation = cb; },
    openSuratKeluarModal: openSuratKeluarModal,
    openSuratMasukModal: openSuratMasukModal,
    openDisposisiModal: openDisposisiModal,
    openStatusPicker: openStatusPicker,
    handleStatusOrActionClick: handleStatusOrActionClick,
    closeAll: closeAll
  };
})();
