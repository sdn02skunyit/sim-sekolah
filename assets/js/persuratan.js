(function () {
  "use strict";

  const FALLBACK_KODE_SD = [
    { kode: "400.3.5", uraian: "Pendidikan Dasar / Sekolah Dasar" },
    { kode: "400.3.5.1", uraian: "Kurikulum & Pembelajaran SD" },
    { kode: "400.3.5.2", uraian: "Kesiswaan & Ekstrakurikuler SD" },
    { kode: "400.3.5.3", uraian: "Pendidik & Tenaga Kependidikan SD" },
    { kode: "400.3.5.4", uraian: "Sarana, Prasarana & Administrasi SD" }
  ];

  const JENIS_META = {
    "Surat Keluar": { prefix: "SKL", needsPerihal: true, needsJudul: false, defaultFormat: "STANDAR" },
    "Surat Tugas": { prefix: "SPT", needsPerihal: false, needsJudul: true, defaultFormat: "JUDUL_TENGAH" },
    "Surat Keputusan": { prefix: "SK", needsPerihal: false, needsJudul: true, defaultFormat: "JUDUL_TENGAH" }
  };

  const FORMAT_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];

  const state = {
    session: null,
    rows: [],
    filteredRows: [],
    sortKey: "tanggal",
    sortDir: "desc",
    page: 1,
    pageSize: 20,
    kodeList: [],
    kodeLoaded: false,
    previewSeq: 0,
    activeComboIndex: -1,
    pickerJenisOpen: false,
    pickerFormatOpen: false,
    isRefreshing: false
  };

  const el = {
    userName: document.getElementById("persuratanUserName"),
    userMeta: document.getElementById("persuratanUserMeta"),
    userAvatar: document.getElementById("persuratanUserAvatar"),
    userInitials: document.getElementById("persuratanUserInitials"),
    btnLogout: document.getElementById("btnLogout"),
    spinner: document.getElementById("persuratanSpinner"),
    syncText: document.getElementById("persuratanSyncText"),
    btnRefresh: document.getElementById("btnRefreshArsip"),
    kpiYearBadge: document.getElementById("kpiYearBadge"),
    kpiTotal: document.getElementById("kpiTotalSurat"),
    kpiKeluar: document.getElementById("kpiSuratKeluar"),
    kpiTugas: document.getElementById("kpiSuratTugas"),
    kpiKeputusan: document.getElementById("kpiSuratKeputusan"),
    btnOpenBuatSurat: document.getElementById("btnOpenBuatSurat"),
    feedback: document.getElementById("persuratanFeedback"),
    filterJenis: document.getElementById("filterJenisSurat"),
    filterTahun: document.getElementById("filterTahunSurat"),
    filterCari: document.getElementById("filterCariSurat"),
    tbody: document.getElementById("arsipSuratBody"),
    paginationInfo: document.getElementById("suratPaginationInfo"),
    pageSizeSelect: document.getElementById("pageSizeSelect"),
    btnPrevPage: document.getElementById("btnPrevPage"),
    btnNextPage: document.getElementById("btnNextPage"),
    pageIndicator: document.getElementById("suratPageIndicator"),
    auditTooltip: document.getElementById("suratAuditTooltip"),

    modal: document.getElementById("suratPickerModal"),
    btnCloseModal: document.getElementById("btnCloseSuratPickerModal"),
    btnBatalModal: document.getElementById("btnBatalPilihSurat"),
    formPilih: document.getElementById("formPilihSurat"),

    pickerJenis: document.getElementById("pickerJenisSurat"),
    pickerJenisTrigger: document.getElementById("pickerJenisSuratTrigger"),
    pickerJenisLabel: document.getElementById("pickerJenisSuratLabel"),
    pickerJenisList: document.getElementById("pickerJenisSuratList"),
    pickerPrefixReadonly: document.getElementById("pickerPrefixReadonly"),
    pickerPrefixFile: document.getElementById("pickerPrefixFile"),

    pickerFormat: document.getElementById("pickerFormatTemplate"),
    pickerFormatTrigger: document.getElementById("pickerFormatTemplateTrigger"),
    pickerFormatLabel: document.getElementById("pickerFormatTemplateLabel"),
    pickerFormatList: document.getElementById("pickerFormatTemplateList"),

    pickerTanggal: document.getElementById("pickerTanggalSurat"),
    btnPresetKodeSd: document.getElementById("btnPresetKodeSd"),
    pickerKodeInput: document.getElementById("pickerKodeInput"),
    btnToggleKodeList: document.getElementById("btnToggleKodeList"),
    pickerKodeList: document.getElementById("pickerKodeList"),
    pickerKodeHidden: document.getElementById("pickerKodeKlasifikasi"),

    btnLihatAgenda: document.getElementById("btnLihatAgendaSurat"),
    pickerNomorTerakhir: document.getElementById("pickerNomorTerakhir"),
    pickerNomorBerikutnya: document.getElementById("pickerNomorBerikutnya"),
    pickerNomorPreview: document.getElementById("pickerNomorPreview"),

    fieldPerihal: document.getElementById("fieldPerihalSurat"),
    pickerPerihal: document.getElementById("pickerPerihal"),
    fieldJudul: document.getElementById("fieldJudulSurat"),
    pickerJudul: document.getElementById("pickerJudulSurat"),
    pickerTujuan: document.getElementById("pickerTujuan"),
    pickerTempat: document.getElementById("pickerTempatSurat"),
    pickerStatus: document.getElementById("suratPickerStatus"),
    btnBuatKeEditor: document.getElementById("btnBuatSuratKeEditor")
  };

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getInitials(name) {
    const parts = String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderHeaderUserAvatar(user) {
    if (!el.userAvatar) return;
    const u = user || {};
    const name = u.nama || u.username || "PTK";
    const initials = getInitials(name);
    const avatarUrl = String(u.avatarUrl || u.fotoUrl || u.photoUrl || "").trim();
    const pos = String(u.photoPos || u.avatarPos || "50% 25%").trim();

    if (el.userInitials) {
      el.userInitials.textContent = initials;
    }

    if (!avatarUrl) {
      el.userAvatar.innerHTML = `<span class="surat-header-avatar-fallback">${escapeHtml(initials)}</span>`;
      return;
    }

    const safePos = /^[a-zA-Z0-9%.\s-]+$/.test(pos) ? pos : "50% 25%";
    el.userAvatar.innerHTML = `
      <img
        src="${escapeHtml(avatarUrl)}"
        alt="Avatar ${escapeHtml(name)}"
        style="object-position:${escapeHtml(safePos)};"
        onerror="this.remove(); if(this.parentElement){this.parentElement.innerHTML='<span class=\\'surat-header-avatar-fallback\\'>${escapeHtml(initials)}</span>';}"
      >
    `;
  }

  function setSync(text, loading) {
    if (el.syncText) el.syncText.textContent = text;
    if (el.spinner) el.spinner.classList.toggle("hidden", !loading);
  }

  function setRefreshLoading(loading) {
    state.isRefreshing = Boolean(loading);
    if (!el.btnRefresh) return;
    el.btnRefresh.disabled = state.isRefreshing;
    el.btnRefresh.classList.toggle("is-loading", state.isRefreshing);
    el.btnRefresh.setAttribute("aria-busy", state.isRefreshing ? "true" : "false");
  }

  function renderTableLoading(title, sub) {
    if (!el.tbody) return;
    el.tbody.innerHTML = `
      <tr>
        <td colspan="7">
          <div class="rw-table-loading-box">
            <div class="rw-dual-spinner"></div>
            <div class="rw-table-loading-title">${escapeHtml(title || "Memuat data arsip surat...")}</div>
            <div class="rw-table-loading-sub">${escapeHtml(sub || "Menyiapkan daftar surat, status, dan metadata arsip")}</div>
          </div>
        </td>
      </tr>
    `;
  }

  function setFeedback(text, type) {
    if (!el.feedback) return;
    el.feedback.textContent = text || "";
    el.feedback.classList.remove("is-error", "is-success");
    if (type === "error") el.feedback.classList.add("is-error");
    if (type === "success") el.feedback.classList.add("is-success");
  }

  function setPickerStatus(text, type) {
    if (!el.pickerStatus) return;
    el.pickerStatus.textContent = text || "";
    el.pickerStatus.classList.remove("is-error", "is-success");
    if (type === "error") el.pickerStatus.classList.add("is-error");
    if (type === "success") el.pickerStatus.classList.add("is-success");
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDateDisplay(val) {
    if (!val) return "-";
    const s = String(val).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return s;
  }

  function formatDateTimeDisplay(val) {
    if (!val) return "-";
    const s = String(val).trim();
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, "0");
      const mi = String(d.getMinutes()).padStart(2, "0");
      return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
    }
    return s;
  }

  function normalizeRow(row) {
    const r = row || {};
    const idSurat = String(r.idSurat || r.id || r.suratId || "").trim();
    const noResmi = String(r.noSuratResmi || r.noResmi || r.nomorSurat || r.noSurat || "-").trim();
    const jenis = String(r.jenisSurat || r.jenis || "Surat Keluar").trim();
    const tanggal = String(r.tanggalSurat || r.tanggal || "").trim();
    const perihal = String(r.perihal || r.judulSurat || r.judul || "-").trim();
    const tujuan = String(r.tujuanSurat || r.tujuan || r.asalSurat || "-").trim();
    const status = String(r.statusSurat || r.status || "Draft").trim();
    const docUrl = String(r.docUrl || r.urlDoc || r.googleDocUrl || r.linkDoc || "").trim();
    const tahun = String(r.tahun || (tanggal.match(/^(\d{4})/) ? tanggal.match(/^(\d{4})/)[1] : "")).trim();

    const dibuatOleh = String(r.dibuatOleh || r.createdBy || r.pembuat || r.author || "").trim();
    const dibuatPada = String(r.dibuatPada || r.createdAt || r.tglBuat || r.timestamp || "").trim();
    const diubahOleh = String(r.diubahOleh || r.updatedBy || r.editor || r.modifiedBy || "").trim();
    const diubahPada = String(r.diubahPada || r.updatedAt || r.tglUbah || r.lastModified || "").trim();

    return {
      idSurat,
      noResmi,
      jenis,
      tanggal,
      tahun,
      perihal,
      tujuan,
      status,
      docUrl,
      dibuatOleh,
      dibuatPada,
      diubahOleh,
      diubahPada
    };
  }

  function buildAuditItems(row) {
    const items = [];
    const createdText = [
      row.dibuatOleh ? `oleh ${row.dibuatOleh}` : "",
      row.dibuatPada ? formatDateTimeDisplay(row.dibuatPada) : ""
    ].filter(Boolean).join(" • ");

    const updatedText = [
      row.diubahOleh ? `oleh ${row.diubahOleh}` : "",
      row.diubahPada ? formatDateTimeDisplay(row.diubahPada) : ""
    ].filter(Boolean).join(" • ");

    if (createdText) items.push({ label: "Dibuat", value: createdText });
    if (updatedText) items.push({ label: "Diubah", value: updatedText });
    if (!items.length) {
      items.push({ label: "Audit", value: "Metadata pembuat/pengubah belum tercatat" });
    }
    return items;
  }

  function hideAuditTooltip() {
    if (!el.auditTooltip) return;
    el.auditTooltip.classList.add("hidden");
  }

  function showAuditTooltip(anchorEl, items, clientX, clientY) {
    if (!el.auditTooltip || !items || !items.length) return;
    el.auditTooltip.innerHTML = items
      .map(it => `<div class="surat-audit-line"><span class="surat-audit-label">${escapeHtml(it.label)}:</span> ${escapeHtml(it.value)}</div>`)
      .join("");
    el.auditTooltip.classList.remove("hidden");

    const pad = 12;
    const rect = el.auditTooltip.getBoundingClientRect();
    let left = (clientX || 0) + 14;
    let top = (clientY || 0) + 14;

    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, (clientX || 0) - rect.width - 14);
    }
    if (top + rect.height > window.innerHeight - pad) {
      top = Math.max(pad, (clientY || 0) - rect.height - 14);
    }

    if (!clientX && !clientY && anchorEl) {
      const aRect = anchorEl.getBoundingClientRect();
      left = Math.min(window.innerWidth - rect.width - pad, Math.max(pad, aRect.left + 16));
      top = Math.max(pad, aRect.top - rect.height - 8);
    }

    el.auditTooltip.style.left = `${left}px`;
    el.auditTooltip.style.top = `${top}px`;
  }

  function renderKpi() {
    const rows = state.rows;
    const total = rows.length;
    const keluar = rows.filter(r => r.jenis.toLowerCase().includes("keluar")).length;
    const tugas = rows.filter(r => r.jenis.toLowerCase().includes("tugas")).length;
    const keputusan = rows.filter(r => r.jenis.toLowerCase().includes("keputusan")).length;

    if (el.kpiTotal) el.kpiTotal.textContent = String(total);
    if (el.kpiKeluar) el.kpiKeluar.textContent = String(keluar);
    if (el.kpiTugas) el.kpiTugas.textContent = String(tugas);
    if (el.kpiKeputusan) el.kpiKeputusan.textContent = String(keputusan);

    const tahunFilter = String((el.filterTahun && el.filterTahun.value) || "").trim();
    if (el.kpiYearBadge) {
      el.kpiYearBadge.textContent = tahunFilter ? `Tahun ${tahunFilter}` : "Semua tahun";
    }
  }

  function compareRows(a, b) {
    const key = state.sortKey;
    const dir = state.sortDir === "asc" ? 1 : -1;
    const va = String(a[key] || "").toLowerCase();
    const vb = String(b[key] || "").toLowerCase();
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return 0;
  }

  function updateSortIndicators() {
    document.querySelectorAll(".surat-sort-btn").forEach(btn => {
      const key = btn.getAttribute("data-sort-key");
      const ind = btn.querySelector(".surat-sort-ind");
      if (!ind) return;
      if (key === state.sortKey) {
        ind.textContent = state.sortDir === "asc" ? "▲" : "▼";
      } else {
        ind.textContent = "";
      }
    });
  }

  function applyFiltersAndRender() {
    hideAuditTooltip();
    const jenis = String((el.filterJenis && el.filterJenis.value) || "").trim().toLowerCase();
    const tahun = String((el.filterTahun && el.filterTahun.value) || "").trim();
    const cari = String((el.filterCari && el.filterCari.value) || "").trim().toLowerCase();

    state.filteredRows = state.rows.filter(r => {
      if (jenis && r.jenis.toLowerCase() !== jenis) return false;
      if (tahun && r.tahun !== tahun) return false;
      if (cari) {
        const hay = `${r.noResmi} ${r.jenis} ${r.perihal} ${r.tujuan} ${r.status} ${r.idSurat}`.toLowerCase();
        if (!hay.includes(cari)) return false;
      }
      return true;
    });

    state.filteredRows.sort(compareRows);
    updateSortIndicators();
    renderKpi();

    const totalFiltered = state.filteredRows.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * state.pageSize;
    const pageRows = state.filteredRows.slice(startIdx, startIdx + state.pageSize);

    if (!el.tbody) return;
    el.tbody.innerHTML = "";

    if (!pageRows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.className = "surat-empty-cell";
      td.textContent = state.rows.length
        ? "Tidak ada arsip surat yang cocok dengan filter."
        : "Belum ada arsip surat tercatat.";
      tr.appendChild(td);
      el.tbody.appendChild(tr);
    } else {
      pageRows.forEach(row => {
        const tr = document.createElement("tr");
        const auditItems = buildAuditItems(row);

        const tdNo = document.createElement("td");
        tdNo.className = "surat-mono";
        tdNo.textContent = row.noResmi;

        const tdJenis = document.createElement("td");
        tdJenis.textContent = row.jenis;

        const tdTanggal = document.createElement("td");
        tdTanggal.textContent = formatDateDisplay(row.tanggal);

        const tdPerihal = document.createElement("td");
        tdPerihal.textContent = row.perihal;

        const tdTujuan = document.createElement("td");
        tdTujuan.textContent = row.tujuan;

        const tdStatus = document.createElement("td");
        const badge = document.createElement("span");
        const stLower = row.status.toLowerCase();
        let badgeCls = "surat-badge surat-badge--draft";
        if (stLower.includes("terbit") || stLower.includes("final") || stLower.includes("selesai")) {
          badgeCls = "surat-badge surat-badge--final";
        } else if (stLower.includes("batal") || stLower.includes("arsip")) {
          badgeCls = "surat-badge surat-badge--muted";
        }
        badge.className = badgeCls;
        badge.textContent = row.status;
        tdStatus.appendChild(badge);

        const tdAksi = document.createElement("td");
        const aksiWrap = document.createElement("div");
        aksiWrap.className = "surat-row-actions";

        const btnSalin = document.createElement("button");
        btnSalin.type = "button";
        btnSalin.className = "surat-mini-btn";
        btnSalin.textContent = "Salin No.";
        btnSalin.addEventListener("click", function (ev) {
          ev.stopPropagation();
          copyText(row.noResmi, "Nomor surat disalin.");
        });
        aksiWrap.appendChild(btnSalin);

        const btnBuka = document.createElement("button");
        btnBuka.type = "button";
        btnBuka.className = "surat-mini-btn";
        btnBuka.textContent = "Buka";
        btnBuka.addEventListener("click", function (ev) {
          ev.stopPropagation();
          openEditorForRow(row);
        });
        aksiWrap.appendChild(btnBuka);

        tdAksi.appendChild(aksiWrap);

        tdAksi.addEventListener("mouseenter", function () {
          hideAuditTooltip();
        });
        tdAksi.addEventListener("mousemove", function (ev) {
          ev.stopPropagation();
          hideAuditTooltip();
        });

        tr.appendChild(tdNo);
        tr.appendChild(tdJenis);
        tr.appendChild(tdTanggal);
        tr.appendChild(tdPerihal);
        tr.appendChild(tdTujuan);
        tr.appendChild(tdStatus);
        tr.appendChild(tdAksi);

        tr.addEventListener("mousemove", function (ev) {
          if (ev.target && ev.target.closest("td:last-child, .surat-row-actions")) {
            hideAuditTooltip();
            return;
          }
          showAuditTooltip(tr, auditItems, ev.clientX, ev.clientY);
        });
        tr.addEventListener("mouseleave", hideAuditTooltip);

        el.tbody.appendChild(tr);
      });
    }

    if (el.paginationInfo) {
      if (!totalFiltered) {
        el.paginationInfo.textContent = "0 data";
      } else {
        const showStart = startIdx + 1;
        const showEnd = Math.min(totalFiltered, startIdx + pageRows.length);
        el.paginationInfo.textContent = `Menampilkan ${showStart}-${showEnd} dari ${totalFiltered} arsip`;
      }
    }
    if (el.pageIndicator) {
      el.pageIndicator.textContent = `Hal. ${state.page} / ${totalPages}`;
    }
    if (el.btnPrevPage) el.btnPrevPage.disabled = state.page <= 1;
    if (el.btnNextPage) el.btnNextPage.disabled = state.page >= totalPages;
  }

  function copyText(text, successMsg) {
    if (!text || text === "-") {
      setFeedback("Nomor surat kosong.", "error");
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => setFeedback(successMsg || "Tersalin.", "success"),
        () => fallbackCopy(text, successMsg)
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      setFeedback(successMsg || "Tersalin.", "success");
    } catch (_) {
      setFeedback("Gagal menyalin nomor surat.", "error");
    }
    document.body.removeChild(ta);
  }

  function openEditorForRow(row) {
    const params = new URLSearchParams();
    if (row.idSurat) params.set("id", row.idSurat);
    if (row.noResmi && row.noResmi !== "-") params.set("no", row.noResmi);
    if (row.jenis) params.set("jenis", row.jenis);
    window.location.href = `editor-surat.html?${params.toString()}`;
  }

  async function loadArsipSurat(opts) {
    const isManualRefresh = Boolean(opts && opts.manual);
    setRefreshLoading(true);
    setSync(isManualRefresh ? "Memuat ulang arsip..." : "Memuat arsip surat...", true);
    renderTableLoading(
      isManualRefresh ? "Memuat ulang arsip surat..." : "Memuat data arsip surat...",
      "Menyinkronkan daftar surat, status, dan metadata arsip"
    );
    if (isManualRefresh) {
      setFeedback("Sinkronisasi arsip sedang berjalan...", "");
    }

    try {
      const token = state.session && state.session.token ? state.session.token : "";
      const tahunVal = el.filterTahun && el.filterTahun.value ? Number(el.filterTahun.value) : "";
      const res = await PortalApi.call("getArsipSurat", {
        token,
        tahun: tahunVal || undefined,
        limit: 500
      });

      const list = Array.isArray(res)
        ? res
        : (res && Array.isArray(res.rows) ? res.rows : (res && Array.isArray(res.data) ? res.data : []));

      state.rows = list.map(normalizeRow);
      state.page = 1;
      applyFiltersAndRender();
      setSync(`Arsip siap (${state.rows.length} data)`, false);
      if (isManualRefresh) {
        setFeedback(`Arsip diperbarui (${state.rows.length} data).`, "success");
      }
    } catch (err) {
      setSync("Gagal memuat arsip", false);
      setFeedback(err && err.message ? err.message : "Gagal memuat arsip surat.", "error");
      if (el.tbody) {
        el.tbody.innerHTML = `<tr><td colspan="7" class="surat-empty-cell surat-error-cell">Gagal memuat arsip surat. Klik ikon muat ulang untuk mencoba lagi.</td></tr>`;
      }
    } finally {
      setRefreshLoading(false);
    }
  }

  function syncJenisUi() {
    const jenis = el.pickerJenis ? el.pickerJenis.value : "Surat Keluar";
    const meta = JENIS_META[jenis] || JENIS_META["Surat Keluar"];

    if (el.pickerJenisLabel) el.pickerJenisLabel.textContent = jenis;
    if (el.pickerPrefixReadonly) el.pickerPrefixReadonly.textContent = `Prefix: ${meta.prefix}`;
    if (el.pickerPrefixFile) el.pickerPrefixFile.value = meta.prefix;

    if (el.fieldPerihal) {
      el.fieldPerihal.classList.toggle("hidden", !meta.needsPerihal);
    }
    if (el.pickerPerihal) {
      el.pickerPerihal.required = meta.needsPerihal;
    }
    if (el.fieldJudul) {
      el.fieldJudul.classList.toggle("hidden", !meta.needsJudul);
    }
    if (el.pickerJudul) {
      el.pickerJudul.required = meta.needsJudul;
    }

    scheduleNomorPreview();
  }

  function renderCustomSelectList(listEl, options, currentValue, onSelect) {
    if (!listEl) return;
    listEl.innerHTML = "";
    options.forEach(opt => {
      const li = document.createElement("li");
      li.className = "surat-combo-item";
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", opt.value === currentValue ? "true" : "false");
      if (opt.value === currentValue) li.classList.add("is-active");
      li.textContent = opt.label;
      li.addEventListener("click", function () {
        onSelect(opt.value);
      });
      listEl.appendChild(li);
    });
  }

  function closePickerDropdowns() {
    state.pickerJenisOpen = false;
    state.pickerFormatOpen = false;
    if (el.pickerJenisList) el.pickerJenisList.classList.add("hidden");
    if (el.pickerFormatList) el.pickerFormatList.classList.add("hidden");
    if (el.pickerJenisTrigger) el.pickerJenisTrigger.setAttribute("aria-expanded", "false");
    if (el.pickerFormatTrigger) el.pickerFormatTrigger.setAttribute("aria-expanded", "false");
  }

  function closeKodeList() {
    state.activeComboIndex = -1;
    if (el.pickerKodeList) el.pickerKodeList.classList.add("hidden");
    if (el.pickerKodeInput) el.pickerKodeInput.setAttribute("aria-expanded", "false");
  }

  function openKodeList(filterText) {
    if (!el.pickerKodeList) return;
    const q = String(filterText || "").trim().toLowerCase();
    const source = state.kodeList.length ? state.kodeList : FALLBACK_KODE_SD;
    const matches = q
      ? source.filter(it => `${it.kode} ${it.uraian}`.toLowerCase().includes(q))
      : source;

    el.pickerKodeList.innerHTML = "";
    if (!matches.length) {
      const li = document.createElement("li");
      li.className = "surat-combo-empty";
      li.textContent = "Kode tidak ditemukan. Tetap bisa diketik manual.";
      el.pickerKodeList.appendChild(li);
    } else {
      matches.slice(0, 40).forEach(it => {
        const li = document.createElement("li");
        li.className = "surat-combo-item";
        li.setAttribute("role", "option");
        li.innerHTML = `<strong>${escapeHtml(it.kode)}</strong> <span>${escapeHtml(it.uraian)}</span>`;
        li.addEventListener("click", function () {
          if (el.pickerKodeInput) el.pickerKodeInput.value = it.kode;
          if (el.pickerKodeHidden) el.pickerKodeHidden.value = it.kode;
          closeKodeList();
          scheduleNomorPreview();
        });
        el.pickerKodeList.appendChild(li);
      });
    }

    el.pickerKodeList.classList.remove("hidden");
    if (el.pickerKodeInput) el.pickerKodeInput.setAttribute("aria-expanded", "true");
  }

  async function loadKodeKlasifikasi() {
    if (state.kodeLoaded) return;
    try {
      const token = state.session && state.session.token ? state.session.token : "";
      const res = await PortalApi.call("getMasterKodeSurat", { token });
      const list = Array.isArray(res)
        ? res
        : (res && Array.isArray(res.rows) ? res.rows : (res && Array.isArray(res.data) ? res.data : []));

      const normalized = list
        .map(it => ({
          kode: String(it.kode || it.kodeKlasifikasi || it.klasifikasi || "").trim(),
          uraian: String(it.uraian || it.nama || it.deskripsi || "").trim()
        }))
        .filter(it => it.kode);

      state.kodeList = normalized.length ? normalized : FALLBACK_KODE_SD;
      state.kodeLoaded = true;
    } catch (_) {
      state.kodeList = FALLBACK_KODE_SD;
      state.kodeLoaded = true;
    }

    if (el.pickerKodeInput && el.pickerKodeInput.placeholder.includes("Memuat")) {
      el.pickerKodeInput.placeholder = "Ketik atau pilih kode klasifikasi (mis. 400.3.5)...";
    }
  }

  let previewTimer = null;
  function scheduleNomorPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(fetchNomorPreview, 220);
  }

  async function fetchNomorPreview() {
    const seq = ++state.previewSeq;
    const jenis = el.pickerJenis ? el.pickerJenis.value : "Surat Keluar";
    const kode = String((el.pickerKodeInput && el.pickerKodeInput.value) || "").trim();
    const tanggal = String((el.pickerTanggal && el.pickerTanggal.value) || todayIso()).trim();
    const tahun = tanggal.slice(0, 4) || String(new Date().getFullYear());

    const fallbackNext = `${kode || "[Kode]"}/00X/SDN02-SK/${tahun}`;
    if (el.pickerNomorPreview) el.pickerNomorPreview.textContent = fallbackNext;

    try {
      const token = state.session && state.session.token ? state.session.token : "";
      const res = await PortalApi.call("previewNomorSurat", {
        token,
        jenisSurat: jenis,
        kodeKlasifikasi: kode,
        tanggalSurat: tanggal
      });
      if (seq !== state.previewSeq) return;

      const lastNo = res && (res.lastNumber || res.nomorTerakhir) ? String(res.lastNumber || res.nomorTerakhir) : "-";
      const nextNo = res && (res.nextNumber || res.nomorBerikutnya || res.preview)
        ? String(res.nextNumber || res.nomorBerikutnya || res.preview)
        : fallbackNext;

      if (el.pickerNomorTerakhir) el.pickerNomorTerakhir.textContent = lastNo;
      if (el.pickerNomorBerikutnya) el.pickerNomorBerikutnya.textContent = nextNo;
      if (el.pickerNomorPreview) el.pickerNomorPreview.textContent = nextNo;
    } catch (_) {
      if (seq !== state.previewSeq) return;
      if (el.pickerNomorTerakhir) el.pickerNomorTerakhir.textContent = "-";
      if (el.pickerNomorBerikutnya) el.pickerNomorBerikutnya.textContent = fallbackNext;
    }
  }

  function openPickerModal() {
    closePickerDropdowns();
    closeKodeList();
    if (el.pickerTanggal && !el.pickerTanggal.value) {
      el.pickerTanggal.value = todayIso();
    }
    syncJenisUi();
    loadKodeKlasifikasi();
    setPickerStatus("Periksa pilihan surat lalu klik BUAT SURAT untuk membuka laman editor.", "");
    if (el.modal) el.modal.classList.remove("hidden");
  }

  function closePickerModal() {
    closePickerDropdowns();
    closeKodeList();
    if (el.modal) el.modal.classList.add("hidden");
  }

  async function handleBuatSuratSubmit(ev) {
    ev.preventDefault();
    const jenis = el.pickerJenis ? el.pickerJenis.value : "Surat Keluar";
    const meta = JENIS_META[jenis] || JENIS_META["Surat Keluar"];
    const formatTemplate = el.pickerFormat ? el.pickerFormat.value : meta.defaultFormat;
    const tanggalSurat = String((el.pickerTanggal && el.pickerTanggal.value) || "").trim();
    const kodeKlasifikasi = String((el.pickerKodeInput && el.pickerKodeInput.value) || "").trim();
    const perihal = String((el.pickerPerihal && el.pickerPerihal.value) || "").trim();
    const judulSurat = String((el.pickerJudul && el.pickerJudul.value) || "").trim();
    const tujuanSurat = String((el.pickerTujuan && el.pickerTujuan.value) || "").trim();
    const tempatSurat = String((el.pickerTempat && el.pickerTempat.value) || "").trim();

    if (!tanggalSurat || !kodeKlasifikasi || !tujuanSurat) {
      setPickerStatus("Lengkapi tanggal, kode klasifikasi, dan tujuan surat.", "error");
      return;
    }
    if (meta.needsPerihal && !perihal) {
      setPickerStatus("Isikan perihal surat keluar.", "error");
      return;
    }
    if (meta.needsJudul && !judulSurat) {
      setPickerStatus("Isikan judul surat.", "error");
      return;
    }

    if (el.btnBuatKeEditor) el.btnBuatKeEditor.disabled = true;
    setPickerStatus("Menyiapkan draft dan nomor surat...", "");

    try {
      const token = state.session && state.session.token ? state.session.token : "";
      const res = await PortalApi.call("buatSuratKeluar", {
        token,
        jenisSurat: jenis,
        formatTemplate,
        prefixFile: meta.prefix,
        tanggalSurat,
        kodeKlasifikasi,
        perihal: perihal || judulSurat,
        judulSurat: judulSurat || perihal,
        tujuanSurat,
        tempatSurat
      });

      const idSurat = res && (res.idSurat || res.id) ? String(res.idSurat || res.id) : "";
      const noSurat = res && (res.noSuratResmi || res.nomorSurat) ? String(res.noSuratResmi || res.nomorSurat) : "";
      const params = new URLSearchParams({
        jenis,
        format: formatTemplate,
        kode: kodeKlasifikasi,
        tgl: tanggalSurat
      });
      if (idSurat) params.set("id", idSurat);
      if (noSurat) params.set("no", noSurat);

      setPickerStatus("Draft siap. Membuka editor surat...", "success");
      window.location.href = `editor-surat.html?${params.toString()}`;
    } catch (err) {
      setPickerStatus(err && err.message ? err.message : "Gagal membuat surat.", "error");
      if (el.btnBuatKeEditor) el.btnBuatKeEditor.disabled = false;
    }
  }

  function bindEvents() {
    if (el.btnLogout) {
      el.btnLogout.addEventListener("click", function () {
        if (window.PortalAuth && typeof window.PortalAuth.logout === "function") {
          window.PortalAuth.logout();
        } else {
          window.location.href = "index.html";
        }
      });
    }

    if (el.btnRefresh) {
      el.btnRefresh.addEventListener("click", function () {
        loadArsipSurat({ manual: true });
      });
    }

    if (el.btnOpenBuatSurat) el.btnOpenBuatSurat.addEventListener("click", openPickerModal);
    if (el.btnCloseModal) el.btnCloseModal.addEventListener("click", closePickerModal);
    if (el.btnBatalModal) el.btnBatalModal.addEventListener("click", closePickerModal);

    if (el.modal) {
      el.modal.addEventListener("click", function (ev) {
        if (ev.target === el.modal) closePickerModal();
      });
    }

    if (el.formPilih) el.formPilih.addEventListener("submit", handleBuatSuratSubmit);

    if (el.pickerJenisTrigger) {
      el.pickerJenisTrigger.addEventListener("click", function () {
        const next = !state.pickerJenisOpen;
        closePickerDropdowns();
        closeKodeList();
        state.pickerJenisOpen = next;
        if (next && el.pickerJenisList) {
          const opts = Object.keys(JENIS_META).map(k => ({ value: k, label: k }));
          renderCustomSelectList(el.pickerJenisList, opts, el.pickerJenis.value, function (val) {
            el.pickerJenis.value = val;
            const meta = JENIS_META[val];
            if (meta && el.pickerFormat) {
              el.pickerFormat.value = meta.defaultFormat;
              if (el.pickerFormatLabel) {
                const found = FORMAT_OPTIONS.find(o => o.value === meta.defaultFormat);
                el.pickerFormatLabel.textContent = found ? found.label : meta.defaultFormat;
              }
            }
            closePickerDropdowns();
            syncJenisUi();
          });
          el.pickerJenisList.classList.remove("hidden");
          el.pickerJenisTrigger.setAttribute("aria-expanded", "true");
        }
      });
    }

    if (el.pickerFormatTrigger) {
      el.pickerFormatTrigger.addEventListener("click", function () {
        const next = !state.pickerFormatOpen;
        closePickerDropdowns();
        closeKodeList();
        state.pickerFormatOpen = next;
        if (next && el.pickerFormatList) {
          renderCustomSelectList(el.pickerFormatList, FORMAT_OPTIONS, el.pickerFormat.value, function (val) {
            el.pickerFormat.value = val;
            const found = FORMAT_OPTIONS.find(o => o.value === val);
            if (el.pickerFormatLabel) el.pickerFormatLabel.textContent = found ? found.label : val;
            closePickerDropdowns();
          });
          el.pickerFormatList.classList.remove("hidden");
          el.pickerFormatTrigger.setAttribute("aria-expanded", "true");
        }
      });
    }

    if (el.btnPresetKodeSd) {
      el.btnPresetKodeSd.addEventListener("click", function () {
        if (el.pickerKodeInput) el.pickerKodeInput.value = "400.3.5";
        if (el.pickerKodeHidden) el.pickerKodeHidden.value = "400.3.5";
        closeKodeList();
        scheduleNomorPreview();
      });
    }

    if (el.pickerKodeInput) {
      el.pickerKodeInput.addEventListener("focus", function () {
        openKodeList(el.pickerKodeInput.value);
      });
      el.pickerKodeInput.addEventListener("input", function () {
        if (el.pickerKodeHidden) el.pickerKodeHidden.value = el.pickerKodeInput.value.trim();
        openKodeList(el.pickerKodeInput.value);
        scheduleNomorPreview();
      });
    }

    if (el.btnToggleKodeList) {
      el.btnToggleKodeList.addEventListener("click", function () {
        if (el.pickerKodeList && !el.pickerKodeList.classList.contains("hidden")) {
          closeKodeList();
        } else {
          openKodeList(el.pickerKodeInput ? el.pickerKodeInput.value : "");
        }
      });
    }

    if (el.pickerTanggal) {
      el.pickerTanggal.addEventListener("change", scheduleNomorPreview);
    }

    document.addEventListener("click", function (ev) {
      if (!ev.target.closest(".surat-select-wrap")) closePickerDropdowns();
      if (!ev.target.closest(".surat-combo-wrap")) closeKodeList();
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        hideAuditTooltip();
        closePickerDropdowns();
        closeKodeList();
        if (el.modal && !el.modal.classList.contains("hidden")) closePickerModal();
      }
    });

    document.querySelectorAll(".surat-sort-btn").forEach(btn => {
      btn.addEventListener("click", function () {
        const key = btn.getAttribute("data-sort-key");
        if (!key) return;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "tanggal" ? "desc" : "asc";
        }
        state.page = 1;
        applyFiltersAndRender();
      });
    });

    if (el.filterJenis) {
      el.filterJenis.addEventListener("change", function () {
        state.page = 1;
        applyFiltersAndRender();
      });
    }
    if (el.filterTahun) {
      el.filterTahun.addEventListener("input", function () {
        state.page = 1;
        applyFiltersAndRender();
      });
    }
    if (el.filterCari) {
      el.filterCari.addEventListener("input", function () {
        state.page = 1;
        applyFiltersAndRender();
      });
    }

    if (el.pageSizeSelect) {
      el.pageSizeSelect.addEventListener("change", function () {
        const n = Number(el.pageSizeSelect.value) || 20;
        state.pageSize = Math.min(500, Math.max(20, n));
        state.page = 1;
        applyFiltersAndRender();
      });
    }
    if (el.btnPrevPage) {
      el.btnPrevPage.addEventListener("click", function () {
        if (state.page > 1) {
          state.page -= 1;
          applyFiltersAndRender();
        }
      });
    }
    if (el.btnNextPage) {
      el.btnNextPage.addEventListener("click", function () {
        const totalPages = Math.max(1, Math.ceil(state.filteredRows.length / state.pageSize));
        if (state.page < totalPages) {
          state.page += 1;
          applyFiltersAndRender();
        }
      });
    }
  }

  function readSessionSafe() {
    if (window.PortalAuth) {
      if (typeof window.PortalAuth.requireSession === "function") {
        return window.PortalAuth.requireSession();
      }
      if (typeof window.PortalAuth.getSession === "function") {
        return window.PortalAuth.getSession();
      }
    }
    if (typeof window.readPortalSession === "function") {
      return window.readPortalSession();
    }
    return null;
  }

  function init() {
    const sess = readSessionSafe();
    if (!sess) {
      setSync("Sesi tidak ditemukan", false);
      if (el.tbody) {
        el.tbody.innerHTML = `<tr><td colspan="7" class="surat-empty-cell surat-error-cell">Sesi login tidak ditemukan. Silakan login ulang.</td></tr>`;
      }
      return;
    }
    state.session = sess;

    const user = sess.user || sess;
    if (el.userName) el.userName.textContent = user.nama || user.username || "Pengguna";
    if (el.userMeta) {
      const role = user.jabatan || user.role || "PTK";
      const nip = user.nip ? ` • NIP ${user.nip}` : "";
      el.userMeta.textContent = `${role}${nip}`;
    }
    renderHeaderUserAvatar(user);

    if (window.PortalFooter && typeof window.PortalFooter.render === "function") {
      window.PortalFooter.render("portalFooter");
    }

    if (el.pickerTanggal) el.pickerTanggal.value = todayIso();
    syncJenisUi();
    bindEvents();
    loadArsipSurat({ manual: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
