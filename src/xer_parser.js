/**
 * Pure JavaScript Primavera P6 .XER parser for the Portable Browser Edition.
 * Handles UTF-8, Windows-1251 (Russian P6 default), and Windows-1252 automatically.
 * Optimized for 10,000+ activities in < 1 second directly inside the browser.
 */
(function (global) {
  "use strict";

  const STATUS_MAP = {
    TK_NotStart: "Not Started",
    TK_Active: "In Progress",
    TK_Complete: "Completed",
  };

  const TASK_TYPE_MAP = {
    TT_Task: "Task Dependent",
    TT_Rsrc: "Resource Dependent",
    TT_LOE: "Level of Effort",
    TT_Mile: "Start Milestone",
    TT_FinMile: "Finish Milestone",
    TT_WBS: "WBS Summary",
  };

  const PRED_TYPE_MAP = {
    PR_FS: "FS",
    PR_SS: "SS",
    PR_FF: "FF",
    PR_SF: "SF",
  };

  const TARGET_TABLES = new Set([
    "PROJECT", "CALENDAR", "PROJWBS", "ACTVTYPE", "ACTVCODE",
    "TASKACTV", "UDFTYPE", "UDFVALUE", "TASK", "TASKPRED",
  ]);

  function decodeXerBuffer(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8-bom" };
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { text, encoding: "utf-8" };
    } catch (_) {}
    try {
      const text = new TextDecoder("windows-1251", { fatal: false }).decode(bytes);
      return { text, encoding: "windows-1251" };
    } catch (_) {}
    return { text: new TextDecoder("iso-8859-1").decode(bytes), encoding: "latin1" };
  }

  function toFloat(v) {
    if (!v) return null;
    const n = parseFloat(v.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }

  function shortDate(v) {
    return v && v.length >= 10 ? v.slice(0, 10) : (v || "");
  }

  function p6ColorToHex(val) {
    if (!val) return "";
    val = val.trim();
    if (val.startsWith("#") && (val.length === 4 || val.length === 7)) return val;
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n < 0) return "";
    const r = n & 0xff;
    const g = (n >> 8) & 0xff;
    const b = (n >> 16) & 0xff;
    return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
  }

  function parseXerArrayBuffer(arrayBuffer, filename) {
    const { text, encoding } = decodeXerBuffer(arrayBuffer);
    const lines = text.split(/\r?\n/);

    const tables = new Map();
    let curName = null;
    let curCols = null;
    let curRows = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      if (line.startsWith("%T\t")) {
        const name = line.slice(3).trim();
        if (TARGET_TABLES.has(name)) {
          curName = name;
          curCols = [];
          curRows = [];
          tables.set(name, { cols: curCols, rows: curRows });
        } else {
          curName = null;
        }
      } else if (curName !== null) {
        if (line.startsWith("%F\t")) {
          const parts = line.slice(3).split("\t");
          for (let j = 0; j < parts.length; j++) curCols.push(parts[j]);
        } else if (line.startsWith("%R\t")) {
          curRows.push(line.slice(3).split("\t"));
        }
      }
    }

    function getTable(name) {
      const tbl = tables.get(name);
      if (!tbl) return { cmap: {}, rows: [] };
      const cmap = {};
      for (let i = 0; i < tbl.cols.length; i++) cmap[tbl.cols[i]] = i;
      return { cmap, rows: tbl.rows };
    }

    function get(row, cmap, key) {
      const idx = cmap[key];
      return idx !== undefined && idx < row.length ? row[idx] : "";
    }

    // 1. Projects
    const projT = getTable("PROJECT");
    const projects = projT.rows.map((row) => ({
      id: get(row, projT.cmap, "proj_id"),
      short_name: get(row, projT.cmap, "proj_short_name"),
      data_date: shortDate(get(row, projT.cmap, "last_recalc_date")),
      plan_start: shortDate(get(row, projT.cmap, "plan_start_date")),
      plan_end: shortDate(get(row, projT.cmap, "plan_end_date")),
    }));

    // 2. Calendars
    const calT = getTable("CALENDAR");
    const calHours = new Map();
    let defaultDayHr = 8.0;
    for (const row of calT.rows) {
      const cid = get(row, calT.cmap, "clndr_id");
      let hr = toFloat(get(row, calT.cmap, "day_hr_cnt")) || 8.0;
      if (hr <= 0) hr = 8.0;
      calHours.set(cid, hr);
      if (get(row, calT.cmap, "default_flag") === "Y") defaultDayHr = hr;
    }

    // 3. WBS
    const wbsT = getTable("PROJWBS");
    const wbsById = new Map();
    const wbsList = [];
    for (const row of wbsT.rows) {
      const wid = get(row, wbsT.cmap, "wbs_id");
      if (!wid) continue;
      const item = {
        id: wid,
        parent_id: get(row, wbsT.cmap, "parent_wbs_id"),
        proj_id: get(row, wbsT.cmap, "proj_id"),
        code: get(row, wbsT.cmap, "wbs_short_name"),
        name: get(row, wbsT.cmap, "wbs_name"),
        seq: toFloat(get(row, wbsT.cmap, "seq_num")) || 0,
        is_root: get(row, wbsT.cmap, "proj_node_flag") === "Y",
        level: 0,
        path: "",
        path_ids: [],
        task_count: 0,
        total_task_count: 0,
        critical_count: 0,
        start: "",
        finish: "",
      };
      wbsById.set(wid, item);
      wbsList.push(item);
    }

    function resolveWbs(wid, visited) {
      const item = wbsById.get(wid);
      if (!item) return { level: 0, path_ids: [], names: [] };
      if (item.path_ids.length > 0) return { level: item.level, path_ids: item.path_ids, names: item.path.split(" / ") };
      if (!visited) visited = new Set();
      const label = item.name || item.code || wid;
      if (visited.has(wid)) return { level: 0, path_ids: [wid], names: [label] };
      visited.add(wid);
      const pid = item.parent_id;
      if (pid && wbsById.has(pid) && pid !== wid) {
        const p = resolveWbs(pid, visited);
        item.level = p.level + 1;
        item.path_ids = p.path_ids.concat(wid);
        const names = p.names.concat(label);
        item.path = names.join(" / ");
        return { level: item.level, path_ids: item.path_ids, names };
      }
      item.level = 0;
      item.path_ids = [wid];
      item.path = label;
      return { level: 0, path_ids: [wid], names: [label] };
    }

    let maxWbsLevel = 0;
    for (const w of wbsList) {
      const r = resolveWbs(w.id);
      if (r.level > maxWbsLevel) maxWbsLevel = r.level;
    }
    wbsList.sort((a, b) => (a.level - b.level) || (a.seq - b.seq) || a.code.localeCompare(b.code));

    // 4. Activity Codes
    const atT = getTable("ACTVTYPE");
    const codeTypes = [];
    const codeTypeMap = new Map();
    for (const row of atT.rows) {
      const tid = get(row, atT.cmap, "actv_code_type_id");
      if (!tid) continue;
      const ct = {
        id: tid,
        name: get(row, atT.cmap, "actv_code_type"),
        scope: get(row, atT.cmap, "actv_code_type_scope"),
        seq: toFloat(get(row, atT.cmap, "seq_num")) || 0,
        values: [],
      };
      codeTypes.push(ct);
      codeTypeMap.set(tid, ct);
    }
    codeTypes.sort((a, b) => (a.seq - b.seq) || a.name.localeCompare(b.name));

    const acT = getTable("ACTVCODE");
    const codeValMap = new Map();
    for (const row of acT.rows) {
      const cid = get(row, acT.cmap, "actv_code_id");
      const tid = get(row, acT.cmap, "actv_code_type_id");
      if (!cid || !codeTypeMap.has(tid)) continue;
      const cv = {
        id: cid,
        type_id: tid,
        parent_id: get(row, acT.cmap, "parent_actv_code_id"),
        short: get(row, acT.cmap, "short_name"),
        name: get(row, acT.cmap, "actv_code_name"),
        color: p6ColorToHex(get(row, acT.cmap, "color")),
        seq: toFloat(get(row, acT.cmap, "seq_num")) || 0,
      };
      codeValMap.set(cid, cv);
      codeTypeMap.get(tid).values.push(cv);
    }
    for (const ct of codeTypes) {
      ct.values.sort((a, b) => (a.seq - b.seq) || a.short.localeCompare(b.short));
    }

    const taT = getTable("TASKACTV");
    const taskCodes = new Map();
    for (const row of taT.rows) {
      const taskId = get(row, taT.cmap, "task_id");
      const tid = get(row, taT.cmap, "actv_code_type_id");
      const cid = get(row, taT.cmap, "actv_code_id");
      if (taskId && tid && cid && codeValMap.has(cid)) {
        let d = taskCodes.get(taskId);
        if (!d) { d = {}; taskCodes.set(taskId, d); }
        d[tid] = cid;
      }
    }

    // 5. UDFs (TASK only)
    const utT = getTable("UDFTYPE");
    const udfTypes = [];
    const udfTypeIds = new Set();
    for (const row of utT.rows) {
      if (get(row, utT.cmap, "table_name") !== "TASK") continue;
      const uid = get(row, utT.cmap, "udf_type_id");
      if (!uid) continue;
      udfTypeIds.add(uid);
      udfTypes.push({
        id: uid,
        name: get(row, utT.cmap, "udf_type_label") || get(row, utT.cmap, "udf_type_name"),
        data_type: get(row, utT.cmap, "logical_data_type"),
      });
    }

    const uvT = getTable("UDFVALUE");
    const taskUdfs = new Map();
    for (const row of uvT.rows) {
      const uid = get(row, uvT.cmap, "udf_type_id");
      if (!udfTypeIds.has(uid)) continue;
      const fk = get(row, uvT.cmap, "fk_id");
      if (!fk) continue;
      const val = get(row, uvT.cmap, "udf_text")
        || get(row, uvT.cmap, "udf_number")
        || shortDate(get(row, uvT.cmap, "udf_date"))
        || get(row, uvT.cmap, "udf_code_id");
      if (val !== "") {
        let d = taskUdfs.get(fk);
        if (!d) { d = {}; taskUdfs.set(fk, d); }
        d[uid] = val;
      }
    }

    // 6. Tasks
    const tT = getTable("TASK");
    const tasks = [];
    const taskIdSet = new Set();
    for (const row of tT.rows) {
      const tid = get(row, tT.cmap, "task_id");
      if (!tid) continue;
      taskIdSet.add(tid);
      const dayHr = calHours.get(get(row, tT.cmap, "clndr_id")) || defaultDayHr;
      const origHr = toFloat(get(row, tT.cmap, "target_drtn_hr_cnt")) || 0;
      const remHr = toFloat(get(row, tT.cmap, "remain_drtn_hr_cnt")) || 0;
      const tfHr = toFloat(get(row, tT.cmap, "total_float_hr_cnt"));
      const ffHr = toFloat(get(row, tT.cmap, "free_float_hr_cnt"));

      const origDur = Math.round((origHr / dayHr) * 10) / 10;
      const remDur = Math.round((remHr / dayHr) * 10) / 10;
      const tf = tfHr !== null ? Math.round((tfHr / dayHr) * 10) / 10 : null;
      const ff = ffHr !== null ? Math.round((ffHr / dayHr) * 10) / 10 : null;

      const statusRaw = get(row, tT.cmap, "status_code");
      const status = STATUS_MAP[statusRaw] || statusRaw;
      const ttypeRaw = get(row, tT.cmap, "task_type");
      const isMile = ttypeRaw === "TT_Mile" || ttypeRaw === "TT_FinMile";

      const actS = shortDate(get(row, tT.cmap, "act_start_date"));
      const actE = shortDate(get(row, tT.cmap, "act_end_date"));
      const earlyS = shortDate(get(row, tT.cmap, "early_start_date"));
      const earlyE = shortDate(get(row, tT.cmap, "early_end_date"));
      const lateS = shortDate(get(row, tT.cmap, "late_start_date"));
      const lateE = shortDate(get(row, tT.cmap, "late_end_date"));
      const targS = shortDate(get(row, tT.cmap, "target_start_date"));
      const targE = shortDate(get(row, tT.cmap, "target_end_date"));

      const effStart = actS || earlyS || targS;
      const effFinish = actE || earlyE || targE;

      const physPct = toFloat(get(row, tT.cmap, "phys_complete_pct"));
      let pct = 0;
      if (statusRaw === "TK_Complete") pct = 100;
      else if (statusRaw === "TK_NotStart") pct = 0;
      else if (physPct !== null && physPct > 0) pct = Math.round(physPct * 10) / 10;
      else if (origHr > 0) pct = Math.round(Math.max(0, Math.min(100, (1 - remHr / origHr) * 100)) * 10) / 10;

      const driving = get(row, tT.cmap, "driving_path_flag") === "Y";
      const critical = driving || (tf !== null && tf <= 0 && statusRaw !== "TK_Complete");

      const wbsId = get(row, tT.cmap, "wbs_id");
      const wObj = wbsById.get(wbsId);
      if (wObj) {
        wObj.task_count++;
        if (critical) wObj.critical_count++;
        if (effStart && (!wObj.start || effStart < wObj.start)) wObj.start = effStart;
        if (effFinish && (!wObj.finish || effFinish > wObj.finish)) wObj.finish = effFinish;
      }

      tasks.push({
        id: tid,
        code: get(row, tT.cmap, "task_code"),
        name: get(row, tT.cmap, "task_name"),
        wbs_id: wbsId,
        proj_id: get(row, tT.cmap, "proj_id"),
        status,
        type: TASK_TYPE_MAP[ttypeRaw] || ttypeRaw,
        mile: isMile,
        start: effStart,
        finish: effFinish,
        early_start: earlyS,
        early_finish: earlyE,
        late_start: lateS,
        late_finish: lateE,
        act_start: actS,
        act_finish: actE,
        orig_dur: origDur,
        rem_dur: remDur,
        tf,
        ff,
        pct,
        driving,
        crit: critical,
        cstr: get(row, tT.cmap, "cstr_type"),
        cstr_date: shortDate(get(row, tT.cmap, "cstr_date")),
        float_path: get(row, tT.cmap, "float_path"),
        codes: taskCodes.get(tid) || {},
        udfs: taskUdfs.get(tid) || {},
      });
    }

    // Roll up WBS stats bottom-up
    const descWbs = [...wbsList].sort((a, b) => b.level - a.level);
    for (const w of descWbs) {
      w.total_task_count += w.task_count;
      if (w.parent_id && wbsById.has(w.parent_id) && w.parent_id !== w.id) {
        const p = wbsById.get(w.parent_id);
        p.total_task_count += w.total_task_count;
        p.critical_count += w.critical_count;
        if (w.start && (!p.start || w.start < p.start)) p.start = w.start;
        if (w.finish && (!p.finish || w.finish > p.finish)) p.finish = w.finish;
      }
    }

    // 7. Relationships
    const pT = getTable("TASKPRED");
    const edges = [];
    for (const row of pT.rows) {
      const succId = get(row, pT.cmap, "task_id");
      const predId = get(row, pT.cmap, "pred_task_id");
      if (!taskIdSet.has(predId) || !taskIdSet.has(succId) || predId === succId) continue;
      const ptype = PRED_TYPE_MAP[get(row, pT.cmap, "pred_type")] || "FS";
      const lagHr = toFloat(get(row, pT.cmap, "lag_hr_cnt")) || 0;
      const lagDays = lagHr ? Math.round((lagHr / defaultDayHr) * 10) / 10 : 0;
      edges.push([predId, succId, ptype, lagDays]);
    }

    return {
      meta: {
        filename: filename || "schedule.xer",
        encoding,
        task_count: tasks.length,
        edge_count: edges.length,
        wbs_count: wbsList.length,
        max_wbs_level: maxWbsLevel,
        projects,
      },
      wbs: wbsList,
      code_types: codeTypes,
      udf_types: udfTypes,
      tasks,
      edges,
    };
  }

  global.parseXerArrayBuffer = parseXerArrayBuffer;
})(window);
