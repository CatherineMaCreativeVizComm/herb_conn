import * as d3 from "d3";
import { NATURE_ORDER } from "../constants.js";
import { getGridSpan } from "../utils.js";

// Enlarged scale knob for cabinet squares (0.95 = 36% larger than previous 0.7)
const SQUARE_SCALE = 0.95;

function createSquareTile(gap = 2.5) {
  return function baiziguiSquareTile(parent, x0, y0, x1, y1) {
    const children = parent.children;
    if (!children?.length) return;

    const innerWidth = x1 - x0;
    const innerHeight = y1 - y0;
    const minVal = d3.min(children, (d) => d.value) || 1;
    const maxVal = d3.max(children, (d) => d.value) || 1;
    const maxSpan = maxVal === minVal ? 1 : 4;

    const spans = children.map((c) => getGridSpan(c.value, minVal, maxVal, maxSpan));
    const totalCells = d3.sum(spans, (k) => k * k);

    const minCols = innerWidth < 520 ? Math.max(maxSpan * 2, 10) : Math.max(maxSpan * 3, 14);
    const maxCols = innerWidth < 520 ? 20 : 30;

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
      const aspectPenalty = Math.abs(maxRow / cols - 0.58) * cols * 0.35;
      return { cols, maxRow, placements, score: wastedCells + aspectPenalty };
    };

    let best = null;
    for (let cols = minCols; cols <= maxCols; cols++) {
      const candidate = packForCols(cols);
      if (!best || candidate.score < best.score) best = candidate;
    }

    const { cols, maxRow, placements } = best;

    // Fit within both innerWidth and innerHeight while applying SQUARE_SCALE, then center X & Y
    const cellByW = ((innerWidth + gap) / cols) * SQUARE_SCALE;
    const cellByH = maxRow > 0 ? ((innerHeight + gap) / maxRow) * SQUARE_SCALE : cellByW;
    const cell = Math.min(cellByW, cellByH);
    const scaledGap = gap * SQUARE_SCALE;

    const packedWidth = Math.max(0, cols * cell - scaledGap);
    const packedHeight = Math.max(0, maxRow * cell - scaledGap);
    const offsetX = x0 + (innerWidth - packedWidth) * 0.5;
    const offsetY = y0 + Math.max(0, (innerHeight - packedHeight) * 0.5);

    children.forEach((child, i) => {
      const { r, c, k } = placements[i];
      const side = Math.max(6, k * cell - scaledGap);
      child.x0 = offsetX + c * cell;
      child.y0 = offsetY + r * cell;
      child.x1 = child.x0 + side;
      child.y1 = child.y0 + side;

      child.cabX0 = child.x0;
      child.cabY0 = child.y0;
      child.cabSide = side;
    });

    // Inside createSquareTile in charts/CabinetChart.js, right after computing offsetX & offsetY:
    parent.cabinetBounds = {
      x: offsetX,
      y: offsetY,
      width: packedWidth,
      height: packedHeight,
    };
    parent.stageHeight = Math.max(packedHeight, innerHeight * 0.86);
  };
}


export function CabinetChart() {
  let width = 0;
  let height = 0;
  let leaves = [];
  let boxByKey = new Map();
  let cabinetBounds = { x: 0, y: 0, width: 0, height: 0 };

  function build(herbs, nextWidth, maxViewportH, minVal, maxVal) {
    width = Math.min(nextWidth, 1440);

    const root = d3
      .hierarchy({ name: "baizigui", children: herbs })
      .sum((d) => d.count)
      .sort((a, b) => {
        const spanDiff =
          getGridSpan(b.value, minVal, maxVal) - getGridSpan(a.value, minVal, maxVal);
        if (spanDiff !== 0) return spanDiff;
        const na = NATURE_ORDER.get(a.data.nature) ?? 99;
        const nb = NATURE_ORDER.get(b.data.nature) ?? 99;
        return na - nb || b.value - a.value || d3.ascending(a.data.englat, b.data.englat);
      });

    d3.treemap().size([width, maxViewportH]).tile(createSquareTile(2.5))(root);

    height = root.stageHeight || maxViewportH;
    cabinetBounds = root.cabinetBounds || { x: 0, y: 0, width, height };
    leaves = root.leaves();
    boxByKey = new Map(
      leaves.map((leaf) => [
        leaf.data.englat,
        { x0: leaf.cabX0, y0: leaf.cabY0, side: leaf.cabSide },
      ])
    );

    return leaves;
  }

  function getHerbBox(englat) {
    return boxByKey.get(englat) || { x0: 0, y0: 0, side: 14 };
  }

  function getCabinetBounds() {
    return cabinetBounds;
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get leaves() {
      return leaves;
    },
    build,
    getHerbBox,
    getCabinetBounds,
  };
}
export const createCabinetChart = CabinetChart;