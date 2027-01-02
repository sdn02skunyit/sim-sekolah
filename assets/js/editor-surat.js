(function () {
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];
  const LINE_SPACING_OPTIONS = [
    { value: "1", label: "Spasi 1,0" },
    { value: "1.15", label: "Spasi 1,15" },
    { value: "1.5", label: "Spasi 1,5" },
    { value: "2", label: "Spasi 2,0" },
    { value: "2.5", label: "Spasi 2,5" },
    { value: "3", label: "Spasi 3,0" }
  ];
  const DEFAULT_FONT_FAMILY = "Times New Roman, Times, serif";
  const TAB_STEP_MM = 12.7;
  const RULER_SNAP_MM = 2.5;
  const MASTER_PIHAK_STORAGE_KEY = "portal_master_pihak_tujuan_v1";
  const MASTER_PIHAK_TTL_MS = 5 * 60 * 1000;
  const AUTOSAVE_PREFIX = "portal_editor_autosave_v1:";
  const AUTOSAVE_DEBOUNCE_MS = 700;
  const AUTH_TIMEOUT_MS = 8000;

  let currentDoc = null;
  let isDirty = false;
  let isSyncingDoc = false;
  let isFinalizing = false;
  let isApplyingEditorData = false;
  let pendingEditorHtml = "";
  let editorAdapter = null;
  let fallbackEditorCleanup = null;
  let lastSavedText = "Belum ada perubahan";
  let masterPihakMemoryCache = null;
  let masterPihakLoadingPromise = null;
  let autosaveTimer = null;
  let pageGuideObserver = null;
  let activeLineSpacing = "1.5";
  let activeFontFamily = DEFAULT_FONT_FAMILY;
  let stickyRafId = null;
  let tableResizeCleanup = null;
  let tabKeyCleanup = null;
  let tabStopsMm = [];
  let rulerIndentState = { marginLeftMm: 0, firstLineMm: 0, hangingMm: 0, isListIndent: false };
  let rulerRenderFn = null;
  const comboPortalAnchors = new Map();

  function syncSharedTabStops() {
    window.__rteTabStopsMm = tabStopsMm.slice();
  }

  function setTabStopsList(nextStops) {
    tabStopsMm = (Array.isArray(nextStops) ? nextStops : [])
      .map(function (v) { return Number(v); })
      .filter(function (v) { return Number.isFinite(v) && v > 0; })
      .sort(function (a, b) { return a - b; });
    syncSharedTabStops();
  }

  function commitBlockTabStops(nextStops) {
    setTabStopsList(nextStops);
    if (editorAdapter && typeof editorAdapter.setBlockTabStops === "function") {
      const saved = editorAdapter.setBlockTabStops(tabStopsMm.slice());
      if (Array.isArray(saved)) {
        setTabStopsList(saved);
      }
    }
    markDirty();
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatNowTime() {
    const now = new Date();
    return pad2(now.getHours()) + ":" + pad2(now.getMinutes()) + ":" + pad2(now.getSeconds());
  }

  function formatDateId(value, opts) {
    const options = opts || {};
    const emptyText = options.emptyText !== undefined ? options.emptyText : "-";
    const includeTime = Boolean(options.includeTime);
    const raw = String(value === null || value === undefined ? "" : value).trim();
    if (!raw || raw === "-") return emptyText;

    let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[3]) + "/" + pad2(m[2]) + "/" + m[1];
      if (includeTime && m[4]) return dateStr + " " + m[4];
      return dateStr;
    }

    m = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[T\s](\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (m) {
      const dateStr = pad2(m[1]) + "/" + pad2(m[2]) + "/" + m[3];
      if (includeTime && m[4]) return dateStr + " " + m[4];
      return dateStr;
    }

    const d = value instanceof Date ? value : new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      const dateStr = pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "/" + d.getFullYear();
      if (includeTime) {
        const hasTime = /\d{1,2}:\d{2}/.test(raw) || value instanceof Date;
        if (hasTime) {
          return dateStr + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
        }
      }
      return dateStr;
    }

    return raw;
  }

  function normalizeJenisSurat(v) {
    const raw = String(v || "").trim().toLowerCase();
    if (raw.includes("tugas") || raw === "st") return "Surat Tugas";
    if (raw.includes("keputusan") || raw === "sk") return "Surat Keputusan";
    return "Surat Keluar";
  }

  function normalizeFormatTemplate(v) {
    const raw = String(v || "").trim().toUpperCase();
    return (raw === "STANDAR" || raw === "SURAT_STANDAR" || raw === "STANDARD") ? "STANDAR" : "JUDUL_TENGAH";
  }

  function getDefaultPrefixByJenis(jenis) {
    const norm = normalizeJenisSurat(jenis);
    if (norm === "Surat Tugas") return "ST";
    if (norm === "Surat Keputusan") return "SK";
    return "SKL";
  }

  function buildGoogleDocsUrl(fileId) {
    const cleanId = String(fileId || "").trim();
    if (!cleanId) return "";
    return "https://docs.google.com/document/d/" + encodeURIComponent(cleanId) + "/edit";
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

  function getInitials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "PT";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function setSessionSyncState(text, spinning) {
    const txt = document.getElementById("editorSyncText");
    const sp = document.getElementById("editorSpinner");
    if (txt) txt.textContent = text;
    if (sp) sp.classList.toggle("hidden", !spinning);
  }

  function renderUserHeader(user) {
    const u = user || {};
    const displayName = u.namaLengkap || u.nama || u.name || u.username || "Staf Sekolah";
    const roleText = u.jabatan || u.role || "PTK";

    const nameEl = document.getElementById("editorUserName");
    const roleEl = document.getElementById("editorUserRole");
    if (nameEl) nameEl.textContent = displayName;
    if (roleEl) roleEl.textContent = roleText;

    const sessionBar = document.querySelector(".dash-session-bar");
    if (!sessionBar) return;

    let accountWrap = sessionBar.querySelector(".surat-header-account");
    if (!accountWrap) {
      accountWrap = document.createElement("div");
      accountWrap.className = "surat-header-account";
      const metaEl = document.querySelector(".dash-profile-meta");
      if (metaEl && metaEl.parentNode === sessionBar) {
        const avatarDiv = document.createElement("div");
        avatarDiv.id = "editorUserAvatar";
        avatarDiv.className = "surat-header-avatar";
        avatarDiv.setAttribute("aria-hidden", "true");
        accountWrap.appendChild(avatarDiv);
        accountWrap.appendChild(metaEl);
        sessionBar.insertBefore(accountWrap, sessionBar.firstChild);
      }
    }

    const avatarEl = document.getElementById("editorUserAvatar") || accountWrap?.querySelector(".surat-header-avatar");
    if (!avatarEl) return;

    const avatarUrl = String(
      u.avatarUrl || u.avatar_url || u.avatar ||
      u.fotoUrl || u.foto_url || u.foto ||
      u.photoUrl || u.photo_url || u.picture || ""
    ).trim();

    avatarEl.textContent = "";
    if (avatarUrl) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = displayName;
      img.referrerPolicy = "no-referrer";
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

  function positionComboListFixed(listEl, anchorEl) {
    if (!listEl || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 800;
    const gap = 4;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    const maxH = Math.max(120, Math.min(240, openUp ? spaceAbove : spaceBelow));

    listEl.style.position = "fixed";
    listEl.style.left = Math.max(8, rect.left) + "px";
    listEl.style.right = "auto";
    listEl.style.width = Math.max(160, rect.width) + "px";
    listEl.style.maxHeight = maxH + "px";
    listEl.style.zIndex = "99999";

    if (openUp) {
      listEl.style.top = "auto";
      listEl.style.bottom = Math.max(8, viewportH - rect.top + gap) + "px";
    } else {
      listEl.style.bottom = "auto";
      listEl.style.top = Math.max(8, rect.bottom + gap) + "px";
    }
  }

  function portalComboList(listEl) {
    if (!listEl) return;
    let anchor = comboPortalAnchors.get(listEl);
    if (!anchor) {
      const parent = listEl.parentNode;
      if (!parent) return;
      const anchorEl =
        parent.querySelector(".surat-select-trigger, .surat-combo-input, input") || parent;
      anchor = { parent: parent, nextSibling: listEl.nextSibling, anchorEl: anchorEl };
      comboPortalAnchors.set(listEl, anchor);
    }
    if (listEl.parentNode !== document.body) {
      document.body.appendChild(listEl);
    }
    positionComboListFixed(listEl, anchor.anchorEl);
  }

  function unportalComboList(listEl) {
    if (!listEl) return;
    const anchor = comboPortalAnchors.get(listEl);
    if (anchor && anchor.parent && listEl.parentNode === document.body) {
      if (anchor.nextSibling && anchor.nextSibling.parentNode === anchor.parent) {
        anchor.parent.insertBefore(listEl, anchor.nextSibling);
      } else {
        anchor.parent.appendChild(listEl);
      }
    }
    listEl.style.position = "";
    listEl.style.left = "";
    listEl.style.right = "";
    listEl.style.top = "";
    listEl.style.bottom = "";
    listEl.style.width = "";
    listEl.style.maxHeight = "";
    listEl.style.zIndex = "";
  }

  function setComboWrapOpenState(listEl, isOpen) {
    const anchor = comboPortalAnchors.get(listEl);
    const wrap = (anchor && anchor.parent && anchor.parent.closest)
      ? anchor.parent.closest(".surat-combo-wrap, .surat-select-wrap")
      : listEl?.closest(".surat-combo-wrap, .surat-select-wrap");

    if (isOpen) {
      if (wrap) wrap.setAttribute("data-combo-open", "true");
      portalComboList(listEl);
    } else {
      if (wrap) wrap.removeAttribute("data-combo-open");
      unportalComboList(listEl);
    }
  }

  function setStatus(msg, isError) {
    const el = document.getElementById("editorStatusBox") || document.getElementById("editorStatusMsg");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isError));
  }

  function getFieldEl(primaryId, fallbackId) {
    return document.getElementById(primaryId) || (fallbackId ? document.getElementById(fallbackId) : null);
  }

  function getSaveButton() {
    return document.getElementById("btnSaveDraftNow") || document.getElementById("btnSaveDraft");
  }

  function getOpenDocsButton() {
    return document.getElementById("btnOpenGoogleDocs") || document.getElementById("btnOpenInGoogleDocs");
  }

  function getFinalizeButton() {
    return document.getElementById("btnFinalizeSurat") || document.getElementById("btnFinalkanSurat");
  }

  function renderSaveMeta() {
    const statusSurat = String(
      (currentDoc && currentDoc.statusSurat) ||
      document.getElementById("editorStatusSurat")?.value ||
      document.getElementById("docStatusSurat")?.textContent ||
      "Draft"
    ).trim();
    const docState = currentDoc && currentDoc.fileId ? "Docs: OK" : "Docs: Pending";
    const text = statusSurat + " • " + (isDirty ? "Menyimpan perubahan..." : lastSavedText) + " • " + docState;

    const el = document.getElementById("editorSaveMeta");
    if (el) {
      el.textContent = text;
      el.classList.toggle("is-dirty", isDirty);
    }
    const lastSavedEl = document.getElementById("editorLastSaved");
    if (lastSavedEl) {
      lastSavedEl.textContent = text;
    }
    const statusDocEl = document.getElementById("docStatusSurat");
    if (statusDocEl) {
      statusDocEl.textContent = statusSurat;
    }
    const fileIdEl = document.getElementById("docFileId");
    if (fileIdEl) {
      fileIdEl.textContent = (currentDoc && currentDoc.fileId) || "-";
    }
  }

  function getAutosaveKey() {
    const id = String((currentDoc && currentDoc.idSurat) || "").trim();
    const no = String(getFieldEl("metaNoSurat", "editorNoSurat")?.value || "").trim();
    return AUTOSAVE_PREFIX + (id || no || "default");
  }

  function persistLocalAutosave() {
    try {
      const payload = collectPayload();
      const snapshot = {
        savedAt: Date.now(),
        savedTime: formatNowTime(),
        doc: Object.assign({}, currentDoc || {}, payload),
        bodyHtml: getEditorBodyHtml(),
        fontName: activeFontFamily || DEFAULT_FONT_FAMILY,
        paperSize: document.getElementById("rtePaperSize")?.value || "A4",
        lineSpacing: activeLineSpacing || "1.5",
        tabStopsMm: tabStopsMm.slice()
      };
      sessionStorage.setItem(getAutosaveKey(), JSON.stringify(snapshot));
      sessionStorage.setItem("portal_active_surat", JSON.stringify(snapshot.doc));
      isDirty = false;
      lastSavedText = "Autosave lokal " + snapshot.savedTime;
      renderSaveMeta();
    } catch (e) {
      renderSaveMeta();
    }
  }

  function markDirty() {
    if (isApplyingEditorData) return;
    isDirty = true;
    renderSaveMeta();
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(persistLocalAutosave, AUTOSAVE_DEBOUNCE_MS);
  }

  function getBodyEditorEl() {
    return document.getElementById("editorBodyInput") || document.getElementById("suratBodyEditor");
  }

  function htmlToPlainText(html) {
    const raw = String(html || "").trim();
    if (!raw) return "";
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(raw, "text/html");
      return String(doc.body.textContent || "").replace(/\s+/g, " ").trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }
  }

  function getEditorBodyHtml() {
    if (editorAdapter && typeof editorAdapter.getHtml === "function") {
      return String(editorAdapter.getHtml() || "");
    }
    const el = getBodyEditorEl();
    if (el && el.isContentEditable) {
      return String(el.innerHTML || "");
    }
    return String(pendingEditorHtml || "");
  }

  function getEditorBodyPlainText() {
    return htmlToPlainText(getEditorBodyHtml());
  }

  function setEditorBodyHtml(html) {
    const cleanHtml = String(html || "");
    pendingEditorHtml = cleanHtml;

    isApplyingEditorData = true;
    try {
      if (editorAdapter && typeof editorAdapter.setHtml === "function") {
        if (String(editorAdapter.getHtml() || "") !== cleanHtml) {
          editorAdapter.setHtml(cleanHtml);
        }
      } else {
        const el = getBodyEditorEl();
        if (el && el.isContentEditable && el.innerHTML !== cleanHtml) {
          el.innerHTML = cleanHtml;
        }
      }
    } finally {
      isApplyingEditorData = false;
    }
  }

  function updateBodyCounter() {
    const counter = document.getElementById("editorBodyCounter");
    if (counter) counter.textContent = getEditorBodyPlainText().length + " karakter";
  }

  function normalizeLineSpacingValue(val) {
    const raw = String(val === undefined || val === null ? "" : val).trim().replace(",", ".");
    const allowed = LINE_SPACING_OPTIONS.map(function (o) { return o.value; });
    if (allowed.indexOf(raw) !== -1) return raw;
    const num = parseFloat(raw);
    if (!Number.isNaN(num)) {
      const clamped = Math.max(1, Math.min(3, num));
      const match = allowed.find(function (v) { return Math.abs(parseFloat(v) - clamped) < 0.02; });
      if (match) return match;
      return String(Math.round(clamped * 100) / 100);
    }
    return "";
  }

  function applyLineSpacingToSelection(spacingValue, opts) {
    const silent = Boolean(opts && opts.silent);
    const valid = normalizeLineSpacingValue(spacingValue) || "1.5";
    activeLineSpacing = valid;

    if (editorAdapter && typeof editorAdapter.setLineHeight === "function") {
      editorAdapter.setLineHeight(valid);
    } else {
      const page = document.getElementById("rtePage");
      if (page) page.style.setProperty("--rte-line-height", valid);
    }

    syncPageBreakGuides();
    if (!silent) markDirty();
  }

  function snapMmValue(rawMm, contentWidthMm, freeDrag) {
    const clamped = Math.max(0, Math.min(contentWidthMm, Number(rawMm) || 0));
    if (freeDrag) return Math.round(clamped * 10) / 10;
    return Math.round(clamped / RULER_SNAP_MM) * RULER_SNAP_MM;
  }

  function insertTabIndentation(reverse) {
    syncSharedTabStops();
    if (editorAdapter && typeof editorAdapter.indentByTab === "function") {
      const handled = editorAdapter.indentByTab({
        reverse: Boolean(reverse),
        tabStopsMm: tabStopsMm.slice(),
        stepMm: TAB_STEP_MM
      });
      if (handled) {
        if (typeof editorAdapter.getSelectionIndentMetrics === "function") {
          const metrics = editorAdapter.getSelectionIndentMetrics();
          rulerIndentState = {
            marginLeftMm: Number(metrics.marginLeftMm) || 0,
            firstLineMm: Number(metrics.firstLineMm) || 0,
            hangingMm: Number(metrics.hangingMm) || 0,
            isListIndent: Boolean(metrics.isListIndent)
          };
          if (typeof rulerRenderFn === "function") rulerRenderFn();
        }
        syncPageBreakGuides();
        markDirty();
      }
      return handled;
    }

    const sel = window.getSelection();
    const editorEl = getBodyEditorEl();
    if (!sel || !sel.rangeCount || !editorEl) return false;

    let block = sel.anchorNode;
    if (block && block.nodeType === Node.TEXT_NODE) block = block.parentElement;
    block = block && block.closest ? block.closest("p, h1, h2, h3, li, td, th, div") : null;
    if (!block || !editorEl.contains(block) || block === editorEl) return false;

    const sortedStops = tabStopsMm.slice();
    const nextMm = sortedStops.length ? sortedStops[0] : TAB_STEP_MM;
    const span = document.createElement("span");
    span.setAttribute("data-tab-stop", "true");
    span.setAttribute("data-tab-stop-mm", String(nextMm));
    span.style.display = "inline-block";
    span.style.width = nextMm + "mm";

    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(span);
    range.setStartAfter(span);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);

    syncPageBreakGuides();
    markDirty();
    return true;
  }

  function bindTabKeyListeners() {
    if (tabKeyCleanup) {
      tabKeyCleanup();
      tabKeyCleanup = null;
    }

    const editorEl = getBodyEditorEl();
    if (!editorEl) return;

    let lastBsAt = 0;
    const onKeydown = function (e) {
      if (e.key === "Tab" || e.keyCode === 9) {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

        // Biarkan Tiptap/ProseMirror menangani Tab di dalam tabel jika adapter tidak menanganinya sendiri
        const inTable = Boolean(e.target && e.target.closest && e.target.closest("table"));
        const hasAdapterTab = Boolean(editorAdapter && typeof editorAdapter.indentByTab === "function");
        if (inTable && !hasAdapterTab) return;

        e.preventDefault();
        e.stopPropagation();

        const handled = insertTabIndentation(Boolean(e.shiftKey));
        if (handled !== false) {
          if (editorAdapter && typeof editorAdapter.getSelectionIndentMetrics === "function") {
            const metrics = editorAdapter.getSelectionIndentMetrics();
            rulerIndentState = {
              marginLeftMm: Number(metrics.marginLeftMm) || 0,
              firstLineMm: Number(metrics.firstLineMm) || 0,
              hangingMm: Number(metrics.hangingMm) || 0,
              isListIndent: Boolean(metrics.isListIndent)
            };
            if (typeof rulerRenderFn === "function") rulerRenderFn();
          }
          syncPageBreakGuides();
          markDirty();
        }
        return;
      }

      if ((e.key === "Backspace" || e.keyCode === 8) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (editorAdapter && typeof editorAdapter.handleBackspaceStep === "function") {
          const now = Date.now();
          const handled = editorAdapter.handleBackspaceStep();
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
            if (now - lastBsAt < 35) return;
            lastBsAt = now;
            if (typeof editorAdapter.getSelectionIndentMetrics === "function") {
              const metrics = editorAdapter.getSelectionIndentMetrics();
              rulerIndentState = {
                marginLeftMm: Number(metrics.marginLeftMm) || 0,
                firstLineMm: Number(metrics.firstLineMm) || 0,
                hangingMm: Number(metrics.hangingMm) || 0,
                isListIndent: Boolean(metrics.isListIndent)
              };
              if (typeof rulerRenderFn === "function") rulerRenderFn();
            }
            syncPageBreakGuides();
            markDirty();
          }
        }
      }
    };

    editorEl.addEventListener("keydown", onKeydown, true);
    tabKeyCleanup = function () {
      editorEl.removeEventListener("keydown", onKeydown, true);
    };
  }

  function ensureTabGuideLine(page) {
    let guide = page.querySelector(".rte-tab-guide-line");
    if (!guide) {
      guide = document.createElement("div");
      guide.className = "rte-tab-guide-line";
      guide.setAttribute("aria-hidden", "true");
      page.appendChild(guide);
    }
    return guide;
  }

  function getPaperWidthMm(page) {
    const paper = String(
      (page && page.getAttribute("data-paper")) ||
      document.getElementById("rtePaperSize")?.value ||
      "A4"
    ).trim().toUpperCase();
    if (paper === "F4" || paper === "FOLIO") return 215;
    if (paper === "LETTER") return 216;
    return 210;
  }

  function computeRulerCalibration(ruler, page) {
    const rulerRect = ruler.getBoundingClientRect();
    const pageRect = page.getBoundingClientRect();
    const editorEl = getBodyEditorEl();
    const editorRect = editorEl ? editorEl.getBoundingClientRect() : null;

    const bodyLeft = editorRect && editorRect.width > 40 ? editorRect.left : (pageRect.left + 75.59);
    const bodyWidth = editorRect && editorRect.width > 40 ? editorRect.width : Math.max(120, pageRect.width - 151.18);
    const contentWidthMm = Math.max(60, getPaperWidthMm(page) - 40);

    const trackLeftPx = bodyLeft - rulerRect.left;
    const trackWidthPx = bodyWidth;

    return {
      rulerRect,
      pageRect,
      bodyLeft,
      bodyWidth,
      contentWidthMm,
      trackLeftPx,
      trackWidthPx
    };
  }

  function createHandleSvg(direction) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 12 8");
    const poly = document.createElementNS(ns, "polygon");
    if (direction === "down") {
      poly.setAttribute("points", "1,1 11,1 6,7");
    } else {
      poly.setAttribute("points", "6,1 11,7 1,7");
    }
    poly.setAttribute("fill", "#ffffff");
    poly.setAttribute("stroke", "#334155");
    poly.setAttribute("stroke-width", "1");
    poly.setAttribute("stroke-linejoin", "round");
    svg.appendChild(poly);
    return svg;
  }

  function renderRulerTicksLayer(track, contentWidthMm) {
    const ticksLayer = document.createElement("div");
    ticksLayer.className = "rte-ruler-ticks";
    const totalCm = Math.floor(contentWidthMm / 10);

    for (let mm = 0; mm <= contentWidthMm; mm += RULER_SNAP_MM) {
      const pct = (mm / contentWidthMm) * 100;
      const isMajor = Math.abs(mm % 10) < 0.01;
      const isMid = !isMajor && Math.abs(mm % 5) < 0.01;

      const tick = document.createElement("div");
      tick.className = "rte-ruler-tick " + (
        isMajor ? "rte-ruler-tick--major" : (isMid ? "rte-ruler-tick--mid" : "rte-ruler-tick--sub")
      );
      tick.style.left = pct + "%";
      ticksLayer.appendChild(tick);

      if (isMajor && mm > 0 && mm / 10 <= totalCm) {
        const lbl = document.createElement("span");
        lbl.className = "rte-ruler-tick-label";
        lbl.style.left = pct + "%";
        lbl.textContent = String(Math.round(mm / 10));
        ticksLayer.appendChild(lbl);
      }
    }

    track.appendChild(ticksLayer);
  }

  function bindTabRuler() {
    const workspace = document.querySelector(".rte-workspace");
    const paperBar = document.querySelector(".rte-paper-bar");
    const page = document.getElementById("rtePage");
    if (!workspace || !page) return;

    syncSharedTabStops();

    let ruler = document.getElementById("rteTabRuler");
    if (!ruler) {
      ruler = document.createElement("div");
      ruler.id = "rteTabRuler";
      ruler.className = "rte-tab-ruler";
      ruler.setAttribute("title", "Ruler MS Word: drag 3 handle indent (snap 0,25 cm, Alt+drag bebas) & Left Tab Stop (titik lompat Tab)");
    }

    if (paperBar) {
      if (ruler.parentNode !== paperBar) {
        paperBar.appendChild(ruler);
      }
    } else if (ruler.parentNode !== workspace) {
      workspace.insertBefore(ruler, workspace.firstChild);
    }

    const guide = ensureTabGuideLine(page);
    const hideGuide = function () {
      guide.classList.remove("is-visible");
    };
    const showGuideAtClientX = function (clientX) {
      const pageRect = page.getBoundingClientRect();
      if (!pageRect.width) return;
      const x = Math.max(0, Math.min(pageRect.width, clientX - pageRect.left));
      guide.style.left = x + "px";
      guide.classList.add("is-visible");
    };

    const renderMarkers = function () {
      ruler.textContent = "";
      const cal = computeRulerCalibration(ruler, page);
      const contentWidthMm = cal.contentWidthMm;

      const shadeLeft = document.createElement("div");
      shadeLeft.className = "rte-ruler-margin-shade";
      shadeLeft.style.left = "0px";
      shadeLeft.style.width = Math.max(0, cal.trackLeftPx) + "px";
      ruler.appendChild(shadeLeft);

      const shadeRight = document.createElement("div");
      shadeRight.className = "rte-ruler-margin-shade";
      shadeRight.style.left = Math.max(0, cal.trackLeftPx + cal.trackWidthPx) + "px";
      shadeRight.style.right = "0px";
      ruler.appendChild(shadeRight);

      const track = document.createElement("div");
      track.className = "rte-ruler-track";
      track.style.position = "absolute";
      track.style.left = cal.trackLeftPx + "px";
      track.style.width = cal.trackWidthPx + "px";
      ruler.appendChild(track);

      renderRulerTicksLayer(track, contentWidthMm);

      const isList = Boolean(rulerIndentState.isListIndent);
      const leftMm = Math.max(0, Number(rulerIndentState.marginLeftMm) || 0);
      const hangDelta = Math.max(0, Number(rulerIndentState.hangingMm) || 0);
      const firstMm = isList
        ? Math.max(0, Number(rulerIndentState.firstLineMm) || 0)
        : Math.max(leftMm, Number(rulerIndentState.firstLineMm) || leftMm);
      const hangMm = isList
        ? Math.max(firstMm, leftMm)
        : Math.max(leftMm, leftMm + hangDelta);

      const clientXToContentMm = function (clientX, freeDrag) {
        const cur = computeRulerCalibration(ruler, page);
        if (!cur.trackWidthPx) return 0;
        const ratio = Math.max(0, Math.min(1, (clientX - cur.bodyLeft) / cur.trackWidthPx));
        return snapMmValue(ratio * cur.contentWidthMm, cur.contentWidthMm, Boolean(freeDrag));
      };

      const makeIndentHandle = function (cls, title, mmValue, svgDir, onDragMm) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rte-indent-handle " + cls;
        btn.style.left = ((mmValue / contentWidthMm) * 100) + "%";
        btn.title = title + " (" + Math.round(mmValue * 10) / 10 + " mm)";

        if (svgDir) {
          btn.appendChild(createHandleSvg(svgDir));
        } else {
          const box = document.createElement("span");
          box.className = "rte-left-box";
          btn.appendChild(box);
        }

        btn.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          btn.classList.add("is-dragging");
          btn.classList.toggle("is-free-drag", Boolean(ev.altKey));

          const onMove = function (moveEv) {
            const freeDrag = Boolean(moveEv.altKey);
            btn.classList.toggle("is-free-drag", freeDrag);
            const nextMm = clientXToContentMm(moveEv.clientX, freeDrag);
            btn.style.left = ((nextMm / contentWidthMm) * 100) + "%";
            btn.dataset.dragMm = String(nextMm);
            const cur = computeRulerCalibration(ruler, page);
            const guideX = cur.bodyLeft - cur.pageRect.left + (nextMm / cur.contentWidthMm) * cur.trackWidthPx;
            guide.style.left = Math.max(0, Math.min(cur.pageRect.width, guideX)) + "px";
            guide.classList.add("is-visible");
          };

          const onUp = function () {
            btn.classList.remove("is-dragging", "is-free-drag");
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            hideGuide();
            if (btn.dataset.dragMm !== undefined) {
              onDragMm(parseFloat(btn.dataset.dragMm) || 0);
            }
          };

          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        });

        track.appendChild(btn);
      };

      makeIndentHandle(
        "rte-indent-handle--first",
        isList ? "Posisi Bullet/Nomor (First-Line)" : "First-Line Indent (segitiga atas)",
        firstMm,
        "down",
        function (nextFirstMm) {
          if (isList) {
            const nextMarker = Math.max(0, nextFirstMm);
            const nextText = Math.max(nextMarker, leftMm);
            rulerIndentState = {
              isListIndent: true,
              marginLeftMm: nextText,
              firstLineMm: nextMarker,
              hangingMm: Math.max(0, nextText - nextMarker)
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({
                leftMm: nextText,
                firstLineMm: nextMarker,
                hangingMm: Math.max(0, nextText - nextMarker)
              });
            }
          } else {
            const nextFirst = Math.max(leftMm, nextFirstMm);
            rulerIndentState = {
              isListIndent: false,
              marginLeftMm: leftMm,
              firstLineMm: nextFirst,
              hangingMm: 0
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({ leftMm: leftMm, firstLineMm: nextFirst, hangingMm: 0 });
            }
          }
          renderMarkers();
          syncPageBreakGuides();
          markDirty();
        }
      );

      makeIndentHandle(
        "rte-indent-handle--hanging",
        isList ? "Batas Teks Daftar (Hanging)" : "Hanging Indent (segitiga bawah)",
        hangMm,
        "up",
        function (nextHangMm) {
          if (isList) {
            const nextText = Math.max(firstMm, nextHangMm);
            rulerIndentState = {
              isListIndent: true,
              marginLeftMm: nextText,
              firstLineMm: firstMm,
              hangingMm: Math.max(0, nextText - firstMm)
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({
                leftMm: nextText,
                firstLineMm: firstMm,
                hangingMm: Math.max(0, nextText - firstMm)
              });
            }
          } else {
            const deltaHang = Math.max(0, nextHangMm - leftMm);
            rulerIndentState = {
              isListIndent: false,
              marginLeftMm: leftMm,
              firstLineMm: leftMm,
              hangingMm: deltaHang
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({ leftMm: leftMm, firstLineMm: leftMm, hangingMm: deltaHang });
            }
          }
          renderMarkers();
          syncPageBreakGuides();
          markDirty();
        }
      );

      makeIndentHandle(
        "rte-indent-handle--left",
        "Left / Block Indent (kotak bawah)",
        leftMm,
        null,
        function (nextLeftMm) {
          const delta = nextLeftMm - leftMm;
          if (isList) {
            const nextMarker = Math.max(0, firstMm + delta);
            const nextText = Math.max(nextMarker, nextLeftMm);
            rulerIndentState = {
              isListIndent: true,
              marginLeftMm: nextText,
              firstLineMm: nextMarker,
              hangingMm: Math.max(0, nextText - nextMarker)
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({
                leftMm: nextText,
                firstLineMm: nextMarker,
                hangingMm: Math.max(0, nextText - nextMarker)
              });
            }
          } else {
            const nextFirst = Math.max(nextLeftMm, firstMm + delta);
            rulerIndentState = {
              isListIndent: false,
              marginLeftMm: nextLeftMm,
              firstLineMm: nextFirst,
              hangingMm: rulerIndentState.hangingMm
            };
            if (editorAdapter && typeof editorAdapter.setRulerIndent === "function") {
              editorAdapter.setRulerIndent({
                leftMm: nextLeftMm,
                firstLineMm: nextFirst,
                hangingMm: rulerIndentState.hangingMm
              });
            }
          }
          renderMarkers();
          syncPageBreakGuides();
          markDirty();
        }
      );

      // Marker Left Tab Stop: murni titik lompat Tab (tidak menggeser handle indent utama)
      tabStopsMm.forEach(function (mm) {
        const marker = document.createElement("button");
        marker.type = "button";
        marker.className = "rte-tab-stop-marker";
        marker.style.left = ((mm / contentWidthMm) * 100) + "%";
        marker.title = "Left Tab " + mm + " mm (titik lompat Tab; drag geser, Alt+drag bebas, klik ganda/tarik keluar hapus)";
        marker.textContent = "L";

        let dragging = false;
        let moved = false;

        marker.addEventListener("dblclick", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          commitBlockTabStops(tabStopsMm.filter(function (v) { return Math.abs(v - mm) > 0.1; }));
          renderMarkers();
        });

        marker.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          dragging = true;
          moved = false;
          marker.classList.toggle("is-free-drag", Boolean(ev.altKey));

          const onMove = function (moveEv) {
            moved = true;
            const freeDrag = Boolean(moveEv.altKey);
            marker.classList.toggle("is-free-drag", freeDrag);
            const nextMm = clientXToContentMm(moveEv.clientX, freeDrag);
            marker.style.left = ((nextMm / contentWidthMm) * 100) + "%";
            marker.dataset.dragMm = String(nextMm);
            showGuideAtClientX(moveEv.clientX);
          };

          const onUp = function (upEv) {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            marker.classList.remove("is-free-drag");
            hideGuide();
            if (!dragging) return;
            dragging = false;

            const rulerRect = ruler.getBoundingClientRect();
            const draggedOut = upEv.clientY < rulerRect.top - 24 || upEv.clientY > rulerRect.bottom + 36;

            if (draggedOut) {
              commitBlockTabStops(tabStopsMm.filter(function (v) { return Math.abs(v - mm) > 0.1; }));
              renderMarkers();
              return;
            }

            if (moved && marker.dataset.dragMm !== undefined) {
              const targetMm = Number(marker.dataset.dragMm);
              const nextList = tabStopsMm.filter(function (v) { return Math.abs(v - mm) > 0.1; });
              if (!nextList.some(function (v) { return Math.abs(v - targetMm) <= 1.2; })) {
                nextList.push(targetMm);
              }
              commitBlockTabStops(nextList);
              renderMarkers();
            }
          });

          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        });

        track.appendChild(marker);
      });
    };

    rulerRenderFn = renderMarkers;

    if (ruler.dataset.bound !== "true") {
      ruler.dataset.bound = "true";
      ruler.addEventListener("mousemove", function (ev) {
        showGuideAtClientX(ev.clientX);
      });
      ruler.addEventListener("mouseleave", hideGuide);
      ruler.addEventListener("click", function (ev) {
        if (ev.target.closest(".rte-indent-handle") || ev.target.closest(".rte-tab-stop-marker")) return;
        const cur = computeRulerCalibration(ruler, page);
        if (!cur.trackWidthPx) return;
        if (ev.clientX < cur.bodyLeft || ev.clientX > cur.bodyLeft + cur.trackWidthPx) return;
        const ratio = Math.max(0, Math.min(1, (ev.clientX - cur.bodyLeft) / cur.trackWidthPx));
        const mm = snapMmValue(ratio * cur.contentWidthMm, cur.contentWidthMm, Boolean(ev.altKey));
        if (mm <= 1) return;
        const exists = tabStopsMm.some(function (v) { return Math.abs(v - mm) <= 1.2; });
        if (!exists) {
          commitBlockTabStops(tabStopsMm.concat(mm));
        }
        // Hanya render ulang marker Left Tab; jangan ubah rulerIndentState
        renderMarkers();
      });
    }

    if (window.__rteSelectionListenerBound !== true) {
      window.__rteSelectionListenerBound = true;
      window.addEventListener("portal:tiptap-selection", function (ev) {
        if (ev && ev.detail) {
          rulerIndentState = {
            marginLeftMm: Number(ev.detail.marginLeftMm) || 0,
            firstLineMm: Number(ev.detail.firstLineMm) || 0,
            hangingMm: Number(ev.detail.hangingMm) || 0,
            isListIndent: Boolean(ev.detail.isListIndent)
          };
          if (Array.isArray(ev.detail.tabStopsMm)) {
            setTabStopsList(ev.detail.tabStopsMm);
          }
          if (typeof rulerRenderFn === "function") rulerRenderFn();
        }
      });
    }

    renderMarkers();
    scheduleStickyToolbarUpdate();
  }

  function updateStickyToolbarPosition() {
    stickyRafId = null;
    const bar = document.querySelector(".rte-paper-bar");
    const workspace = document.querySelector(".rte-workspace");
    if (!bar || !workspace) return;

    const wsRect = workspace.getBoundingClientRect();
    const barHeight = bar.offsetHeight || bar.getBoundingClientRect().height || 0;
    const topOffset = 8;

    const shouldFix = wsRect.top < topOffset && wsRect.bottom > barHeight + 80;
    if (shouldFix) {
      const maxTop = wsRect.bottom - barHeight;
      const fixedTop = Math.min(topOffset, maxTop);
      bar.classList.add("is-fixed-follow");
      bar.style.position = "fixed";
      bar.style.top = fixedTop + "px";
      bar.style.left = wsRect.left + "px";
      bar.style.width = wsRect.width + "px";
      bar.style.zIndex = "80";
      workspace.style.paddingTop = barHeight + "px";
    } else {
      bar.classList.remove("is-fixed-follow");
      bar.style.position = "sticky";
      bar.style.top = "0px";
      bar.style.left = "";
      bar.style.width = "";
      bar.style.zIndex = "30";
      workspace.style.paddingTop = "";
    }
  }

  function scheduleStickyToolbarUpdate() {
    if (stickyRafId !== null) return;
    stickyRafId = window.requestAnimationFrame(updateStickyToolbarPosition);
  }

  function bindRealtimeTableResizeFallback() {
    if (tableResizeCleanup) {
      tableResizeCleanup();
      tableResizeCleanup = null;
    }

    const host = document.querySelector(".rte-editor-host") || getBodyEditorEl();
    if (!host) return;

    let activeDrag = null;

    const onMouseMove = function (e) {
      const editable = getBodyEditorEl();
      if (!editable) return;

      if (activeDrag) {
        if (activeDrag.type === "col") {
          const delta = e.clientX - activeDrag.startX;
          const nextW = Math.max(48, activeDrag.startWidth + delta);
          activeDrag.cell.style.width = nextW + "px";
          activeDrag.cell.style.minWidth = nextW + "px";
        } else if (activeDrag.type === "row") {
          const delta = e.clientY - activeDrag.startY;
          const nextH = Math.max(24, activeDrag.startHeight + delta);
          activeDrag.row.style.height = nextH + "px";
        }
        return;
      }

      const target = e.target && e.target.closest ? e.target.closest("th, td") : null;
      if (!target) {
        editable.style.cursor = "";
        return;
      }
      const rect = target.getBoundingClientRect();
      const nearRight = Math.abs(rect.right - e.clientX) <= 6;
      const nearBottom = Math.abs(rect.bottom - e.clientY) <= 5;

      if (nearRight) editable.style.cursor = "col-resize";
      else if (nearBottom) editable.style.cursor = "row-resize";
      else editable.style.cursor = "";
    };

    const onMouseDown = function (e) {
      const target = e.target && e.target.closest ? e.target.closest("th, td") : null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const nearRight = Math.abs(rect.right - e.clientX) <= 6;
      const nearBottom = Math.abs(rect.bottom - e.clientY) <= 5;

      if (nearRight) {
        e.preventDefault();
        activeDrag = { type: "col", cell: target, startX: e.clientX, startWidth: rect.width };
      } else if (nearBottom) {
        e.preventDefault();
        const row = target.closest("tr");
        activeDrag = { type: "row", row: row, startY: e.clientY, startHeight: row ? row.getBoundingClientRect().height : rect.height };
      }
    };

    const onMouseUp = function () {
      if (!activeDrag) return;
      activeDrag = null;
      syncPageBreakGuides();
      markDirty();
    };

    host.addEventListener("mousemove", onMouseMove);
    host.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);

    tableResizeCleanup = function () {
      host.removeEventListener("mousemove", onMouseMove);
      host.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }

  function getPaperPageHeightMm(pageEl) {
    const paper = String(
      (pageEl && pageEl.getAttribute("data-paper")) ||
      document.getElementById("rtePaperSize")?.value ||
      "A4"
    ).trim().toUpperCase();
    if (paper === "F4" || paper === "FOLIO") return 330;
    if (paper === "LETTER") return 279;
    return 297;
  }

  function syncPageBreakGuides() {
    const page = document.getElementById("rtePage") || document.querySelector(".rte-page");
    if (!page) return;

    let layer = page.querySelector(".rte-page-guides");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "rte-page-guides";
      layer.setAttribute("aria-hidden", "true");
      page.appendChild(layer);
    }

    const pageHeightMm = getPaperPageHeightMm(page);
    const printableHeightMm = Math.max(180, pageHeightMm - 30);
    const totalHeightPx = Math.max(page.scrollHeight || 0, page.clientHeight || 0);

    const probe = document.createElement("div");
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    probe.style.height = printableHeightMm + "mm";
    page.appendChild(probe);
    const printablePagePx = probe.getBoundingClientRect().height || 980;
    probe.remove();

    const kop = page.querySelector(".rte-kop");
    const headerOffsetPx = kop ? (kop.getBoundingClientRect().height + 16) : 0;

    const totalPages = Math.max(1, Math.ceil((totalHeightPx - headerOffsetPx) / printablePagePx));
    layer.textContent = "";

    for (let p = 1; p < totalPages; p++) {
      const yPos = headerOffsetPx + (p * printablePagePx);
      if (yPos >= totalHeightPx - 24) break;

      const line = document.createElement("div");
      line.className = "rte-page-break-line";
      line.style.top = yPos + "px";

      const badge = document.createElement("span");
      badge.className = "rte-page-break-label";
      badge.textContent = "Estimasi Cetak Hal. " + p + " → " + (p + 1);
      line.appendChild(badge);
      layer.appendChild(line);
    }
  }

  function enableFallbackEditable(target) {
    if (fallbackEditorCleanup) {
      fallbackEditorCleanup();
      fallbackEditorCleanup = null;
    }
    target.setAttribute("contenteditable", "true");
    target.setAttribute("data-tiptap-fallback", "true");
    if (pendingEditorHtml) {
      target.innerHTML = pendingEditorHtml;
    }

    const onInput = function () {
      pendingEditorHtml = target.innerHTML;
      updateBodyCounter();
      syncPageBreakGuides();
      markDirty();
    };

    target.addEventListener("input", onInput);
    fallbackEditorCleanup = function () {
      target.removeEventListener("input", onInput);
    };
  }

  async function initTiptapEditor() {
    const target = getBodyEditorEl();
    if (!target) return;

    if (!window.PortalTiptapEditor && window.PortalTiptapEditorReady) {
      await withTimeout(window.PortalTiptapEditorReady, 4500).catch(function () {});
    }

    target.innerHTML = "";
    editorAdapter = null;

    const toolbarHost = document.getElementById("rteToolbarHost");
    const factory = window.PortalTiptapEditor && typeof window.PortalTiptapEditor.mount === "function"
      ? window.PortalTiptapEditor.mount
      : null;

    if (factory) {
      try {
        editorAdapter = await factory({
          element: target,
          toolbarElement: toolbarHost,
          initialHtml: pendingEditorHtml || "<p></p>",
          lineSpacing: activeLineSpacing || "1.5",
          onUpdate: function () {
            updateBodyCounter();
            syncPageBreakGuides();
            markDirty();
          }
        });
      } catch (err) {
        editorAdapter = null;
        setStatus("Adapter Tiptap belum siap, pakai mode kanvas sementara: " + (err?.message || "unknown error"), true);
      }
    }

    if (!editorAdapter) {
      enableFallbackEditable(target);
    }

    bindTabKeyListeners();
    bindTabRuler();
    bindRealtimeTableResizeFallback();
    updateBodyCounter();
    syncPageBreakGuides();

    const pageEl = document.getElementById("rtePage");
    if (pageEl && typeof ResizeObserver === "function") {
      if (pageGuideObserver) pageGuideObserver.disconnect();
      pageGuideObserver = new ResizeObserver(function () {
        if (typeof rulerRenderFn === "function") rulerRenderFn();
        syncPageBreakGuides();
      });
      pageGuideObserver.observe(pageEl);
    }
  }

  function extractCapsTokens(text) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const alpha = words.filter(function (w) { return /[A-Za-z]/.test(w); });
    if (!alpha.length) return [];
    const caps = alpha.filter(function (w) {
      const letters = w.replace(/[^A-Za-z]/g, "");
      return letters.length >= 2 && letters === letters.toUpperCase();
    });
    if (alpha.length >= 3 && (caps.length / alpha.length) >= 0.8) return [];
    return caps.map(function (w) { return w.replace(/[^A-Za-z0-9]/g, "").toUpperCase(); }).filter(Boolean);
  }

  function applyEditorFontFamily(fontFamily) {
    const cleanFont = String(fontFamily || DEFAULT_FONT_FAMILY).trim();
    activeFontFamily = cleanFont;
    const page = document.querySelector(".rte-page");
    if (page) page.style.fontFamily = cleanFont;
  }

  function applyPaperSize(sizeValue) {
    const size = String(sizeValue || "A4").trim().toUpperCase();
    const page = document.querySelector(".rte-page");
    if (!page) return;
    page.setAttribute("data-paper", size);
    page.classList.toggle("is-f4", size === "F4" || size === "FOLIO");
    if (size === "F4" || size === "FOLIO") {
      page.style.minHeight = "330mm";
      page.style.width = "215mm";
    } else if (size === "LETTER") {
      page.style.minHeight = "279mm";
      page.style.width = "216mm";
    } else {
      page.style.minHeight = "297mm";
      page.style.width = "210mm";
    }
    if (typeof rulerRenderFn === "function") rulerRenderFn();
    syncPageBreakGuides();
  }

  function readSessionMasterPihakCache() {
    const now = Date.now();
    if (masterPihakMemoryCache && masterPihakMemoryCache.expiresAt > now) {
      return masterPihakMemoryCache.items;
    }
    try {
      const raw = sessionStorage.getItem(MASTER_PIHAK_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items) || Number(parsed.expiresAt || 0) <= now) {
        sessionStorage.removeItem(MASTER_PIHAK_STORAGE_KEY);
        return null;
      }
      masterPihakMemoryCache = parsed;
      return parsed.items;
    } catch (e) {
      return null;
    }
  }

  function writeSessionMasterPihakCache(items) {
    const payload = {
      items: Array.isArray(items) ? items : [],
      expiresAt: Date.now() + MASTER_PIHAK_TTL_MS
    };
    masterPihakMemoryCache = payload;
    try {
      sessionStorage.setItem(MASTER_PIHAK_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function normalizePihakItem(raw) {
    const it = raw || {};
    const idEntitas = String(it.idEntitas || it.ID_Entitas || "").trim();
    const kategori = String(it.kategori || it.Kategori || "UMUM").trim().toUpperCase();
    const namaResmi = String(it.namaResmi || it.Nama_Resmi || "").trim();
    const singkatanResmi = String(it.singkatanResmi || it.Singkatan_Resmi || "").trim();
    const modeTampilRaw = String(it.modeTampil || it.Mode_Tampil || "").trim();
    const modeTampil = /^singkatan/i.test(modeTampilRaw) ? "Singkatan_Resmi" : "Nama_Resmi";
    const labelTampil = String(
      it.labelTampil ||
      (modeTampil === "Singkatan_Resmi" ? (singkatanResmi || namaResmi) : (namaResmi || singkatanResmi))
    ).trim();
    const searchText = String(
      it.searchText ||
      [idEntitas, kategori, namaResmi, singkatanResmi, labelTampil].filter(Boolean).join(" ")
    ).toLowerCase();

    return {
      idEntitas: idEntitas,
      kategori: kategori,
      namaResmi: namaResmi || singkatanResmi,
      singkatanResmi: singkatanResmi,
      modeTampil: modeTampil,
      labelTampil: labelTampil,
      searchText: searchText
    };
  }

  async function loadMasterPihakTujuan(opts) {
    const forceRefresh = Boolean(opts && opts.forceRefresh);
    if (!forceRefresh) {
      const cached = readSessionMasterPihakCache();
      if (cached) return cached;
    }
    if (masterPihakLoadingPromise && !forceRefresh) {
      return masterPihakLoadingPromise;
    }
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) return readSessionMasterPihakCache() || [];

    masterPihakLoadingPromise = (async function () {
      try {
        const res = await callApi("getMasterPihakTujuan", token, { forceRefresh: forceRefresh });
        const list = Array.isArray(res && res.data) ? res.data.map(normalizePihakItem) : [];
        writeSessionMasterPihakCache(list);
        return list;
      } catch (e) {
        return readSessionMasterPihakCache() || [];
      } finally {
        masterPihakLoadingPromise = null;
      }
    })();

    return masterPihakLoadingPromise;
  }

  function bindFlexiblePihakCombobox(inputId, categories) {
    const input = document.getElementById(inputId);
    if (!input || input.dataset.pihakBound === "true") return;
    input.dataset.pihakBound = "true";

    const parent = input.parentNode;
    if (!parent) return;

    const wrapper = document.createElement("div");
    wrapper.className = "surat-combo-wrap surat-pihak-combo-wrap";
    wrapper.style.position = "relative";
    parent.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    const listEl = document.createElement("ul");
    listEl.className = "surat-combo-list hidden";
    listEl.setAttribute("role", "listbox");
    wrapper.appendChild(listEl);

    const render = function (query) {
      const items = readSessionMasterPihakCache() || [];
      const q = String(query || "").trim().toLowerCase();
      const scoped = items.filter(function (it) {
        if (!it.labelTampil) return false;
        if (categories && categories.indexOf(it.kategori) === -1) return false;
        if (!q) return true;
        return it.searchText.indexOf(q) !== -1;
      });

      listEl.textContent = "";
      if (!scoped.length) {
        const emptyLi = document.createElement("li");
        emptyLi.className = "surat-combo-empty";
        emptyLi.textContent = q
          ? "Tidak ada di master — ketikan bebas tetap dipakai."
          : "Master kosong — ketik manual tetap bisa.";
        listEl.appendChild(emptyLi);
        return;
      }

      scoped.slice(0, 30).forEach(function (it, idx) {
        const li = document.createElement("li");
        li.className = "surat-combo-option" + (idx === 0 ? " is-active" : "");

        const main = document.createElement("div");
        main.textContent = it.labelTampil;
        li.appendChild(main);

        const metaParts = [];
        if (it.kategori) metaParts.push(it.kategori);
        if (it.idEntitas) metaParts.push(it.idEntitas);
        if (metaParts.length) {
          const sub = document.createElement("small");
          sub.className = "surat-combo-sub";
          sub.textContent = metaParts.join(" • ");
          li.appendChild(sub);
        }

        li.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          input.value = it.labelTampil;
          listEl.classList.add("hidden");
          setComboWrapOpenState(listEl, false);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        listEl.appendChild(li);
      });
    };

    input.setAttribute("autocomplete", "off");
    input.addEventListener("focus", async function () {
      closeCustomDropdowns(null);
      render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
      await loadMasterPihakTujuan({ forceRefresh: false });
      if (document.activeElement === input) {
        render(input.value);
        portalComboList(listEl);
      }
    });
    input.addEventListener("input", function () {
      render(input.value);
      listEl.classList.remove("hidden");
      setComboWrapOpenState(listEl, true);
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        listEl.classList.add("hidden");
        setComboWrapOpenState(listEl, false);
      }, 150);
    });
  }

  function closeCustomDropdowns(exceptId) {
    [
      { list: "editorJenisSuratList", trigger: "editorJenisSuratTrigger" },
      { list: "editorFormatTemplateList", trigger: "editorFormatTemplateTrigger" }
    ].forEach(function (cfg) {
      if (exceptId && cfg.list === exceptId) return;
      const list = document.getElementById(cfg.list);
      list?.classList.add("hidden");
      setComboWrapOpenState(list, false);
      document.getElementById(cfg.trigger)?.setAttribute("aria-expanded", "false");
    });
  }

  function renderSelectDropdown(cfg) {
    const sel = document.getElementById(cfg.selectId);
    const list = document.getElementById(cfg.listId);
    const lbl = document.getElementById(cfg.labelId);
    if (!sel || !list) return;
    const active = cfg.options.find(function (o) { return o.value === sel.value; }) || cfg.options[0];
    if (lbl && active) lbl.textContent = active.label;
    list.textContent = "";
    cfg.options.forEach(function (opt) {
      const li = document.createElement("li");
      li.className = "surat-combo-option" + (opt.value === sel.value ? " is-active" : "");
      li.textContent = opt.label;
      li.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        sel.value = opt.value;
        renderSelectDropdown(cfg);
        closeCustomDropdowns(null);
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      });
      list.appendChild(li);
    });
  }

  function syncEditorPrefix() {
    const jenis = normalizeJenisSurat(getFieldEl("metaJenisSurat", "editorJenisSurat")?.value);
    const prefix = getDefaultPrefixByJenis(jenis);
    const hidden = document.getElementById("editorPrefixFile");
    const badge = document.getElementById("editorPrefixReadonly");
    if (hidden) hidden.value = prefix;
    if (badge) badge.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function syncEditorJudulVisibility() {
    const jenis = normalizeJenisSurat(getFieldEl("metaJenisSurat", "editorJenisSurat")?.value);
    const format = normalizeFormatTemplate(getFieldEl("metaFormatTemplate", "editorFormatTemplate")?.value);
    const showJudul = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    const fieldJudul = document.getElementById("editorFieldJudulSurat");
    const inputJudul = getFieldEl("metaJudulSurat", "editorJudulSurat");
    if (fieldJudul) fieldJudul.classList.toggle("hidden", !showJudul);
    if (inputJudul && !showJudul) inputJudul.value = "";
  }

  function syncEditorTugasVisibility() {
    const jenis = normalizeJenisSurat(getFieldEl("metaJenisSurat", "editorJenisSurat")?.value);
    const isTugas = jenis === "Surat Tugas";
    const group = document.getElementById("metaTugasGroup") || document.getElementById("editorTugasFields");
    if (group) group.classList.toggle("hidden", !isTugas);
    [
      ["metaTglBerangkat", "editorTanggalBerangkat"],
      ["metaTglKembali", "editorTanggalKembali"],
      ["metaLokasiTugas", "editorLokasiTugas"],
      ["metaYangDitugaskan", "editorYangDitugaskan"]
    ].forEach(function (pair) {
      const el = getFieldEl(pair[0], pair[1]);
      if (el) el.disabled = !isTugas;
    });
  }

  function syncGoogleDocsActionUI() {
    const fileId = String((currentDoc && currentDoc.fileId) || "").trim();
    const docsUrl = fileId
      ? (String((currentDoc && currentDoc.fileUrl) || "").trim() || buildGoogleDocsUrl(fileId))
      : "";

    if (currentDoc) {
      currentDoc.fileId = fileId;
      currentDoc.fileUrl = docsUrl;
      currentDoc.statusDoc = fileId ? "OK" : "Pending";
    }

    const openBtn = getOpenDocsButton();
    if (openBtn) {
      if (docsUrl) {
        openBtn.href = docsUrl;
        openBtn.classList.remove("is-disabled", "hidden");
        openBtn.removeAttribute("aria-disabled");
      } else {
        openBtn.href = "#";
        openBtn.classList.add("is-disabled", "hidden");
        openBtn.setAttribute("aria-disabled", "true");
      }
    }

    const syncBtn = document.getElementById("btnSyncGoogleDocs");
    if (syncBtn) {
      syncBtn.disabled = isSyncingDoc || isFinalizing;
      syncBtn.textContent = isSyncingDoc
        ? "MENYINKRONKAN..."
        : (fileId ? "Sinkron Ulang Docs" : "Buat / Sinkron Docs");
    }

    const finalBtn = getFinalizeButton();
    if (finalBtn) {
      finalBtn.disabled = isFinalizing || isSyncingDoc;
      finalBtn.textContent = isFinalizing ? "MEMFINALKAN..." : "Finalkan";
    }

    renderSaveMeta();
  }

  function syncEditorSubtitle(jenis, nomor) {
    const subEl = document.getElementById("editorSubtitle");
    if (!subEl) return;

    const statusSurat = String(
      (currentDoc && currentDoc.statusSurat) ||
      document.getElementById("editorStatusSurat")?.value ||
      document.getElementById("docStatusSurat")?.textContent ||
      "Draft"
    ).trim();
    const namaFile = String((currentDoc && currentDoc.namaFile) || "").trim();
    const parts = [jenis];
    if (statusSurat) parts.push("Status: " + statusSurat);
    if (namaFile) {
      parts.push(namaFile);
    } else if (nomor && nomor !== "-") {
      parts.push("No. " + nomor);
    }
    subEl.textContent = parts.join(" • ");
  }

  function syncPaperPreview() {
    const jenis = normalizeJenisSurat(getFieldEl("metaJenisSurat", "editorJenisSurat")?.value);
    const format = normalizeFormatTemplate(getFieldEl("metaFormatTemplate", "editorFormatTemplate")?.value);
    const nomor = String(getFieldEl("metaNoSurat", "editorNoSurat")?.value || "").trim() || "-";
    const tanggal = formatDateId(getFieldEl("metaTanggalSurat", "editorTanggalSurat")?.value || "", { emptyText: "-" });
    const tujuan = String(getFieldEl("metaTujuan", "editorTujuan")?.value || "").trim() || "-";
    const perihal = String(getFieldEl("metaPerihal", "editorPerihal")?.value || "").trim() || "-";
    const judul = String(getFieldEl("metaJudulSurat", "editorJudulSurat")?.value || "").trim() || jenis.toUpperCase();
    const tempat = String(getFieldEl("metaTempatSurat", "editorTempatSurat")?.value || "").trim() || "Sungai Kunyit";
    const kepsek = String(document.getElementById("metaKepsek")?.value || "").trim() || "_______________________";
    const nipKepsek = String(document.getElementById("metaNipKepsek")?.value || "").trim() || "-";
    const tglBerangkat = formatDateId(getFieldEl("metaTglBerangkat", "editorTanggalBerangkat")?.value || "", { emptyText: "-" });
    const tglKembali = formatDateId(getFieldEl("metaTglKembali", "editorTanggalKembali")?.value || "", { emptyText: "-" });
    const lokasiTugas = String(getFieldEl("metaLokasiTugas", "editorLokasiTugas")?.value || "").trim() || "-";
    const yangDitugaskan = String(getFieldEl("metaYangDitugaskan", "editorYangDitugaskan")?.value || "").trim() || "-";

    const showJudul = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    document.getElementById("paperHeaderTengah")?.classList.toggle("hidden", !showJudul);
    document.getElementById("paperHeaderStandar")?.classList.toggle("hidden", showJudul);
    document.getElementById("paperTugasMeta")?.classList.toggle("hidden", jenis !== "Surat Tugas");
    document.getElementById("rteJudulTengah")?.classList.toggle("hidden", !showJudul);
    document.getElementById("rteMetaStandar")?.classList.toggle("hidden", showJudul);

    const setText = function (id, txt) {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };

    syncEditorSubtitle(jenis, nomor);
    setText("paperJudulSurat", judul);
    setText("paperNoSuratTengah", "Nomor: " + nomor);
    setText("paperNoSuratStandar", nomor);
    setText("paperTanggalStandar", tanggal);
    setText("paperPerihalStandar", perihal);
    setText("paperTujuanStandar", tujuan);
    setText("paperRentangTugas", tglBerangkat + " s.d. " + tglKembali);
    setText("paperLokasiTugas", lokasiTugas);
    setText("paperYangDitugaskan", yangDitugaskan);
    setText("paperTempatTanggal", tempat + ", " + tanggal);
    setText("editorDocTitle", (currentDoc && currentDoc.noSuratResmi) || nomor || "Editor Surat");

    setText("rteJudulTengahText", judul);
    setText("rteJudulTengahNomor", "Nomor: " + nomor);
    setText("rteViewNomor", nomor);
    setText("rteViewTanggal", tanggal);
    setText("rteViewPerihal", perihal);
    setText("rteViewTujuan", tujuan);
    setText("rteViewTempat", tempat);
    setText("rteViewTtdTanggal", tanggal);
    setText("rteViewKepsek", kepsek);
    setText("rteViewNip", nipKepsek);
    setText("docNoSurat", (currentDoc && currentDoc.noSuratResmi) || nomor || "-");
    setText("docIdSurat", (currentDoc && currentDoc.idSurat) || "-");
    setText("docNamaFile", (currentDoc && currentDoc.namaFile) || "-");
    syncPageBreakGuides();
  }

  function applyDocToForm(doc) {
    currentDoc = Object.assign({}, doc || {});
    const jenis = normalizeJenisSurat(currentDoc.jenisSurat || currentDoc.Jenis_Surat || "Surat Keluar");
    const format = normalizeFormatTemplate(
      currentDoc.formatTemplate || (jenis === "Surat Keputusan" || jenis === "Surat Tugas" ? "JUDUL_TENGAH" : "STANDAR")
    );
    const fileId = String(currentDoc.fileId || currentDoc.File_ID || "").trim();

    currentDoc.jenisSurat = jenis;
    currentDoc.formatTemplate = format;
    currentDoc.fileId = fileId;
    currentDoc.fileUrl = fileId
      ? (String(currentDoc.fileUrl || currentDoc.File_URL || "").trim() || buildGoogleDocsUrl(fileId))
      : "";
    currentDoc.statusDoc = fileId ? "OK" : "Pending";

    const setVal = function (primaryId, fallbackId, val) {
      const el = getFieldEl(primaryId, fallbackId);
      if (el) el.value = val;
    };

    isApplyingEditorData = true;
    try {
      setVal("metaJenisSurat", "editorJenisSurat", jenis);
      setVal("metaFormatTemplate", "editorFormatTemplate", format);
      setVal("metaNoSurat", "editorNoSurat", String(currentDoc.noSuratResmi || currentDoc.No_Surat_Resmi || ""));
      setVal("metaTanggalSurat", "editorTanggalSurat", String(currentDoc.tanggalSurat || currentDoc.Tanggal_Surat || "").slice(0, 10));
      setVal("metaTujuan", "editorTujuan", String(currentDoc.tujuan || currentDoc.Tujuan_Atau_Asal || ""));
      setVal("metaPerihal", "editorPerihal", String(currentDoc.perihal || currentDoc.Perihal || ""));
      setVal("metaJudulSurat", "editorJudulSurat", String(currentDoc.judulSurat || currentDoc.Judul_Surat || ""));
      setVal("metaTempatSurat", "editorTempatSurat", String(currentDoc.tempatSurat || "Sungai Kunyit"));
      setVal("metaKepsek", null, String(currentDoc.namaKepsek || currentDoc.Nama_Kepala_Sekolah || ""));
      setVal("metaNipKepsek", null, String(currentDoc.nipKepsek || currentDoc.NIP_Kepala_Sekolah || ""));
      setVal("editorStatusSurat", null, String(currentDoc.statusSurat || currentDoc.Status_Surat || "Draft"));
      setVal("metaTglBerangkat", "editorTanggalBerangkat", String(currentDoc.tanggalBerangkat || currentDoc.Tanggal_Berangkat || "").slice(0, 10));
      setVal("metaTglKembali", "editorTanggalKembali", String(currentDoc.tanggalKembali || currentDoc.Tanggal_Kembali || "").slice(0, 10));
      setVal("metaLokasiTugas", "editorLokasiTugas", String(currentDoc.lokasiTugas || currentDoc.Lokasi_Tugas || ""));
      setVal("metaYangDitugaskan", "editorYangDitugaskan", String(currentDoc.yangDitugaskan || currentDoc.Yang_Ditugaskan || ""));

      renderSelectDropdown({
        selectId: "editorJenisSurat",
        listId: "editorJenisSuratList",
        triggerId: "editorJenisSuratTrigger",
        labelId: "editorJenisSuratLabel",
        options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
      });
      renderSelectDropdown({
        selectId: "editorFormatTemplate",
        listId: "editorFormatTemplateList",
        triggerId: "editorFormatTemplateTrigger",
        labelId: "editorFormatTemplateLabel",
        options: FORMAT_TEMPLATE_OPTIONS
      });

      syncEditorPrefix();
      syncEditorJudulVisibility();
      syncEditorTugasVisibility();
      syncGoogleDocsActionUI();
      syncPaperPreview();

      try {
        const rawAuto = sessionStorage.getItem(getAutosaveKey());
        if (rawAuto) {
          const auto = JSON.parse(rawAuto);
          if (auto && auto.bodyHtml !== undefined) {
            setEditorBodyHtml(auto.bodyHtml);
          } else if (currentDoc.bodyHtml) {
            setEditorBodyHtml(currentDoc.bodyHtml);
          }

          if (auto && Array.isArray(auto.tabStopsMm)) {
            setTabStopsList(auto.tabStopsMm);
          }
          const paperSel = document.getElementById("rtePaperSize");
          if (paperSel && auto && auto.paperSize) paperSel.value = auto.paperSize;
          applyPaperSize(paperSel?.value || "A4");
          const savedFont = (auto && auto.fontName) || currentDoc.fontName || activeFontFamily || DEFAULT_FONT_FAMILY;
          applyEditorFontFamily(savedFont);
          activeLineSpacing = (auto && auto.lineSpacing) || "1.5";
          applyLineSpacingToSelection(activeLineSpacing, { silent: true });

          if (auto && auto.savedTime) {
            lastSavedText = "Autosave lokal " + auto.savedTime;
          }
        } else {
          setEditorBodyHtml(currentDoc.bodyHtml || "");
          applyEditorFontFamily(currentDoc.fontName || activeFontFamily || DEFAULT_FONT_FAMILY);
          applyPaperSize(document.getElementById("rtePaperSize")?.value || "A4");
          activeLineSpacing = normalizeLineSpacingValue(currentDoc.lineSpacing) || "1.5";
          applyLineSpacingToSelection(activeLineSpacing, { silent: true });
          lastSavedText = "Siap diedit";
        }
      } catch (e) {
        lastSavedText = "Siap diedit";
      }
    } finally {
      isApplyingEditorData = false;
    }

    bindTabRuler();
    updateBodyCounter();
    syncPageBreakGuides();
    isDirty = false;
    renderSaveMeta();
  }

  function collectPayload(overrideStatus) {
    const user = getUser();
    const actor = user.namaLengkap || user.nama || user.username || "PTK";
    const jenis = normalizeJenisSurat(getFieldEl("metaJenisSurat", "editorJenisSurat")?.value);
    const fileId = String((currentDoc && currentDoc.fileId) || "").trim();
    const perihal = String(getFieldEl("metaPerihal", "editorPerihal")?.value || "").trim();
    const judulSurat = String(getFieldEl("metaJudulSurat", "editorJudulSurat")?.value || "").trim();
    const statusSurat = String(
      overrideStatus ||
      document.getElementById("editorStatusSurat")?.value ||
      document.getElementById("docStatusSurat")?.textContent ||
      "Draft"
    ).trim();

    return {
      idSurat: String((currentDoc && currentDoc.idSurat) || "").trim(),
      fileId: fileId,
      fileUrl: fileId ? buildGoogleDocsUrl(fileId) : "",
      jenisSurat: jenis,
      formatTemplate: normalizeFormatTemplate(getFieldEl("metaFormatTemplate", "editorFormatTemplate")?.value),
      prefixFile: syncEditorPrefix(),
      noSuratResmi: String(getFieldEl("metaNoSurat", "editorNoSurat")?.value || "").trim(),
      tanggalSurat: String(getFieldEl("metaTanggalSurat", "editorTanggalSurat")?.value || "").trim(),
      tujuan: String(getFieldEl("metaTujuan", "editorTujuan")?.value || "").trim(),
      perihal: perihal,
      judulSurat: judulSurat,
      capsTokens: extractCapsTokens(perihal || judulSurat),
      tempatSurat: String(getFieldEl("metaTempatSurat", "editorTempatSurat")?.value || "").trim(),
      namaKepsek: String(document.getElementById("metaKepsek")?.value || "").trim(),
      nipKepsek: String(document.getElementById("metaNipKepsek")?.value || "").trim(),
      statusSurat: statusSurat,
      tanggalBerangkat: jenis === "Surat Tugas" ? String(getFieldEl("metaTglBerangkat", "editorTanggalBerangkat")?.value || "").trim() : "",
      tanggalKembali: jenis === "Surat Tugas" ? String(getFieldEl("metaTglKembali", "editorTanggalKembali")?.value || "").trim() : "",
      lokasiTugas: jenis === "Surat Tugas" ? String(getFieldEl("metaLokasiTugas", "editorLokasiTugas")?.value || "").trim() : "",
      yangDitugaskan: jenis === "Surat Tugas" ? String(getFieldEl("metaYangDitugaskan", "editorYangDitugaskan")?.value || "").trim() : "",
      lineSpacing: activeLineSpacing,
      fontName: activeFontFamily,
      bodyPlainText: getEditorBodyPlainText(),
      bodyHtml: getEditorBodyHtml(),
      Diubah_Oleh: actor
    };
  }

  async function saveDraft(opts) {
    const silent = Boolean(opts && opts.silent);
    const overrideStatus = opts && opts.statusSurat ? opts.statusSurat : undefined;
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) return false;

    if (autosaveTimer) clearTimeout(autosaveTimer);
    const payload = collectPayload(overrideStatus);
    const btnSave = getSaveButton();
    if (btnSave) btnSave.disabled = true;
    try {
      const res = await callApi("simpanDrafSurat", token, { data: payload });
      if (res && res.ok === false) {
        throw new Error(res.message || "Gagal menyimpan draf surat.");
      }
      currentDoc = Object.assign({}, currentDoc || {}, payload);
      const statusEl = document.getElementById("editorStatusSurat");
      if (statusEl) statusEl.value = payload.statusSurat;
      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(currentDoc)); } catch (e) {}
      isDirty = false;
      lastSavedText = "Tersimpan " + formatNowTime();
      renderSaveMeta();
      syncPaperPreview();
      if (!silent) setStatus("Draf surat berhasil disimpan.", false);
      return true;
    } catch (err) {
      if (!silent) setStatus(err?.message || "Gagal menyimpan draf surat.", true);
      return false;
    } finally {
      if (btnSave) btnSave.disabled = false;
    }
  }

  async function syncGoogleDoc(payloadOverride) {
    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) {
      setStatus("Sesi login tidak ditemukan untuk membuat Google Docs.", true);
      return null;
    }

    const payload = payloadOverride || collectPayload();
    const existingId = String((currentDoc && currentDoc.fileId) || payload.fileId || "").trim();
    isSyncingDoc = true;
    syncGoogleDocsActionUI();
    setStatus(existingId ? "Menyinkronkan Google Docs..." : "Membuat Google Docs dari template...", false);

    try {
      const res = await callApi("generateDocSurat", token, { data: payload });
      if (res && res.ok === false) {
        throw new Error(res.message || "Gagal membuat/sinkronisasi Google Docs.");
      }
      const data = (res && res.data) || {};
      const fileId = String(data.fileId || existingId || "").trim();
      const fileUrl = String(data.fileUrl || "").trim() || buildGoogleDocsUrl(fileId);

      currentDoc = Object.assign({}, currentDoc || {}, payload, {
        fileId: fileId,
        fileUrl: fileUrl,
        namaFile: String(data.namaFile || (currentDoc && currentDoc.namaFile) || "").trim(),
        statusDoc: fileId ? "OK" : "Pending"
      });
      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(currentDoc)); } catch (e) {}

      const url = new URL(window.location.href);
      if (fileId) url.searchParams.set("docId", fileId);
      if (currentDoc.idSurat) url.searchParams.set("id", currentDoc.idSurat);
      window.history.replaceState({}, "", url.toString());

      syncPaperPreview();
      return currentDoc;
    } catch (err) {
      setStatus(err?.message || "Gagal menyinkronkan Google Docs.", true);
      return null;
    } finally {
      isSyncingDoc = false;
      syncGoogleDocsActionUI();
    }
  }

  async function finalkanSurat() {
    if (isFinalizing || isSyncingDoc) return;
    isFinalizing = true;
    syncGoogleDocsActionUI();

    try {
      const saved = await saveDraft({ silent: true, statusSurat: "Final" });
      if (!saved) {
        setStatus("Gagal menyimpan status Final sebelum generate Google Docs.", true);
        return;
      }

      const synced = await syncGoogleDoc(collectPayload("Final"));
      if (!synced || !synced.fileId) {
        setStatus("Status tersimpan Final, tetapi pembuatan Google Docs gagal.", true);
        return;
      }

      setStatus("Surat berhasil difinalkan dan Google Docs sudah tergenerate.", false);
    } finally {
      isFinalizing = false;
      syncGoogleDocsActionUI();
    }
  }

  async function copyToClipboard(text, label) {
    const clean = String(text || "").trim();
    if (!clean || clean === "-") {
      setStatus(label + " belum tersedia untuk disalin.", true);
      return;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(clean);
      } else {
        const tmp = document.createElement("textarea");
        tmp.value = clean;
        tmp.style.position = "fixed";
        tmp.style.opacity = "0";
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        document.body.removeChild(tmp);
      }
      setStatus(label + " berhasil disalin: " + clean, false);
    } catch (e) {
      setStatus("Gagal menyalin " + label.toLowerCase() + ".", true);
    }
  }

  function resolveInitialDoc() {
    const params = new URLSearchParams(window.location.search);
    const qId = String(params.get("id") || "").trim();
    const qDocId = String(params.get("docId") || "").trim();
    const qNo = String(params.get("no") || "").trim();

    let sessionDoc = null;
    try {
      const raw = sessionStorage.getItem("portal_active_surat");
      if (raw) sessionDoc = JSON.parse(raw);
    } catch (e) {}

    if (sessionDoc && (!qId || sessionDoc.idSurat === qId || !sessionDoc.idSurat)) {
      if (qDocId && !sessionDoc.fileId) sessionDoc.fileId = qDocId;
      if (qNo && !sessionDoc.noSuratResmi) sessionDoc.noSuratResmi = qNo;
      return sessionDoc;
    }
    return {
      idSurat: qId,
      fileId: qDocId,
      noSuratResmi: qNo,
      jenisSurat: "Surat Keluar",
      formatTemplate: "STANDAR",
      statusSurat: "Draft"
    };
  }

  async function hydrateDocFromBackendIfNeeded(initialDoc) {
    const doc = initialDoc || {};
    const idSurat = String(doc.idSurat || "").trim();
    const noSurat = String(doc.noSuratResmi || "").trim();
    const hasRichData = Boolean(doc.perihal || doc.tujuan || doc.namaFile || doc.bodyHtml);
    if ((!idSurat && !noSurat) || hasRichData) return;

    const callApi = getApiCaller();
    const token = getToken();
    if (!callApi || !token) return;

    try {
      const res = await callApi("getSuratDetail", token, {
        idSurat: idSurat,
        noSuratResmi: noSurat
      });
      const remote = res && (res.data || res.doc || res.surat);
      if (!remote || typeof remote !== "object") return;

      const merged = Object.assign({}, doc, remote);
      if (isDirty) return;
      applyDocToForm(merged);
      try { sessionStorage.setItem("portal_active_surat", JSON.stringify(currentDoc)); } catch (e) {}
    } catch (e) {}
  }

  function bindEditorEvents() {
    bindFlexiblePihakCombobox("metaTujuan", ["INSTANSI", "PEGAWAI", "TOKOH", "UMUM"]);
    bindFlexiblePihakCombobox("metaYangDitugaskan", ["PEGAWAI"]);

    renderSelectDropdown({
      selectId: "editorJenisSurat",
      listId: "editorJenisSuratList",
      triggerId: "editorJenisSuratTrigger",
      labelId: "editorJenisSuratLabel",
      options: JENIS_SURAT_OPTIONS.map(function (v) { return { value: v, label: v }; })
    });
    renderSelectDropdown({
      selectId: "editorFormatTemplate",
      listId: "editorFormatTemplateList",
      triggerId: "editorFormatTemplateTrigger",
      labelId: "editorFormatTemplateLabel",
      options: FORMAT_TEMPLATE_OPTIONS
    });

    document.getElementById("editorJenisSuratTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("editorJenisSuratList");
      const open = list.classList.contains("hidden");
      closeCustomDropdowns(open ? "editorJenisSuratList" : null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.getElementById("editorFormatTemplateTrigger")?.addEventListener("click", function () {
      const list = document.getElementById("editorFormatTemplateList");
      const open = list.classList.contains("hidden");
      closeCustomDropdowns(open ? "editorFormatTemplateList" : null);
      list.classList.toggle("hidden", !open);
      setComboWrapOpenState(list, open);
      this.setAttribute("aria-expanded", open ? "true" : "false");
    });

    const onJenisChange = function () {
      syncEditorPrefix();
      syncEditorJudulVisibility();
      syncEditorTugasVisibility();
      syncPaperPreview();
      markDirty();
    };
    document.getElementById("metaJenisSurat")?.addEventListener("change", onJenisChange);
    document.getElementById("editorJenisSurat")?.addEventListener("change", onJenisChange);

    const onFormatChange = function () {
      syncEditorJudulVisibility();
      syncPaperPreview();
      markDirty();
    };
    document.getElementById("metaFormatTemplate")?.addEventListener("change", onFormatChange);
    document.getElementById("editorFormatTemplate")?.addEventListener("change", onFormatChange);

    [
      ["metaNoSurat", "editorNoSurat"],
      ["metaTanggalSurat", "editorTanggalSurat"],
      ["metaTujuan", "editorTujuan"],
      ["metaPerihal", "editorPerihal"],
      ["metaJudulSurat", "editorJudulSurat"],
      ["metaTempatSurat", "editorTempatSurat"],
      ["metaKepsek", null],
      ["metaNipKepsek", null],
      ["editorStatusSurat", null],
      ["metaTglBerangkat", "editorTanggalBerangkat"],
      ["metaTglKembali", "editorTanggalKembali"],
      ["metaLokasiTugas", "editorLokasiTugas"],
      ["metaYangDitugaskan", "editorYangDitugaskan"]
    ].forEach(function (pair) {
      const el = getFieldEl(pair[0], pair[1]);
      if (!el) return;
      el.addEventListener("input", function () {
        syncPaperPreview();
        markDirty();
      });
      el.addEventListener("change", function () {
        syncPaperPreview();
        markDirty();
      });
    });

    document.getElementById("rtePaperSize")?.addEventListener("change", function (e) {
      applyPaperSize(e.target.value);
      persistLocalAutosave();
    });

    getSaveButton()?.addEventListener("click", function () {
      saveDraft({ silent: false });
    });

    document.getElementById("btnSyncGoogleDocs")?.addEventListener("click", async function () {
      await saveDraft({ silent: true });
      const synced = await syncGoogleDoc(collectPayload());
      if (synced && synced.fileId) setStatus("Google Docs tersinkronisasi.", false);
    });

    getFinalizeButton()?.addEventListener("click", finalkanSurat);

    document.getElementById("btnCopyNoSurat")?.addEventListener("click", function () {
      const no = document.getElementById("docNoSurat")?.textContent || getFieldEl("metaNoSurat", "editorNoSurat")?.value || "";
      copyToClipboard(no, "Nomor surat");
    });

    document.getElementById("btnCopyNamaFile")?.addEventListener("click", function () {
      const namaFile = document.getElementById("docNamaFile")?.textContent || (currentDoc && currentDoc.namaFile) || "";
      copyToClipboard(namaFile, "Nama file");
    });

    const openBtn = getOpenDocsButton();
    openBtn?.addEventListener("click", function (e) {
      const existingId = String((currentDoc && currentDoc.fileId) || "").trim();
      if (existingId) return;
      e.preventDefault();
      setStatus("Google Docs belum dibuat. Klik Finalkan untuk men-generate dokumen.", true);
    });

    document.getElementById("btnPrintSurat")?.addEventListener("click", function () {
      persistLocalAutosave();
      window.print();
    });

    window.addEventListener("beforeprint", function () {
      const page = document.getElementById("rtePage");
      if (page) page.setAttribute("data-print-spacing", activeLineSpacing);
    });

    window.addEventListener("afterprint", function () {
      syncPageBreakGuides();
    });

    window.addEventListener("beforeunload", function (e) {
      if (isDirty) {
        persistLocalAutosave();
        e.preventDefault();
        e.returnValue = "";
      }
    });

    document.getElementById("btnLogout")?.addEventListener("click", function () {
      window.PortalAuth?.logout?.();
    });

    function repositionOpenLists() {
      comboPortalAnchors.forEach(function (anchor, listEl) {
        if (listEl && !listEl.classList.contains("hidden") && listEl.parentNode === document.body) {
          positionComboListFixed(listEl, anchor.anchorEl);
        }
      });
    }
    window.addEventListener("resize", function () {
      repositionOpenLists();
      if (typeof rulerRenderFn === "function") rulerRenderFn();
      syncPageBreakGuides();
      scheduleStickyToolbarUpdate();
    });
    document.addEventListener("scroll", function () {
      repositionOpenLists();
      scheduleStickyToolbarUpdate();
    }, true);
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        reject(new Error("Timeout verifikasi sesi"));
      }, ms);
      Promise.resolve(promise).then(
        function (val) {
          clearTimeout(timer);
          resolve(val);
        },
        function (err) {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  document.addEventListener("DOMContentLoaded", async function () {
    const cachedUser = getUser();
    if (cachedUser && Object.keys(cachedUser).length) {
      renderUserHeader(cachedUser);
    } else {
      renderUserHeader({ namaLengkap: "Pengguna", jabatan: "PTK" });
    }

    let initialDoc = null;
    try {
      bindEditorEvents();
      initialDoc = resolveInitialDoc();
      applyDocToForm(initialDoc);
      await initTiptapEditor();
      scheduleStickyToolbarUpdate();
    } catch (err) {
      setStatus("Inisialisasi editor mengalami kendala: " + (err?.message || "unknown error"), true);
    }

    if (window.PortalAuth && typeof window.PortalAuth.requireAuth === "function") {
      setSessionSyncState("Memverifikasi sesi...", true);
      try {
        const verifiedUser = await withTimeout(window.PortalAuth.requireAuth(true), AUTH_TIMEOUT_MS);
        if (!verifiedUser) {
          setSessionSyncState("Sesi tidak valid", false);
          return;
        }
        renderUserHeader(verifiedUser);
        setSessionSyncState("Sesi terverifikasi • Editor siap", false);
      } catch (err) {
        const fallbackUser = getUser();
        if (fallbackUser && getToken()) {
          renderUserHeader(fallbackUser);
          setSessionSyncState("Mode luring / cek sesi tertunda", false);
        } else {
          setSessionSyncState("Gagal memverifikasi sesi", false);
        }
      }
    } else {
      setSessionSyncState("Editor siap", false);
    }

    if (initialDoc) {
      await hydrateDocFromBackendIfNeeded(initialDoc);
    }
    loadMasterPihakTujuan({ forceRefresh: false });
  });
})();
