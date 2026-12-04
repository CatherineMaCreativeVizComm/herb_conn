import * as d3 from "d3";
import { NATURE_ORDER } from "../constants.js";
import { getGridSpan } from "../utils.js";

// Direct scale knob for all herb squares across all 4 frames (0.7 = 30% smaller)
const SQUARE_SCALE = 0.7;

export class CabinetChart {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.leaves = [];
    this.boxByKey = new Map();
  }

  build(herbs, width, maxViewportH, minVal, maxVal) {
    this.width = width;

    const root = d3
      .hierarchy({ name: "baizigui", children: herbs })
      .sum((d) => d.count)
      .sort((a, b) => {
        const spanDiff = getGridSpan(b.value, minVal, maxVal) - getGridSpan(a.value, minVal, maxVal);
        if (spanDiff !== 0) return spanDiff;
        const na = NATURE_ORDER.get(a.data.nature) ?? 99;
        const nb = NATURE_ORDER.get(b.data.nature) ?? 99;
        return na - nb || b.value - a.value || d3.ascending(a.data.englat, b.data.englat);
      });

    d3.treemap().size([width, maxViewportH]).tile(this._createSquareTile(2.5))(root);

    this.height = root.packedHeight || maxViewportH;
    this.leaves = root.leaves();
    this.boxByKey = new Map(
      this.leaves.map((leaf) => [
        leaf.data.englat,
        { x0: leaf.cabX0, y0: leaf.cabY0, side: leaf.cabSide },
      ])
    );

    return this.leaves;
  }

  getHerbBox(englat) {
    return this.boxByKey.get(englat) || { x0: 0, y0: 0, side: 12 };
  }

  _createSquareTile(gap = 2.5) {
    return function baiziguiSquareTile(parent, x0, y0, x1) {
      const children = parent.children;
      if (!children?.length) return;

      const innerWidth = x1 - x0;
      const minVal = d3.min(children, (d) => d.value) || 1;
      const maxVal = d3.max(children, (d) => d.value) || 1;
      const maxSpan = maxVal === minVal ? 1 : 4;

      const spans = children.map((c) => getGridSpan(c.value, minVal, maxVal, maxSpan));
      const totalCells = d3.sum(spans, (k) => k * k);

      // Base column grid before applying SQUARE_SCALE
      const minCols = innerWidth < 520 ? Math.max(maxSpan * 2, 10) : Math.max(maxSpan * 3, 15);
      const maxCols = innerWidth < 520 ? 20 : 32;

      const packForCols = (cols) => {
        const grid = [];
        const ensureRow = (r) => {
          while (grid.length <= r) grid.push(new Uint8Array(cols));
        };

        const canFit = (r, c, k) => {
          if (c + k > cols) return false;
          for (let dr = 0; dr < k; dr++) {
            ensureRow(r + dr);
            for (let dc = 0; dc < k; dc++) {
              if (grid[r + dr][c + dc]) return false;
            }
          }
          return true;
        };

        const occupy = (r, c, k) => {
          for (let dr = 0; dr < k; dr++) {
            ensureRow(r + dr);
            grid[r + dr].fill(1, c, c + k);
          }
        };

        const placements = new Array(children.length);
        let maxRow = 0;

        for (let i = 0; i < children.length; i++) {
          const k = spans[i];
          let placed = false;
          for (let r = 0; !placed; r++) {
            ensureRow(r);
            for (let c = 0; c <= cols - k; c++) {
              if (canFit(r, c, k)) {
                occupy(r, c, k);
                placements[i] = { r, c, k };
                maxRow = Math.max(maxRow, r + k);
                placed = true;
                break;
              }
            }
          }
        }

        const wastedCells = cols * maxRow - totalCells;
        const aspectPenalty = Math.abs(maxRow / cols - 0.62) * cols * 0.35;
        return { cols, maxRow, placements, score: wastedCells + aspectPenalty };
      };

      let best = null;
      for (let cols = minCols; cols <= maxCols; cols++) {
        const candidate = packForCols(cols);
        if (!best || candidate.score < best.score) best = candidate;
      }

      const { cols, maxRow, placements } = best;

      // Directly scale cell size by SQUARE_SCALE (0.7) and center cabinet horizontally
      const unscaledCell = (innerWidth + gap) / cols;
      const cell = unscaledCell * SQUARE_SCALE;
      const scaledGap = gap * SQUARE_SCALE;
      const packedWidth = Math.max(0, cols * cell - scaledGap);
      const offsetX = x0 + (innerWidth - packedWidth) * 0.5;

      children.forEach((child, i) => {
        const { r, c, k } = placements[i];
        const side = Math.max(5, k * cell - scaledGap);
        child.x0 = offsetX + c * cell;
        child.y0 = y0 + r * cell;
        child.x1 = child.x0 + side;
        child.y1 = child.y0 + side;

        child.cabX0 = child.x0;
        child.cabY0 = child.y0;
        child.cabSide = side;
      });

      parent.packedHeight = Math.max(0, maxRow * cell - scaledGap);
    };
  }
}