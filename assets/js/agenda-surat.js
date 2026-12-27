(function () {
  const PAGE_SIZE_OPTIONS = [20, 30, 50, 70, 100, 150, 500, "ALL"];
  const TABS = ["SURAT_KELUAR", "SURAT_TUGAS", "SURAT_KEPUTUSAN", "SURAT_MASUK"];

  let allRows = [];
  let activeTab = "SURAT_KELUAR";
  let currentFilteredRows = [];
  let currentPage = 1;
  let pageSize = 20;
  let isLoading = false;
  let feedbackTimer = null;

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

  function getInitials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderUserHeader(user) {
    const u = user || {};
    const displayName = u.namaLengkap || u.nama || u.username || "Staf Sekolah";
    const nameEl = document.getElementById("agendaUserName");
    const metaEl = document.getElementById("agendaUserMeta");
    const avatarEl = document.getElementById("agendaUserAvatar");
    if (nameEl) nameEl.textContent = displayName;
    if (metaEl) metaEl.textContent = u.jabatan || u.role || "PTK";

    if (avatarEl) {
      const avatarUrl = String(
        u.avatarUrl || u.avatar_url || u.fotoUrl || u.foto_url || u.photoUrl || u.photo_url || ""
      ).trim();
      avatarEl.textContent = "";
      if (avatarUrl) {
        const img = document.createElement("img");
        img.src = avatarUrl;
        img.alt = displayName;
        img.addEventListener("error", function () {
          avatarEl.textContent = "";
          const fb = document.createElement("span");
          fb.className = "surat-header-avatar-fallback";
          fb.textContent = getInitials(displayName);
          avatarEl.appendChild(fb);
        }, { once: true });
        avatarEl.appendChild(img);
      } else {
        const fb = document.createElement("span");
        fb.className = "surat-header-avatar-fallback";
        fb.textContent = getInitials(displayName);
        avatarEl.appendChild(fb);
      }
    }
  }

  function setSync(text, spinner) {
    const txt = document.getElementById("agendaSyncText");
    const sp = document.getElementById("agendaSpinner");
    if (txt) txt.textContent = text;
    if (sp) sp.classList.toggle("hidden", spinner === false);
  }

  function setRefreshLoading(loading) {
    isLoading = Boolean(loading);
    const btn = document.getElementById("btnRefreshAgenda");
    if (!btn) return;
    btn.disabled = isLoading;
    btn.classList.toggle("is-loading", isLoading);
    btn.setAttribute("aria-busy", isLoading ? "true" : "false");
  }

  function setFeedback(message, durationMs) {
    const el = document.getElementById("agendaFeedback");
    if (!el) return;
    if (feedbackTimer) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    el.textContent = message || "";
    if (message && durationMs > 0) {
      feedbackTimer = setTimeout(function () {
        el.textContent = "";
      }, durationMs);
    }
  }

  function detectCategory(row) {
    const raw = String(
      row.Jenis_Surat || row.jenisSurat || row.Kategori_Surat || row.Arah_Surat || row.arahSurat || ""
    ).trim().toLowerCase();
    if (raw.includes("masuk")) return "SURAT_MASUK";
    if (raw.includes("tugas") || raw === "st") return "SURAT_TUGAS";
    if (raw.includes("keputusan") || raw === "sk") return "SURAT_KEPUTUSAN";
    return "SURAT_KELUAR";
  }

  function buildSenderInitials(sender) {
    const cleaned = String(sender || "")
      .replace(/[^A-Za-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .filter(function (w) {
        return !["dan", "di", "ke", "dari", "kab", "kabupaten", "kota", "prov", "provinsi"].includes(w.toLowerCase());
      });
    if (!cleaned.length) return "INST";
    if (cleaned.length === 1) return cleaned[0].slice(0, 4).toUpperCase();
    return cleaned.slice(0, 4).map(function (w) { return w[0].toUpperCase(); }).join("");
  }

  function buildKodeArsip(row, fallbackIndex) {
    const existing = String(row.Kode_Arsip || row.kodeArsip || "").trim();
    if (existing) return existing;
    const sender = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || row.tujuan || "").trim();
    const idEntry = String(row.ID_Entry || row.idEntry || row.ID_Surat || row.idSurat || fallbackIndex).trim();
    return buildSenderInitials(sender) + "-" + idEntry;
  }

  function extractYear(text) {
    const m = String(text || "").match(/\b(20\d{2})\b/);
    return m ? m[1] : "";
  }

  function updateTabCounts() {
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim();
    const scoped = yr
      ? allRows.filter(function (r) {
          const tgl = String(r.Tanggal_Surat || r.tanggalSurat || r.Tanggal_Terima || r.tanggalTerima || "");
          const y = extractYear(tgl);
          return y ? y === yr : tgl.indexOf(yr) !== -1;
        })
      : allRows;

    const counts = { SURAT_KELUAR: 0, SURAT_TUGAS: 0, SURAT_KEPUTUSAN: 0, SURAT_MASUK: 0 };
    scoped.forEach(function (r) {
      const cat = detectCategory(r);
      counts[cat] = (counts[cat] || 0) + 1;
    });

    const setTxt = function (id, n) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(n);
    };
    setTxt("countTabKeluar", counts.SURAT_KELUAR);
    setTxt("countTabTugas", counts.SURAT_TUGAS);
    setTxt("countTabSk", counts.SURAT_KEPUTUSAN);
    setTxt("countTabMasuk", counts.SURAT_MASUK);
  }

  function getCreatedBy(row) {
    return String(row.Dibuat_Oleh || row.dibuatOleh || row.Created_By || row.createdBy || "-");
  }

  function getUpdatedBy(row) {
    return String(row.Diubah_Oleh || row.diubahOleh || row.Updated_By || row.updatedBy || "-");
  }

  function computeFilteredRows() {
    updateTabCounts();
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim();
    const q = String(document.getElementById("filterCariAgenda")?.value || "").trim().toLowerCase();

    return allRows
      .filter(function (row) {
        if (detectCategory(row) !== activeTab) return false;
        if (yr) {
          const tgl = String(row.Tanggal_Surat || row.tanggalSurat || rTanggalTerima(row) || "");
          const y = extractYear(tgl);
          if (y ? y !== yr : tgl.indexOf(yr) === -1) return false;
        }
        if (q) {
          const hay = JSON.stringify(row).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
  }

  function rTanggalTerima(row) {
    return String(row.Tanggal_Terima || row.tanggalTerima || "");
  }

  function renderHead() {
    const thead = document.getElementById("agendaSuratHead");
    if (!thead) return;
    thead.textContent = "";

    const makeTh = function (text, opts) {
      const th = document.createElement("th");
      th.textContent = text;
      if (opts && opts.rowSpan) th.rowSpan = opts.rowSpan;
      if (opts && opts.colSpan) th.colSpan = opts.colSpan;
      if (opts && opts.className) th.className = opts.className;
      return th;
    };

    if (activeTab === "SURAT_KELUAR") {
      const tr = document.createElement("tr");
      ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Tujuan", "Perihal", "Status", "Dibuat Oleh", "Diubah Oleh", "Dokumen"]
        .forEach(function (lbl, idx) {
          tr.appendChild(makeTh(lbl, { className: idx === 0 ? "agenda-col-no" : "" }));
        });
      thead.appendChild(tr);
      return;
    }

    if (activeTab === "SURAT_TUGAS") {
      const tr1 = document.createElement("tr");
      tr1.appendChild(makeTh("No.", { rowSpan: 2, className: "agenda-col-no" }));
      tr1.appendChild(makeTh("Nomor Surat", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Tanggal Surat", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Uraian Tugas", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Tanggal", { colSpan: 2 }));
      tr1.appendChild(makeTh("Yang Ditugaskan", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Lokasi Tugas", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Dibuat Oleh", { rowSpan: 2 }));
      tr1.appendChild(makeTh("Diubah Oleh", { rowSpan: 2 }));

      const tr2 = document.createElement("tr");
      tr2.appendChild(makeTh("Berangkat", { className: "agenda-col-sub" }));
      tr2.appendChild(makeTh("Kembali", { className: "agenda-col-sub" }));

      thead.appendChild(tr1);
      thead.appendChild(tr2);
      return;
    }

    if (activeTab === "SURAT_KEPUTUSAN") {
      const tr = document.createElement("tr");
      ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Perihal", "Dibuat Oleh", "Diubah Oleh"]
        .forEach(function (lbl, idx) {
          tr.appendChild(makeTh(lbl, { className: idx === 0 ? "agenda-col-no" : "" }));
        });
      thead.appendChild(tr);
      return;
    }

    const tr = document.createElement("tr");
    ["No.", "Tanggal Terima", "Tanggal Surat", "Nomor Surat", "Pengirim", "Perihal", "Diteruskan Kepada", "Kode Arsip", "Dibuat Oleh", "Diubah Oleh"]
      .forEach(function (lbl, idx) {
        tr.appendChild(makeTh(lbl, { className: idx === 0 ? "agenda-col-no" : "" }));
      });
    thead.appendChild(tr);
  }

  function openDisposisiModal(row, kodeArsip) {
    document.getElementById("dispKodeArsip").value = kodeArsip;
    document.getElementById("dispTanggalTerima").value = String(row.Tanggal_Terima || row.tanggalTerima || "-");
    document.getElementById("dispNoSurat").value = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
    document.getElementById("dispTanggalSurat").value = String(row.Tanggal_Surat || row.tanggalSurat || "-");
    document.getElementById("dispPengirim").value = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "-");
    document.getElementById("dispPerihal").value = String(row.Perihal || row.perihal || "-");
    document.getElementById("dispDiteruskan").value = String(row.Diteruskan_Kepada || row.diteruskanKepada || "");
    document.getElementById("dispSifat").value = String(row.Sifat_Surat || row.sifatSurat || "Biasa");
    document.getElementById("dispInstruksi").value = String(row.Catatan_Disposisi || row.catatanDisposisi || "");
    document.getElementById("disposisiModal").classList.remove("hidden");
  }

  function closeDisposisiModal() {
    document.getElementById("disposisiModal").classList.add("hidden");
  }

  function printDisposisiWindow(e) {
    e.preventDefault();
    const data = {
      kodeArsip: document.getElementById("dispKodeArsip").value,
      tglTerima: document.getElementById("dispTanggalTerima").value,
      noSurat: document.getElementById("dispNoSurat").value,
      tglSurat: document.getElementById("dispTanggalSurat").value,
      pengirim: document.getElementById("dispPengirim").value,
      perihal: document.getElementById("dispPerihal").value,
      diteruskan: document.getElementById("dispDiteruskan").value,
      sifat: document.getElementById("dispSifat").value,
      instruksi: document.getElementById("dispInstruksi").value
    };

    const win = window.open("", "_blank", "width=820,height=920");
    if (!win) {
      setFeedback("Pop-up diblokir browser. Izinkan pop-up untuk mencetak lembar disposisi.", 3500);
      return;
    }

    const esc = function (s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    };

    win.document.write(
      "<!DOCTYPE html><html lang='id'><head><meta charset='UTF-8'><title>Lembar Disposisi</title>" +
      "<style>body{font-family:Arial,sans-serif;margin:28px;color:#0f172a}.hdr{border-bottom:3px solid #172554;padding-bottom:10px;margin-bottom:16px}" +
      ".inst{font-weight:800;font-size:15px;color:#172554}.title{font-size:18px;font-weight:800;margin-top:4px}" +
      "table{width:100%;border-collapse:collapse;font-size:13px}td,th{border:1px solid #334155;padding:9px 11px;vertical-align:top;text-align:left}" +
      "th{width:28%;background:#f1f5f9}.box{min-height:110px;white-space:pre-wrap}@media print{button{display:none}}</style></head><body>" +
      "<div class='hdr'><div class='inst'>SD NEGERI 02 SUNGAI KUNYIT</div><div class='title'>LEMBAR DISPOSISI SURAT MASUK</div></div>" +
      "<table><tr><th>Kode Arsip</th><td>" + esc(data.kodeArsip) + "</td></tr>" +
      "<tr><th>Tanggal Terima / Sifat</th><td>" + esc(data.tglTerima) + " &mdash; <strong>" + esc(data.sifat) + "</strong></td></tr>" +
      "<tr><th>Nomor &amp; Tanggal Surat</th><td>" + esc(data.noSurat) + " (" + esc(data.tglSurat) + ")</td></tr>" +
      "<tr><th>Pengirim</th><td>" + esc(data.pengirim) + "</td></tr>" +
      "<tr><th>Perihal</th><td>" + esc(data.perihal) + "</td></tr>" +
      "<tr><th>Diteruskan Kepada</th><td>" + esc(data.diteruskan || "-") + "</td></tr>" +
      "<tr><th>Isi Disposisi / Catatan</th><td><div class='box'>" + esc(data.instruksi || "-") + "</div></td></tr></table>" +
      "<p style='margin-top:18px'><button onclick='window.print()'>Cetak Sekarang</button></p></body></html>"
    );
    win.document.close();
    win.focus();
    setTimeout(function () { win.print(); }, 250);
  }

  function renderPagination(totalRows) {
    const infoEl = document.getElementById("agendaPaginationInfo");
    const pageEl = document.getElementById("agendaPageIndicator");
    const prevBtn = document.getElementById("btnAgendaPrevPage");
    const nextBtn = document.getElementById("btnAgendaNextPage");

    const effectiveSize = pageSize === "ALL" ? Math.max(1, totalRows) : pageSize;
    const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    if (infoEl) {
      if (totalRows === 0) {
        infoEl.textContent = "0 data";
      } else {
        const startIdx = (currentPage - 1) * effectiveSize + 1;
        const endIdx = Math.min(totalRows, currentPage * effectiveSize);
        infoEl.textContent = "Menampilkan " + startIdx + "–" + endIdx + " dari " + totalRows + " data";
      }
    }
    if (pageEl) pageEl.textContent = "Hal. " + currentPage + " / " + totalPages;
    if (prevBtn) prevBtn.disabled = currentPage <= 1 || totalRows === 0 || pageSize === "ALL";
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages || totalRows === 0 || pageSize === "ALL";
  }

  function updatePrintMeta(count) {
    const titles = {
      SURAT_KELUAR: "BUKU AGENDA SURAT KELUAR",
      SURAT_TUGAS: "BUKU AGENDA SURAT TUGAS",
      SURAT_KEPUTUSAN: "BUKU AGENDA SURAT KEPUTUSAN",
      SURAT_MASUK: "BUKU AGENDA SURAT MASUK"
    };
    const yr = String(document.getElementById("filterTahunAgenda")?.value || "").trim() || "Semua Tahun";
    const tEl = document.getElementById("agendaPrintTitle");
    const mEl = document.getElementById("agendaPrintMeta");
    if (tEl) tEl.textContent = titles[activeTab] || "BUKU AGENDA SURAT";
    if (mEl) mEl.textContent = "Tahun: " + yr + " • Jumlah baris: " + count;
  }

  function renderTable(resetPage) {
    renderHead();
    const tbody = document.getElementById("agendaSuratBody");
    if (!tbody) return;

    currentFilteredRows = computeFilteredRows();
    const totalRows = currentFilteredRows.length;
    if (resetPage) currentPage = 1;

    const effectiveSize = pageSize === "ALL" ? Math.max(1, totalRows) : pageSize;
    const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * effectiveSize;
    const pageRows = currentFilteredRows.slice(startIdx, startIdx + effectiveSize);
    updatePrintMeta(totalRows);

    tbody.textContent = "";
    const colCount = activeTab === "SURAT_KEPUTUSAN" ? 7 : 10;

    if (!pageRows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = colCount;
      td.className = "surat-combo-empty";
      td.textContent = "Belum ada data agenda untuk kategori ini.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      renderPagination(0);
      return;
    }

    const addCell = function (tr, text, className) {
      const td = document.createElement("td");
      td.textContent = text;
      if (className) td.className = className;
      tr.appendChild(td);
      return td;
    };

    pageRows.forEach(function (row, idx) {
      const tr = document.createElement("tr");
      const noUrut = String(startIdx + idx + 1);
      const kodeKlas = String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "-");
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const dibuat = getCreatedBy(row);
      const diubah = getUpdatedBy(row);

      if (activeTab === "SURAT_KELUAR") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, kodeKlas);
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, String(row.Tujuan_Atau_Asal || row.Tujuan || row.tujuan || "-"));
        addCell(tr, perihal);
        const tdStatus = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = "surat-badge";
        badge.textContent = String(row.Status_Surat || row.statusSurat || "Draft");
        tdStatus.appendChild(badge);
        tr.appendChild(tdStatus);
        addCell(tr, dibuat, "agenda-col-audit");
        addCell(tr, diubah, "agenda-col-audit");

        const tdDoc = document.createElement("td");
        tdDoc.className = "agenda-col-doc";
        const fileUrl = String(row.File_URL || row.fileUrl || "").trim();
        if (fileUrl) {
          const a = document.createElement("a");
          a.className = "surat-link-btn";
          a.href = fileUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "Buka";
          tdDoc.appendChild(a);
        } else {
          tdDoc.textContent = "-";
        }
        tr.appendChild(tdDoc);
      } else if (activeTab === "SURAT_TUGAS") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, String(row.Uraian_Tugas || row.uraianTugas || row.Perihal || "-"));
        addCell(tr, String(row.Tanggal_Berangkat || row.tanggalBerangkat || "-"), "agenda-col-sub");
        addCell(tr, String(row.Tanggal_Kembali || row.tanggalKembali || "-"), "agenda-col-sub");
        addCell(tr, String(row.Yang_Ditugaskan || row.yangDitugaskan || "-"));
        addCell(tr, String(row.Lokasi_Tugas || row.lokasiTugas || "-"));
        addCell(tr, dibuat, "agenda-col-audit");
        addCell(tr, diubah, "agenda-col-audit");
      } else if (activeTab === "SURAT_KEPUTUSAN") {
        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, kodeKlas);
        addCell(tr, noSurat);
        addCell(tr, tglSurat);
        addCell(tr, perihal);
        addCell(tr, dibuat, "agenda-col-audit");
        addCell(tr, diubah, "agenda-col-audit");
      } else {
        const pengirim = String(row.Pengirim || row.pengirim || row.Asal_Surat || row.Tujuan_Atau_Asal || "-");
        const diteruskan = String(row.Diteruskan_Kepada || row.diteruskanKepada || "").trim();
        const kodeArsip = buildKodeArsip(row, startIdx + idx + 1);

        addCell(tr, noUrut, "agenda-col-no");
        addCell(tr, String(row.Tanggal_Terima || row.tanggalTerima || "-"));
        addCell(tr, tglSurat);
        addCell(tr, noSurat);
        addCell(tr, pengirim);
        addCell(tr, perihal);

        const tdDisp = document.createElement("td");
        if (diteruskan) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "agenda-disposisi-trigger";
          btn.textContent = diteruskan;
          btn.title = "Buka Lembar Disposisi";
          btn.addEventListener("click", function () {
            openDisposisiModal(row, kodeArsip);
          });
          tdDisp.appendChild(btn);
        } else {
          tdDisp.textContent = "-";
        }
        tr.appendChild(tdDisp);

        addCell(tr, kodeArsip, "agenda-col-kode-arsip");
        addCell(tr, dibuat, "agenda-col-audit");
        addCell(tr, diubah, "agenda-col-audit");
      }

      tbody.appendChild(tr);
    });

    renderPagination(totalRows);
  }

  function exportExcelXml() {
    const rows = computeFilteredRows();
    if (!rows.length) {
      setFeedback("Tidak ada data untuk diunduh ke Excel.", 2500);
      return;
    }

    const esc = function (v) {
      return String(v === null || v === undefined ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    };

    const headers = activeTab === "SURAT_KELUAR"
      ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Tujuan", "Perihal", "Status", "Dibuat Oleh", "Diubah Oleh", "Link Dokumen"]
      : activeTab === "SURAT_TUGAS"
        ? ["No.", "Nomor Surat", "Tanggal Surat", "Uraian Tugas", "Tanggal Berangkat", "Tanggal Kembali", "Yang Ditugaskan", "Lokasi Tugas", "Dibuat Oleh", "Diubah Oleh"]
        : activeTab === "SURAT_KEPUTUSAN"
          ? ["No.", "Kode Klasifikasi", "Nomor Surat", "Tanggal Surat", "Perihal", "Dibuat Oleh", "Diubah Oleh"]
          : ["No.", "Tanggal Terima", "Tanggal Surat", "Nomor Surat", "Pengirim", "Perihal", "Diteruskan Kepada", "Kode Arsip", "Dibuat Oleh", "Diubah Oleh"];

    const xmlRows = [
      "<Row>" + headers.map(function (h) { return "<Cell><Data ss:Type=\"String\">" + esc(h) + "</Data></Cell>"; }).join("") + "</Row>"
    ];

    rows.forEach(function (row, i) {
      const noUrut = String(i + 1);
      const kodeKlas = String(row.Kode_Klasifikasi || row.kodeKlasifikasi || "-");
      const noSurat = String(row.No_Surat_Resmi || row.noSuratResmi || row.Nomor_Surat || "-");
      const tglSurat = String(row.Tanggal_Surat || row.tanggalSurat || "-");
      const perihal = String(row.Perihal || row.perihal || "-");
      const dibuat = getCreatedBy(row);
      const diubah = getUpdatedBy(row);

      const vals = activeTab === "SURAT_KELUAR"
        ? [noUrut, kodeKlas, noSurat, tglSurat, String(row.Tujuan_Atau_Asal || row.tujuan || "-"), perihal, String(row.Status_Surat || "Draft"), dibuat, diubah, String(row.File_URL || "")]
        : activeTab === "SURAT_TUGAS"
          ? [noUrut, noSurat, tglSurat, String(row.Uraian_Tugas || perihal), String(row.Tanggal_Berangkat || "-"), String(row.Tanggal_Kembali || "-"), String(row.Yang_Ditugaskan || "-"), String(row.Lokasi_Tugas || "-"), dibuat, diubah]
          : activeTab === "SURAT_KEPUTUSAN"
            ? [noUrut, kodeKlas, noSurat, tglSurat, perihal, dibuat, diubah]
            : [noUrut, String(row.Tanggal_Terima || "-"), tglSurat, noSurat, String(row.Pengirim || row.Asal_Surat || "-"), perihal, String(row.Diteruskan_Kepada || "-"), buildKodeArsip(row, i + 1), dibuat, diubah];

      xmlRows.push(
        "<Row>" + vals.map(function (v) { return "<Cell><Data ss:Type=\"String\">" + esc(v) + "</Data></Cell>"; }).join("") + "</Row>"
      );
    });

    const xml =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
      "<Workbook xmlns=\"urn:schemas-microsoft-com:office:spreadsheet\" xmlns:ss=\"urn:schemas-microsoft-com:office:spreadsheet\">" +
      "<Worksheet ss:Name=\"" + esc(activeTab.slice(0, 31)) + "\"><Table>" + xmlRows.join("") + "</Table></Worksheet></Workbook>";

    const blob = new Blob(["\ufeff" + xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Agenda_" + activeTab + ".xls";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  async function loadAgenda(opts) {
    if (isLoading) return;
    const isManual = Boolean(opts && opts.manual);
    const token = getToken();
    if (!token) return;

    setRefreshLoading(true);
    setSync(isManual ? "Memuat ulang agenda..." : "Memuat agenda...", true);

    try {
      const res = await window.PortalApi.callModule("getArsipSurat", token, { limit: 500 });
      allRows = Array.isArray(res && res.data) ? res.data : (Array.isArray(res && res.rows) ? res.rows : []);
      renderTable(true);
      setSync("Agenda siap (" + allRows.length + " total data)", false);
      if (isManual) setFeedback("Agenda diperbarui.", 2200);
    } catch (e) {
      allRows = [];
      renderTable(true);
      setSync("Mode agenda siap (arsip belum tersedia)", false);
      if (isManual) setFeedback("Gagal memuat ulang agenda.", 2800);
    } finally {
      setRefreshLoading(false);
    }
  }

  async function init() {
    if (!window.PortalAuth) return;
    const cached = getUser();
    if (!getToken() || !cached) {
      window.location.replace("index.html");
      return;
    }
    renderUserHeader(cached);

    const yrEl = document.getElementById("filterTahunAgenda");
    if (yrEl && !yrEl.value) yrEl.value = String(new Date().getFullYear());

    document.querySelectorAll(".agenda-tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const tab = btn.getAttribute("data-tab");
        if (!TABS.includes(tab)) return;
        activeTab = tab;
        document.querySelectorAll(".agenda-tab-btn").forEach(function (b) {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        renderTable(true);
      });
    });

    const pageSizeSelect = document.getElementById("agendaPageSizeSelect");
    pageSizeSelect?.addEventListener("change", function () {
      const raw = pageSizeSelect.value;
      if (raw === "ALL") {
        pageSize = "ALL";
      } else {
        const n = parseInt(raw, 10);
        pageSize = PAGE_SIZE_OPTIONS.indexOf(n) !== -1 ? n : 20;
      }
      renderTable(true);
    });

    document.getElementById("btnAgendaPrevPage")?.addEventListener("click", function () {
      if (currentPage > 1) {
        currentPage -= 1;
        renderTable(false);
      }
    });
    document.getElementById("btnAgendaNextPage")?.addEventListener("click", function () {
      const effectiveSize = pageSize === "ALL" ? Math.max(1, currentFilteredRows.length) : pageSize;
      const totalPages = Math.max(1, Math.ceil(currentFilteredRows.length / effectiveSize));
      if (currentPage < totalPages) {
        currentPage += 1;
        renderTable(false);
      }
    });

    document.getElementById("btnRefreshAgenda")?.addEventListener("click", function () { loadAgenda({ manual: true }); });
    document.getElementById("filterTahunAgenda")?.addEventListener("input", function () { renderTable(true); });
    document.getElementById("filterCariAgenda")?.addEventListener("input", function () { renderTable(true); });
    document.getElementById("btnPrintAgenda")?.addEventListener("click", function () { window.print(); });
    document.getElementById("btnExcelAgenda")?.addEventListener("click", exportExcelXml);
    document.getElementById("btnCloseDisposisiModal")?.addEventListener("click", closeDisposisiModal);
    document.getElementById("btnBatalDisposisi")?.addEventListener("click", closeDisposisiModal);
    document.getElementById("formDisposisi")?.addEventListener("submit", printDisposisiWindow);
    document.getElementById("btnLogout")?.addEventListener("click", function () { window.PortalAuth.logout(); });

    try {
      const verified = await window.PortalAuth.requireAuth(true);
      if (verified) renderUserHeader(verified);
    } catch (e) {}

    loadAgenda({ manual: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
