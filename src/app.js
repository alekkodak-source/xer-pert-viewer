/**
 * Portable XER PERT & WBS Viewer — Main Controller (Zero Server, Bilingual RU/EN).
 */
(function () {
  "use strict";

  const BUILTIN_FIELD_KEYS = [
    ["start_finish", "catBasic"],
    ["start", "catBasic"],
    ["finish", "catBasic"],
    ["orig_dur", "catBasic"],
    ["rem_dur", "catBasic"],
    ["tf", "catBasic"],
    ["ff", "catBasic"],
    ["pct", "catBasic"],
    ["status", "catBasic"],
    ["wbs", "catWbs"],
    ["wbs_code", "catWbs"],
    ["early_dates", "catDates"],
    ["late_dates", "catDates"],
    ["act_dates", "catDates"],
    ["type", "catOther"],
    ["cstr", "catOther"],
    ["float_path", "catOther"],
  ];

  const DEFAULT_SELECTED_FIELD_KEYS = ["start_finish", "orig_dur", "tf"];

  const state = {
    data: null,
    wbsById: new Map(),
    wbsChildren: new Map(),
    codeTypeById: new Map(),
    codeValById: new Map(),
    udfTypeById: new Map(),
    taskById: new Map(),

    mode: "pert",
    groupBy: "wbs:1",
    edgeMode: "auto",
    traceDepth: 2,
    reduceTransitive: false,
    colorBy: "critical",
    theme: localStorage.getItem("pert_portable_theme") || "light",

    isolatedTaskId: null,
    isolatedDepth: 999,
    fullPredsMap: new Map(),
    fullSuccsMap: new Map(),

    checkedWbs: new Set(),
    collapsedWbsTree: new Set(),
    taskSearch: "",
    criticalOnly: false,
    milestonesOnly: false,
    noPredsOnly: false,
    noSuccsOnly: false,
    maxFloat: null,
    statuses: new Set(["Not Started", "In Progress", "Completed"]),
    codeFilters: new Map(),

    allFieldDefs: [],
    selectedFieldKeys: [...DEFAULT_SELECTED_FIELD_KEYS],
    draftFieldKeys: [],

    filteredTasks: [],
    wbsTreeFilteredStats: null,
    hasNonWbsFilters: false,
    inspectedWbsBox: null,
  };

  const $ = (id) => document.getElementById(id);
  const canvas = $("mainCanvas");
  const tooltip = $("canvasTooltip");
  const overlay = $("viewportOverlay");
  const overlayContent = $("overlayContent");

  const pertEngine = new PertCanvasEngine(canvas, {
    onZoomChange: (s) => { $("zoomPctLabel").textContent = Math.round(s * 100) + "%"; },
    onRelayoutNeeded: () => rebuildPertLayout(false),
  });
  const wbsEngine = new WbsCanvasEngine(canvas, {
    onZoomChange: (s) => { $("zoomPctLabel").textContent = Math.round(s * 100) + "%"; },
  });

  function activeEngine() {
    return state.mode === "pert" ? pertEngine : wbsEngine;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showOverlay(html) {
    overlayContent.innerHTML = html;
    overlay.classList.remove("hidden");
  }

  function showWelcomeOverlay() {
    showOverlay(`
      <div style="font-size:28px;margin-bottom:8px;">📂</div>
      <div style="font-size:15px;font-weight:700;margin-bottom:8px;">${escapeHtml(I18N.t("dropHint"))}</div>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:14px;">${escapeHtml(I18N.t("dropSub"))}</div>
      <button id="overlayOpenBtn" class="btn btn-primary">${escapeHtml(I18N.t("openXer"))}</button>
    `);
    const btn = $("overlayOpenBtn");
    if (btn) btn.addEventListener("click", () => $("xerFileInput").click());
  }

  function hideOverlay() {
    overlay.classList.add("hidden");
  }

  // ==================== LANGUAGE & THEME ====================

  function applyLanguage(lang) {
    I18N.setLang(lang);
    document.title = I18N.t("appTitle");
    $("langRuBtn").classList.toggle("active", lang === "ru");
    $("langEnBtn").classList.toggle("active", lang === "en");

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = I18N.t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
      el.placeholder = I18N.t(el.getAttribute("data-i18n-ph"));
    });
    $("openXerLabel").title = I18N.t("openXerTitle");
    $("fieldsBtn").title = I18N.t("fieldsTitle");
    $("settingsMenuBtn").title = I18N.t("settingsTitle");
    $("fitBtn").title = I18N.t("fitTitle");
    $("exportExcelBtn").title = I18N.t("excelTitle");
    $("printPdfBtn").title = I18N.t("pdfTitle");
    $("themeBtn").title = I18N.t("themeTitle");
    $("wbsShowTasksBtn").title = I18N.t("wbsTasksTitle");
    $("printModalHint").innerHTML = I18N.t("printModalHint");
    $("themeBtnLabel").textContent = state.theme === "dark" ? I18N.t("themeToLight") : I18N.t("themeToDark");

    if (state.data) {
      buildFieldDefs(state.data);
      const prevGroup = state.groupBy;
      const prevColor = state.colorBy;
      populateDropdowns(state.data, prevGroup, prevColor);
      renderWbsTree();
      renderCodeFilters();
      applyFiltersAndRender(false);
      // Refresh open inspector if any
      if (!$("rightInspector").classList.contains("hidden")) {
        if (state.mode === "pert" && pertEngine.selectedTaskId && state.taskById.has(pertEngine.selectedTaskId)) {
          openTaskInspector(state.taskById.get(pertEngine.selectedTaskId));
        } else if (state.mode === "wbs" && state.inspectedWbsBox) {
          openWbsInspector(state.inspectedWbsBox);
        }
      }
    } else {
      showWelcomeOverlay();
      updateStatusBar(0, 0, 0, 0, 0);
    }
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("pert_portable_theme", theme);
    $("themeBtnLabel").textContent = theme === "dark" ? I18N.t("themeToLight") : I18N.t("themeToDark");
    pertEngine.setTheme(theme);
    wbsEngine.setTheme(theme);
  }

  // ==================== LOCAL FILE LOADING (NO SERVER) ====================

  function handleXerFile(file) {
    if (!file) return;
    showOverlay(`<b>${escapeHtml(I18N.t("parsing"))}</b><br><span style="color:var(--text-muted);font-size:12px;">${escapeHtml(file.name)}</span>`);
    const reader = new FileReader();
    reader.onload = () => {
      setTimeout(() => {
        try {
          const data = parseXerArrayBuffer(reader.result, file.name);
          if (!data.tasks || data.tasks.length === 0) {
            throw new Error("No TASK rows found in file");
          }
          $("fileNameChip").textContent = `${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
          $("fileNameChip").title = file.name;
          $("fileNameChip").classList.remove("hidden");
          indexProjectData(data);
          hideOverlay();
          applyFiltersAndRender(true);
        } catch (err) {
          showOverlay(`<b>${escapeHtml(I18N.t("parseError"))}:</b><br>${escapeHtml(err.message)}<br><br><button id="retryOpenBtn" class="btn btn-primary">${escapeHtml(I18N.t("openXer"))}</button>`);
          const b = $("retryOpenBtn");
          if (b) b.addEventListener("click", () => $("xerFileInput").click());
        }
      }, 20);
    };
    reader.onerror = () => {
      showOverlay(`<b>${escapeHtml(I18N.t("parseError"))}</b>`);
    };
    reader.readAsArrayBuffer(file);
  }

  function buildFieldDefs(data) {
    const fields = BUILTIN_FIELD_KEYS.map(([key, catKey]) => {
      const [label, shortLabel] = I18N.fieldMeta(key);
      return { key, label, shortLabel, cat: I18N.t(catKey) };
    });
    for (const ct of data.code_types) {
      fields.push({
        key: `code:${ct.id}`,
        label: `${I18N.t("codeTag")}${ct.name}`,
        shortLabel: ct.name.slice(0, 12),
        cat: I18N.t("catCodes"),
      });
    }
    for (const ut of data.udf_types) {
      fields.push({
        key: `udf:${ut.id}`,
        label: `${I18N.t("udfTag")}${ut.name}`,
        shortLabel: ut.name.slice(0, 12),
        cat: I18N.t("catUdf"),
      });
    }
    state.allFieldDefs = fields;
    const validKeys = new Set(fields.map((f) => f.key));
    state.selectedFieldKeys = state.selectedFieldKeys.filter((k) => validKeys.has(k));
    if (state.selectedFieldKeys.length === 0) state.selectedFieldKeys = [...DEFAULT_SELECTED_FIELD_KEYS];
  }

  function indexProjectData(data) {
    state.data = data;
    state.wbsById = new Map();
    state.wbsChildren = new Map();
    state.codeTypeById = new Map();
    state.codeValById = new Map();
    state.udfTypeById = new Map();
    state.taskById = new Map();
    state.checkedWbs = new Set();
    state.collapsedWbsTree = new Set();
    state.codeFilters = new Map();
    state.isolatedTaskId = null;
    $("chainBanner").classList.add("hidden");
    pertEngine.collapsedLanes.clear();
    pertEngine.selectedTaskId = null;
    wbsEngine.collapsed.clear();
    wbsEngine.selectedWbsId = null;

    for (const w of data.wbs) {
      state.wbsById.set(w.id, w);
      state.wbsChildren.set(w.id, []);
      state.checkedWbs.add(w.id);
      if (w.level >= 2 && data.wbs.length > 60) state.collapsedWbsTree.add(w.id);
    }
    for (const w of data.wbs) {
      if (w.parent_id && state.wbsChildren.has(w.parent_id) && w.parent_id !== w.id) {
        state.wbsChildren.get(w.parent_id).push(w);
      }
    }
    for (const ct of data.code_types) {
      state.codeTypeById.set(ct.id, ct);
      for (const cv of ct.values) state.codeValById.set(cv.id, cv);
    }
    for (const ut of data.udf_types) state.udfTypeById.set(ut.id, ut);
    for (const t of data.tasks) state.taskById.set(t.id, t);

    state.fullPredsMap = new Map();
    state.fullSuccsMap = new Map();
    for (const e of data.edges) {
      const u = e[0], v = e[1];
      let sArr = state.fullSuccsMap.get(u);
      if (!sArr) { sArr = []; state.fullSuccsMap.set(u, sArr); }
      sArr.push(v);
      let pArr = state.fullPredsMap.get(v);
      if (!pArr) { pArr = []; state.fullPredsMap.set(v, pArr); }
      pArr.push(u);
    }

    buildFieldDefs(data);
    populateDropdowns(data);
    renderWbsTree();
    renderCodeFilters();
    closeInspector();
  }

  function populateDropdowns(data, keepGroupBy, keepColorBy) {
    const grp = $("groupBySelect");
    grp.innerHTML = `<option value="none">${escapeHtml(I18N.t("noGrouping"))}</option>`;
    const maxLvl = Math.min(data.meta.max_wbs_level || 1, 7);
    let defaultGroup = "none";
    for (let lvl = 1; lvl <= maxLvl; lvl++) {
      const uniq = new Set();
      for (const t of data.tasks) {
        const w = state.wbsById.get(t.wbs_id);
        if (!w) continue;
        const pids = w.path_ids || [w.id];
        uniq.add(pids[Math.min(lvl, pids.length - 1)]);
      }
      const opt = document.createElement("option");
      opt.value = `wbs:${lvl}`;
      opt.textContent = I18N.t("wbsUpTo", lvl, uniq.size);
      grp.appendChild(opt);
      if (defaultGroup === "none" && uniq.size >= 2) defaultGroup = `wbs:${lvl}`;
    }
    if (defaultGroup === "none" && maxLvl >= 1) defaultGroup = "wbs:1";
    for (const ct of data.code_types) {
      const opt = document.createElement("option");
      opt.value = `code:${ct.id}`;
      opt.textContent = `${I18N.t("codePrefix")}${ct.name}`;
      grp.appendChild(opt);
    }
    state.groupBy = keepGroupBy || defaultGroup;
    grp.value = state.groupBy;

    const wbsLvlSel = $("wbsLevelSelect");
    const wbsTreeLvlSel = $("wbsTreeLevelSelect");
    wbsLvlSel.innerHTML = "";
    wbsTreeLvlSel.innerHTML = `<option value="">${escapeHtml(I18N.t("toLevelPh"))}</option>`;
    for (let lvl = 1; lvl <= maxLvl; lvl++) {
      const opt = document.createElement("option");
      opt.value = String(lvl);
      opt.textContent = I18N.t("toLevel", lvl);
      wbsLvlSel.appendChild(opt);
      const opt2 = document.createElement("option");
      opt2.value = String(lvl);
      opt2.textContent = I18N.t("toLevel", lvl);
      wbsTreeLvlSel.appendChild(opt2);
    }
    const allOpt = document.createElement("option");
    allOpt.value = "999";
    allOpt.textContent = I18N.t("allLevels");
    wbsLvlSel.appendChild(allOpt);
    wbsLvlSel.value = maxLvl > 2 ? "2" : "999";

    const allOpt2 = document.createElement("option");
    allOpt2.value = "999";
    allOpt2.textContent = I18N.t("allLevelsShort");
    wbsTreeLvlSel.appendChild(allOpt2);

    const col = $("colorBySelect");
    col.innerHTML = `
      <option value="critical">${escapeHtml(I18N.t("colorCritical"))}</option>
      <option value="status">${escapeHtml(I18N.t("colorStatus"))}</option>
      <option value="wbs">${escapeHtml(I18N.t("colorWbs"))}</option>
    `;
    for (const ct of data.code_types) {
      const opt = document.createElement("option");
      opt.value = `code:${ct.id}`;
      opt.textContent = `${I18N.t("codePrefix")}${ct.name}`;
      col.appendChild(opt);
    }
    state.colorBy = keepColorBy || state.colorBy;
    col.value = state.colorBy;
  }

  // ==================== FIELD & COLOR ACCESSORS ====================

  function getFieldValue(task, key) {
    const dUnit = I18N.t("daysShort");
    if (key === "start_finish") return `${task.start || "—"} → ${task.finish || "—"}`;
    if (key === "start") return task.start || "—";
    if (key === "finish") return task.finish || "—";
    if (key === "orig_dur") return `${task.orig_dur} ${dUnit}`;
    if (key === "rem_dur") return `${task.rem_dur} ${dUnit}`;
    if (key === "tf") return task.tf !== null && task.tf !== undefined ? `${task.tf} ${dUnit}` : "—";
    if (key === "ff") return task.ff !== null && task.ff !== undefined ? `${task.ff} ${dUnit}` : "—";
    if (key === "pct") return `${task.pct}%`;
    if (key === "status") return task.status || "—";
    if (key === "wbs") { const w = state.wbsById.get(task.wbs_id); return w ? w.name : "—"; }
    if (key === "wbs_code") { const w = state.wbsById.get(task.wbs_id); return w ? w.code : "—"; }
    if (key === "early_dates") return `${task.early_start || "—"} → ${task.early_finish || "—"}`;
    if (key === "late_dates") return `${task.late_start || "—"} → ${task.late_finish || "—"}`;
    if (key === "act_dates") return `${task.act_start || "—"} → ${task.act_finish || "—"}`;
    if (key === "type") return task.type || "—";
    if (key === "cstr") return task.cstr ? `${task.cstr} ${task.cstr_date || ""}`.trim() : "—";
    if (key === "float_path") return task.float_path || "—";
    if (key.startsWith("code:")) {
      const cid = task.codes && task.codes[key.slice(5)];
      const cv = cid ? state.codeValById.get(cid) : null;
      return cv ? (cv.name || cv.short) : "—";
    }
    if (key.startsWith("udf:")) return (task.udfs && task.udfs[key.slice(4)]) || "—";
    return "—";
  }

  function getTaskColor(task) {
    if (state.colorBy === "critical") {
      if (task.crit) return "#ef4444";
      if (task.status === "Completed") return "#10b981";
      if (task.status === "In Progress") return "#3b82f6";
      return "#64748b";
    }
    if (state.colorBy === "status") {
      if (task.status === "Completed") return "#10b981";
      if (task.status === "In Progress") return "#f59e0b";
      return "#3b82f6";
    }
    if (state.colorBy === "wbs") return pertHashColor(task.wbs_id);
    if (state.colorBy.startsWith("code:")) {
      const cid = task.codes && task.codes[state.colorBy.slice(5)];
      if (!cid) return "#475569";
      const cv = state.codeValById.get(cid);
      return (cv && cv.color) ? cv.color : pertHashColor(cid);
    }
    return "#3b82f6";
  }

  function getTaskLane(task) {
    if (state.groupBy === "none") return { key: "__all", label: I18N.t("allTasksLane"), sublabel: "", order: 0 };
    if (state.groupBy.startsWith("code:")) {
      const cid = task.codes && task.codes[state.groupBy.slice(5)];
      if (!cid) return { key: "__no_code", label: I18N.t("noCodeLane"), sublabel: "", color: "#475569", order: 999999 };
      const cv = state.codeValById.get(cid);
      if (!cv) return { key: cid, label: cid, sublabel: "", color: pertHashColor(cid), order: 999998 };
      return { key: cid, label: cv.name || cv.short, sublabel: cv.short && cv.name ? cv.short : "", color: cv.color || pertHashColor(cid), order: cv.seq || 0 };
    }
    return { key: "__all", label: I18N.t("allTasksLane"), sublabel: "", order: 0 };
  }

  // ==================== SIDEBAR: WBS TREE & FILTERS ====================

  function renderWbsTree() {
    const container = $("wbsTreeContainer");
    if (!state.data) { container.innerHTML = ""; return; }
    const q = ($("wbsSearchInput").value || "").trim().toLowerCase();
    const hideEmpty = state.hasNonWbsFilters && state.wbsTreeFilteredStats;
    const roots = state.data.wbs.filter((w) => !w.parent_id || !state.wbsById.has(w.parent_id) || w.parent_id === w.id);
    const frag = document.createDocumentFragment();

    function getCounts(w) {
      if (hideEmpty) {
        const st = state.wbsTreeFilteredStats.get(w.id);
        return st ? { total: st.total, crit: st.crit } : { total: 0, crit: 0 };
      }
      return { total: w.total_task_count, crit: w.critical_count };
    }

    function renderNode(w, depth) {
      const counts = getCounts(w);
      if (hideEmpty && counts.total === 0) return;
      const allKids = state.wbsChildren.get(w.id) || [];
      const kids = hideEmpty ? allKids.filter((k) => getCounts(k).total > 0) : allKids;

      const matchesSelf = !q || (w.name || "").toLowerCase().includes(q) || (w.code || "").toLowerCase().includes(q);
      if (q && !matchesSelf) {
        let found = false;
        const stack = [...kids];
        while (stack.length) {
          const cur = stack.pop();
          if ((cur.name || "").toLowerCase().includes(q) || (cur.code || "").toLowerCase().includes(q)) { found = true; break; }
          const ck = state.wbsChildren.get(cur.id);
          if (ck) stack.push(...ck);
        }
        if (!found) return;
      }

      const isCollapsed = !q && state.collapsedWbsTree.has(w.id);
      const row = document.createElement("div");
      row.className = "wbs-node";
      row.style.paddingLeft = `${4 + depth * 14}px`;

      const toggle = document.createElement("span");
      toggle.className = "wbs-toggle";
      toggle.textContent = kids.length > 0 ? (isCollapsed ? "▸" : "▾") : "•";
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (kids.length === 0) return;
        if (state.collapsedWbsTree.has(w.id)) state.collapsedWbsTree.delete(w.id);
        else state.collapsedWbsTree.add(w.id);
        renderWbsTree();
      });

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = state.checkedWbs.has(w.id);
      chk.addEventListener("change", () => {
        setWbsSubtreeChecked(w.id, chk.checked);
        renderWbsTree();
        applyFiltersAndRender(false);
      });

      const name = document.createElement("span");
      name.className = "wbs-name";
      name.textContent = w.name || w.code;
      name.title = I18N.t("wbsTooltip", w.path, counts.total, counts.crit);
      name.addEventListener("dblclick", () => {
        state.checkedWbs.clear();
        setWbsSubtreeChecked(w.id, true);
        renderWbsTree();
        applyFiltersAndRender(true);
      });

      const badge = document.createElement("span");
      badge.className = "wbs-badge" + (counts.crit > 0 ? " crit" : "");
      badge.textContent = counts.total;

      row.append(toggle, chk, name, badge);
      frag.appendChild(row);
      if (!isCollapsed && kids.length > 0) {
        for (const k of kids) renderNode(k, depth + 1);
      }
    }

    for (const r of roots) renderNode(r, 0);
    container.innerHTML = "";
    container.appendChild(frag);
  }

  function setWbsSubtreeChecked(wbsId, checked) {
    const stack = [wbsId];
    while (stack.length) {
      const id = stack.pop();
      if (checked) state.checkedWbs.add(id);
      else state.checkedWbs.delete(id);
      const kids = state.wbsChildren.get(id);
      if (kids) for (const k of kids) stack.push(k.id);
    }
  }

  function renderCodeFilters() {
    const container = $("codeFiltersContainer");
    container.innerHTML = "";
    if (!state.data || state.data.code_types.length === 0) {
      container.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">${escapeHtml(I18N.t("noCodes"))}</div>`;
      return;
    }
    for (const ct of state.data.code_types) {
      if (!ct.values || ct.values.length === 0) continue;
      const details = document.createElement("details");
      details.className = "code-filter-group";
      const selectedSet = state.codeFilters.get(ct.id);
      const summary = document.createElement("summary");
      summary.innerHTML = `<span>${escapeHtml(ct.name)}</span>` +
        (selectedSet && selectedSet.size > 0
          ? `<span class="code-filter-active-badge">${selectedSet.size}</span>`
          : `<span style="color:var(--text-muted);font-size:11px;">${ct.values.length}</span>`);

      const list = document.createElement("div");
      list.className = "code-filter-list";
      for (const cv of ct.values) {
        const lbl = document.createElement("label");
        lbl.className = "chk-row";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = !!(selectedSet && selectedSet.has(cv.id));
        chk.addEventListener("change", () => {
          let s = state.codeFilters.get(ct.id);
          if (!s) { s = new Set(); state.codeFilters.set(ct.id, s); }
          if (chk.checked) s.add(cv.id); else s.delete(cv.id);
          if (s.size === 0) state.codeFilters.delete(ct.id);
          summary.innerHTML = `<span>${escapeHtml(ct.name)}</span>` +
            (s.size > 0 ? `<span class="code-filter-active-badge">${s.size}</span>` : `<span style="color:var(--text-muted);font-size:11px;">${ct.values.length}</span>`);
          applyFiltersAndRender(true);
        });
        const dot = document.createElement("span");
        dot.className = "color-dot";
        dot.style.background = cv.color || pertHashColor(cv.id);
        const txt = document.createElement("span");
        txt.textContent = cv.name ? `${cv.short} — ${cv.name}` : cv.short;
        lbl.append(chk, dot, txt);
        list.appendChild(lbl);
      }
      details.append(summary, list);
      container.appendChild(details);
    }
  }

  // ==================== ISOLATE CHAIN & FILTERING ====================

  function computeFullChainIds(centerId, maxDepth) {
    const chain = new Set([centerId]);
    let frontier = [centerId];
    const visUp = new Set([centerId]);
    for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
      const next = [];
      for (const id of frontier) {
        const ins = state.fullPredsMap.get(id);
        if (!ins) continue;
        for (const p of ins) {
          chain.add(p);
          if (!visUp.has(p)) { visUp.add(p); next.push(p); }
        }
      }
      frontier = next;
    }
    frontier = [centerId];
    const visDn = new Set([centerId]);
    for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
      const next = [];
      for (const id of frontier) {
        const outs = state.fullSuccsMap.get(id);
        if (!outs) continue;
        for (const s of outs) {
          chain.add(s);
          if (!visDn.has(s)) { visDn.add(s); next.push(s); }
        }
      }
      frontier = next;
    }
    return chain;
  }

  function isolateTaskChain(taskId, depth) {
    const t = state.taskById.get(taskId);
    if (!t) return;
    state.isolatedTaskId = taskId;
    if (depth !== undefined) {
      state.isolatedDepth = depth;
      $("chainDepthSelect").value = String(depth);
    }
    if (state.mode !== "pert") setMode("pert");
    applyFiltersAndRender(true);
    pertEngine.selectTask(taskId);
    openTaskInspector(t);
  }

  function exitIsolatedChain() {
    if (!state.isolatedTaskId) return;
    state.isolatedTaskId = null;
    $("chainBanner").classList.add("hidden");
    applyFiltersAndRender(true);
  }

  function applyFiltersAndRender(autoFit) {
    if (!state.data) return;
    const tasks = state.data.tasks;
    const out = [];
    let critCount = 0;

    const isIsolated = !!(state.isolatedTaskId && state.taskById.has(state.isolatedTaskId));
    const chainIds = isIsolated ? computeFullChainIds(state.isolatedTaskId, state.isolatedDepth) : null;

    const q = state.taskSearch.trim().toLowerCase();
    const hasNonWbs = !!(q || state.criticalOnly || state.milestonesOnly || state.noPredsOnly || state.noSuccsOnly || state.maxFloat !== null || state.statuses.size < 3 || state.codeFilters.size > 0 || isIsolated);
    state.hasNonWbsFilters = hasNonWbs;
    const wbsStats = hasNonWbs ? new Map() : null;
    if (wbsStats) for (const w of state.data.wbs) wbsStats.set(w.id, { total: 0, crit: 0 });

    for (const t of tasks) {
      if (chainIds && !chainIds.has(t.id)) continue;
      const isCenter = isIsolated && t.id === state.isolatedTaskId;
      if (!isCenter) {
        if (state.criticalOnly && !t.crit) continue;
        if (state.milestonesOnly && !t.mile) continue;
        if (state.noPredsOnly && (state.fullPredsMap.get(t.id)?.length || 0) > 0) continue;
        if (state.noSuccsOnly && (state.fullSuccsMap.get(t.id)?.length || 0) > 0) continue;
        if (state.maxFloat !== null && (t.tf === null || t.tf > state.maxFloat)) continue;
        if (state.statuses.size < 3 && !state.statuses.has(t.status)) continue;
        if (state.codeFilters.size > 0) {
          let ok = true;
          for (const [tid, allowed] of state.codeFilters.entries()) {
            const assigned = t.codes && t.codes[tid];
            if (!assigned || !allowed.has(assigned)) { ok = false; break; }
          }
          if (!ok) continue;
        }
        if (q && !(t.code || "").toLowerCase().includes(q) && !(t.name || "").toLowerCase().includes(q)) continue;
      }

      if (wbsStats && t.wbs_id && state.wbsById.has(t.wbs_id)) {
        const w = state.wbsById.get(t.wbs_id);
        for (const pid of (w.path_ids || [w.id])) {
          const st = wbsStats.get(pid);
          if (st) { st.total++; if (t.crit) st.crit++; }
        }
      }
      if (!isCenter && t.wbs_id && state.wbsById.has(t.wbs_id) && !state.checkedWbs.has(t.wbs_id)) continue;
      out.push(t);
      if (t.crit) critCount++;
    }

    state.wbsTreeFilteredStats = wbsStats;
    renderWbsTree();

    if (isIsolated) {
      const centerTask = state.taskById.get(state.isolatedTaskId);
      $("chainBannerText").textContent = out.length < chainIds.size
        ? I18N.t("chainBannerFiltered", centerTask.code, centerTask.name, out.length, chainIds.size)
        : I18N.t("chainBanner", centerTask.code, centerTask.name, out.length);
      $("chainBanner").classList.remove("hidden");
    } else {
      $("chainBanner").classList.add("hidden");
    }

    state.filteredTasks = out;
    const hasAnyFilter = state.hasNonWbsFilters || (state.checkedWbs.size < state.data.wbs.length) || !!state.isolatedTaskId;
    if (state.mode === "pert") {
      rebuildPertLayout(autoFit, critCount);
      refreshPertExpandSelect();
    } else {
      wbsEngine.setData(state.data.wbs, out, hasAnyFilter);
      if (autoFit) wbsEngine.fitToScreen();
      updateStatusBar(out.length, state.data.tasks.length, 0, critCount, 0);
    }
  }

  function rebuildPertLayout(autoFit, critCountOpt) {
    if (!state.data) return;
    const fieldMap = new Map(state.allFieldDefs.map((f) => [f.key, f]));
    const selectedFields = state.selectedFieldKeys.map((k) => fieldMap.get(k)).filter(Boolean);
    const isIsolated = !!state.isolatedTaskId;
    const wbsHierarchy = (!isIsolated && state.groupBy.startsWith("wbs:"))
      ? { maxLevel: parseInt(state.groupBy.slice(4), 10), wbsById: state.wbsById, wbsChildren: state.wbsChildren }
      : null;

    const res = pertEngine.setGraphData(state.filteredTasks, state.data.edges, {
      edgeMode: isIsolated ? "all" : state.edgeMode,
      traceDepth: isIsolated ? state.isolatedDepth : state.traceDepth,
      reduceTransitive: state.reduceTransitive,
      colorBy: state.colorBy,
      selectedFields,
      fieldAccessor: getFieldValue,
      colorAccessor: getTaskColor,
      laneAccessor: isIsolated ? null : getTaskLane,
      wbsHierarchy,
    });

    if (autoFit) {
      if (isIsolated && state.filteredTasks.length > 12) pertEngine.centerOnTask(state.isolatedTaskId);
      else pertEngine.fitToScreen(!isIsolated);
    }
    const critCount = critCountOpt !== undefined ? critCountOpt : state.filteredTasks.reduce((a, t) => a + (t.crit ? 1 : 0), 0);
    updateStatusBar(state.filteredTasks.length, state.data.tasks.length, res.edgeCount, critCount, res.layoutMs);
  }

  function updateStatusBar(visTasks, totalTasks, visEdges, critCount, layoutMs) {
    const loc = I18N.getLang() === "ru" ? "ru-RU" : "en-US";
    $("statTasks").textContent = I18N.t("statTasks", visTasks.toLocaleString(loc), totalTasks.toLocaleString(loc));
    $("statEdges").textContent = I18N.t("statEdges", visEdges.toLocaleString(loc));
    $("statCrit").textContent = I18N.t("statCrit", critCount.toLocaleString(loc));
    $("statPerf").textContent = I18N.t("statPerf", layoutMs);
    if (state.isolatedTaskId) $("statHint").textContent = I18N.t("hintChain");
    else if (state.mode === "pert" && state.edgeMode === "auto" && visTasks > 450) $("statHint").textContent = I18N.t("hintLarge");
    else $("statHint").textContent = I18N.t("hintDefault");
  }

  // ==================== INSPECTOR ====================

  function openTaskInspector(task) {
    state.inspectedWbsBox = null;
    $("rightInspector").classList.remove("hidden");
    $("inspectorTitle").textContent = `${task.code || task.id} — ${task.name}`;
    const w = state.wbsById.get(task.wbs_id);
    const preds = pertEngine.predsMap.get(task.id) || [];
    const succs = pertEngine.succsMap.get(task.id) || [];
    const isThisIsolated = state.isolatedTaskId === task.id;
    const dUnit = I18N.t("daysShort");

    let html = `
      <div class="insp-section">
        <button id="isolateChainInspBtn" class="btn ${isThisIsolated ? "" : "btn-primary"}" style="width:100%;margin-bottom:10px;">
          ${escapeHtml(isThisIsolated ? I18N.t("exitChain") : I18N.t("isolateChainBtn"))}
        </button>
        <div style="margin-bottom:8px;display:flex;gap:6px;flex-wrap:wrap;">
          ${task.crit ? `<span class="pill pill-crit">${escapeHtml(I18N.t("criticalPill"))}</span>` : `<span class="pill pill-info">${escapeHtml(I18N.t("nonCriticalPill"))}</span>`}
          <span class="pill ${task.status === "Completed" ? "pill-ok" : task.status === "In Progress" ? "pill-warn" : "pill-info"}">${escapeHtml(task.status)}</span>
          ${task.mile ? `<span class="pill pill-warn">${escapeHtml(I18N.t("milestonePill"))}</span>` : ""}
        </div>
        <div class="insp-kv">
          <div class="insp-k">${escapeHtml(I18N.t("wbsLabel"))}</div><div class="insp-v">${escapeHtml(w ? w.path : "—")}</div>
          <div class="insp-k">${escapeHtml(I18N.t("startFinish"))}</div><div class="insp-v">${escapeHtml(task.start || "—")} → ${escapeHtml(task.finish || "—")}</div>
          <div class="insp-k">${escapeHtml(I18N.t("earlyDates"))}</div><div class="insp-v">${escapeHtml(task.early_start || "—")} → ${escapeHtml(task.early_finish || "—")}</div>
          <div class="insp-k">${escapeHtml(I18N.t("lateDates"))}</div><div class="insp-v">${escapeHtml(task.late_start || "—")} → ${escapeHtml(task.late_finish || "—")}</div>
          <div class="insp-k">${escapeHtml(I18N.t("duration"))}</div><div class="insp-v">${escapeHtml(I18N.t("planRemDur", task.orig_dur, task.rem_dur))}</div>
          <div class="insp-k">${escapeHtml(I18N.t("floats"))}</div><div class="insp-v">TF: ${task.tf ?? "—"} ${dUnit} | FF: ${task.ff ?? "—"} ${dUnit}</div>
          <div class="insp-k">${escapeHtml(I18N.t("progress"))}</div><div class="insp-v">${task.pct}%</div>
          <div class="insp-k">${escapeHtml(I18N.t("taskType"))}</div><div class="insp-v">${escapeHtml(task.type)}</div>
          ${task.cstr ? `<div class="insp-k">${escapeHtml(I18N.t("constraint"))}</div><div class="insp-v">${escapeHtml(task.cstr)} ${escapeHtml(task.cstr_date)}</div>` : ""}
        </div>
      </div>
    `;

    const codeEntries = Object.entries(task.codes || {});
    if (codeEntries.length > 0) {
      html += `<div class="insp-section"><div class="filter-title">${escapeHtml(I18N.t("activityCodes"))}</div><div class="insp-kv">`;
      for (const [tid, cid] of codeEntries) {
        const ct = state.codeTypeById.get(tid);
        const cv = state.codeValById.get(cid);
        if (!ct || !cv) continue;
        html += `<div class="insp-k">${escapeHtml(ct.name)}</div><div class="insp-v">${escapeHtml(cv.name || cv.short)}</div>`;
      }
      html += `</div></div>`;
    }

    const udfEntries = Object.entries(task.udfs || {});
    if (udfEntries.length > 0) {
      html += `<div class="insp-section"><div class="filter-title">${escapeHtml(I18N.t("udfTitle"))}</div><div class="insp-kv">`;
      for (const [uid, val] of udfEntries) {
        const ut = state.udfTypeById.get(uid);
        html += `<div class="insp-k">${escapeHtml(ut ? ut.name : uid)}</div><div class="insp-v">${escapeHtml(val)}</div>`;
      }
      html += `</div></div>`;
    }

    const dLet = I18N.t("dayLetter");
    html += `<div class="insp-section"><div class="filter-title">${escapeHtml(I18N.t("predecessors", preds.length))}</div>`;
    if (preds.length === 0) html += `<div style="color:var(--text-muted);font-size:12px;">${escapeHtml(I18N.t("empty"))}</div>`;
    else for (const e of preds) {
      const pt = state.taskById.get(e.u);
      if (!pt) continue;
      const lagStr = e.lag ? `${e.lag > 0 ? "+" : ""}${e.lag}${dLet}` : "";
      html += `<div class="insp-link-item" data-jump-task="${escapeHtml(pt.id)}"><span><b>${escapeHtml(pt.code)}</b> ${escapeHtml(pt.name)}</span><span class="pill pill-warn">${e.type}${lagStr}</span></div>`;
    }
    html += `</div>`;

    html += `<div class="insp-section"><div class="filter-title">${escapeHtml(I18N.t("successors", succs.length))}</div>`;
    if (succs.length === 0) html += `<div style="color:var(--text-muted);font-size:12px;">${escapeHtml(I18N.t("empty"))}</div>`;
    else for (const e of succs) {
      const st = state.taskById.get(e.v);
      if (!st) continue;
      const lagStr = e.lag ? `${e.lag > 0 ? "+" : ""}${e.lag}${dLet}` : "";
      html += `<div class="insp-link-item" data-jump-task="${escapeHtml(st.id)}"><span><b>${escapeHtml(st.code)}</b> ${escapeHtml(st.name)}</span><span class="pill pill-ok">${e.type}${lagStr}</span></div>`;
    }
    html += `</div>`;

    const body = $("inspectorBody");
    body.innerHTML = html;
    $("isolateChainInspBtn").addEventListener("click", () => {
      if (state.isolatedTaskId === task.id) exitIsolatedChain();
      else isolateTaskChain(task.id);
    });
    body.querySelectorAll("[data-jump-task]").forEach((el) => {
      el.addEventListener("click", () => {
        const tid = el.getAttribute("data-jump-task");
        const target = state.taskById.get(tid);
        if (target) { pertEngine.centerOnTask(tid); openTaskInspector(target); }
      });
    });
  }

  function openWbsInspector(box) {
    state.inspectedWbsBox = box;
    const w = box.wbs;
    $("rightInspector").classList.remove("hidden");
    $("inspectorTitle").textContent = `WBS: ${w.name || w.code}`;

    let html = `
      <div class="insp-section">
        <button id="openWbsInPertBtn" class="btn btn-primary" style="width:100%;margin-bottom:10px;">${escapeHtml(I18N.t("openWbsInPert"))}</button>
        <div class="insp-kv">
          <div class="insp-k">${escapeHtml(I18N.t("wbsCode"))}</div><div class="insp-v">${escapeHtml(w.code)}</div>
          <div class="insp-k">${escapeHtml(I18N.t("level"))}</div><div class="insp-v">L${w.level}</div>
          <div class="insp-k">${escapeHtml(I18N.t("path"))}</div><div class="insp-v">${escapeHtml(w.path)}</div>
          <div class="insp-k">${escapeHtml(I18N.t("dates"))}</div><div class="insp-v">${escapeHtml(w.start || "—")} → ${escapeHtml(w.finish || "—")}</div>
          <div class="insp-k">${escapeHtml(I18N.t("tasksTotal"))}</div><div class="insp-v">${escapeHtml(I18N.t("directTasks", w.total_task_count, w.task_count))}</div>
          <div class="insp-k">${escapeHtml(I18N.t("criticalTasks"))}</div><div class="insp-v">${w.critical_count}</div>
        </div>
      </div>
    `;

    const directTasks = box.tasks || [];
    html += `<div class="insp-section"><div class="filter-title">${escapeHtml(I18N.t("tasksInWbs", directTasks.length))}</div>`;
    const lim = Math.min(directTasks.length, 100);
    for (let i = 0; i < lim; i++) {
      const t = directTasks[i];
      html += `<div class="insp-link-item" data-open-pert-task="${escapeHtml(t.id)}">
        <span><b>${escapeHtml(t.code)}</b> ${escapeHtml(t.name)}</span>
        ${t.crit ? `<span class="pill pill-crit">${escapeHtml(I18N.t("critShort"))}</span>` : ""}
      </div>`;
    }
    if (directTasks.length > lim) {
      html += `<div style="color:var(--text-muted);font-size:12px;margin-top:6px;">${escapeHtml(I18N.t("shownFirst", lim, directTasks.length))}</div>`;
    }
    html += `</div>`;

    const body = $("inspectorBody");
    body.innerHTML = html;
    $("openWbsInPertBtn").addEventListener("click", () => {
      state.checkedWbs.clear();
      setWbsSubtreeChecked(w.id, true);
      renderWbsTree();
      setMode("pert");
      applyFiltersAndRender(true);
    });
    body.querySelectorAll("[data-open-pert-task]").forEach((el) => {
      el.addEventListener("click", () => {
        const tid = el.getAttribute("data-open-pert-task");
        const target = state.taskById.get(tid);
        setMode("pert");
        applyFiltersAndRender(false);
        if (target) { pertEngine.centerOnTask(tid); openTaskInspector(target); }
      });
    });
  }

  function closeInspector() {
    state.inspectedWbsBox = null;
    $("rightInspector").classList.add("hidden");
  }

  // ==================== FIELDS PICKER MODAL ====================

  function openFieldsDialog() {
    if (!state.data) return;
    state.draftFieldKeys = [...state.selectedFieldKeys];
    $("fieldsSearchInput").value = "";
    renderFieldsDialogLists();
    $("fieldsDialog").showModal();
  }

  function renderFieldsDialogLists() {
    const q = ($("fieldsSearchInput").value || "").trim().toLowerCase();
    const availEl = $("availableFieldsList");
    const selEl = $("selectedFieldsList");
    const draftSet = new Set(state.draftFieldKeys);
    const byKey = new Map(state.allFieldDefs.map((f) => [f.key, f]));

    availEl.innerHTML = "";
    for (const f of state.allFieldDefs) {
      if (q && !f.label.toLowerCase().includes(q) && !f.cat.toLowerCase().includes(q)) continue;
      const row = document.createElement("label");
      row.className = "field-item";
      row.style.cursor = "pointer";
      const left = document.createElement("span");
      left.style.display = "flex";
      left.style.alignItems = "center";
      left.style.gap = "6px";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = draftSet.has(f.key);
      chk.addEventListener("change", () => {
        if (chk.checked) { if (!state.draftFieldKeys.includes(f.key)) state.draftFieldKeys.push(f.key); }
        else state.draftFieldKeys = state.draftFieldKeys.filter((k) => k !== f.key);
        renderFieldsDialogLists();
      });
      const txt = document.createElement("span");
      txt.textContent = f.label;
      left.append(chk, txt);
      const cat = document.createElement("span");
      cat.className = "field-cat";
      cat.textContent = f.cat;
      row.append(left, cat);
      availEl.appendChild(row);
    }

    selEl.innerHTML = "";
    if (state.draftFieldKeys.length === 0) {
      selEl.innerHTML = `<div style="color:var(--text-muted);padding:8px;font-size:12px;">${escapeHtml(I18N.t("onlyIdNameNote"))}</div>`;
    } else {
      state.draftFieldKeys.forEach((k, idx) => {
        const f = byKey.get(k);
        if (!f) return;
        const row = document.createElement("div");
        row.className = "field-item";
        const lbl = document.createElement("span");
        lbl.textContent = `${idx + 1}. ${f.label}`;
        const btns = document.createElement("div");
        btns.className = "field-order-btns";
        const up = document.createElement("button");
        up.className = "mini-btn"; up.textContent = "↑"; up.disabled = idx === 0;
        up.addEventListener("click", () => { [state.draftFieldKeys[idx - 1], state.draftFieldKeys[idx]] = [state.draftFieldKeys[idx], state.draftFieldKeys[idx - 1]]; renderFieldsDialogLists(); });
        const dn = document.createElement("button");
        dn.className = "mini-btn"; dn.textContent = "↓"; dn.disabled = idx === state.draftFieldKeys.length - 1;
        dn.addEventListener("click", () => { [state.draftFieldKeys[idx + 1], state.draftFieldKeys[idx]] = [state.draftFieldKeys[idx], state.draftFieldKeys[idx + 1]]; renderFieldsDialogLists(); });
        const rm = document.createElement("button");
        rm.className = "mini-btn"; rm.textContent = "✕";
        rm.addEventListener("click", () => { state.draftFieldKeys.splice(idx, 1); renderFieldsDialogLists(); });
        btns.append(up, dn, rm);
        row.append(lbl, btns);
        selEl.appendChild(row);
      });
    }
  }

  // ==================== LOCAL PRESETS (localStorage) ====================

  function presetStorageKey() {
    return "pert_portable_presets_" + (state.data ? state.data.meta.filename : "default");
  }

  function loadLocalPresets() {
    try { return JSON.parse(localStorage.getItem(presetStorageKey()) || "[]"); }
    catch { return []; }
  }

  function saveLocalPresets(list) {
    localStorage.setItem(presetStorageKey(), JSON.stringify(list));
  }

  function captureViewConfig() {
    const codeFiltersObj = {};
    for (const [k, s] of state.codeFilters.entries()) codeFiltersObj[k] = Array.from(s);
    return {
      mode: state.mode, groupBy: state.groupBy, edgeMode: state.edgeMode,
      traceDepth: state.traceDepth, reduceTransitive: state.reduceTransitive,
      colorBy: state.colorBy, fields: [...state.selectedFieldKeys],
      criticalOnly: state.criticalOnly, milestonesOnly: state.milestonesOnly,
      noPredsOnly: state.noPredsOnly, noSuccsOnly: state.noSuccsOnly,
      maxFloat: state.maxFloat, statuses: Array.from(state.statuses),
      codeFilters: codeFiltersObj,
    };
  }

  function applyViewConfig(cfg) {
    if (!cfg) return;
    if (cfg.mode) setMode(cfg.mode);
    if (cfg.groupBy) { state.groupBy = cfg.groupBy; $("groupBySelect").value = cfg.groupBy; }
    if (cfg.edgeMode) { state.edgeMode = cfg.edgeMode; $("edgeModeSelect").value = cfg.edgeMode; }
    if (cfg.traceDepth !== undefined) { state.traceDepth = cfg.traceDepth; $("traceDepthSelect").value = String(cfg.traceDepth); }
    if (cfg.reduceTransitive !== undefined) { state.reduceTransitive = !!cfg.reduceTransitive; $("transitiveToggle").checked = state.reduceTransitive; }
    if (cfg.colorBy) { state.colorBy = cfg.colorBy; $("colorBySelect").value = cfg.colorBy; }
    if (Array.isArray(cfg.fields)) state.selectedFieldKeys = cfg.fields;
    state.criticalOnly = !!cfg.criticalOnly; $("fltCriticalOnly").checked = state.criticalOnly;
    state.milestonesOnly = !!cfg.milestonesOnly; $("fltMilestonesOnly").checked = state.milestonesOnly;
    state.noPredsOnly = !!cfg.noPredsOnly; $("fltNoPreds").checked = state.noPredsOnly;
    state.noSuccsOnly = !!cfg.noSuccsOnly; $("fltNoSuccs").checked = state.noSuccsOnly;
    state.maxFloat = cfg.maxFloat ?? null; $("fltMaxFloat").value = state.maxFloat !== null ? String(state.maxFloat) : "";
    if (Array.isArray(cfg.statuses)) {
      state.statuses = new Set(cfg.statuses);
      document.querySelectorAll(".status-chk").forEach((el) => { el.checked = state.statuses.has(el.value); });
    }
    state.codeFilters = new Map();
    if (cfg.codeFilters && typeof cfg.codeFilters === "object") {
      for (const [k, arr] of Object.entries(cfg.codeFilters)) {
        if (Array.isArray(arr) && arr.length) state.codeFilters.set(k, new Set(arr));
      }
      renderCodeFilters();
    }
  }

  function refreshPresetsList() {
    const listEl = $("presetsList");
    const presets = loadLocalPresets();
    if (presets.length === 0) {
      listEl.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">${escapeHtml(I18N.t("noPresets"))}</div>`;
      return;
    }
    listEl.innerHTML = "";
    for (const p of presets) {
      const row = document.createElement("div");
      row.className = "preset-row";
      row.innerHTML = `<div><b>${escapeHtml(p.name)}</b> <span style="color:var(--text-muted);font-size:11px;">${escapeHtml(p.updated || "")}</span></div>`;
      const btns = document.createElement("div");
      btns.style.display = "flex"; btns.style.gap = "6px";
      const loadBtn = document.createElement("button");
      loadBtn.className = "btn btn-sm"; loadBtn.textContent = I18N.t("openBtn");
      loadBtn.addEventListener("click", () => { applyViewConfig(p.config); applyFiltersAndRender(true); $("presetsDialog").close(); });
      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-sm"; delBtn.textContent = "✕";
      delBtn.addEventListener("click", () => { saveLocalPresets(loadLocalPresets().filter((x) => x.name !== p.name)); refreshPresetsList(); });
      btns.append(loadBtn, delBtn);
      row.appendChild(btns);
      listEl.appendChild(row);
    }
  }

  // ==================== CANVAS POINTER & DRAG-DROP ====================

  let dragging = false, resizingSticky = false, dragMoved = false, lastX = 0, lastY = 0;

  canvas.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    if (state.mode === "pert" && pertEngine.isOnStickyBorder(sx)) {
      resizingSticky = true; e.preventDefault(); return;
    }
    dragging = true; dragMoved = false; lastX = e.clientX; lastY = e.clientY;
  });

  window.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (resizingSticky) { pertEngine.setStickyHeaderWidth(sx); return; }
    if (dragging) {
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
      lastX = e.clientX; lastY = e.clientY;
      const eng = activeEngine(); eng.tx += dx; eng.ty += dy; eng.requestRender();
      tooltip.classList.add("hidden");
      return;
    }
    if (sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) { tooltip.classList.add("hidden"); return; }

    if (state.mode === "pert") {
      if (pertEngine.isOnStickyBorder(sx)) { canvas.style.cursor = "col-resize"; tooltip.classList.add("hidden"); return; }
      const hit = pertEngine.hitTest(sx, sy);
      const newHover = hit && hit.type === "node" ? hit.node.task.id : null;
      const newHoverLane = hit && hit.type === "lane" ? hit.lane.key : null;
      canvas.style.cursor = (hit && (hit.type === "lane" || hit.type === "node")) ? "pointer" : "grab";
      if (newHover !== pertEngine.hoveredTaskId || newHoverLane !== pertEngine.hoveredLaneKey) {
        pertEngine.hoveredTaskId = newHover; pertEngine.hoveredLaneKey = newHoverLane; pertEngine.requestRender();
      }
      if (hit && hit.type === "node") {
        const t = hit.node.task;
        tooltip.innerHTML = `<b>${escapeHtml(t.code)}</b> — ${escapeHtml(t.name)}<br><span style="color:var(--text-muted)">${escapeHtml(I18N.t("tooltipMeta", t.start || "—", t.finish || "—", t.orig_dur, t.tf ?? "—", t.pct))}</span>`;
        tooltip.style.left = Math.min(rect.width - 350, sx + 14) + "px";
        tooltip.style.top = Math.min(rect.height - 90, sy + 14) + "px";
        tooltip.classList.remove("hidden");
      } else if (hit && hit.type === "lane") {
        const l = hit.lane;
        tooltip.innerHTML = `<b>${escapeHtml(l.label)}</b><br><span style="color:var(--text-muted)">${escapeHtml(I18N.t("clickToToggleGroup", l.collapsed, l.tasks.length))}</span>`;
        tooltip.style.left = Math.min(rect.width - 350, sx + 14) + "px";
        tooltip.style.top = Math.min(rect.height - 90, sy + 14) + "px";
        tooltip.classList.remove("hidden");
      } else tooltip.classList.add("hidden");
    } else {
      const hit = wbsEngine.hitTest(sx, sy);
      const newHover = hit ? hit.box.wbs.id : null;
      if (newHover !== wbsEngine.hoveredWbsId) { wbsEngine.hoveredWbsId = newHover; wbsEngine.requestRender(); }
      tooltip.classList.add("hidden");
    }
  });

  window.addEventListener("mouseup", (e) => {
    if (resizingSticky) { resizingSticky = false; return; }
    if (!dragging) return;
    dragging = false;
    if (dragMoved) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (state.mode === "pert") {
      const hit = pertEngine.hitTest(sx, sy);
      if (!hit) { pertEngine.selectTask(null); closeInspector(); }
      else if (hit.type === "lane") {
        const key = hit.lane.key;
        if (pertEngine.collapsedLanes.has(key)) pertEngine.collapsedLanes.delete(key);
        else pertEngine.collapsedLanes.add(key);
        rebuildPertLayout(false);
      } else if (hit.type === "node") {
        pertEngine.selectTask(hit.node.task.id);
        openTaskInspector(hit.node.task);
      }
    } else {
      const hit = wbsEngine.hitTest(sx, sy);
      if (!hit) { wbsEngine.selectedWbsId = null; wbsEngine.requestRender(); closeInspector(); }
      else if (hit.type === "toggle") {
        const id = hit.box.wbs.id;
        if (wbsEngine.collapsed.has(id)) wbsEngine.collapsed.delete(id);
        else wbsEngine.collapsed.add(id);
        wbsEngine.relayout();
      } else if (hit.type === "wbs") {
        wbsEngine.selectedWbsId = hit.box.wbs.id; wbsEngine.requestRender(); openWbsInspector(hit.box);
      }
    }
  });

  canvas.addEventListener("dblclick", (e) => {
    if (state.mode !== "pert") return;
    const rect = canvas.getBoundingClientRect();
    const hit = pertEngine.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (hit && hit.type === "node") isolateTaskChain(hit.node.task.id);
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    activeEngine().zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  window.addEventListener("resize", () => activeEngine().requestRender());

  // Drag-and-drop .XER anywhere on viewport
  const vp = $("viewport");
  vp.addEventListener("dragover", (e) => { e.preventDefault(); vp.classList.add("drag-over"); });
  vp.addEventListener("dragleave", () => vp.classList.remove("drag-over"));
  vp.addEventListener("drop", (e) => {
    e.preventDefault();
    vp.classList.remove("drag-over");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleXerFile(file);
  });

  // ==================== UI WIRING ====================

  function setMode(mode) {
    state.mode = mode;
    $("modePertBtn").classList.toggle("active", mode === "pert");
    $("modeWbsBtn").classList.toggle("active", mode === "wbs");
    document.querySelectorAll(".pert-only").forEach((el) => el.classList.toggle("hidden", mode !== "pert"));
    document.querySelectorAll(".wbs-only").forEach((el) => el.classList.toggle("hidden", mode !== "wbs"));
    if (state.data) applyFiltersAndRender(true);
  }

  $("modePertBtn").addEventListener("click", () => setMode("pert"));
  $("modeWbsBtn").addEventListener("click", () => setMode("wbs"));
  $("xerFileInput").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) handleXerFile(f); e.target.value = ""; });

  $("langRuBtn").addEventListener("click", () => applyLanguage("ru"));
  $("langEnBtn").addEventListener("click", () => applyLanguage("en"));
  $("themeBtn").addEventListener("click", () => applyTheme(state.theme === "dark" ? "light" : "dark"));

  $("groupBySelect").addEventListener("change", (e) => {
    state.groupBy = e.target.value; pertEngine.collapsedLanes.clear(); rebuildPertLayout(true); refreshPertExpandSelect();
  });
  $("edgeModeSelect").addEventListener("change", (e) => {
    state.edgeMode = e.target.value;
    $("traceDepthWrap").classList.toggle("hidden", state.edgeMode !== "trace" && state.edgeMode !== "auto");
    pertEngine.setEdgeMode(state.edgeMode, state.traceDepth);
  });
  $("traceDepthSelect").addEventListener("change", (e) => {
    state.traceDepth = parseInt(e.target.value, 10);
    pertEngine.setEdgeMode(state.edgeMode, state.traceDepth);
  });
  $("transitiveToggle").addEventListener("change", (e) => { state.reduceTransitive = e.target.checked; rebuildPertLayout(false); });
  $("colorBySelect").addEventListener("change", (e) => { state.colorBy = e.target.value; rebuildPertLayout(false); });

  $("settingsMenuBtn").addEventListener("click", (e) => { e.stopPropagation(); $("settingsPopover").classList.toggle("hidden"); });
  document.addEventListener("click", (e) => {
    const pop = $("settingsPopover");
    if (!pop.classList.contains("hidden") && !pop.contains(e.target) && e.target !== $("settingsMenuBtn")) pop.classList.add("hidden");
  });

  $("exitChainBtn").addEventListener("click", exitIsolatedChain);
  $("chainDepthSelect").addEventListener("change", (e) => { if (state.isolatedTaskId) isolateTaskChain(state.isolatedTaskId, parseInt(e.target.value, 10)); });

  document.querySelectorAll(".sidebar-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sidebar-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.getAttribute("data-tab");
      $("paneWbs").classList.toggle("active", tab === "wbs");
      $("paneFilters").classList.toggle("active", tab === "filters");
    });
  });

  $("collapseLeftBtn").addEventListener("click", () => {
    $("leftSidebar").classList.add("hidden"); $("leftSidebarResizer").classList.add("hidden"); $("expandLeftBtn").classList.remove("hidden");
    setTimeout(() => activeEngine().requestRender(), 10);
  });
  $("expandLeftBtn").addEventListener("click", () => {
    $("leftSidebar").classList.remove("hidden"); $("leftSidebarResizer").classList.remove("hidden"); $("expandLeftBtn").classList.add("hidden");
    setTimeout(() => activeEngine().requestRender(), 10);
  });

  // Left sidebar resizer
  (function () {
    const resizer = $("leftSidebarResizer"), sidebar = $("leftSidebar");
    const savedW = parseInt(localStorage.getItem("pert_sidebar_w") || "0", 10);
    if (savedW >= 190 && savedW <= 650) sidebar.style.width = savedW + "px";
    let active = false;
    resizer.addEventListener("mousedown", (e) => { active = true; resizer.classList.add("active"); document.body.style.cursor = "col-resize"; e.preventDefault(); });
    window.addEventListener("mousemove", (e) => {
      if (!active) return;
      const w = Math.max(190, Math.min(650, e.clientX));
      sidebar.style.width = w + "px"; localStorage.setItem("pert_sidebar_w", String(Math.round(w))); activeEngine().requestRender();
    });
    window.addEventListener("mouseup", () => { if (!active) return; active = false; resizer.classList.remove("active"); document.body.style.cursor = ""; });
  })();

  $("closeInspectorBtn").addEventListener("click", () => { pertEngine.selectTask(null); closeInspector(); });

  let wbsSearchTimer = 0;
  $("wbsSearchInput").addEventListener("input", () => { clearTimeout(wbsSearchTimer); wbsSearchTimer = setTimeout(renderWbsTree, 150); });
  $("wbsCheckAllBtn").addEventListener("click", () => { if (!state.data) return; for (const w of state.data.wbs) state.checkedWbs.add(w.id); renderWbsTree(); applyFiltersAndRender(true); });
  $("wbsUncheckAllBtn").addEventListener("click", () => { state.checkedWbs.clear(); renderWbsTree(); applyFiltersAndRender(false); });
  $("wbsExpandAllBtn").addEventListener("click", () => { state.collapsedWbsTree.clear(); renderWbsTree(); });
  $("wbsCollapseAllBtn").addEventListener("click", () => { if (!state.data) return; for (const w of state.data.wbs) if (w.level >= 1) state.collapsedWbsTree.add(w.id); renderWbsTree(); });
  $("wbsTreeLevelSelect").addEventListener("change", (e) => {
    if (!state.data || !e.target.value) return;
    const maxL = parseInt(e.target.value, 10);
    state.collapsedWbsTree.clear();
    if (maxL < 999) for (const w of state.data.wbs) if (w.level >= maxL) state.collapsedWbsTree.add(w.id);
    renderWbsTree(); e.target.value = "";
  });

  let searchTimer = 0;
  $("taskSearchInput").addEventListener("input", (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.taskSearch = e.target.value; applyFiltersAndRender(true); }, 200); });
  $("fltCriticalOnly").addEventListener("change", (e) => { state.criticalOnly = e.target.checked; applyFiltersAndRender(true); });
  $("fltMilestonesOnly").addEventListener("change", (e) => { state.milestonesOnly = e.target.checked; applyFiltersAndRender(true); });
  $("fltNoPreds").addEventListener("change", (e) => { state.noPredsOnly = e.target.checked; applyFiltersAndRender(true); });
  $("fltNoSuccs").addEventListener("change", (e) => { state.noSuccsOnly = e.target.checked; applyFiltersAndRender(true); });
  $("fltMaxFloat").addEventListener("input", (e) => { const v = e.target.value.trim(); state.maxFloat = v === "" ? null : parseFloat(v); applyFiltersAndRender(true); });
  document.querySelectorAll(".status-chk").forEach((chk) => {
    chk.addEventListener("change", () => { if (chk.checked) state.statuses.add(chk.value); else state.statuses.delete(chk.value); applyFiltersAndRender(true); });
  });
  $("resetFiltersBtn").addEventListener("click", () => {
    state.taskSearch = ""; $("taskSearchInput").value = "";
    state.criticalOnly = false; $("fltCriticalOnly").checked = false;
    state.milestonesOnly = false; $("fltMilestonesOnly").checked = false;
    state.noPredsOnly = false; $("fltNoPreds").checked = false;
    state.noSuccsOnly = false; $("fltNoSuccs").checked = false;
    state.maxFloat = null; $("fltMaxFloat").value = "";
    state.statuses = new Set(["Not Started", "In Progress", "Completed"]);
    document.querySelectorAll(".status-chk").forEach((c) => { c.checked = true; });
    state.codeFilters.clear();
    if (state.data) { for (const w of state.data.wbs) state.checkedWbs.add(w.id); renderWbsTree(); renderCodeFilters(); }
    applyFiltersAndRender(true);
  });

  $("zoomInBtn").addEventListener("click", () => activeEngine().zoomBy(1.25));
  $("zoomOutBtn").addEventListener("click", () => activeEngine().zoomBy(0.8));
  $("fitBtn").addEventListener("click", () => activeEngine().fitToScreen());
  $("collapseLanesBtn").addEventListener("click", () => {
    const leaf = pertEngine.lanes.filter((l) => !l.isHeaderOnly);
    for (const l of (leaf.length ? leaf : pertEngine.lanes)) pertEngine.collapsedLanes.add(l.key);
    rebuildPertLayout(true);
  });
  $("expandLanesBtn").addEventListener("click", () => { pertEngine.collapsedLanes.clear(); rebuildPertLayout(true); });

  function refreshPertExpandSelect() {
    const sel = $("pertExpandLevelSelect");
    if (!sel || !state.data) return;
    sel.innerHTML = "";
    if (state.isolatedTaskId || state.groupBy === "none") { sel.classList.add("hidden"); return; }
    sel.classList.remove("hidden");
    if (state.groupBy.startsWith("wbs:")) {
      const maxLvl = parseInt(state.groupBy.slice(4), 10);
      sel.innerHTML = `<option value="">${escapeHtml(I18N.t("expandToPh"))}</option>`;
      for (let lvl = 1; lvl <= maxLvl; lvl++) {
        const opt = document.createElement("option"); opt.value = `lvl:${lvl}`; opt.textContent = I18N.t("levelOpt", lvl); sel.appendChild(opt);
      }
      const allOpt = document.createElement("option"); allOpt.value = "lvl:999"; allOpt.textContent = I18N.t("allCards"); sel.appendChild(allOpt);
    } else if (state.groupBy.startsWith("code:")) {
      sel.innerHTML = `<option value="">${escapeHtml(I18N.t("expandCodePh"))}</option><option value="code:__ALL__">${escapeHtml(I18N.t("allCodes"))}</option>`;
      const seen = new Set();
      for (const l of pertEngine.lanes) {
        if (seen.has(l.key)) continue; seen.add(l.key);
        const opt = document.createElement("option"); opt.value = `code:${l.key}`; opt.textContent = I18N.t("onlyCode", l.label.slice(0, 26)); sel.appendChild(opt);
      }
    }
  }

  $("pertExpandLevelSelect").addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val || !state.data) return;
    if (val.startsWith("lvl:")) {
      const targetLvl = parseInt(val.slice(4), 10);
      pertEngine.collapsedLanes.clear();
      if (targetLvl < 999) for (const w of state.data.wbs) if (w.level >= targetLvl) pertEngine.collapsedLanes.add(w.id);
      rebuildPertLayout(true);
    } else if (val.startsWith("code:")) {
      const codeKey = val.slice(5);
      pertEngine.collapsedLanes.clear();
      if (codeKey !== "__ALL__") for (const l of pertEngine.lanes) if (l.key !== codeKey) pertEngine.collapsedLanes.add(l.key);
      rebuildPertLayout(true);
    }
    e.target.value = "";
  });

  $("wbsShowTasksBtn").addEventListener("click", (e) => { wbsEngine.showTasks = !wbsEngine.showTasks; e.currentTarget.classList.toggle("active", wbsEngine.showTasks); wbsEngine.relayout(); });
  $("wbsLevelSelect").addEventListener("change", (e) => wbsEngine.expandToLevel(parseInt(e.target.value, 10)));

  $("exportPngBtn").addEventListener("click", () => {
    const a = document.createElement("a"); a.download = `pert_view_${Date.now()}.png`; a.href = canvas.toDataURL("image/png"); a.click();
  });

  $("exportExcelBtn").addEventListener("click", exportCurrentViewToExcel);

  function buildVisualPertSheet(extraFields, succsByTask) {
    if (state.mode !== "pert") rebuildPertLayout(false);

    const S = XLSX_STYLE;
    const lanes = pertEngine.lanes || [];
    let maxLayer = 0;
    for (const l of lanes) {
      for (const n of (l.nodes || [])) if (n.layer > maxLayer) maxLayer = n.layer;
    }
    const numLayers = Math.min(maxLayer + 1, 60);
    const totalCols = 1 + numLayers * 2 - 1;

    const headers = [I18N.t("xlsxPertGroupCol")];
    const widths = [34];
    for (let lv = 0; lv < numLayers; lv++) {
      headers.push(I18N.t("xlsxPertStage", lv + 1));
      widths.push(30);
      if (lv < numLayers - 1) { headers.push(""); widths.push(4); }
    }

    const rows = [];
    const tShort = I18N.t("tasksShort");
    const cShort = I18N.t("critShortDot");
    const colTag = I18N.t("xlsxCollapsed");

    for (const lane of lanes) {
      const depth = lane.depth || 0;
      const indent = "  ".repeat(depth);
      const lvlTag = lane.levelTag ? `[${lane.levelTag}] ` : "";
      const dates = lane.minStart || lane.maxFinish ? ` (${lane.minStart || "?"} → ${lane.maxFinish || "?"})` : "";

      if (lane.isHeaderOnly) {
        const wbsStyle = depth <= 1 ? S.WBS_L1 : depth <= 3 ? S.WBS_L2 : S.WBS_L3;
        const cells = new Array(totalCols).fill(null);
        cells[0] = { v: `${indent}${lvlTag}${lane.label}`, s: wbsStyle };
        const summaryTxt = `${lane.tasks.length} ${tShort}` + (lane.critCount ? ` • ${cShort} ${lane.critCount}` : "") + dates + (lane.collapsed ? ` ${colTag}` : "");
        if (totalCols > 1) cells[1] = { v: summaryTxt, s: wbsStyle };
        for (let c = 2; c < Math.min(totalCols, 8); c++) cells[c] = { v: "", s: wbsStyle };
        rows.push({ cells, ht: 22, outlineLevel: depth });
        continue;
      }

      if (lane.collapsed) {
        const cells = new Array(totalCols).fill(null);
        cells[0] = { v: `${indent}${lvlTag}${lane.label}`, s: S.LANE_LABEL };
        if (totalCols > 1) {
          cells[1] = { v: `${colTag} ${lane.tasks.length} ${tShort}${lane.critCount ? ` • ${cShort} ${lane.critCount}` : ""}${dates}`, s: S.WBS_L3 };
        }
        rows.push({ cells, ht: 22, outlineLevel: depth });
        continue;
      }

      const buckets = new Map();
      let maxStack = 1;
      for (const n of (lane.nodes || [])) {
        const lv = Math.min(n.layer, numLayers - 1);
        let arr = buckets.get(lv);
        if (!arr) { arr = []; buckets.set(lv, arr); }
        arr.push(n);
      }
      for (const arr of buckets.values()) {
        arr.sort((a, b) => a.y - b.y);
        if (arr.length > maxStack) maxStack = arr.length;
      }

      const rowOutline = pertEngine.hasMultipleLanes ? depth + 1 : 0;
      for (let rIdx = 0; rIdx < maxStack; rIdx++) {
        const cells = new Array(totalCols).fill(null);
        if (rIdx === 0 && pertEngine.hasMultipleLanes) {
          cells[0] = { v: `${indent}${lvlTag}${lane.label}\n(${lane.tasks.length} ${tShort}${lane.critCount ? `, ${cShort} ${lane.critCount}` : ""})`, s: S.LANE_LABEL };
        } else if (pertEngine.hasMultipleLanes) {
          cells[0] = { v: "", s: S.LANE_LABEL };
        }

        let maxLines = 2;
        for (const [lv, arr] of buckets.entries()) {
          if (rIdx >= arr.length) continue;
          const t = arr[rIdx].task;
          const lines = [`${t.mile ? "◆ " : ""}${t.code || t.id} — ${t.name || ""}`];
          for (const f of extraFields) lines.push(`${f.shortLabel}: ${getFieldValue(t, f.key)}`);
          const succTags = succsByTask.get(t.id) || [];
          if (succTags.length > 0) {
            lines.push(`→ ${succTags.slice(0, 3).join(", ")}${succTags.length > 3 ? ` +${succTags.length - 3}` : ""}`);
          }
          if (lines.length > maxLines) maxLines = lines.length;

          const cardStyle = t.crit ? S.CARD_CRIT : t.mile ? S.CARD_MILE : t.status === "Completed" ? S.CARD_DONE : S.CARD_NORMAL;
          const colIdx = 1 + lv * 2;
          cells[colIdx] = { v: lines.join("\n"), s: cardStyle };
          if (succTags.length > 0 && colIdx + 1 < totalCols) cells[colIdx + 1] = { v: "→", s: S.ARROW };
        }

        rows.push({ cells, ht: Math.max(36, Math.min(180, maxLines * 14 + 10)), outlineLevel: rowOutline });
      }
    }

    return {
      name: I18N.t("xlsxSheetPert"),
      headers,
      rows,
      widths,
      freezeColA: true,
      outlineSummaryAbove: true,
      autoFilter: false,
    };
  }

  function exportCurrentViewToExcel() {
    if (!state.data || state.filteredTasks.length === 0) return;
    const C = I18N.t("xlsxCols");
    const yes = I18N.t("xlsxYes"), no = I18N.t("xlsxNo");
    const dLet = I18N.t("dayLetter");
    const fieldMap = new Map(state.allFieldDefs.map((f) => [f.key, f]));
    const extraFields = state.selectedFieldKeys.map((k) => fieldMap.get(k)).filter(Boolean);
    const visIds = new Set(state.filteredTasks.map((t) => t.id));

    const predsByTask = new Map();
    const succsByTask = new Map();
    const relRows = [];
    for (const e of state.data.edges) {
      const [u, v, type, lag] = e;
      if (!visIds.has(u) || !visIds.has(v)) continue;
      const tu = state.taskById.get(u);
      const tv = state.taskById.get(v);
      if (!tu || !tv) continue;
      const lagStr = lag ? `${lag > 0 ? "+" : ""}${lag}${dLet}` : "";
      if (!predsByTask.has(v)) predsByTask.set(v, []);
      predsByTask.get(v).push(`${tu.code}(${type}${lagStr})`);
      if (!succsByTask.has(u)) succsByTask.set(u, []);
      succsByTask.get(u).push(`${tv.code}(${type}${lagStr})`);
      relRows.push([tu.code, tu.name, tv.code, tv.name, type, lag || 0, (tu.crit && tv.crit) ? yes : no]);
    }

    const pertSheet = buildVisualPertSheet(extraFields, succsByTask);

    const taskHeaders = [
      C.id, C.name, C.wbs, C.start, C.finish, C.origDur, C.tf, C.status, C.crit,
      ...extraFields.map((f) => f.label),
      C.preds, C.succs,
    ];
    const taskWidths = [16, 42, 40, 12, 12, 15, 15, 14, 13, ...extraFields.map(() => 20), 28, 28];
    const taskRows = state.filteredTasks.map((t) => {
      const w = state.wbsById.get(t.wbs_id);
      return [
        t.code || t.id, t.name || "", w ? w.path : "", t.start || "", t.finish || "",
        t.orig_dur, t.tf ?? "", t.status || "", t.crit ? yes : no,
        ...extraFields.map((f) => getFieldValue(t, f.key)),
        (predsByTask.get(t.id) || []).join(", "),
        (succsByTask.get(t.id) || []).join(", "),
      ];
    });

    const relHeaders = [C.predId, C.predName, C.succId, C.succName, C.relType, C.lag, C.critRel];
    const relWidths = [18, 38, 18, 38, 12, 12, 18];

    const baseName = (state.data.meta.filename || "schedule").replace(/\.xer$/i, "");
    const suffix = state.isolatedTaskId
      ? `_chain_${(state.taskById.get(state.isolatedTaskId)?.code || "task")}`
      : `_${state.mode}`;
    exportXlsxWorkbook(`${baseName}${suffix}.xlsx`, [
      pertSheet,
      { name: I18N.t("xlsxSheetTasks"), headers: taskHeaders, rows: taskRows, widths: taskWidths },
      { name: I18N.t("xlsxSheetRels"), headers: relHeaders, rows: relRows, widths: relWidths },
    ]);
  }

  $("printPdfBtn").addEventListener("click", () => { if (state.data) $("printDialog").showModal(); });
  $("confirmPrintBtn").addEventListener("click", () => {
    const scope = (document.querySelector('input[name="printScope"]:checked') || {}).value || "viewport";
    const forceWhite = $("printForceWhite").checked;
    const includeHeader = $("printIncludeHeader").checked;
    $("printDialog").close();
    runPrintToPdf(scope, forceWhite, includeHeader);
  });

  function runPrintToPdf(scope, forceWhite, includeHeader) {
    const eng = activeEngine();
    const prevTheme = eng.theme, prevTx = eng.tx, prevTy = eng.ty, prevScale = eng.scale;
    const prevW = canvas.width, prevH = canvas.height, prevSW = canvas.style.width, prevSH = canvas.style.height;
    try {
      if (forceWhite) eng.theme = "light";
      if (scope === "full") {
        const rect = canvas.getBoundingClientRect();
        const targetW = Math.min(3200, Math.max(rect.width * 2, 1800));
        const targetH = Math.min(2200, Math.max(rect.height * 2, 1200));
        const leftPad = (state.mode === "pert" && eng.hasMultipleLanes) ? eng.stickyHeaderW + 12 : 16;
        const sx = (targetW - leftPad - 24) / Math.max(eng.worldW, 300);
        const sy = (targetH - 32) / Math.max(eng.worldH, 200);
        eng.scale = Math.max(eng.minScale, Math.min(1.2, Math.min(sx, sy)));
        eng.tx = leftPad; eng.ty = 14;
        canvas.style.width = targetW + "px"; canvas.style.height = targetH + "px";
      }
      eng.render();
      const dataUrl = canvas.toDataURL("image/png");
      const hdr = $("printSheetHeader");
      if (includeHeader) {
        const projName = state.data ? state.data.meta.filename : "XER Schedule";
        const modeLabel = state.mode === "pert" ? I18N.t("pertDiagram") : I18N.t("wbsDiagram");
        const grpOpt = $("groupBySelect").selectedOptions[0];
        const grpLabel = state.mode === "pert" && grpOpt ? ` • ${grpOpt.textContent}` : "";
        const nowStr = new Date().toLocaleString(I18N.getLang() === "ru" ? "ru-RU" : "en-US");
        hdr.innerHTML = `<div><h2>${escapeHtml(projName)} — ${escapeHtml(modeLabel)}${escapeHtml(grpLabel)}</h2></div><div>${escapeHtml($("statTasks").textContent)} • ${escapeHtml($("statCrit").textContent)} • ${escapeHtml(nowStr)}</div>`;
        hdr.style.display = "flex";
      } else hdr.style.display = "none";
      const img = $("printSheetImg");
      img.onload = () => setTimeout(() => window.print(), 60);
      img.src = dataUrl;
    } finally {
      canvas.style.width = prevSW; canvas.style.height = prevSH;
      canvas.width = prevW; canvas.height = prevH;
      eng.theme = prevTheme; eng.tx = prevTx; eng.ty = prevTy; eng.scale = prevScale;
      eng.render();
    }
  }

  document.querySelectorAll("[data-close-dialog]").forEach((btn) => btn.addEventListener("click", () => $(btn.getAttribute("data-close-dialog")).close()));
  $("fieldsBtn").addEventListener("click", openFieldsDialog);
  $("fieldsSearchInput").addEventListener("input", renderFieldsDialogLists);
  $("fieldsResetBtn").addEventListener("click", () => { state.draftFieldKeys = [...DEFAULT_SELECTED_FIELD_KEYS]; renderFieldsDialogLists(); });
  $("fieldsClearBtn").addEventListener("click", () => { state.draftFieldKeys = []; renderFieldsDialogLists(); });
  $("applyFieldsBtn").addEventListener("click", () => { state.selectedFieldKeys = [...state.draftFieldKeys]; $("fieldsDialog").close(); rebuildPertLayout(false); });

  $("presetsBtn").addEventListener("click", () => { if (!state.data) return; refreshPresetsList(); $("presetsDialog").showModal(); });
  $("savePresetBtn").addEventListener("click", () => {
    const name = $("newPresetNameInput").value.trim();
    if (!name || !state.data) return;
    const list = loadLocalPresets().filter((p) => p.name !== name);
    list.unshift({ name, updated: new Date().toLocaleString(I18N.getLang() === "ru" ? "ru-RU" : "en-US"), config: captureViewConfig() });
    saveLocalPresets(list);
    $("newPresetNameInput").value = "";
    refreshPresetsList();
  });

  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.key === "Escape") {
      $("settingsPopover").classList.add("hidden");
      if (state.isolatedTaskId) exitIsolatedChain();
      else { pertEngine.selectTask(null); closeInspector(); }
    } else if (e.key === "f" || e.key === "F" || e.key === "а" || e.key === "А") {
      activeEngine().fitToScreen();
    }
  });

  // INIT
  applyTheme(state.theme);
  applyLanguage(I18N.getLang());
})();
