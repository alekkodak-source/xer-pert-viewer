/**
 * High-performance HTML5 Canvas 2D PERT Diagram Engine.
 * Designed for 10,000+ activities with viewport culling, LOD,
 * sticky collapsible swimlane headers, transitive edge reduction, and click-to-trace.
 */
(function (global) {
  "use strict";

  const PALETTE = [
    "#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899",
    "#06b6d4", "#f97316", "#84cc16", "#6366f1", "#14b8a6",
    "#e11d48", "#0ea5e9", "#a855f7", "#22c55e", "#eab308",
  ];

  function hashColor(str) {
    if (!str) return "#64748b";
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  function truncateText(ctx, text, maxW) {
    if (!text || maxW <= 4) return "";
    if (ctx.measureText(text).width <= maxW) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + "…" : "";
  }

  class PertCanvasEngine {
    constructor(canvas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.cb = callbacks || {};

      // Camera
      this.tx = 250;
      this.ty = 20;
      this.scale = 0.85;
      this.minScale = 0.05;
      this.maxScale = 2.5;

      // Graph state
      this.lanes = [];
      this.nodes = [];
      this.nodeById = new Map();
      this.edges = [];
      this.activeEdges = [];
      this.predsMap = new Map();
      this.succsMap = new Map();
      this.collapsedLanes = new Set();

      // View options
      this.edgeMode = "auto";
      this.traceDepth = 2;
      this.reduceTransitive = false;
      this.colorBy = "critical";
      this.selectedFields = [];
      this.fieldAccessor = null;
      this.colorAccessor = null;
      this.laneAccessor = null;

      // Interaction state
      this.selectedTaskId = null;
      this.hoveredTaskId = null;
      this.hoveredLaneKey = null;
      this.tracedNodes = new Set();
      this.tracedPredEdges = new Set();
      this.tracedSuccEdges = new Set();

      this.cardW = 248;
      this.cardH = 88;
      this.gapX = 64;
      this.gapY = 16;
      this.stickyHeaderW = parseInt(localStorage.getItem("pert_sticky_w") || "276", 10) || 276;
      this.lanePad = 14;
      this.worldW = 1000;
      this.worldH = 600;
      this.lastLayoutMs = 0;

      this.theme = "dark";
      this._rafId = 0;
      this._dirty = true;
    }

    setTheme(theme) {
      this.theme = theme;
      this.requestRender();
    }

    getColors() {
      if (this.theme === "light") {
        return {
          bg: "#ffffff",
          laneBg: "#ffffff",
          laneBgAlt: "#f8fafc",
          laneBorder: "#dbe2ec",
          laneHeaderBg: "#f8fafc",
          laneHeaderHover: "#e8f0fe",
          laneCollapsedBg: "#f1f5f9",
          cardBg: "#ffffff",
          cardBorder: "#cbd5e1",
          cardText: "#0f172a",
          cardMuted: "#475569",
          edge: "rgba(100,116,139,0.55)",
          edgeCrit: "rgba(220,38,38,0.88)",
          edgePred: "#d97706",
          edgeSucc: "#059669",
          selectedRing: "#2563eb",
          hoverRing: "#3b82f6",
          pillBg: "#ffffff",
        };
      }
      return {
        bg: "#0b0e14",
        laneBg: "#111620",
        laneBgAlt: "#0e131b",
        laneBorder: "#232c3d",
        laneHeaderBg: "#161d2b",
        laneHeaderHover: "#1f293d",
        laneCollapsedBg: "#151e2e",
        cardBg: "#1a2230",
        cardBorder: "#2d394f",
        cardText: "#e6ecf5",
        cardMuted: "#8b9bb4",
        edge: "rgba(148,163,184,0.32)",
        edgeCrit: "rgba(239,68,68,0.85)",
        edgePred: "#f59e0b",
        edgeSucc: "#10b981",
        selectedRing: "#3b82f6",
        hoverRing: "#93c5fd",
        pillBg: "#121822",
      };
    }

    setGraphData(tasks, edges, options) {
      const t0 = performance.now();
      this.edgeMode = options.edgeMode || "trace";
      this.traceDepth = options.traceDepth ?? 2;
      this.reduceTransitive = !!options.reduceTransitive;
      this.colorBy = options.colorBy || "critical";
      this.selectedFields = options.selectedFields || [];
      this.fieldAccessor = options.fieldAccessor;
      this.colorAccessor = options.colorAccessor;
      this.laneAccessor = options.laneAccessor;

      const extraRows = Math.max(0, this.selectedFields.length);
      this.cardH = 38 + extraRows * 16 + (extraRows > 0 ? 8 : 2);

      // Build adjacency maps for visible tasks
      const taskMap = new Map();
      for (let i = 0; i < tasks.length; i++) taskMap.set(tasks[i].id, tasks[i]);

      const predsMap = new Map();
      const succsMap = new Map();
      const inDeg = new Map();
      for (let i = 0; i < tasks.length; i++) {
        const id = tasks[i].id;
        predsMap.set(id, []);
        succsMap.set(id, []);
        inDeg.set(id, 0);
      }

      const validEdges = [];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const u = e[0], v = e[1];
        if (!taskMap.has(u) || !taskMap.has(v)) continue;
        const edgeObj = { idx: validEdges.length, u, v, type: e[2], lag: e[3] };
        validEdges.push(edgeObj);
        succsMap.get(u).push(edgeObj);
        predsMap.get(v).push(edgeObj);
        inDeg.set(v, inDeg.get(v) + 1);
      }

      // Topological longest-path layering O(V + E)
      const layer = new Map();
      const queue = [];
      for (let i = 0; i < tasks.length; i++) {
        const id = tasks[i].id;
        layer.set(id, 0);
        if (inDeg.get(id) === 0) queue.push(id);
      }

      let head = 0;
      let maxLayer = 0;
      while (head < queue.length) {
        const u = queue[head++];
        const lu = layer.get(u);
        if (lu > maxLayer) maxLayer = lu;
        const outs = succsMap.get(u);
        for (let i = 0; i < outs.length; i++) {
          const v = outs[i].v;
          if (lu + 1 > layer.get(v)) layer.set(v, lu + 1);
          const nd = inDeg.get(v) - 1;
          inDeg.set(v, nd);
          if (nd === 0) queue.push(v);
        }
      }
      if (queue.length < tasks.length) {
        const fallbackLayer = maxLayer + 1;
        for (let i = 0; i < tasks.length; i++) {
          const id = tasks[i].id;
          if (inDeg.get(id) > 0) layer.set(id, fallbackLayer);
        }
      }

      this.predsMap = predsMap;
      this.succsMap = succsMap;
      this.edges = validEdges;

      if (this.reduceTransitive && validEdges.length > 0) {
        this.activeEdges = this._computeTransitiveReduction(validEdges, succsMap, layer);
      } else {
        this.activeEdges = validEdges;
      }

      // Group tasks into swimlanes (hierarchical WBS tree OR flat Activity Code / none)
      const wbsHier = options.wbsHierarchy || null;
      const lanes = wbsHier
        ? this._buildHierarchicalWbsLanes(tasks, wbsHier)
        : this._buildFlatLanes(tasks);

      const hasLanes = lanes.length > 1 || (lanes.length === 1 && lanes[0].key !== "__all");
      const startX = 24;

      const allNodes = [];
      const nodeById = new Map();
      let curY = 16;
      let maxWorldX = startX + this.cardW + 80;

      for (let li = 0; li < lanes.length; li++) {
        const lane = lanes[li];
        lane.y0 = curY;
        const isCollapsed = hasLanes && this.collapsedLanes.has(lane.key);
        lane.collapsed = isCollapsed;

        // Parent WBS summary header band (no direct cards drawn, or collapsed parent subtree)
        if (lane.isHeaderOnly) {
          const hdrH = isCollapsed ? 46 : 34;
          lane.y1 = curY + hdrH;
          if (isCollapsed && lane.subtreeTasks && lane.subtreeTasks.length > 0) {
            for (let i = 0; i < lane.subtreeTasks.length; i++) {
              const t = lane.subtreeTasks[i];
              const node = {
                task: t,
                x: startX,
                y: curY + 7,
                w: 380,
                h: 32,
                layer: layer.get(t.id) || 0,
                laneKey: lane.key,
                hiddenInCollapsed: true,
                color: this.colorAccessor ? this.colorAccessor(t) : hashColor(t.wbs_id),
              };
              nodeById.set(t.id, node);
              lane.nodes.push(node);
            }
          }
          curY = lane.y1 + 4;
          continue;
        }

        if (isCollapsed) {
          const collapsedH = 50;
          lane.y1 = curY + collapsedH;
          for (let i = 0; i < lane.tasks.length; i++) {
            const t = lane.tasks[i];
            const node = {
              task: t,
              x: startX,
              y: curY + 8,
              w: 380,
              h: 34,
              layer: layer.get(t.id) || 0,
              laneKey: lane.key,
              hiddenInCollapsed: true,
              color: this.colorAccessor ? this.colorAccessor(t) : hashColor(t.wbs_id),
            };
            nodeById.set(t.id, node);
            lane.nodes.push(node);
          }
          curY = lane.y1 + 6;
          continue;
        }

        // Bucket tasks by topological layer inside lane
        const buckets = new Map();
        let maxStack = 1;
        for (let i = 0; i < lane.tasks.length; i++) {
          const t = lane.tasks[i];
          const lv = layer.get(t.id) || 0;
          let arr = buckets.get(lv);
          if (!arr) {
            arr = [];
            buckets.set(lv, arr);
          }
          arr.push(t);
        }

        for (const [lv, arr] of buckets.entries()) {
          arr.sort((a, b) => {
            if (a.start !== b.start) return (a.start || "9999").localeCompare(b.start || "9999");
            return (a.code || "").localeCompare(b.code || "");
          });
          if (arr.length > maxStack) maxStack = arr.length;
          const x = startX + lv * (this.cardW + this.gapX);
          if (x + this.cardW + 80 > maxWorldX) maxWorldX = x + this.cardW + 80;

          for (let row = 0; row < arr.length; row++) {
            const t = arr[row];
            const y = curY + this.lanePad + row * (this.cardH + this.gapY);
            const node = {
              task: t,
              x,
              y,
              w: this.cardW,
              h: this.cardH,
              layer: lv,
              laneKey: lane.key,
              hiddenInCollapsed: false,
              color: this.colorAccessor ? this.colorAccessor(t) : hashColor(t.wbs_id),
            };
            allNodes.push(node);
            lane.nodes.push(node);
            nodeById.set(t.id, node);
          }
        }

        const laneH = Math.max(
          this.cardH + this.lanePad * 2,
          this.lanePad * 2 + maxStack * this.cardH + (maxStack - 1) * this.gapY
        );
        lane.y1 = curY + laneH;
        curY = lane.y1 + (hasLanes ? 8 : 16);
      }

      this.lanes = lanes;
      this.hasMultipleLanes = hasLanes;
      this.nodes = allNodes;
      this.nodeById = nodeById;
      this.worldW = maxWorldX;
      this.worldH = Math.max(curY + 40, 300);

      if (this.selectedTaskId && !nodeById.has(this.selectedTaskId)) {
        this.selectedTaskId = null;
      }
      this._recomputeTrace();

      this.lastLayoutMs = Math.round(performance.now() - t0);
      this.requestRender();
      return {
        nodeCount: allNodes.length,
        edgeCount: this.activeEdges.length,
        laneCount: lanes.length,
        layoutMs: this.lastLayoutMs,
      };
    }

    _buildFlatLanes(tasks) {
      const laneMap = new Map();
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        const info = this.laneAccessor ? this.laneAccessor(t) : { key: "__all", label: I18N.t("allTasksLane"), sublabel: "", order: 0 };
        let lane = laneMap.get(info.key);
        if (!lane) {
          lane = {
            key: info.key,
            label: info.label,
            sublabel: info.sublabel || "",
            color: info.color || hashColor(info.key),
            order: info.order ?? 0,
            depth: 0,
            levelTag: "",
            isHeaderOnly: false,
            tasks: [],
            subtreeTasks: [],
            nodes: [],
            critCount: 0,
            minStart: "",
            maxFinish: "",
            y0: 0,
            y1: 0,
          };
          laneMap.set(info.key, lane);
        }
        lane.tasks.push(t);
        if (t.crit) lane.critCount++;
        if (t.start && (!lane.minStart || t.start < lane.minStart)) lane.minStart = t.start;
        if (t.finish && (!lane.maxFinish || t.finish > lane.maxFinish)) lane.maxFinish = t.finish;
      }
      const lanes = Array.from(laneMap.values());
      lanes.sort((a, b) => (a.order - b.order) || a.label.localeCompare(b.label, "ru"));
      return lanes;
    }

    _buildHierarchicalWbsLanes(tasks, wbsHier) {
      const { maxLevel, wbsById, wbsChildren } = wbsHier;
      const LEVEL_COLORS = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#6366f1"];

      // Assign each task to its WBS node clamped at maxLevel, and mark all ancestor WBS nodes as active
      const directTasksByWbs = new Map();
      const subtreeTasksByWbs = new Map();
      const activeWbsIds = new Set();
      const orphanTasks = [];

      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        const w = wbsById.get(t.wbs_id);
        if (!w) {
          orphanTasks.push(t);
          continue;
        }
        const pids = w.path_ids || [w.id];
        const targetIdx = Math.min(maxLevel, pids.length - 1);
        const leafWbsId = pids[targetIdx];

        let dArr = directTasksByWbs.get(leafWbsId);
        if (!dArr) {
          dArr = [];
          directTasksByWbs.set(leafWbsId, dArr);
        }
        dArr.push(t);

        for (let k = 0; k <= targetIdx; k++) {
          const aid = pids[k];
          activeWbsIds.add(aid);
          let sArr = subtreeTasksByWbs.get(aid);
          if (!sArr) {
            sArr = [];
            subtreeTasksByWbs.set(aid, sArr);
          }
          sArr.push(t);
        }
      }

      // Find active roots
      const roots = [];
      for (const wid of activeWbsIds) {
        const w = wbsById.get(wid);
        if (!w) continue;
        if (!w.parent_id || !activeWbsIds.has(w.parent_id) || w.parent_id === wid) {
          roots.push(w);
        }
      }
      roots.sort((a, b) => (a.seq - b.seq) || (a.name || "").localeCompare(b.name || "", "ru"));

      const lanes = [];
      const self = this;

      function computeStats(arr) {
        let crit = 0, minS = "", maxF = "";
        for (let i = 0; i < arr.length; i++) {
          const t = arr[i];
          if (t.crit) crit++;
          if (t.start && (!minS || t.start < minS)) minS = t.start;
          if (t.finish && (!maxF || t.finish > maxF)) maxF = t.finish;
        }
        return { crit, minS, maxF };
      }

      function walk(w, depth) {
        const allKids = (wbsChildren.get(w.id) || []).filter((k) => activeWbsIds.has(k.id) && k.level <= maxLevel);
        allKids.sort((a, b) => (a.seq - b.seq) || (a.name || "").localeCompare(b.name || "", "ru"));

        const directTasks = directTasksByWbs.get(w.id) || [];
        const subTasks = subtreeTasksByWbs.get(w.id) || [];
        const stats = computeStats(subTasks);
        const color = LEVEL_COLORS[w.level % LEVEL_COLORS.length];
        const hasActiveKids = allKids.length > 0;
        const isCollapsed = self.collapsedLanes.has(w.id);

        if (hasActiveKids) {
          // Emit parent WBS header band
          lanes.push({
            key: w.id,
            label: w.name || w.code,
            sublabel: "",
            color,
            order: w.seq || 0,
            depth,
            wbsLevel: w.level,
            levelTag: `L${w.level}`,
            isHeaderOnly: true,
            tasks: subTasks,
            subtreeTasks: subTasks,
            nodes: [],
            critCount: stats.crit,
            minStart: stats.minS,
            maxFinish: stats.maxF,
            y0: 0,
            y1: 0,
          });

          // If parent WBS is collapsed, skip all children & direct tasks (they anchor to this header)
          if (isCollapsed) return;

          // If this parent ALSO has direct tasks (not inside children), show them right under it
          if (directTasks.length > 0) {
            const dStats = computeStats(directTasks);
            lanes.push({
              key: w.id + "__direct",
              label: `${w.name || w.code}${I18N.t("directLaneSuffix")}`,
              sublabel: "",
              color,
              order: 0,
              depth: depth + 1,
              wbsLevel: w.level,
              levelTag: `L${w.level}`,
              isHeaderOnly: false,
              tasks: directTasks,
              subtreeTasks: directTasks,
              nodes: [],
              critCount: dStats.crit,
              minStart: dStats.minS,
              maxFinish: dStats.maxF,
              y0: 0,
              y1: 0,
            });
          }

          for (let i = 0; i < allKids.length; i++) {
            walk(allKids[i], depth + 1);
          }
        } else if (directTasks.length > 0) {
          // Leaf WBS lane containing actual PERT cards
          lanes.push({
            key: w.id,
            label: w.name || w.code,
            sublabel: "",
            color,
            order: w.seq || 0,
            depth,
            wbsLevel: w.level,
            levelTag: `L${w.level}`,
            isHeaderOnly: false,
            tasks: directTasks,
            subtreeTasks: directTasks,
            nodes: [],
            critCount: stats.crit,
            minStart: stats.minS,
            maxFinish: stats.maxF,
            y0: 0,
            y1: 0,
          });
        }
      }

      for (let i = 0; i < roots.length; i++) {
        walk(roots[i], 0);
      }

      if (orphanTasks.length > 0) {
        const oStats = computeStats(orphanTasks);
        lanes.push({
          key: "__no_wbs",
          label: I18N.t("noWbsLane"),
          sublabel: "",
          color: "#64748b",
          order: 999999,
          depth: 0,
          wbsLevel: 0,
          levelTag: "",
          isHeaderOnly: false,
          tasks: orphanTasks,
          subtreeTasks: orphanTasks,
          nodes: [],
          critCount: oStats.crit,
          minStart: oStats.minS,
          maxFinish: oStats.maxF,
          y0: 0,
          y1: 0,
        });
      }

      return lanes;
    }

    _computeTransitiveReduction(edges, succsMap, layer) {
      const kept = [];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const outs = succsMap.get(e.u);
        if (!outs || outs.length <= 1 || outs.length > 45) {
          kept.push(e);
          continue;
        }
        const targetLayer = layer.get(e.v);
        if (targetLayer - layer.get(e.u) <= 1) {
          kept.push(e);
          continue;
        }
        let redundant = false;
        const visited = new Set([e.u]);
        let frontier = [];
        for (let j = 0; j < outs.length; j++) {
          const nxt = outs[j].v;
          if (nxt !== e.v && layer.get(nxt) < targetLayer) {
            frontier.push(nxt);
            visited.add(nxt);
          }
        }
        for (let depth = 0; depth < 3 && frontier.length > 0 && !redundant; depth++) {
          const nextFrontier = [];
          for (let j = 0; j < frontier.length; j++) {
            const cur = frontier[j];
            const curOuts = succsMap.get(cur);
            if (!curOuts) continue;
            for (let k = 0; k < curOuts.length; k++) {
              const w = curOuts[k].v;
              if (w === e.v) {
                redundant = true;
                break;
              }
              if (!visited.has(w) && layer.get(w) < targetLayer) {
                visited.add(w);
                nextFrontier.push(w);
              }
            }
            if (redundant) break;
          }
          frontier = nextFrontier;
        }
        if (!redundant) kept.push(e);
      }
      return kept;
    }

    setEdgeMode(mode, traceDepth) {
      this.edgeMode = mode;
      if (traceDepth !== undefined) this.traceDepth = traceDepth;
      this._recomputeTrace();
      this.requestRender();
    }

    selectTask(taskId) {
      this.selectedTaskId = taskId || null;
      this._recomputeTrace();
      this.requestRender();
    }

    _recomputeTrace() {
      this.tracedNodes.clear();
      this.tracedPredEdges.clear();
      this.tracedSuccEdges.clear();
      if (!this.selectedTaskId || !this.nodeById.has(this.selectedTaskId)) return;

      const maxD = this.traceDepth;
      this.tracedNodes.add(this.selectedTaskId);

      let frontier = [this.selectedTaskId];
      const visUp = new Set([this.selectedTaskId]);
      for (let d = 0; d < maxD && frontier.length > 0; d++) {
        const next = [];
        for (let i = 0; i < frontier.length; i++) {
          const id = frontier[i];
          const ins = this.predsMap.get(id);
          if (!ins) continue;
          for (let j = 0; j < ins.length; j++) {
            const e = ins[j];
            this.tracedPredEdges.add(e.idx);
            this.tracedNodes.add(e.u);
            if (!visUp.has(e.u)) {
              visUp.add(e.u);
              next.push(e.u);
            }
          }
        }
        frontier = next;
      }

      frontier = [this.selectedTaskId];
      const visDn = new Set([this.selectedTaskId]);
      for (let d = 0; d < maxD && frontier.length > 0; d++) {
        const next = [];
        for (let i = 0; i < frontier.length; i++) {
          const id = frontier[i];
          const outs = this.succsMap.get(id);
          if (!outs) continue;
          for (let j = 0; j < outs.length; j++) {
            const e = outs[j];
            this.tracedSuccEdges.add(e.idx);
            this.tracedNodes.add(e.v);
            if (!visDn.has(e.v)) {
              visDn.add(e.v);
              next.push(e.v);
            }
          }
        }
        frontier = next;
      }
    }

    fitToScreen(readableMin) {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const leftPad = this.hasMultipleLanes ? this.stickyHeaderW + 12 : 16;
      const availW = Math.max(200, rect.width - leftPad - 20);
      const availH = Math.max(200, rect.height - 32);
      const sx = availW / Math.max(this.worldW, 300);
      const sy = availH / Math.max(this.worldH, 200);
      let s = Math.min(1.0, Math.min(sx, sy));
      if (readableMin) {
        // Keep initial view readable instead of shrinking to 5% on tall graphs
        s = Math.max(0.55, Math.min(1.0, sx));
      }
      this.scale = Math.max(this.minScale, Math.min(this.maxScale, s));
      this.tx = leftPad;
      this.ty = 12;
      this.requestRender();
      if (this.cb.onZoomChange) this.cb.onZoomChange(this.scale);
    }

    centerOnTask(taskId) {
      const node = this.nodeById.get(taskId);
      if (!node) return;
      if (node.hiddenInCollapsed) {
        this.collapsedLanes.delete(node.laneKey);
        if (this.cb.onRelayoutNeeded) this.cb.onRelayoutNeeded();
      }
      const n = this.nodeById.get(taskId);
      if (!n) return;
      const rect = this.canvas.getBoundingClientRect();
      const leftPad = this.hasMultipleLanes ? this.stickyHeaderW : 0;
      if (this.scale < 0.75) this.scale = 0.85;
      this.tx = leftPad + (rect.width - leftPad) / 2 - (n.x + n.w / 2) * this.scale;
      this.ty = rect.height / 2 - (n.y + n.h / 2) * this.scale;
      this.selectTask(taskId);
      if (this.cb.onZoomChange) this.cb.onZoomChange(this.scale);
    }

    zoomBy(factor, cx, cy) {
      const rect = this.canvas.getBoundingClientRect();
      const px = cx !== undefined ? cx : rect.width / 2;
      const py = cy !== undefined ? cy : rect.height / 2;
      const oldScale = this.scale;
      const newScale = Math.max(this.minScale, Math.min(this.maxScale, oldScale * factor));
      if (newScale === oldScale) return;
      const wx = (px - this.tx) / oldScale;
      const wy = (py - this.ty) / oldScale;
      this.scale = newScale;
      this.tx = px - wx * newScale;
      this.ty = py - wy * newScale;
      this.requestRender();
      if (this.cb.onZoomChange) this.cb.onZoomChange(this.scale);
    }

    setStickyHeaderWidth(w) {
      const clamped = Math.max(150, Math.min(620, Math.round(w)));
      const delta = clamped - this.stickyHeaderW;
      this.stickyHeaderW = clamped;
      this.tx += delta;
      localStorage.setItem("pert_sticky_w", String(clamped));
      this.requestRender();
    }

    isOnStickyBorder(sx) {
      return this.hasMultipleLanes && Math.abs(sx - this.stickyHeaderW) <= 6;
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.tx) / this.scale,
        y: (sy - this.ty) / this.scale,
      };
    }

    hitTest(sx, sy) {
      const { x, y } = this.screenToWorld(sx, sy);

      // 1. Check sticky screen-space lane header sidebar FIRST (always clickable!)
      if (this.hasMultipleLanes && sx >= 0 && sx <= this.stickyHeaderW) {
        for (let i = 0; i < this.lanes.length; i++) {
          const lane = this.lanes[i];
          const sy0 = lane.y0 * this.scale + this.ty;
          const sy1 = lane.y1 * this.scale + this.ty;
          // Ensure even thin zoomed-out lanes have a minimum clickable band if hovered
          const hitY1 = Math.max(sy1, sy0 + 22);
          if (sy >= sy0 && sy <= hitY1) {
            return { type: "lane", lane };
          }
        }
        return { type: "gutter" };
      }

      // 2. Check nodes or collapsed/header lane bars in world space
      for (let i = 0; i < this.lanes.length; i++) {
        const lane = this.lanes[i];
        if (y < lane.y0 || y > lane.y1) continue;
        if (lane.collapsed || lane.isHeaderOnly) return { type: "lane", lane };
        const lnodes = lane.nodes;
        for (let j = lnodes.length - 1; j >= 0; j--) {
          const n = lnodes[j];
          if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) {
            return { type: "node", node: n };
          }
        }
        break;
      }
      return null;
    }

    requestRender() {
      this._dirty = true;
      if (!this._rafId) {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = 0;
          if (this._dirty) {
            this._dirty = false;
            this.render();
          }
        });
      }
    }

    render() {
      const dpr = window.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cw = Math.round(rect.width * dpr);
      const ch = Math.round(rect.height * dpr);
      if (this.canvas.width !== cw || this.canvas.height !== ch) {
        this.canvas.width = cw;
        this.canvas.height = ch;
      }

      const ctx = this.ctx;
      const C = this.getColors();

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, rect.width, rect.height);

      const leftEdge = this.hasMultipleLanes ? this.stickyHeaderW : 0;
      const vx0 = (leftEdge - this.tx) / this.scale;
      const vy0 = -this.ty / this.scale;
      const vx1 = (rect.width - this.tx) / this.scale;
      const vy1 = (rect.height - this.ty) / this.scale;

      // Clip world area to right of sticky header
      ctx.save();
      if (this.hasMultipleLanes) {
        ctx.beginPath();
        ctx.rect(leftEdge, 0, rect.width - leftEdge, rect.height);
        ctx.clip();
      }

      ctx.translate(this.tx, this.ty);
      ctx.scale(this.scale, this.scale);

      // 1. Draw visible swimlane bands
      if (this.hasMultipleLanes) {
        const bandLeft = Math.min(0, vx0);
        const bandW = Math.max(this.worldW, vx1) - bandLeft;
        for (let i = 0; i < this.lanes.length; i++) {
          const lane = this.lanes[i];
          if (lane.y1 < vy0 || lane.y0 > vy1) continue;
          ctx.fillStyle = lane.isHeaderOnly
            ? C.laneHeaderBg
            : lane.collapsed
              ? C.laneCollapsedBg
              : (i % 2 === 0 ? C.laneBg : C.laneBgAlt);
          ctx.fillRect(bandLeft, lane.y0, bandW, lane.y1 - lane.y0);
          ctx.strokeStyle = C.laneBorder;
          ctx.lineWidth = 1 / this.scale;
          ctx.beginPath();
          ctx.moveTo(bandLeft, lane.y0);
          ctx.lineTo(bandLeft + bandW, lane.y0);
          ctx.moveTo(bandLeft, lane.y1);
          ctx.lineTo(bandLeft + bandW, lane.y1);
          ctx.stroke();
        }
      }

      // 2. Draw edges
      const isTracing = (this.edgeMode === "trace" || this.edgeMode === "auto") && this.selectedTaskId && this.tracedNodes.size > 0;
      this._drawEdges(ctx, C, vx0, vy0, vx1, vy1, isTracing);

      // 3. Draw visible nodes & summary bars
      const lod = this.scale < 0.30 ? 0 : this.scale < 0.58 ? 1 : 2;
      for (let i = 0; i < this.lanes.length; i++) {
        const lane = this.lanes[i];
        if (lane.y1 < vy0 || lane.y0 > vy1) continue;
        if (lane.isHeaderOnly) {
          this._drawParentHeaderBanner(ctx, C, lane);
          continue;
        }
        if (lane.collapsed) {
          this._drawCollapsedLaneBar(ctx, C, lane);
          continue;
        }
        const lnodes = lane.nodes;
        for (let j = 0; j < lnodes.length; j++) {
          const n = lnodes[j];
          if (n.x + n.w < vx0 || n.x > vx1 || n.y + n.h < vy0 || n.y > vy1) continue;
          const dimmed = isTracing && !this.tracedNodes.has(n.task.id);
          this._drawNode(ctx, C, n, lod, dimmed);
        }
      }

      ctx.restore(); // end world transform & clip

      // 4. Draw STICKY SCREEN-SPACE LANE HEADERS on top-left (always crisp & clickable!)
      if (this.hasMultipleLanes) {
        this._drawStickyLaneHeaders(ctx, C, rect.height);
      }

      ctx.restore();
    }

    _drawStickyLaneHeaders(ctx, C, viewH) {
      const w = this.stickyHeaderW;
      // Background column
      ctx.fillStyle = C.laneHeaderBg;
      ctx.fillRect(0, 0, w, viewH);

      // Right border (subtle resize grip indicator)
      ctx.strokeStyle = C.laneBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w - 0.5, 0);
      ctx.lineTo(w - 0.5, viewH);
      ctx.stroke();

      for (let i = 0; i < this.lanes.length; i++) {
        const lane = this.lanes[i];
        const sy0 = lane.y0 * this.scale + this.ty;
        const sy1 = lane.y1 * this.scale + this.ty;
        if (sy1 < 0 || sy0 > viewH) continue;

        const visY0 = Math.max(0, sy0);
        const visY1 = Math.min(viewH, sy1);
        const sh = sy1 - sy0;
        const isHov = lane.key === this.hoveredLaneKey;

        // Cell background
        ctx.fillStyle = isHov ? C.laneHeaderHover : (lane.collapsed ? C.laneCollapsedBg : C.laneHeaderBg);
        ctx.fillRect(0, visY0, w - 1, Math.max(0, visY1 - visY0));

        // Left colored accent bar
        ctx.fillStyle = lane.color;
        ctx.fillRect(0, visY0, 4, Math.max(0, visY1 - visY0));

        // Horizontal separator
        ctx.strokeStyle = C.laneBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, sy0);
        ctx.lineTo(w, sy0);
        ctx.moveTo(0, sy1);
        ctx.lineTo(w, sy1);
        ctx.stroke();

        // Sticky text anchored near top of visible part of lane
        const textTop = Math.min(sy1 - 22, Math.max(sy0 + 5, 5));
        const indent = Math.min((lane.depth || 0) * 12, 60);
        if (sh >= 16) {
          // Collapse/expand icon box [−] / [+]
          const bx = 8 + indent;
          const by = textTop + 2;
          ctx.fillStyle = C.cardBg;
          ctx.fillRect(bx, by, 15, 15);
          ctx.strokeStyle = lane.collapsed ? C.selectedRing : C.cardBorder;
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, 15, 15);
          ctx.fillStyle = C.cardText;
          ctx.font = "700 11px -apple-system, Segoe UI, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(lane.collapsed ? "+" : "−", bx + 7.5, by + 8);
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";

          // Optional level badge (L1..L5)
          let txStart = bx + 20;
          if (lane.levelTag) {
            ctx.fillStyle = lane.color;
            ctx.font = "700 10px -apple-system, Segoe UI, sans-serif";
            ctx.fillText(lane.levelTag, txStart, textTop + 13);
            txStart += 18;
          }

          // Lane title
          ctx.fillStyle = C.cardText;
          ctx.font = (lane.isHeaderOnly ? "700" : "600") + " 11.5px -apple-system, Segoe UI, sans-serif";
          ctx.fillText(truncateText(ctx, lane.label, w - txStart - 8), txStart, textTop + 13);

          if (sh >= 34) {
            ctx.fillStyle = C.cardMuted;
            ctx.font = "10.5px -apple-system, Segoe UI, sans-serif";
            const meta = `${lane.tasks.length} ${I18N.t("tasksShort")}` +
              (lane.critCount ? ` • ${lane.critCount} ${I18N.t("critShortDot")}` : "") +
              (lane.collapsed ? I18N.t("collapsedTag") : "");
            ctx.fillText(truncateText(ctx, meta, w - txStart - 8), txStart, textTop + 28);
          }

          if (sh >= 50 && lane.sublabel) {
            ctx.fillStyle = C.cardMuted;
            ctx.font = "10px -apple-system, Segoe UI, sans-serif";
            ctx.fillText(truncateText(ctx, lane.sublabel, w - txStart - 8), txStart, textTop + 43);
          }
        }
      }
    }

    _drawEdges(ctx, C, vx0, vy0, vx1, vy1, isTracing) {
      if (this.edgeMode === "none") return;
      const edges = this.activeEdges;
      const showLabels = this.scale >= 0.72;
      const showAllLabels = this.nodes.length <= 60 && this.scale >= 0.65;
      const baseLineW = Math.max(1, 1.3 / Math.sqrt(this.scale));
      let drawn = 0;
      const maxEdges = this.edgeMode === "all" && this.scale < 0.35 ? 2500 : 12000;
      const autoShowAll = this.nodes.length <= 450;

      // Aggregate edges between collapsed lanes so we don't overdraw 100 identical lines
      const collapsedPairCounts = new Map();

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const nu = this.nodeById.get(e.u);
        const nv = this.nodeById.get(e.v);
        if (!nu || !nv) continue;
        if (nu.hiddenInCollapsed && nv.hiddenInCollapsed && nu.laneKey === nv.laneKey) continue;

        let isPredTrace = false;
        let isSuccTrace = false;
        if (this.edgeMode === "auto") {
          if (isTracing) {
            isPredTrace = this.tracedPredEdges.has(e.idx);
            isSuccTrace = this.tracedSuccEdges.has(e.idx);
            if (!isPredTrace && !isSuccTrace) continue;
          } else if (!autoShowAll) {
            // Large graph (> 450 visible tasks): show critical edges to avoid spaghetti
            if (!nu.task.crit || !nv.task.crit) continue;
          }
        } else if (this.edgeMode === "trace") {
          if (isTracing) {
            isPredTrace = this.tracedPredEdges.has(e.idx);
            isSuccTrace = this.tracedSuccEdges.has(e.idx);
            if (!isPredTrace && !isSuccTrace) continue;
          } else {
            if (!nu.task.crit || !nv.task.crit) continue;
          }
        } else if (this.edgeMode === "critical") {
          if (!nu.task.crit || !nv.task.crit) continue;
        } else if (this.edgeMode === "intergroup") {
          if (nu.laneKey === nv.laneKey) continue;
        }

        // Deduplicate collapsed-to-collapsed or collapsed-to-node bundles
        if (nu.hiddenInCollapsed || nv.hiddenInCollapsed) {
          const bk = `${nu.hiddenInCollapsed ? "L:" + nu.laneKey : nu.task.id}->${nv.hiddenInCollapsed ? "L:" + nv.laneKey : nv.task.id}`;
          const prev = collapsedPairCounts.get(bk) || 0;
          collapsedPairCounts.set(bk, prev + 1);
          if (prev > 0 && !isPredTrace && !isSuccTrace) continue;
        }

        const x1 = nu.x + nu.w;
        const y1 = nu.y + nu.h / 2;
        const x2 = nv.x;
        const y2 = nv.y + nv.h / 2;

        const minX = Math.min(x1, x2) - 40;
        const maxX = Math.max(x1, x2) + 40;
        const minY = Math.min(y1, y2) - 40;
        const maxY = Math.max(y1, y2) + 40;
        if (maxX < vx0 || minX > vx1 || maxY < vy0 || minY > vy1) continue;

        if (++drawn > maxEdges && !isPredTrace && !isSuccTrace) continue;

        const isCrit = nu.task.crit && nv.task.crit;
        if (isPredTrace) {
          ctx.strokeStyle = C.edgePred;
          ctx.lineWidth = Math.max(2, 2.2 / Math.sqrt(this.scale));
        } else if (isSuccTrace) {
          ctx.strokeStyle = C.edgeSucc;
          ctx.lineWidth = Math.max(2, 2.2 / Math.sqrt(this.scale));
        } else if (isCrit) {
          ctx.strokeStyle = C.edgeCrit;
          ctx.lineWidth = baseLineW * 1.25;
        } else {
          ctx.strokeStyle = C.edge;
          ctx.lineWidth = baseLineW;
        }

        const dx = Math.max(28, Math.abs(x2 - x1) * 0.42);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2);
        ctx.stroke();

        if (this.scale >= 0.30 || isPredTrace || isSuccTrace) {
          const as = isPredTrace || isSuccTrace ? 7 : 5;
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - as, y2 - as * 0.55);
          ctx.lineTo(x2 - as, y2 + as * 0.55);
          ctx.closePath();
          ctx.fill();
        }

        if (((isPredTrace || isSuccTrace) && showLabels) || (showAllLabels && (e.lag || e.type !== "FS" || this.nodes.length <= 30))) {
          const lbl = e.lag ? `${e.type}${e.lag > 0 ? "+" : ""}${e.lag}${I18N.t("dayLetter")}` : e.type;
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          ctx.font = "600 10px -apple-system, Segoe UI, sans-serif";
          const tw = ctx.measureText(lbl).width + 8;
          ctx.fillStyle = C.pillBg;
          ctx.fillRect(mx - tw / 2, my - 8, tw, 16);
          ctx.strokeStyle = isPredTrace ? C.edgePred : isSuccTrace ? C.edgeSucc : C.cardBorder;
          ctx.lineWidth = 1;
          ctx.strokeRect(mx - tw / 2, my - 8, tw, 16);
          ctx.fillStyle = C.cardText;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(lbl, mx, my);
        }
      }
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    _drawParentHeaderBanner(ctx, C, lane) {
      const bx = 24;
      const by = lane.y0 + 5;
      const bh = (lane.y1 - lane.y0) - 10;
      const bw = lane.collapsed ? 380 : Math.min(720, Math.max(380, this.worldW - 60));

      ctx.fillStyle = lane.collapsed ? C.cardBg : C.laneHeaderBg;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = lane.color;
      ctx.fillRect(bx, by, 5, bh);
      ctx.strokeStyle = lane.collapsed ? (lane.critCount > 0 ? C.edgeCrit : C.selectedRing) : C.laneBorder;
      ctx.lineWidth = lane.collapsed ? 1.5 : 1;
      ctx.strokeRect(bx, by, bw, bh);

      ctx.fillStyle = C.cardText;
      ctx.font = "700 11.5px -apple-system, Segoe UI, sans-serif";
      const prefix = (lane.collapsed ? "+ " : "▾ ") + (lane.levelTag ? `[${lane.levelTag}] ` : "");
      const dates = lane.minStart || lane.maxFinish ? ` • ${lane.minStart || "?"} → ${lane.maxFinish || "?"}` : "";
      const txt = `${prefix}${lane.label} (${lane.tasks.length} ${I18N.t("tasksShort")}${lane.critCount ? `, ${I18N.t("critShortDot")} ${lane.critCount}` : ""}${dates})`;
      ctx.fillText(truncateText(ctx, txt, bw - 20), bx + 12, by + bh / 2 + 4);
    }

    _drawCollapsedLaneBar(ctx, C, lane) {
      const bx = 24;
      const by = lane.y0 + 8;
      const bw = 380;
      const bh = 34;
      ctx.fillStyle = C.cardBg;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = lane.color;
      ctx.fillRect(bx, by, 5, bh);
      ctx.strokeStyle = lane.critCount > 0 ? C.edgeCrit : C.cardBorder;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);

      ctx.fillStyle = C.cardText;
      ctx.font = "600 11.5px -apple-system, Segoe UI, sans-serif";
      const tag = lane.levelTag ? `[${lane.levelTag}] ` : "";
      const txt = `+ ${tag}${lane.label} — ${lane.tasks.length} ${I18N.t("tasksShort")} (${lane.minStart || "?"} → ${lane.maxFinish || "?"})`;
      ctx.fillText(truncateText(ctx, txt, bw - 18), bx + 12, by + 21);
    }

    _drawNode(ctx, C, n, lod, dimmed) {
      const t = n.task;
      const isSelected = t.id === this.selectedTaskId;
      const isHovered = t.id === this.hoveredTaskId;

      if (dimmed) ctx.globalAlpha = 0.16;

      if (lod === 0) {
        ctx.fillStyle = t.crit ? "#ef4444" : n.color;
        ctx.fillRect(n.x, n.y, n.w, n.h);
        if (isSelected) {
          ctx.strokeStyle = C.selectedRing;
          ctx.lineWidth = 4 / this.scale;
          ctx.strokeRect(n.x, n.y, n.w, n.h);
        }
        if (dimmed) ctx.globalAlpha = 1;
        return;
      }

      ctx.fillStyle = C.cardBg;
      ctx.fillRect(n.x, n.y, n.w, n.h);

      ctx.fillStyle = n.color;
      ctx.fillRect(n.x, n.y, 5, n.h);

      if (isSelected) {
        ctx.strokeStyle = C.selectedRing;
        ctx.lineWidth = 2.5;
      } else if (isHovered) {
        ctx.strokeStyle = C.hoverRing;
        ctx.lineWidth = 2;
      } else if (t.crit) {
        ctx.strokeStyle = "rgba(239,68,68,0.65)";
        ctx.lineWidth = 1.2;
      } else {
        ctx.strokeStyle = C.cardBorder;
        ctx.lineWidth = 1;
      }
      ctx.strokeRect(n.x, n.y, n.w, n.h);

      const padX = n.x + 11;
      const contentW = n.w - 18;
      ctx.fillStyle = C.cardMuted;
      ctx.font = "700 10.5px -apple-system, Segoe UI, sans-serif";
      const codeStr = (t.mile ? "◆ " : "") + (t.code || t.id);
      ctx.fillText(truncateText(ctx, codeStr, contentW - 44), padX, n.y + 14);

      if (t.pct > 0) {
        ctx.fillStyle = t.pct >= 100 ? "#10b981" : "#60a5fa";
        ctx.textAlign = "right";
        ctx.fillText(`${Math.round(t.pct)}%`, n.x + n.w - 7, n.y + 14);
        ctx.textAlign = "left";
      }

      ctx.fillStyle = C.cardText;
      ctx.font = "600 11.5px -apple-system, Segoe UI, sans-serif";
      ctx.fillText(truncateText(ctx, t.name || I18N.t("untitled"), contentW), padX, n.y + 30);

      if (lod >= 2 && this.selectedFields.length > 0 && this.fieldAccessor) {
        ctx.strokeStyle = C.cardBorder;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(n.x + 6, n.y + 37);
        ctx.lineTo(n.x + n.w - 4, n.y + 37);
        ctx.stroke();

        let fy = n.y + 51;
        for (let i = 0; i < this.selectedFields.length; i++) {
          const f = this.selectedFields[i];
          const val = this.fieldAccessor(t, f.key);
          ctx.font = "10.5px -apple-system, Segoe UI, sans-serif";
          ctx.fillStyle = C.cardMuted;
          const lbl = f.shortLabel + ":";
          ctx.fillText(lbl, padX, fy);
          const lblW = Math.min(82, ctx.measureText(lbl).width + 5);
          ctx.fillStyle = C.cardText;
          ctx.fillText(truncateText(ctx, val, contentW - lblW), padX + lblW, fy);
          fy += 16;
        }
      }

      if (dimmed) ctx.globalAlpha = 1;
    }
  }

  global.PertCanvasEngine = PertCanvasEngine;
  global.pertHashColor = hashColor;
})(window);
