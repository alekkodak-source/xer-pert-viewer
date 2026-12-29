/**
 * Interactive HTML5 Canvas 2D WBS Hierarchy Diagram Engine.
 * Displays Primavera P6 PROJWBS tree top-down with summary metrics,
 * expand/collapse, optional inline tasks, and 1-click jump to PERT.
 */
(function (global) {
  "use strict";

  function truncateText(ctx, text, maxW) {
    if (!text) return "";
    if (ctx.measureText(text).width <= maxW) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + "…" : "";
  }

  class WbsCanvasEngine {
    constructor(canvas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.cb = callbacks || {};

      this.tx = 40;
      this.ty = 30;
      this.scale = 0.9;
      this.minScale = 0.08;
      this.maxScale = 2.2;
      this.theme = "dark";

      this.wbsList = [];
      this.tasksByWbs = new Map();
      this.collapsed = new Set();
      this.showTasks = false;
      this.selectedWbsId = null;
      this.hoveredWbsId = null;

      this.boxes = [];
      this.boxById = new Map();
      this.treeEdges = [];
      this.worldW = 1000;
      this.worldH = 600;
      this.boxW = 228;
      this.boxH = 82;
      this.gapX = 24;
      this.gapY = 54;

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
          cardBg: "#ffffff",
          cardBorder: "#cbd5e1",
          text: "#0f172a",
          muted: "#475569",
          edge: "#94a3b8",
          accent: "#2563eb",
          crit: "#dc2626",
          taskBg: "#f8fafc",
        };
      }
      return {
        bg: "#0b0e14",
        cardBg: "#1a2230",
        cardBorder: "#2d394f",
        text: "#e6ecf5",
        muted: "#8b9bb4",
        edge: "#475569",
        accent: "#3b82f6",
        crit: "#ef4444",
        taskBg: "#131924",
      };
    }

    setData(wbsList, filteredTasks, hasActiveFilters) {
      this.wbsList = wbsList || [];
      this.hasActiveFilters = !!hasActiveFilters;
      this.tasksByWbs = new Map();
      for (let i = 0; i < filteredTasks.length; i++) {
        const t = filteredTasks[i];
        let arr = this.tasksByWbs.get(t.wbs_id);
        if (!arr) {
          arr = [];
          this.tasksByWbs.set(t.wbs_id, arr);
        }
        arr.push(t);
      }

      // Compute filtered rollup counts bottom-up so empty WBS can be hidden when filters are active
      this.filteredStats = new Map();
      const byId = new Map();
      for (let i = 0; i < this.wbsList.length; i++) {
        const w = this.wbsList[i];
        byId.set(w.id, w);
        const direct = this.tasksByWbs.get(w.id) || [];
        let crit = 0;
        for (let j = 0; j < direct.length; j++) if (direct[j].crit) crit++;
        this.filteredStats.set(w.id, { total: direct.length, crit });
      }
      const sortedDesc = [...this.wbsList].sort((a, b) => b.level - a.level);
      for (let i = 0; i < sortedDesc.length; i++) {
        const w = sortedDesc[i];
        const st = this.filteredStats.get(w.id);
        if (w.parent_id && byId.has(w.parent_id) && w.parent_id !== w.id) {
          const pst = this.filteredStats.get(w.parent_id);
          pst.total += st.total;
          pst.crit += st.crit;
        }
      }

      // On large WBS (> 40 nodes), collapse deeper levels (> 2) initially for clarity
      if (this.collapsed.size === 0 && this.wbsList.length > 40) {
        for (let i = 0; i < this.wbsList.length; i++) {
          if (this.wbsList[i].level >= 2) this.collapsed.add(this.wbsList[i].id);
        }
      }
      this.relayout();
    }

    expandToLevel(maxLevel) {
      this.collapsed.clear();
      if (maxLevel < 999) {
        for (let i = 0; i < this.wbsList.length; i++) {
          if (this.wbsList[i].level >= maxLevel) {
            this.collapsed.add(this.wbsList[i].id);
          }
        }
      }
      this.relayout();
      this.fitToScreen();
    }

    relayout() {
      const childrenMap = new Map();
      const byId = new Map();
      const roots = [];

      for (let i = 0; i < this.wbsList.length; i++) {
        const w = this.wbsList[i];
        if (this.hasActiveFilters) {
          const st = this.filteredStats && this.filteredStats.get(w.id);
          if (!st || st.total === 0) continue;
        }
        byId.set(w.id, w);
        childrenMap.set(w.id, []);
      }
      for (const w of byId.values()) {
        if (w.parent_id && byId.has(w.parent_id) && w.parent_id !== w.id) {
          childrenMap.get(w.parent_id).push(w);
        } else {
          roots.push(w);
        }
      }

      const boxes = [];
      const boxById = new Map();
      const treeEdges = [];
      const self = this;

      function calcBoxHeight(w) {
        if (!self.showTasks) return self.boxH;
        const tasks = self.tasksByWbs.get(w.id) || [];
        if (tasks.length === 0) return self.boxH;
        const visibleCnt = Math.min(tasks.length, 8);
        return self.boxH + 10 + visibleCnt * 17 + (tasks.length > 8 ? 16 : 0);
      }

      // Compute subtree widths bottom-up
      const subW = new Map();
      function measure(w) {
        const kids = childrenMap.get(w.id) || [];
        if (kids.length === 0 || self.collapsed.has(w.id)) {
          subW.set(w.id, self.boxW);
          return self.boxW;
        }
        let sum = 0;
        for (let i = 0; i < kids.length; i++) {
          if (i > 0) sum += self.gapX;
          sum += measure(kids[i]);
        }
        const total = Math.max(self.boxW, sum);
        subW.set(w.id, total);
        return total;
      }

      let totalW = 40;
      let maxY = 200;
      function place(w, leftX, topY) {
        const sw = subW.get(w.id) || self.boxW;
        const x = leftX + (sw - self.boxW) / 2;
        const h = calcBoxHeight(w);
        const kids = childrenMap.get(w.id) || [];
        const box = {
          wbs: w,
          x,
          y: topY,
          w: self.boxW,
          h,
          hasChildren: kids.length > 0,
          childCount: kids.length,
          collapsed: self.collapsed.has(w.id),
          tasks: self.tasksByWbs.get(w.id) || [],
        };
        boxes.push(box);
        boxById.set(w.id, box);
        if (topY + h + 60 > maxY) maxY = topY + h + 60;

        if (kids.length > 0 && !box.collapsed) {
          let childLeft = leftX;
          const childY = topY + h + self.gapY;
          for (let i = 0; i < kids.length; i++) {
            const k = kids[i];
            place(k, childLeft, childY);
            treeEdges.push([w.id, k.id]);
            childLeft += (subW.get(k.id) || self.boxW) + self.gapX;
          }
        }
      }

      for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        const sw = measure(r);
        place(r, totalW, 30);
        totalW += sw + self.gapX * 2;
      }

      this.boxes = boxes;
      this.boxById = boxById;
      this.treeEdges = treeEdges;
      this.worldW = Math.max(totalW + 40, 400);
      this.worldH = maxY;
      this.requestRender();
    }

    fitToScreen() {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const sx = (rect.width - 40) / Math.max(this.worldW, 300);
      const sy = (rect.height - 40) / Math.max(this.worldH, 200);
      this.scale = Math.max(this.minScale, Math.min(1.0, Math.min(sx, sy)));
      this.tx = (rect.width - this.worldW * this.scale) / 2;
      this.ty = 20;
      this.requestRender();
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

    hitTest(sx, sy) {
      const x = (sx - this.tx) / this.scale;
      const y = (sy - this.ty) / this.scale;
      for (let i = this.boxes.length - 1; i >= 0; i--) {
        const b = this.boxes[i];
        // Check collapse toggle button at bottom center
        if (b.hasChildren) {
          const bx = b.x + b.w / 2;
          const by = b.y + b.h;
          if (Math.hypot(x - bx, y - by) <= 12) {
            return { type: "toggle", box: b };
          }
        }
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
          return { type: "wbs", box: b };
        }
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

      const vx0 = -this.tx / this.scale;
      const vy0 = -this.ty / this.scale;
      const vx1 = (rect.width - this.tx) / this.scale;
      const vy1 = (rect.height - this.ty) / this.scale;

      ctx.save();
      ctx.translate(this.tx, this.ty);
      ctx.scale(this.scale, this.scale);

      // Draw orthogonal hierarchy connectors
      ctx.strokeStyle = C.edge;
      ctx.lineWidth = Math.max(1.2, 1.5 / Math.sqrt(this.scale));
      for (let i = 0; i < this.treeEdges.length; i++) {
        const [pid, cid] = this.treeEdges[i];
        const pb = this.boxById.get(pid);
        const cb = this.boxById.get(cid);
        if (!pb || !cb) continue;
        const x1 = pb.x + pb.w / 2;
        const y1 = pb.y + pb.h;
        const x2 = cb.x + cb.w / 2;
        const y2 = cb.y;
        const midY = y1 + (y2 - y1) / 2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1, midY);
        ctx.lineTo(x2, midY);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // Draw WBS boxes
      const LEVEL_COLORS = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4"];
      for (let i = 0; i < this.boxes.length; i++) {
        const b = this.boxes[i];
        if (b.x + b.w < vx0 || b.x > vx1 || b.y + b.h < vy0 || b.y > vy1) continue;
        const w = b.wbs;
        const accent = LEVEL_COLORS[w.level % LEVEL_COLORS.length];
        const isSel = w.id === this.selectedWbsId;
        const isHov = w.id === this.hoveredWbsId;

        ctx.fillStyle = C.cardBg;
        ctx.fillRect(b.x, b.y, b.w, b.h);

        // Top color bar
        ctx.fillStyle = accent;
        ctx.fillRect(b.x, b.y, b.w, 5);

        ctx.strokeStyle = isSel ? C.accent : isHov ? "#93c5fd" : C.cardBorder;
        ctx.lineWidth = isSel ? 2.5 : 1.2;
        ctx.strokeRect(b.x, b.y, b.w, b.h);

        if (this.scale >= 0.28) {
          ctx.fillStyle = C.muted;
          ctx.font = "700 10px -apple-system, Segoe UI, sans-serif";
          ctx.fillText(truncateText(ctx, `L${w.level} • ${w.code || w.id}`, b.w - 18), b.x + 10, b.y + 20);

          ctx.fillStyle = C.text;
          ctx.font = "600 12px -apple-system, Segoe UI, sans-serif";
          ctx.fillText(truncateText(ctx, w.name || "(WBS)", b.w - 18), b.x + 10, b.y + 38);

          ctx.fillStyle = C.muted;
          ctx.font = "10.5px -apple-system, Segoe UI, sans-serif";
          const dates = `${w.start || "—"} → ${w.finish || "—"}`;
          ctx.fillText(truncateText(ctx, dates, b.w - 18), b.x + 10, b.y + 55);

          const fst = this.filteredStats && this.filteredStats.get(w.id);
          const dispTotal = fst ? fst.total : w.total_task_count;
          const dispCrit = fst ? fst.crit : w.critical_count;
          ctx.fillStyle = dispCrit > 0 ? C.crit : C.muted;
          const cntTxt = I18N.t("wbsTasksCount", dispTotal, dispCrit);
          ctx.fillText(truncateText(ctx, cntTxt, b.w - 18), b.x + 10, b.y + 72);

          // Optional inline tasks inside box
          if (this.showTasks && b.tasks.length > 0 && this.scale >= 0.45) {
            ctx.fillStyle = C.taskBg;
            ctx.fillRect(b.x + 6, b.y + 82, b.w - 12, b.h - 88);
            const lim = Math.min(b.tasks.length, 8);
            ctx.font = "10px -apple-system, Segoe UI, sans-serif";
            for (let k = 0; k < lim; k++) {
              const t = b.tasks[k];
              ctx.fillStyle = t.crit ? C.crit : C.text;
              ctx.fillText(truncateText(ctx, `${t.code}: ${t.name}`, b.w - 22), b.x + 11, b.y + 96 + k * 17);
            }
            if (b.tasks.length > 8) {
              ctx.fillStyle = C.muted;
              ctx.fillText(I18N.t("moreTasks", b.tasks.length - 8), b.x + 11, b.y + 96 + lim * 17);
            }
          }
        }

        // Collapse / expand circle button
        if (b.hasChildren) {
          const bx = b.x + b.w / 2;
          const by = b.y + b.h;
          ctx.fillStyle = C.cardBg;
          ctx.beginPath();
          ctx.arc(bx, by, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = C.text;
          ctx.font = "700 12px -apple-system, Segoe UI, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(b.collapsed ? "+" : "−", bx, by + 0.5);
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
        }
      }

      ctx.restore();
      ctx.restore();
    }
  }

  global.WbsCanvasEngine = WbsCanvasEngine;
})(window);
