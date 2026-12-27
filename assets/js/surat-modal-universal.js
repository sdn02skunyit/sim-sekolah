(function () {
  let activeContext = "AGENDA";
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

  function buildSenderInitials(sender) {
    const cleaned = String(sender || "")
      .replace(/[^A-Za-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .filter(function (w) {
        return !["dan", "di", "ke", "dari", "kab", "kabupaten", "kota", "prov", "provinsi", "sd", "sdn", "smp", "sma"].includes(w.toLowerCase());
      });
    if (!cleaned.length) return "INST";
    if (cleaned.length === 1) return cleaned[0].slice(0, 4).toUpperCase();
    return cleaned.slice(0, 4).map(function (w) { return w[0].toUpperCase(); }).join("");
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
    return window.PortalAuth && typeof window.PortalAuth.getToken === "function"
      ? window.PortalAuth.getToken() || ""
      : "";
  }

  function getUser() {
    return window.PortalAuth && typeof window.PortalAuth.getUser === "function"
      ? window.PortalAuth.getUser() || {}
      : {};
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
    const kode = buildSenderInitials(pengirim);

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

    if (activeContext === "PERSURATAN") {
      const btnPersuratan = document.getElementById("btnBukaModalSurat");
      if (btnPersuratan) {
        btnPersuratan.click();
        return;
      }
    }

    const template = jenis === "Surat Keputusan" || jenis === "Surat Tugas" ? "TENGAH" : "STANDAR";
    window.location.href =
      "persuratan.html?create=" + encodeURIComponent(jenis.toUpperCase().replace(/\s+/g, "_")) +
      "&template=" + encodeURIComponent(template) +
      "&src=" + encodeURIComponent(activeContext);
  }

  function openSuratMasukModal() {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const form = document.getElementById("formSuratMasuk");
    if (form) form.reset();

    currentMasukFileBase64 = "";
    currentMasukFileName = "";
    currentMasukMimeType = "";

    const yrEl = document.getElementById("masukTahun");
    const tglTerimaEl = document.getElementById("masukTanggalTerima");
    const tglSuratEl = document.getElementById("masukTanggalSurat");
    const statusEl = document.getElementById("masukStatus");
    const sifatEl = document.getElementById("masukSifat");

    if (yrEl) yrEl.value = String(now.getFullYear());
    if (tglTerimaEl) tglTerimaEl.value = todayIso;
    if (tglSuratEl) tglSuratEl.value = todayIso;
    if (statusEl) statusEl.value = "Belum Disposisi";
    if (sifatEl) sifatEl.value = "Biasa";

    computeMasukRenamePreview();
    openModalById("suratMasukModal");
  }

  function openDisposisiModal(row, kodeArsip) {
    const data = row || {};
    const setVal = function (id, val) {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };

    setVal("dispIdEntry", String(data.ID_Entry || data.idEntry || ""));
    setVal("dispKodeArsip", kodeArsip || String(data.Kode_Arsip || ""));
    setVal("dispTanggalTerima", String(data.Tanggal_Terima || data.tanggalTerima || "-"));
    setVal("dispNoSurat", String(data.No_Surat_Resmi || data.noSuratResmi || data.Nomor_Surat || "-"));
    setVal("dispTanggalSurat", String(data.Tanggal_Surat || data.tanggalSurat || "-"));
    setVal("dispPengirim", String(data.Pengirim || data.pengirim || data.Asal_Surat || data.Tujuan_Atau_Asal || "-"));
    setVal("dispPerihal", String(data.Perihal || data.perihal || "-"));
    setVal("dispDiteruskan", String(data.Diteruskan_Kepada || data.diteruskanKepada || ""));
    setVal("dispSifat", String(data.Sifat_Surat || data.sifatSurat || "Biasa"));
    setVal("dispInstruksi", String(data.Catatan_Disposisi || data.catatanDisposisi || ""));

    openModalById("disposisiModal");
  }

  function openStatusPicker(row, tab, kodeArsip, onApplyStatus) {
    const item = row || {};
    const currentStatus = String(
      item.Status || item.status || item.Status_Surat || (tab === "SURAT_MASUK" ? "Belum Disposisi" : "Draft")
    );
    const isMasuk = tab === "SURAT_MASUK";
    const options = isMasuk
      ? ["Belum Disposisi", "Selesai Disposisi", "Arsip"]
      : ["Draft", "Final", "Terkirim", "Arsip"];

    const subEl = document.getElementById("statusPickerSub");
    if (subEl) {
      subEl.textContent = (item.No_Surat_Resmi || item.Nomor_Surat || "-") + " • Saat ini: " + currentStatus;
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
          openDisposisiModal(item, kodeArsip);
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
        const callApi = getApiCaller();
        const token = getToken();

        applyBtn.disabled = true;
        try {
          if (callApi && token) {
            const payload = {
              tab: tab,
              ID_Entry: String(item.ID_Entry || item.idEntry || "").trim(),
              Kode_Arsip: String(kodeArsip || item.Kode_Arsip || item.kodeArsip || "").trim(),
              Nomor_Surat: String(item.Nomor_Surat || item.nomorSurat || item.No_Surat_Resmi || item.noSuratResmi || "").trim(),
              ID_Surat: String(item.ID_Surat || item.idSurat || "").trim(),
              No_Surat_Resmi: String(item.No_Surat_Resmi || item.noSuratResmi || item.Nomor_Surat || "").trim(),
              Status: nextStatus
            };
            const res = await callApi("updateStatusSurat", token, payload);
            if (res && res.ok === false) {
              throw new Error(res.message || "Gagal memperbarui status surat di server.");
            }
          }

          if (typeof onApplyStatus === "function") {
            await onApplyStatus(nextStatus);
          }
          closeAll();
        } catch (err) {
          if (typeof onAfterMutation === "function") {
            onAfterMutation(err?.message || "Gagal memperbarui status surat.", true);
          }
        } finally {
          applyBtn.disabled = false;
        }
      };
    }

    openModalById("statusPickerModal");
  }

  function handleStatusOrActionClick(row, tab, kodeArsip, onApplyStatus) {
    const st = String(row.Status || row.status || row.Status_Surat || "").trim().toLowerCase();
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
        const payload = {
          Tahun: Number(document.getElementById("masukTahun")?.value || new Date().getFullYear()),
          Tanggal_Terima: String(document.getElementById("masukTanggalTerima")?.value || "").trim(),
          Tanggal_Surat: String(document.getElementById("masukTanggalSurat")?.value || "").trim(),
          Nomor_Surat: String(document.getElementById("masukNomorSurat")?.value || "").trim(),
          Pengirim: String(document.getElementById("masukPengirim")?.value || "").trim(),
          Perihal: String(document.getElementById("masukPerihal")?.value || "").trim(),
          Sifat_Surat: String(document.getElementById("masukSifat")?.value || "Biasa").trim(),
          Status: String(document.getElementById("masukStatus")?.value || "Belum Disposisi").trim(),
          File_Base64: currentMasukFileBase64,
          File_Name: currentMasukFileName,
          File_Mime_Type: currentMasukMimeType,
          Dibuat_Oleh: actor,
          Diubah_Oleh: actor
        };

        if (!payload.Nomor_Surat || !payload.Pengirim || !payload.Perihal) {
          throw new Error("Nomor surat, pengirim, dan perihal wajib diisi.");
        }

        const res = await callApi("saveSuratMasuk", token, { data: payload });
        if (res && res.ok === false) {
          throw new Error(res.message || "Gagal menyimpan surat masuk.");
        }
        closeAll();
        if (typeof onAfterMutation === "function") {
          onAfterMutation(res?.message || "Surat masuk berhasil disimpan.");
        }
      } catch (err) {
        if (typeof onAfterMutation === "function") {
          onAfterMutation(err?.message || "Gagal menyimpan surat masuk.", true);
        }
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
          ID_Entry: String(document.getElementById("dispIdEntry")?.value || "").trim(),
          Kode_Arsip: String(document.getElementById("dispKodeArsip")?.value || "").trim(),
          Nomor_Surat: String(document.getElementById("dispNoSurat")?.value || "").trim(),
          Diteruskan_Kepada: String(document.getElementById("dispDiteruskan")?.value || "").trim(),
          Sifat_Surat: String(document.getElementById("dispSifat")?.value || "Biasa").trim(),
          Catatan_Disposisi: String(document.getElementById("dispInstruksi")?.value || "").trim(),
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
        if (typeof onAfterMutation === "function") {
          onAfterMutation(err?.message || "Gagal menyimpan disposisi.", true);
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("btnCetakDisposisi")?.addEventListener("click", function () {
      const win = window.open("", "_blank", "width=820,height=920");
      if (!win) {
        if (typeof onAfterMutation === "function") {
          onAfterMutation("Pop-up diblokir browser. Izinkan pop-up untuk mencetak lembar disposisi.", true);
        }
        return;
      }

      const esc = function (s) {
        return String(s || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      };
      const val = function (id) { return esc(document.getElementById(id)?.value || "-"); };

      win.document.write(
        "<!DOCTYPE html><html lang='id'><head><meta charset='UTF-8'><title>Lembar Disposisi</title>" +
        "<style>body{font-family:Arial,sans-serif;margin:28px;color:#0f172a}.hdr{border-bottom:3px solid #172554;padding-bottom:10px;margin-bottom:16px}" +
        ".inst{font-weight:800;font-size:15px;color:#172554}.title{font-size:18px;font-weight:800;margin-top:4px}" +
        "table{width:100%;border-collapse:collapse;font-size:13px}td,th{border:1px solid #334155;padding:9px 11px;vertical-align:top;text-align:left}" +
        "th{width:28%;background:#f1f5f9}.box{min-height:110px;white-space:pre-wrap}@media print{button{display:none}}</style></head><body>" +
        "<div class='hdr'><div class='inst'>SD NEGERI 02 SUNGAI KUNYIT</div><div class='title'>LEMBAR DISPOSISI SURAT MASUK</div></div>" +
        "<table><tr><th>Kode Arsip</th><td>" + val("dispKodeArsip") + "</td></tr>" +
        "<tr><th>Tanggal Terima / Sifat</th><td>" + val("dispTanggalTerima") + " &mdash; <strong>" + val("dispSifat") + "</strong></td></tr>" +
        "<tr><th>Nomor &amp; Tanggal Surat</th><td>" + val("dispNoSurat") + " (" + val("dispTanggalSurat") + ")</td></tr>" +
        "<tr><th>Pengirim</th><td>" + val("dispPengirim") + "</td></tr>" +
        "<tr><th>Perihal</th><td>" + val("dispPerihal") + "</td></tr>" +
        "<tr><th>Diteruskan Kepada</th><td>" + val("dispDiteruskan") + "</td></tr>" +
        "<tr><th>Isi Disposisi / Catatan</th><td><div class='box'>" + val("dispInstruksi") + "</div></td></tr></table>" +
        "<p style='margin-top:18px'><button onclick='window.print()'>Cetak Sekarang</button></p></body></html>"
      );
      win.document.close();
      win.focus();
      setTimeout(function () { win.print(); }, 250);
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
