(function () {
  const JENIS_SURAT_OPTIONS = ["Surat Keluar", "Surat Tugas", "Surat Keputusan"];
  const FORMAT_TEMPLATE_OPTIONS = [
    { value: "STANDAR", label: "Surat Standar" },
    { value: "JUDUL_TENGAH", label: "Surat Judul Tengah" }
  ];
  const FONT_SIZE_OPTIONS = [
    { title: "4 pt", model: "4pt" },
    { title: "6 pt", model: "6pt" },
    { title: "8 pt", model: "8pt" },
    { title: "9 pt", model: "9pt" },
    { title: "10 pt", model: "10pt" },
    { title: "11 pt", model: "11pt" },
    { title: "12 pt", model: "12pt" },
    { title: "14 pt", model: "14pt" },
    { title: "16 pt", model: "16pt" },
    { title: "18 pt", model: "18pt" },
    { title: "20 pt", model: "20pt" },
    { title: "24 pt", model: "24pt" },
    { title: "28 pt", model: "28pt" },
    { title: "36 pt", model: "36pt" },
    { title: "48 pt", model: "48pt" },
    { title: "72 pt", model: "72pt" },
    { title: "96 pt", model: "96pt" },
    { title: "120 pt", model: "120pt" },
    { title: "144 pt", model: "144pt" }
  ];
  const FONT_FAMILY_OPTIONS = [
    { label: "Default", model: "default" },
    { label: "Times New Roman", model: "Times New Roman, Times, serif" },
    { label: "Cambria", model: "Cambria, Georgia, serif" },
    { label: "Bookman Old Style", model: '"Bookman Old Style", "URW Bookman", Georgia, serif' },
    { label: "Georgia", model: "Georgia, serif" },
    { label: "Garamond", model: "Garamond, 'Times New Roman', serif" },
    { label: "Arial", model: "Arial, Helvetica, sans-serif" },
    { label: "Calibri", model: "Calibri, Arial, sans-serif" },
    { label: "Trebuchet MS", model: '"Trebuchet MS", Helvetica, sans-serif' },
    { label: "Courier New", model: '"Courier New", Courier, monospace' }
  ];
  const LINE_SPACING_OPTIONS = [
    { value: "1", label: "Spasi 1,0" },
    { value: "1.15", label: "Spasi 1,15" },
    { value: "1.5", label: "Spasi 1,5" },
    { value: "2", label: "Spasi 2,0" }
  ];
  const TAB_STEP_MM = 12.7;
  const PAGE_MARGIN_LEFT_MM = 20;
  const PAGE_MARGIN_RIGHT_MM = 20;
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
  let ckEditorInstance = null;
  let lastSavedText = "Belum ada perubahan";
  let masterPihakMemoryCache = null;
  let masterPihakLoadingPromise = null;
  let autosaveTimer = null;
  let pageGuideObserver = null;
  let activeLineSpacing = "1.5";
  let stickyRafId = null;
  let tableResizeCleanup = null;
  let tabKeyCleanup = null;
  let tabStopsMm = [];
  let activeIndentMode = "firstLine"; // "firstLine" | "hanging" | "left"
  const comboPortalAnchors = new Map();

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
    const el = document.getElementById("editorStatusMsg") || document.getElementById("editorStatusBox");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isError));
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
    const no = String(getFieldEl("editorNoSurat", "metaNoSurat")?.value || "").trim();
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
        fontName: "Times New Roman, Times, serif",
        paperSize: document.getElementById("rtePaperSize")?.value || "A4",
        lineSpacing: activeLineSpacing || "1.5",
        tabStopsMm: tabStopsMm.slice(),
        activeIndentMode: activeIndentMode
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
    return document.getElementById("suratBodyEditor") || document.getElementById("editorBodyInput");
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
    if (ckEditorInstance) {
      return String(ckEditorInstance.getData() || "");
    }
    return String(pendingEditorHtml || "");
  }

  function getEditorBodyPlainText() {
    return htmlToPlainText(getEditorBodyHtml());
  }

  function setEditorBodyHtml(html) {
    const cleanHtml = String(html || "");
    pendingEditorHtml = cleanHtml;
    if (!ckEditorInstance) return;

    const current = String(ckEditorInstance.getData() || "");
    if (current === cleanHtml) return;

    isApplyingEditorData = true;
    try {
      ckEditorInstance.setData(cleanHtml);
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
      const match = allowed.find(function (v) { return Math.abs(parseFloat(v) - num) < 0.02; });
      if (match) return match;
    }
    return "";
  }

  function parseCssLengthToMm(rawVal) {
    const raw = String(rawVal || "").trim();
    if (!raw) return 0;
    const mmMatch = raw.match(/^(-?[\d.]+)\s*mm$/i);
    if (mmMatch) return Math.round(parseFloat(mmMatch[1]) * 10) / 10;
    const pxMatch = raw.match(/^(-?[\d.]+)\s*px$/i);
    if (pxMatch) return Math.round((parseFloat(pxMatch[1]) / 3.7795) * 10) / 10;
    return 0;
  }

  function registerBlockAttributes(editor) {
    const schema = editor.model.schema;
    const conversion = editor.conversion;

    // Inline tab stop element (model-backed so Undo/Redo tracks it natively)
    if (!schema.isRegistered("rteTabStop")) {
      schema.register("rteTabStop", {
        allowWhere: "$text",
        isInline: true,
        isObject: true,
        allowAttributes: ["tabMm"]
      });
    }

    conversion.for("upcast").elementToElement({
      view: {
        name: "span",
        classes: "rte-tab-stop"
      },
      model: function (viewElement, conversionApi) {
        const mm = parseCssLengthToMm(
          viewElement.getAttribute("data-tab-mm") || viewElement.getStyle("width")
        );
        return conversionApi.writer.createElement("rteTabStop", {
          tabMm: mm > 0 ? mm : TAB_STEP_MM
        });
      }
    });

    conversion.for("editingDowncast").elementToElement({
      model: "rteTabStop",
      view: function (modelItem, conversionApi) {
        const mm = Number(modelItem.getAttribute("tabMm") || TAB_STEP_MM);
        return conversionApi.writer.createUIElement("span", {
          class: "rte-tab-stop",
          "data-tab-mm": String(mm),
          style: "display:inline-block;width:" + mm + "mm;min-width:" + mm + "mm;"
        }, function (domDocument) {
          const domEl = domDocument.createElement("span");
          domEl.className = "rte-tab-stop-inner";
          domEl.textContent = "\u00A0";
          return domEl;
        });
      }
    });

    conversion.for("dataDowncast").elementToElement({
      model: "rteTabStop",
      view: function (modelItem, conversionApi) {
        const mm = Number(modelItem.getAttribute("tabMm") || TAB_STEP_MM);
        return conversionApi.writer.createEmptyElement("span", {
          class: "rte-tab-stop",
          "data-tab-mm": String(mm),
          style: "display:inline-block;width:" + mm + "mm;"
        });
      }
    });

    ["paragraph", "heading1", "heading2", "heading3", "listItem", "tableCell"].forEach(function (blockName) {
      if (schema.isRegistered(blockName)) {
        schema.extend(blockName, {
          allowAttributes: [
            "lineHeight",
            "tabIndentMm",
            "indentLeftMm",
            "firstLineIndentMm",
            "hangingIndentMm"
          ]
        });
      }
    });

    // lineHeight: 100% model-driven (NO manual viewWriter outside model batch)
    conversion.for("upcast").attributeToAttribute({
      view: {
        name: /^(p|h[1-3]|li|td|th)$/,
        styles: {
          "line-height": /.+/
        }
      },
      model: {
        key: "lineHeight",
        value: function (viewElement) {
          return normalizeLineSpacingValue(viewElement.getStyle("line-height"));
        }
      }
    });

    conversion.for("downcast").attributeToAttribute({
      model: {
        key: "lineHeight",
        values: LINE_SPACING_OPTIONS.map(function (o) { return o.value; })
      },
      view: function (val) {
        const norm = normalizeLineSpacingValue(val);
        return norm ? { key: "style", value: { "line-height": norm } } : null;
      }
    });

    // Legacy tabIndentMm upcast -> mapped cleanly to indentLeftMm for backward compatibility
    conversion.for("upcast").attributeToAttribute({
      view: {
        name: /^(p|h[1-3]|li|td|th)$/,
        styles: {
          "margin-left": /.+/
        }
      },
      model: {
        key: "indentLeftMm",
        value: function (viewElement) {
          return Math.max(0, parseCssLengthToMm(viewElement.getStyle("margin-left")));
        }
      }
    });

    conversion.for("upcast").attributeToAttribute({
      view: {
        name: /^(p|h[1-3]|li|td|th)$/,
        styles: {
          "text-indent": /.+/
        }
      },
      model: {
        key: "firstLineIndentMm",
        value: function (viewElement) {
          return parseCssLengthToMm(viewElement.getStyle("text-indent"));
        }
      }
    });

    conversion.for("downcast").add(function (dispatcher) {
      const syncIndentStyles = function (evt, data, conversionApi) {
        if (!conversionApi.consumable.consume(data.item, evt.name)) return;
        const block = data.item;
        const viewElement = conversionApi.mapper.toViewElement(block);
        if (!viewElement) return;
        const viewWriter = conversionApi.writer;

        const baseLeft = Number(block.getAttribute("indentLeftMm") || block.getAttribute("tabIndentMm") || 0);
        const hanging = Number(block.getAttribute("hangingIndentMm") || 0);
        const firstLine = Number(block.getAttribute("firstLineIndentMm") || 0);

        if (hanging > 0) {
          const totalLeft = Math.max(0, Math.round((baseLeft + hanging) * 10) / 10);
          const negIndent = -Math.abs(Math.round(hanging * 10) / 10);
          viewWriter.setStyle("padding-left", totalLeft + "mm", viewElement);
          viewWriter.setStyle("text-indent", negIndent + "mm", viewElement);
          viewWriter.removeStyle("margin-left", viewElement);
        } else {
          viewWriter.removeStyle("padding-left", viewElement);
          if (baseLeft > 0) {
            viewWriter.setStyle("margin-left", baseLeft + "mm", viewElement);
          } else {
            viewWriter.removeStyle("margin-left", viewElement);
          }
          if (Math.abs(firstLine) > 0.05) {
            viewWriter.setStyle("text-indent", firstLine + "mm", viewElement);
          } else {
            viewWriter.removeStyle("text-indent", viewElement);
          }
        }
      };

      dispatcher.on("attribute:indentLeftMm", syncIndentStyles, { priority: "high" });
      dispatcher.on("attribute:tabIndentMm", syncIndentStyles, { priority: "high" });
      dispatcher.on("attribute:firstLineIndentMm", syncIndentStyles, { priority: "high" });
      dispatcher.on("attribute:hangingIndentMm", syncIndentStyles, { priority: "high" });
    });
  }

  function getTargetEditableBlocks(editor, attrName) {
    const model = editor.model;
    const blocks = [];
    const seen = new Set();

    const addBlock = function (candidate) {
      if (!candidate || seen.has(candidate)) return;
      if (candidate.is && candidate.is("rootElement")) return;
      const schemaOk = !attrName || model.schema.checkAttribute(candidate, attrName);
      if (schemaOk && (candidate.is("element") || candidate.is("documentFragment"))) {
        seen.add(candidate);
        blocks.push(candidate);
      }
    };

    Array.from(model.document.selection.getSelectedBlocks()).forEach(function (block) {
      addBlock(block);
      let anc = block.parent;
      while (anc && anc !== model.document.getRoot()) {
        if (anc.name === "listItem" || anc.name === "tableCell") {
          addBlock(anc);
        }
        anc = anc.parent;
      }
    });

    if (!blocks.length) {
      const pos = model.document.selection.getFirstPosition();
      let cur = pos ? pos.parent : null;
      while (cur && cur !== model.document.getRoot()) {
        if (cur.is("element")) {
          addBlock(cur);
          break;
        }
        cur = cur.parent;
      }
    }

    return blocks;
  }

  function applyLineSpacingToSelection(editor, spacingValue) {
    if (!editor) return;
    const valid = normalizeLineSpacingValue(spacingValue) || "1.5";
    activeLineSpacing = valid;

    let blocks = getTargetEditableBlocks(editor, "lineHeight");
    const contentBlocks = blocks.filter(function (b) { return b.name !== "tableCell"; });
    if (contentBlocks.length) blocks = contentBlocks;
    if (!blocks.length) return;

    editor.model.change(function (writer) {
      blocks.forEach(function (block) {
        if (editor.model.schema.checkAttribute(block, "lineHeight")) {
          writer.setAttribute("lineHeight", valid, block);
        }
      });
    });

    syncPageBreakGuides();
    markDirty();
  }

  function getSelectedBlocksLineSpacing(editor) {
    if (!editor) return activeLineSpacing;
    const blocks = getTargetEditableBlocks(editor, "lineHeight");
    if (!blocks.length) return activeLineSpacing;
    const vals = blocks.map(function (b) { return String(b.getAttribute("lineHeight") || ""); });
    const first = vals[0];
    if (!first) return "";
    return vals.every(function (v) { return v === first; }) ? first : "mixed";
  }

  function createLineSpacingIconSvg() {
    return (
      '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">' +
      '<path d="M5 4.5L2.8 6.7h1.6v6.6H2.8L5 15.5l2.2-2.2H5.6V6.7h1.6L5 4.5zM9.5 5.5h8v1.6h-8V5.5zm0 3.7h8v1.6h-8V9.2zm0 3.7h8v1.6h-8v-1.6z" fill="currentColor"/>' +
      "</svg>"
    );
  }

  function createLineSpacingToolbarPlugin(editor) {
    return function LineSpacingUIPlugin(pluginEditor) {
      const targetEditor = pluginEditor || editor;
      const ck = window.CKEDITOR || {};
      const createDropdown = ck.createDropdown;
      const addListToDropdown = ck.addListToDropdown;
      const ViewModel = ck.ViewModel;
      const Collection = ck.Collection;

      if (typeof createDropdown !== "function" || typeof addListToDropdown !== "function") {
        return;
      }

      targetEditor.ui.componentFactory.add("lineSpacing", function (locale) {
        const dd = createDropdown(locale);

        const syncTooltip = function () {
          const selVal = getSelectedBlocksLineSpacing(targetEditor);
          if (selVal === "mixed") {
            dd.buttonView.tooltip = "Spasi Baris (Campuran)";
          } else if (selVal) {
            dd.buttonView.tooltip = "Spasi Baris (" + selVal.replace(".", ",") + ")";
          } else {
            dd.buttonView.tooltip = "Spasi Baris";
          }
        };

        dd.buttonView.set({
          label: "Spasi Baris",
          withText: false,
          tooltip: "Spasi Baris"
        });
        dd.buttonView.extendTemplate({
          attributes: {
            class: ["ck-line-spacing-dropdown-btn"]
          }
        });

        const attachIcon = function () {
          const el = dd.buttonView.element;
          if (!el) return;
          let iconHolder = el.querySelector(".rte-line-spacing-icon");
          if (!iconHolder) {
            iconHolder = document.createElement("span");
            iconHolder.className = "rte-line-spacing-icon ck-icon";
            iconHolder.innerHTML = createLineSpacingIconSvg();
            const labelEl = el.querySelector(".ck-button__label");
            if (labelEl) labelEl.style.display = "none";
            el.insertBefore(iconHolder, el.firstChild);
          }
        };

        dd.buttonView.on("render", attachIcon);

        const items = new Collection();
        LINE_SPACING_OPTIONS.forEach(function (opt) {
          const itemModel = new ViewModel({
            label: opt.label,
            withText: true,
            isOn: false
          });
          itemModel.set("spacingValue", opt.value);
          items.add({ type: "button", model: itemModel });
        });

        addListToDropdown(dd, items);

        dd.on("execute", function (evt) {
          const source = evt && evt.source;
          const spacingVal =
            (source && (source.spacingValue || (source.model && source.model.spacingValue))) ||
            "1.5";
          applyLineSpacingToSelection(targetEditor, spacingVal);
          syncTooltip();
        });

        dd.on("change:isOpen", function () {
          if (dd.isOpen) {
            const currentVal = getSelectedBlocksLineSpacing(targetEditor);
            items.forEach(function (item) {
              const model = item && item.model ? item.model : item;
              if (model && model.spacingValue !== undefined) {
                model.isOn = model.spacingValue === currentVal;
              }
            });
          }
        });

        targetEditor.model.document.selection.on("change:range", syncTooltip);
        targetEditor.model.document.on("change:data", syncTooltip);
        syncTooltip();

        return dd;
      });
    };
  }

  function getContentRelativeCursorMm(editor) {
    try {
      const page = document.getElementById("rtePage");
      if (!page) return 0;
      const pageRect = page.getBoundingClientRect();
      const pageWidthMm = parseFloat(page.style.width) || 210;
      if (!pageRect.width) return 0;

      const domSelection = window.getSelection();
      if (!domSelection || !domSelection.rangeCount) return 0;
      const range = domSelection.getRangeAt(0).cloneRange();
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      const x = rect && rect.left ? rect.left : pageRect.left;
      const fromPageMm = ((x - pageRect.left) / pageRect.width) * pageWidthMm;
      return Math.max(0, Math.round((fromPageMm - PAGE_MARGIN_LEFT_MM) * 10) / 10);
    } catch (e) {
      return 0;
    }
  }

  function getSortedTabStopsMm() {
    return tabStopsMm
      .map(function (v) { return Number(v); })
      .filter(function (v) { return Number.isFinite(v) && v > 0; })
      .sort(function (a, b) { return a - b; });
  }

  function isCursorAtBlockStart(editor, block) {
    const sel = editor.model.document.selection;
    if (!sel.isCollapsed) return false;
    const pos = sel.getFirstPosition();
    if (!pos) return false;
    const rangeBefore = editor.model.createRange(editor.model.createPositionAt(block, 0), pos);
    for (const item of rangeBefore.getItems()) {
      if (item.is("$textProxy") && item.data.trim().length > 0) return false;
      if (item.name === "rteTabStop") return false;
    }
    return true;
  }

  function setBlockIndentAttributes(editor, blocks, patch) {
    if (!editor || !blocks || !blocks.length) return;
    editor.model.change(function (writer) {
      blocks.forEach(function (block) {
        Object.keys(patch).forEach(function (attr) {
          if (!editor.model.schema.checkAttribute(block, attr)) return;
          const val = patch[attr];
          if (val === null || val === undefined || (typeof val === "number" && Math.abs(val) < 0.05)) {
            writer.removeAttribute(attr, block);
          } else {
            writer.setAttribute(attr, Math.round(val * 10) / 10, block);
          }
        });
      });
    });
    syncPageBreakGuides();
    markDirty();
  }

  function insertTabIndentation(editor, reverse) {
    if (!editor) return;
    let blocks = getTargetEditableBlocks(editor, null);
    const contentBlocks = blocks.filter(function (b) { return b.name !== "tableCell"; });
    if (contentBlocks.length) blocks = contentBlocks;
    if (!blocks.length) return;

    const primaryBlock = blocks[0];
    const sortedStops = getSortedTabStopsMm();
    const sel = editor.model.document.selection;

    // 1. Reverse (Shift+Tab): remove nearest inline tab stop before cursor, or step back indent
    if (reverse) {
      if (sel.isCollapsed && !isCursorAtBlockStart(editor, primaryBlock)) {
        const pos = sel.getFirstPosition();
        const rangeBefore = editor.model.createRange(editor.model.createPositionAt(primaryBlock, 0), pos);
        let lastTabNode = null;
        for (const item of rangeBefore.getItems()) {
          if (item.name === "rteTabStop") lastTabNode = item;
        }
        if (lastTabNode) {
          editor.model.change(function (writer) {
            writer.remove(lastTabNode);
          });
          syncPageBreakGuides();
          markDirty();
          return;
        }
      }

      editor.model.change(function (writer) {
        blocks.forEach(function (block) {
          if (activeIndentMode === "hanging") {
            const curH = Number(block.getAttribute("hangingIndentMm") || 0);
            const nextH = Math.max(0, Math.round((curH - TAB_STEP_MM) * 10) / 10);
            if (nextH <= 0) writer.removeAttribute("hangingIndentMm", block);
            else writer.setAttribute("hangingIndentMm", nextH, block);
          } else if (activeIndentMode === "left") {
            const curL = Number(block.getAttribute("indentLeftMm") || block.getAttribute("tabIndentMm") || 0);
            const prevL = sortedStops.filter(function (mm) { return mm < curL - 0.5; });
            const nextL = prevL.length ? prevL[prevL.length - 1] : Math.max(0, Math.round((curL - TAB_STEP_MM) * 10) / 10);
            writer.removeAttribute("tabIndentMm", block);
            if (nextL <= 0) writer.removeAttribute("indentLeftMm", block);
            else writer.setAttribute("indentLeftMm", nextL, block);
          } else {
            const curF = Number(block.getAttribute("firstLineIndentMm") || 0);
            const nextF = Math.max(0, Math.round((curF - TAB_STEP_MM) * 10) / 10);
            if (nextF <= 0) writer.removeAttribute("firstLineIndentMm", block);
            else writer.setAttribute("firstLineIndentMm", nextF, block);
          }
        });
      });
      syncPageBreakGuides();
      markDirty();
      return;
    }

    // 2. Forward Tab at start of paragraph -> First-Line / Hanging / Left indent (MS Word style)
    if (sel.isCollapsed && isCursorAtBlockStart(editor, primaryBlock) && primaryBlock.name !== "listItem") {
      editor.model.change(function (writer) {
        blocks.forEach(function (block) {
          if (activeIndentMode === "hanging") {
            const curH = Number(block.getAttribute("hangingIndentMm") || 0);
            const nextH = sortedStops.find(function (mm) { return mm > curH + 0.5; }) ??
              Math.round((curH + TAB_STEP_MM) * 10) / 10;
            writer.setAttribute("hangingIndentMm", nextH, block);
          } else if (activeIndentMode === "left") {
            const curL = Number(block.getAttribute("indentLeftMm") || block.getAttribute("tabIndentMm") || 0);
            const nextL = sortedStops.find(function (mm) { return mm > curL + 0.5; }) ??
              Math.round((curL + TAB_STEP_MM) * 10) / 10;
            writer.removeAttribute("tabIndentMm", block);
            writer.setAttribute("indentLeftMm", nextL, block);
          } else {
            const curF = Number(block.getAttribute("firstLineIndentMm") || 0);
            const nextF = sortedStops.find(function (mm) { return mm > curF + 0.5; }) ??
              Math.round((curF + TAB_STEP_MM) * 10) / 10;
            writer.setAttribute("firstLineIndentMm", nextF, block);
          }
        });
      });
      syncPageBreakGuides();
      markDirty();
      return;
    }

    // 3. Forward Tab mid-line -> insert inline tab stop jumping to next ruler 'L' marker
    const cursorMm = getContentRelativeCursorMm(editor);
    const nextStop = sortedStops.find(function (mm) { return mm > cursorMm + 1.2; });
    const gapMm = nextStop !== undefined
      ? Math.max(4, Math.round((nextStop - cursorMm) * 10) / 10)
      : TAB_STEP_MM;

    editor.model.change(function (writer) {
      const tabEl = writer.createElement("rteTabStop", { tabMm: gapMm });
      editor.model.insertContent(tabEl, sel);
      writer.setSelection(tabEl, "after");
    });

    syncPageBreakGuides();
    markDirty();
  }

  function bindTabKeyListeners(editor) {
    if (tabKeyCleanup) {
      tabKeyCleanup();
      tabKeyCleanup = null;
    }
    if (!editor) return;

    let lastHandledAt = 0;
    const handleTab = function (shiftKey) {
      const now = Date.now();
      if (now - lastHandledAt < 40) return;
      lastHandledAt = now;
      insertTabIndentation(editor, Boolean(shiftKey));
    };

    const onViewKeydown = function (evt, data) {
      const domEv = data && data.domEvent;
      const isTab = (data && data.keyCode === 9) || (domEv && domEv.key === "Tab");
      if (!isTab) return;
      if (data && typeof data.preventDefault === "function") data.preventDefault();
      if (domEv && typeof domEv.preventDefault === "function") domEv.preventDefault();
      if (domEv && typeof domEv.stopPropagation === "function") domEv.stopPropagation();
      if (domEv && typeof domEv.stopImmediatePropagation === "function") domEv.stopImmediatePropagation();
      if (evt && typeof evt.stop === "function") evt.stop();
      handleTab(Boolean((data && data.shiftKey) || (domEv && domEv.shiftKey)));
    };

    editor.editing.view.document.on("keydown", onViewKeydown, { priority: "highest" });

    if (editor.keystrokes && typeof editor.keystrokes.set === "function") {
      try {
        editor.keystrokes.set("Tab", function (data, cancel) {
          if (typeof cancel === "function") cancel();
          handleTab(false);
        }, { priority: "highest" });
        editor.keystrokes.set("Shift+Tab", function (data, cancel) {
          if (typeof cancel === "function") cancel();
          handleTab(true);
        }, { priority: "highest" });
      } catch (e) {}
    }

    const editableEl = editor.ui && editor.ui.view && editor.ui.view.editable
      ? editor.ui.view.editable.element
      : null;

    const onDomKeydown = function (e) {
      if (e.key !== "Tab" && e.keyCode !== 9) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      handleTab(Boolean(e.shiftKey));
    };

    if (editableEl) {
      editableEl.addEventListener("keydown", onDomKeydown, true);
    }

    tabKeyCleanup = function () {
      editor.editing.view.document.off("keydown", onViewKeydown);
      if (editableEl) {
        editableEl.removeEventListener("keydown", onDomKeydown, true);
      }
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

  function getActiveBlockIndentSummary() {
    if (!ckEditorInstance) return { left: 0, firstLine: 0, hanging: 0 };
    const blocks = getTargetEditableBlocks(ckEditorInstance, null);
    const block = blocks.find(function (b) { return b.name !== "tableCell"; }) || blocks[0];
    if (!block) return { left: 0, firstLine: 0, hanging: 0 };
    return {
      left: Number(block.getAttribute("indentLeftMm") || block.getAttribute("tabIndentMm") || 0),
      firstLine: Number(block.getAttribute("firstLineIndentMm") || 0),
      hanging: Number(block.getAttribute("hangingIndentMm") || 0)
    };
  }

  function bindTabRuler() {
    const workspace = document.querySelector(".rte-workspace");
    const paperBar = document.querySelector(".rte-paper-bar");
    const page = document.getElementById("rtePage");
    if (!workspace || !page) return;

    let ruler = document.getElementById("rteTabRuler");
    if (!ruler) {
      ruler = document.createElement("div");
      ruler.id = "rteTabRuler";
      ruler.className = "rte-tab-ruler";
      ruler.setAttribute("title", "Klik ruler untuk Left Tab Stop (L). Drag segitiga/kotak untuk Indent.");
      if (paperBar && paperBar.parentNode === workspace) {
        paperBar.insertAdjacentElement("afterend", ruler);
      } else {
        workspace.insertBefore(ruler, workspace.firstChild);
      }
    }

    const guide = ensureTabGuideLine(page);
    const hideGuide = function () {
      guide.classList.remove("is-visible");
    };
    const showGuideAtMmFromContent = function (contentMm) {
      const pageRect = page.getBoundingClientRect();
      const pageWidthMm = parseFloat(page.style.width) || 210;
      if (!pageRect.width) return;
      const clampedMm = Math.max(0, Math.min(pageWidthMm - PAGE_MARGIN_LEFT_MM - PAGE_MARGIN_RIGHT_MM, contentMm));
      const x = ((PAGE_MARGIN_LEFT_MM + clampedMm) / pageWidthMm) * pageRect.width;
      guide.style.left = x + "px";
      guide.classList.add("is-visible");
    };

    const pageWidthMm = parseFloat(page.style.width) || 210;
    const contentWidthMm = Math.max(60, pageWidthMm - PAGE_MARGIN_LEFT_MM - PAGE_MARGIN_RIGHT_MM);
    const toPct = function (contentMm) {
      return (((PAGE_MARGIN_LEFT_MM + contentMm) / pageWidthMm) * 100) + "%";
    };

    const renderStops = function () {
      ruler.textContent = "";

      // Mode switcher badge on far left of ruler (cycles First-Line / Hanging / Left Indent)
      const modeBtn = document.createElement("button");
      modeBtn.type = "button";
      modeBtn.className = "rte-indent-mode-btn";
      const modeLabels = {
        firstLine: "FL",
        hanging: "HG",
        left: "LM"
      };
      const modeTitles = {
        firstLine: "Mode Tab aktif: First-Line Indent (klik untuk ganti)",
        hanging: "Mode Tab aktif: Hanging Indent (klik untuk ganti)",
        left: "Mode Tab aktif: Left Margin (klik untuk ganti)"
      };
      modeBtn.textContent = modeLabels[activeIndentMode] || "FL";
      modeBtn.title = modeTitles[activeIndentMode] || modeTitles.firstLine;
      modeBtn.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        activeIndentMode =
          activeIndentMode === "firstLine"
            ? "hanging"
            : activeIndentMode === "hanging"
              ? "left"
              : "firstLine";
        renderStops();
        persistLocalAutosave();
      });
      ruler.appendChild(modeBtn);

      const indent = getActiveBlockIndentSummary();
      const firstLinePosMm = indent.hanging > 0
        ? indent.left
        : indent.left + indent.firstLine;
      const hangingPosMm = indent.left + indent.hanging;
      const leftBoxPosMm = indent.left;

      const attachHandleDrag = function (el, kind) {
        el.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();

          const onMove = function (moveEv) {
            const rRect = ruler.getBoundingClientRect();
            if (!rRect.width) return;
            const ratio = Math.max(0, Math.min(1, (moveEv.clientX - rRect.left) / rRect.width));
            const mmFromPage = ratio * pageWidthMm;
            const nextMm = Math.max(
              kind === "firstLine" ? -PAGE_MARGIN_LEFT_MM : 0,
              Math.min(contentWidthMm, Math.round((mmFromPage - PAGE_MARGIN_LEFT_MM) * 2) / 2)
            );
            el.style.left = toPct(nextMm);
            el.dataset.dragMm = String(nextMm);
            showGuideAtMmFromContent(Math.max(0, nextMm));
          };

          const onUp = function () {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            hideGuide();
            if (!ckEditorInstance || el.dataset.dragMm === undefined) return;
            const targetMm = Number(el.dataset.dragMm);
            let blocks = getTargetEditableBlocks(ckEditorInstance, null);
            const contentBlocks = blocks.filter(function (b) { return b.name !== "tableCell"; });
            if (contentBlocks.length) blocks = contentBlocks;
            if (!blocks.length) return;

            if (kind === "firstLine") {
              activeIndentMode = "firstLine";
              setBlockIndentAttributes(ckEditorInstance, blocks, {
                hangingIndentMm: 0,
                firstLineIndentMm: targetMm
              });
            } else if (kind === "hanging") {
              activeIndentMode = "hanging";
              const baseLeft = Number(blocks[0].getAttribute("indentLeftMm") || blocks[0].getAttribute("tabIndentMm") || 0);
              setBlockIndentAttributes(ckEditorInstance, blocks, {
                firstLineIndentMm: 0,
                hangingIndentMm: Math.max(0, targetMm - baseLeft)
              });
            } else if (kind === "left") {
              activeIndentMode = "left";
              setBlockIndentAttributes(ckEditorInstance, blocks, {
                tabIndentMm: null,
                indentLeftMm: Math.max(0, targetMm)
              });
            }
            renderStops();
          };

          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        });
      };

      // 1. Segitiga Atas: First-Line Indent
      const firstLineHandle = document.createElement("button");
      firstLineHandle.type = "button";
      firstLineHandle.className = "rte-indent-handle is-first-line" + (activeIndentMode === "firstLine" ? " is-active" : "");
      firstLineHandle.style.left = toPct(firstLinePosMm);
      firstLineHandle.title = "First-Line Indent (" + firstLinePosMm + " mm) — drag untuk geser";
      attachHandleDrag(firstLineHandle, "firstLine");
      ruler.appendChild(firstLineHandle);

      // 2. Segitiga Bawah: Hanging Indent
      const hangingHandle = document.createElement("button");
      hangingHandle.type = "button";
      hangingHandle.className = "rte-indent-handle is-hanging" + (activeIndentMode === "hanging" ? " is-active" : "");
      hangingHandle.style.left = toPct(hangingPosMm);
      hangingHandle.title = "Hanging Indent (" + hangingPosMm + " mm) — drag untuk geser";
      attachHandleDrag(hangingHandle, "hanging");
      ruler.appendChild(hangingHandle);

      // 3. Kotak Bawah: Left Indent (Margin Kiri Blok)
      const leftBoxHandle = document.createElement("button");
      leftBoxHandle.type = "button";
      leftBoxHandle.className = "rte-indent-handle is-left-box" + (activeIndentMode === "left" ? " is-active" : "");
      leftBoxHandle.style.left = toPct(leftBoxPosMm);
      leftBoxHandle.title = "Left Indent (" + leftBoxPosMm + " mm) — drag untuk geser";
      attachHandleDrag(leftBoxHandle, "left");
      ruler.appendChild(leftBoxHandle);

      // Left Tab Stop Markers ('L')
      tabStopsMm.forEach(function (mm) {
        const marker = document.createElement("button");
        marker.type = "button";
        marker.className = "rte-tab-stop-marker";
        marker.style.left = toPct(mm);
        marker.title = "Left Tab " + mm + " mm (drag untuk geser, klik untuk hapus)";
        marker.textContent = "L";

        let dragging = false;
        let moved = false;

        marker.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          dragging = true;
          moved = false;

          const onMove = function (moveEv) {
            moved = true;
            const rRect = ruler.getBoundingClientRect();
            if (!rRect.width) return;
            const ratio = Math.max(0, Math.min(1, (moveEv.clientX - rRect.left) / rRect.width));
            const nextMm = Math.max(0, Math.min(contentWidthMm, Math.round((ratio * pageWidthMm - PAGE_MARGIN_LEFT_MM) * 2) / 2));
            marker.style.left = toPct(nextMm);
            marker.dataset.dragMm = String(nextMm);
            showGuideAtMmFromContent(nextMm);
          };

          const onUp = function () {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            hideGuide();
            if (!dragging) return;
            dragging = false;

            if (moved && marker.dataset.dragMm !== undefined) {
              const targetMm = Number(marker.dataset.dragMm);
              tabStopsMm = tabStopsMm.filter(function (v) { return Math.abs(v - mm) > 0.1; });
              if (!tabStopsMm.some(function (v) { return Math.abs(v - targetMm) <= 2; })) {
                tabStopsMm.push(targetMm);
                tabStopsMm.sort(function (a, b) { return a - b; });
              }
              renderStops();
              persistLocalAutosave();
            } else {
              tabStopsMm = tabStopsMm.filter(function (v) { return Math.abs(v - mm) > 1.5; });
              renderStops();
              persistLocalAutosave();
            }
          };

          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        });

        ruler.appendChild(marker);
      });
    };

    if (ruler.dataset.bound !== "true") {
      ruler.dataset.bound = "true";
      ruler.addEventListener("mousemove", function (ev) {
        const rect = ruler.getBoundingClientRect();
        if (!rect.width) return;
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        const contentMm = ratio * pageWidthMm - PAGE_MARGIN_LEFT_MM;
        showGuideAtMmFromContent(contentMm);
      });
      ruler.addEventListener("mouseleave", hideGuide);
      ruler.addEventListener("click", function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest("button")) return;
        const rect = ruler.getBoundingClientRect();
        if (!rect.width) return;
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        const mm = Math.max(0, Math.min(contentWidthMm, Math.round((ratio * pageWidthMm - PAGE_MARGIN_LEFT_MM) * 2) / 2));
        const exists = tabStopsMm.some(function (v) { return Math.abs(v - mm) <= 2; });
        if (!exists) {
          tabStopsMm.push(mm);
          tabStopsMm.sort(function (a, b) { return a - b; });
        }
        renderStops();
        persistLocalAutosave();
      });
    }

    renderStops();
  }

  function updateStickyToolbarPosition() {
    stickyRafId = null;
    const bar = document.querySelector(".rte-paper-bar");
    const workspace = document.querySelector(".rte-workspace");
    if (!bar || !workspace) return;

    const wsRect = workspace.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const topOffset = 8;

    const shouldFix = wsRect.top < topOffset && wsRect.bottom > bar.offsetHeight + 80;
    if (shouldFix) {
      const maxTop = wsRect.bottom - bar.offsetHeight;
      const fixedTop = Math.min(topOffset, maxTop);
      bar.classList.add("is-fixed-follow");
      bar.style.position = "fixed";
      bar.style.top = fixedTop + "px";
      bar.style.left = wsRect.left + "px";
      bar.style.width = wsRect.width + "px";
      bar.style.zIndex = "80";
      workspace.style.paddingTop = (barRect.height || bar.offsetHeight) + "px";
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

    const host = document.querySelector(".rte-ck-host");
    if (!host) return;

    let activeDrag = null;

    const onMouseMove = function (e) {
      const editable = host.querySelector(".ck-editor__editable");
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

  function normalizeFontKey(v) {
    return String(v || "")
      .toLowerCase()
      .replace(/["']/g, "")
      .replace(/\s*,\s*/g, ",")
      .trim();
  }

  function findFontFamilyLabel(modelVal) {
    const raw = String(modelVal || "").trim();
    if (!raw || raw === "default") return "Default";
    const normRaw = normalizeFontKey(raw);
    const found = FONT_FAMILY_OPTIONS.find(function (f) {
      return normalizeFontKey(f.model) === normRaw || f.label.toLowerCase() === normRaw;
    });
    if (found) return found.label;
    return raw.split(",")[0].replace(/^["']|["']$/g, "").trim() || "Default";
  }

  function findFontSizeLabel(modelVal) {
    const raw = String(modelVal || "").trim();
    if (!raw) return "13 pt";
    const found = FONT_SIZE_OPTIONS.find(function (s) {
      return s.model.toLowerCase() === raw.toLowerCase();
    });
    if (found) return found.title;
    return raw.replace(/pt$/i, " pt");
  }

  function forceDropdownButtonText(dropdownEl, text) {
    if (!dropdownEl) return;
    const btn = dropdownEl.querySelector(":scope > .ck-dropdown__button");
    if (!btn) return;
    btn.setAttribute("data-rte-label", text);
    const labels = btn.querySelectorAll(".ck-button__label");
    labels.forEach(function (lbl) {
      if (lbl.textContent !== text) {
        lbl.textContent = text;
      }
    });
  }

  function getSelectionAttributeFallback(editor, attrName) {
    try {
      const sel = editor && editor.model && editor.model.document && editor.model.document.selection;
      if (!sel) return "";
      const val = sel.getAttribute(attrName);
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        return String(val).trim();
      }
      const blocks = Array.from(sel.getSelectedBlocks());
      if (blocks.length && blocks[0].hasAttribute(attrName)) {
        return String(blocks[0].getAttribute(attrName) || "").trim();
      }
    } catch (e) {}
    return "";
  }

  function syncToolbarIndicators(editor) {
    const host = document.getElementById("rteToolbarHost");
    if (!host || !editor) return;

    const sizeCmd = editor.commands && editor.commands.get ? editor.commands.get("fontSize") : null;
    const rawSize = (sizeCmd && sizeCmd.value) || getSelectionAttributeFallback(editor, "fontSize") || "";
    const activeSize = String(rawSize || "").trim();
    const sizeDropdown =
      host.querySelector(".ck-font-size-dropdown") ||
      host.querySelector('[data-cke-tooltip-text*="Font Size" i], [data-cke-tooltip-text*="Ukuran" i]')?.closest(".ck-dropdown");
    const sizeBtn = sizeDropdown ? sizeDropdown.querySelector(":scope > .ck-dropdown__button") : null;
    if (sizeBtn) {
      sizeBtn.classList.toggle("is-size-active", Boolean(activeSize));
      forceDropdownButtonText(sizeDropdown, findFontSizeLabel(activeSize));
    }

    const familyCmd = editor.commands && editor.commands.get ? editor.commands.get("fontFamily") : null;
    const rawFamily = (familyCmd && familyCmd.value) || getSelectionAttributeFallback(editor, "fontFamily") || "default";
    const activeFamily = String(rawFamily || "default").trim();
    const familyDropdown =
      host.querySelector(".ck-font-family-dropdown") ||
      host.querySelector('[data-cke-tooltip-text*="Font Family" i], [data-cke-tooltip-text*="Jenis Huruf" i]')?.closest(".ck-dropdown");
    if (familyDropdown) {
      forceDropdownButtonText(familyDropdown, findFontFamilyLabel(activeFamily));
    }

    const headingDropdown = host.querySelector(".ck-heading-dropdown");
    if (headingDropdown) {
      headingDropdown.classList.add("rte-heading-compact");
    }
  }

  function mountToolbarToWorkspaceHost(editor) {
    const host = document.getElementById("rteToolbarHost");
    const toolbarEl = editor && editor.ui && editor.ui.view && editor.ui.view.toolbar
      ? editor.ui.view.toolbar.element
      : null;

    if (!host || !toolbarEl) return;
    host.textContent = "";
    host.appendChild(toolbarEl);
    toolbarEl.classList.add("rte-docked-toolbar");

    const workspace = document.querySelector(".rte-workspace");
    if (workspace) workspace.classList.add("has-docked-toolbar");

    syncToolbarIndicators(editor);
    scheduleStickyToolbarUpdate();
  }

  async function initCKEditor5() {
    const target = getBodyEditorEl();
    if (!target) return;

    const ck = window.CKEDITOR;
    if (!ck || !ck.ClassicEditor) {
      setStatus("CKEditor 5 gagal dimuat dari aset lokal (assets/ckeditor5/ckeditor5.umd.js).", true);
      return;
    }

    const {
      ClassicEditor,
      Essentials,
      Paragraph,
      Heading,
      Bold,
      Italic,
      Underline,
      Strikethrough,
      Superscript,
      Subscript,
      Font,
      FontColor,
      FontBackgroundColor,
      Highlight,
      Alignment,
      List,
      ListProperties,
      Table,
      TableToolbar,
      TableProperties,
      TableCellProperties,
      TableColumnResize,
      Undo,
      RemoveFormat
    } = ck;

    const plugins = [
      Essentials,
      Paragraph,
      Heading,
      Bold,
      Italic,
      Underline,
      Strikethrough,
      Superscript,
      Subscript,
      Font,
      FontColor,
      FontBackgroundColor,
      Highlight,
      Alignment,
      List,
      ListProperties,
      Table,
      TableToolbar,
      TableProperties,
      TableCellProperties,
      TableColumnResize,
      Undo,
      RemoveFormat
    ].filter(Boolean);

    const hasColor = Boolean(Font || FontColor);
    const hasBgColor = Boolean(Font || FontBackgroundColor);
    const hasHighlight = Boolean(Highlight);

    const tableToolbarItems = [
      "tableColumn",
      "tableRow",
      "mergeTableCells",
      TableProperties ? "tableProperties" : null,
      TableCellProperties ? "tableCellProperties" : null
    ].filter(Boolean);

    const hasLineSpacingDropdown = typeof ck.createDropdown === "function" && typeof ck.addListToDropdown === "function";

    const toolbarItems = [
      "undo", "redo", "|",
      "heading", "|",
      "fontFamily", "fontSize", hasLineSpacingDropdown ? "lineSpacing" : null, "|",
      "bold", "italic", "underline", "strikethrough",
      Superscript ? "superscript" : null,
      Subscript ? "subscript" : null,
      hasColor ? "fontColor" : null,
      hasBgColor ? "fontBackgroundColor" : null,
      hasHighlight ? "highlight" : null,
      "removeFormat", "|",
      "alignment", "|",
      "bulletedList", "numberedList", "|",
      "insertTable"
    ].filter(function (item, idx, arr) {
      if (!item) return false;
      if (item === "|" && (idx === 0 || arr[idx - 1] === "|")) return false;
      return true;
    });

    const editorConfig = {
      licenseKey: "GPL",
      language: "id",
      plugins: plugins,
      extraPlugins: [
        function (editor) {
          registerBlockAttributes(editor);
          createLineSpacingToolbarPlugin(editor)(editor);
        }
      ],
      toolbar: toolbarItems,
      fontFamily: {
        supportAllValues: true,
        options: FONT_FAMILY_OPTIONS.map(function (f) { return f.model; })
      },
      fontSize: {
        options: FONT_SIZE_OPTIONS,
        supportAllValues: true
      },
      table: {
        contentToolbar: tableToolbarItems
      }
    };

    if (ListProperties) {
      editorConfig.list = {
        properties: {
          styles: true,
          startIndex: true,
          reversed: true
        }
      };
    }

    if (hasHighlight) {
      editorConfig.highlight = {
        options: [
          { model: "yellowMarker", class: "marker-yellow", title: "Kuning (Mark)", color: "var(--ck-highlight-marker-yellow)", type: "marker" },
          { model: "greenMarker", class: "marker-green", title: "Hijau (Mark)", color: "var(--ck-highlight-marker-green)", type: "marker" },
          { model: "pinkMarker", class: "marker-pink", title: "Merah Muda (Mark)", color: "var(--ck-highlight-marker-pink)", type: "marker" },
          { model: "blueMarker", class: "marker-blue", title: "Biru (Mark)", color: "var(--ck-highlight-marker-blue)", type: "marker" }
        ]
      };
    }

    try {
      ckEditorInstance = await ClassicEditor.create(target, editorConfig);

      bindTabKeyListeners(ckEditorInstance);
      mountToolbarToWorkspaceHost(ckEditorInstance);
      bindTabRuler();
      bindRealtimeTableResizeFallback();

      if (pendingEditorHtml) {
        setEditorBodyHtml(pendingEditorHtml);
      }
      updateBodyCounter();
      syncPageBreakGuides();

      ["fontSize", "fontFamily"].forEach(function (cmdName) {
        const cmd = ckEditorInstance.commands && ckEditorInstance.commands.get
          ? ckEditorInstance.commands.get(cmdName)
          : null;
        if (cmd) {
          cmd.on("change:value", function () {
            syncToolbarIndicators(ckEditorInstance);
            window.requestAnimationFrame(function () {
              syncToolbarIndicators(ckEditorInstance);
            });
          });
        }
      });

      ckEditorInstance.model.document.selection.on("change:range", function () {
        syncToolbarIndicators(ckEditorInstance);
        bindTabRuler();
      });

      ckEditorInstance.ui.on("update", function () {
        syncToolbarIndicators(ckEditorInstance);
        scheduleStickyToolbarUpdate();
      });

      ckEditorInstance.model.document.on("change:data", function () {
        updateBodyCounter();
        syncToolbarIndicators(ckEditorInstance);
        syncPageBreakGuides();
        bindTabRuler();
        markDirty();
      });

      const pageEl = document.getElementById("rtePage");
      if (pageEl && typeof ResizeObserver === "function") {
        if (pageGuideObserver) pageGuideObserver.disconnect();
        pageGuideObserver = new ResizeObserver(function () {
          syncPageBreakGuides();
        });
        pageGuideObserver.observe(pageEl);
      }
    } catch (err) {
      setStatus("Gagal menginisialisasi CKEditor 5: " + (err && err.message ? err.message : "unknown error"), true);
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
    const cleanFont = String(fontFamily || "Times New Roman, Times, serif").trim();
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
    bindTabRuler();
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

  function getFieldEl(primaryId, fallbackId) {
    return document.getElementById(primaryId) || (fallbackId ? document.getElementById(fallbackId) : null);
  }

  function syncEditorPrefix() {
    const jenis = normalizeJenisSurat(getFieldEl("editorJenisSurat", "metaJenisSurat")?.value);
    const prefix = getDefaultPrefixByJenis(jenis);
    const hidden = document.getElementById("editorPrefixFile");
    const badge = document.getElementById("editorPrefixReadonly");
    if (hidden) hidden.value = prefix;
    if (badge) badge.textContent = "Prefix: " + prefix;
    return prefix;
  }

  function syncEditorJudulVisibility() {
    const jenis = normalizeJenisSurat(getFieldEl("editorJenisSurat", "metaJenisSurat")?.value);
    const format = normalizeFormatTemplate(getFieldEl("editorFormatTemplate", "metaFormatTemplate")?.value);
    const showJudul = format === "JUDUL_TENGAH" || jenis === "Surat Keputusan";
    const fieldJudul = document.getElementById("editorFieldJudulSurat");
    const inputJudul = getFieldEl("editorJudulSurat", "metaJudulSurat");
    if (fieldJudul) fieldJudul.classList.toggle("hidden", !showJudul);
    if (inputJudul && !showJudul) inputJudul.value = "";
  }

  function syncEditorTugasVisibility() {
    const jenis = normalizeJenisSurat(getFieldEl("editorJenisSurat", "metaJenisSurat")?.value);
    const isTugas = jenis === "Surat Tugas";
    const group = document.getElementById("editorTugasFields") || document.getElementById("metaTugasGroup");
    if (group) group.classList.toggle("hidden", !isTugas);
    [
      ["editorTanggalBerangkat", "metaTglBerangkat"],
      ["editorTanggalKembali", "metaTglKembali"],
      ["editorLokasiTugas", "metaLokasiTugas"],
      ["editorYangDitugaskan", "metaYangDitugaskan"]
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

    const openBtn = document.getElementById("btnOpenInGoogleDocs") || document.getElementById("btnOpenGoogleDocs");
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

    const finalBtn = document.getElementById("btnFinalizeSurat") || document.getElementById("btnFinalkanSurat");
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
    const jenis = normalizeJenisSurat(getFieldEl("editorJenisSurat", "metaJenisSurat")?.value);
    const format = normalizeFormatTemplate(getFieldEl("editorFormatTemplate", "metaFormatTemplate")?.value);
    const nomor = String(getFieldEl("editorNoSurat", "metaNoSurat")?.value || "").trim() || "-";
    const tanggal = formatDateId(getFieldEl("editorTanggalSurat", "metaTanggalSurat")?.value || "", { emptyText: "-" });
    const tujuan = String(getFieldEl("editorTujuan", "metaTujuan")?.value || "").trim() || "-";
    const perihal = String(getFieldEl("editorPerihal", "metaPerihal")?.value || "").trim() || "-";
    const judul = String(getFieldEl("editorJudulSurat", "metaJudulSurat")?.value || "").trim() || jenis.toUpperCase();
    const tempat = String(getFieldEl("editorTempatSurat", "metaTempatSurat")?.value || "").trim() || "Sungai Kunyit";
    const kepsek = String(document.getElementById("metaKepsek")?.value || "").trim() || "_______________________";
    const nipKepsek = String(document.getElementById("metaNipKepsek")?.value || "").trim() || "-";
    const tglBerangkat = formatDateId(getFieldEl("editorTanggalBerangkat", "metaTglBerangkat")?.value || "", { emptyText: "-" });
    const tglKembali = formatDateId(getFieldEl("editorTanggalKembali", "metaTglKembali")?.value || "", { emptyText: "-" });
    const lokasiTugas = String(getFieldEl("editorLokasiTugas", "metaLokasiTugas")?.value || "").trim() || "-";
    const yangDitugaskan = String(getFieldEl("editorYangDitugaskan", "metaYangDitugaskan")?.value || "").trim() || "-";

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

    setVal("editorJenisSurat", "metaJenisSurat", jenis);
    setVal("editorFormatTemplate", "metaFormatTemplate", format);
    setVal("editorNoSurat", "metaNoSurat", String(currentDoc.noSuratResmi || currentDoc.No_Surat_Resmi || ""));
    setVal("editorTanggalSurat", "metaTanggalSurat", String(currentDoc.tanggalSurat || currentDoc.Tanggal_Surat || "").slice(0, 10));
    setVal("editorTujuan", "metaTujuan", String(currentDoc.tujuan || currentDoc.Tujuan_Atau_Asal || ""));
    setVal("editorPerihal", "metaPerihal", String(currentDoc.perihal || currentDoc.Perihal || ""));
    setVal("editorJudulSurat", "metaJudulSurat", String(currentDoc.judulSurat || currentDoc.Judul_Surat || ""));
    setVal("editorTempatSurat", "metaTempatSurat", String(currentDoc.tempatSurat || "Sungai Kunyit"));
    setVal("metaKepsek", null, String(currentDoc.namaKepsek || currentDoc.Nama_Kepala_Sekolah || ""));
    setVal("metaNipKepsek", null, String(currentDoc.nipKepsek || currentDoc.NIP_Kepala_Sekolah || ""));
    setVal("editorStatusSurat", null, String(currentDoc.statusSurat || currentDoc.Status_Surat || "Draft"));
    setVal("editorTanggalBerangkat", "metaTglBerangkat", String(currentDoc.tanggalBerangkat || currentDoc.Tanggal_Berangkat || "").slice(0, 10));
    setVal("editorTanggalKembali", "metaTglKembali", String(currentDoc.tanggalKembali || currentDoc.Tanggal_Kembali || "").slice(0, 10));
    setVal("editorLokasiTugas", "metaLokasiTugas", String(currentDoc.lokasiTugas || currentDoc.Lokasi_Tugas || ""));
    setVal("editorYangDitugaskan", "metaYangDitugaskan", String(currentDoc.yangDitugaskan || currentDoc.Yang_Ditugaskan || ""));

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
          tabStopsMm = auto.tabStopsMm.slice();
        }
        if (auto && auto.activeIndentMode) {
          activeIndentMode = auto.activeIndentMode;
        }
        const paperSel = document.getElementById("rtePaperSize");
        if (paperSel && auto && auto.paperSize) paperSel.value = auto.paperSize;
        applyPaperSize(paperSel?.value || "A4");
        applyEditorFontFamily("Times New Roman, Times, serif");
        activeLineSpacing = (auto && auto.lineSpacing) || "1.5";

        if (auto && auto.savedTime) {
          lastSavedText = "Autosave lokal " + auto.savedTime;
        }
      } else {
        setEditorBodyHtml(currentDoc.bodyHtml || "");
        applyEditorFontFamily("Times New Roman, Times, serif");
        applyPaperSize(document.getElementById("rtePaperSize")?.value || "A4");
        lastSavedText = "Siap diedit";
      }
    } catch (e) {
      lastSavedText = "Siap diedit";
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
    const jenis = normalizeJenisSurat(getFieldEl("editorJenisSurat", "metaJenisSurat")?.value);
    const fileId = String((currentDoc && currentDoc.fileId) || "").trim();
    const perihal = String(getFieldEl("editorPerihal", "metaPerihal")?.value || "").trim();
    const judulSurat = String(getFieldEl("editorJudulSurat", "metaJudulSurat")?.value || "").trim();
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
      formatTemplate: normalizeFormatTemplate(getFieldEl("editorFormatTemplate", "metaFormatTemplate")?.value),
      prefixFile: syncEditorPrefix(),
      noSuratResmi: String(getFieldEl("editorNoSurat", "metaNoSurat")?.value || "").trim(),
      tanggalSurat: String(getFieldEl("editorTanggalSurat", "metaTanggalSurat")?.value || "").trim(),
      tujuan: String(getFieldEl("editorTujuan", "metaTujuan")?.value || "").trim(),
      perihal: perihal,
      judulSurat: judulSurat,
      capsTokens: extractCapsTokens(perihal || judulSurat),
      tempatSurat: String(getFieldEl("editorTempatSurat", "metaTempatSurat")?.value || "").trim(),
      namaKepsek: String(document.getElementById("metaKepsek")?.value || "").trim(),
      nipKepsek: String(document.getElementById("metaNipKepsek")?.value || "").trim(),
      statusSurat: statusSurat,
      tanggalBerangkat: jenis === "Surat Tugas" ? String(getFieldEl("editorTanggalBerangkat", "metaTglBerangkat")?.value || "").trim() : "",
      tanggalKembali: jenis === "Surat Tugas" ? String(getFieldEl("editorTanggalKembali", "metaTglKembali")?.value || "").trim() : "",
      lokasiTugas: jenis === "Surat Tugas" ? String(getFieldEl("editorLokasiTugas", "metaLokasiTugas")?.value || "").trim() : "",
      yangDitugaskan: jenis === "Surat Tugas" ? String(getFieldEl("editorYangDitugaskan", "metaYangDitugaskan")?.value || "").trim() : "",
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
    const btnSave = document.getElementById("btnSaveDraft") || document.getElementById("btnSaveDraftNow");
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
    bindFlexiblePihakCombobox("editorTujuan", ["INSTANSI", "PEGAWAI", "TOKOH", "UMUM"]);
    bindFlexiblePihakCombobox("editorYangDitugaskan", ["PEGAWAI"]);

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
    document.getElementById("editorJenisSurat")?.addEventListener("change", onJenisChange);
    document.getElementById("metaJenisSurat")?.addEventListener("change", onJenisChange);

    const onFormatChange = function () {
      syncEditorJudulVisibility();
      syncPaperPreview();
      markDirty();
    };
    document.getElementById("editorFormatTemplate")?.addEventListener("change", onFormatChange);
    document.getElementById("metaFormatTemplate")?.addEventListener("change", onFormatChange);

    [
      ["editorNoSurat", "metaNoSurat"],
      ["editorTanggalSurat", "metaTanggalSurat"],
      ["editorTujuan", "metaTujuan"],
      ["editorPerihal", "metaPerihal"],
      ["editorJudulSurat", "metaJudulSurat"],
      ["editorTempatSurat", "metaTempatSurat"],
      ["metaKepsek", null],
      ["metaNipKepsek", null],
      ["editorStatusSurat", null],
      ["editorTanggalBerangkat", "metaTglBerangkat"],
      ["editorTanggalKembali", "metaTglKembali"],
      ["editorLokasiTugas", "metaLokasiTugas"],
      ["editorYangDitugaskan", "metaYangDitugaskan"]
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

    const saveBtn = document.getElementById("btnSaveDraft") || document.getElementById("btnSaveDraftNow");
    saveBtn?.addEventListener("click", function () {
      saveDraft({ silent: false });
    });

    document.getElementById("btnSyncGoogleDocs")?.addEventListener("click", async function () {
      await saveDraft({ silent: true });
      const synced = await syncGoogleDoc(collectPayload());
      if (synced && synced.fileId) setStatus("Google Docs tersinkronisasi.", false);
    });

    const finalBtn = document.getElementById("btnFinalizeSurat") || document.getElementById("btnFinalkanSurat");
    finalBtn?.addEventListener("click", finalkanSurat);

    document.getElementById("btnCopyNoSurat")?.addEventListener("click", function () {
      const no = document.getElementById("docNoSurat")?.textContent || getFieldEl("editorNoSurat", "metaNoSurat")?.value || "";
      copyToClipboard(no, "Nomor surat");
    });

    document.getElementById("btnCopyNamaFile")?.addEventListener("click", function () {
      const namaFile = document.getElementById("docNamaFile")?.textContent || (currentDoc && currentDoc.namaFile) || "";
      copyToClipboard(namaFile, "Nama file");
    });

    const openBtn = document.getElementById("btnOpenInGoogleDocs") || document.getElementById("btnOpenGoogleDocs");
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
      bindTabRuler();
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

    bindEditorEvents();
    const initialDoc = resolveInitialDoc();
    applyDocToForm(initialDoc);
    initCKEditor5();
    scheduleStickyToolbarUpdate();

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

    await hydrateDocFromBackendIfNeeded(initialDoc);
    loadMasterPihakTujuan({ forceRefresh: false });
  });
})();
