import * as d3 from "d3";
import { FLAVOR_ORDER } from "../constants.js";
import { clamp, lerp, sqrtNorm } from "../utils.js";

export class FlavorChart {
  constructor({ axesLayer, rulerLayer, onTick }) {
    this.axesLayer = axesLayer;
    this.rulerLayer = rulerLayer;
    this.onTick = onTick;

    this.width = 0;
    this.height = 0;
    this.blandX = 0;
    this.blandY = 0;
    this.nodeByKey = new Map();
    this.sim = null;
    this.isRunning = false;
  }

  build(leaves, width, cabinetHeight, minVal, maxVal) {
    this.destroy();
    this.width = width;

    const presentFlavors = new Set(leaves.flatMap((d) => d.data.flavors || []));
    const flavors = [
      ...FLAVOR_ORDER.filter((f) => presentFlavors.has(f) || f === "bland"),
      ...[...presentFlavors].filter((f) => !FLAVOR_ORDER.includes(f)).sort(),
    ];

    const segmentPx = window.innerHeight * 0.08;
    const plotLeft = Math.max(56, width * 0.075);
    const xStep = Math.max(segmentPx * 0.85, (width - plotLeft - 16) / Math.max(1, flavors.length));
    const plotRight = Math.min(width - 12, plotLeft + xStep * flavors.length);

    const plotTop = 36;
    const plotBottom = plotTop + segmentPx * flavors.length;
    this.height = Math.max(cabinetHeight, plotBottom + 36);

    const xBand = d3.scaleBand().domain(flavors).range([plotLeft, plotRight]).paddingInner(0.08).paddingOuter(0.04);
    const yBand = d3.scaleBand().domain(flavors).range([plotTop, plotBottom]).paddingInner(0.08).paddingOuter(0.04);

    const xCenter = (f) => (xBand(f) ?? plotLeft) + xBand.bandwidth() / 2;
    const yCenter = (f) => (yBand(f) ?? plotTop) + yBand.bandwidth() / 2;

    this.blandX = xCenter("bland");
    this.blandY = yCenter("bland");

    this._renderAxes(flavors, xBand, yBand, xCenter, yCenter);
    this._initSimulation(leaves, xBand, yBand, xCenter, yCenter, minVal, maxVal);
  }

  getHerbBox(englat) {
    const n = this.nodeByKey.get(englat);
    return n ? { x0: n.x - n.side * 0.5, y0: n.y - n.side * 0.5, side: n.side } : null;
  }

  getDragNode(englat) {
    return this.nodeByKey.get(englat) || null;
  }

  setOpacity(opacity) {
    this.axesLayer.style("opacity", opacity);
    if (opacity < 0.3) this.clearRulers();
  }

  wake() {
    if (this.isRunning || !this.sim) return;
    this.isRunning = true;
    this.sim.alpha(0.12).restart();
  }

  sleep() {
    if (!this.sim) return;
    this.isRunning = false;
    this.sim.alphaTarget(0).stop();
  }

  reheat(target = 0.2) {
    if (!this.sim) return;
    this.isRunning = true;
    this.sim.alphaTarget(target).restart();
  }

  coolDown() {
    this.sim?.alphaTarget(0.035);
  }

  nudge(englat, vx = 0, vy = 0) {
    const n = this.nodeByKey.get(englat);
    if (!n || n.fx != null) return;
    n.vx += vx;
    n.vy += vy;
    if (this.isRunning) this.sim.alpha(Math.max(this.sim.alpha(), 0.08)).restart();
  }

  clearRulers() {
    this.rulerLayer.selectAll("*").remove();
  }

  renderRulers(englat, x0, y0, side) {
    this.clearRulers();
    const n = this.nodeByKey.get(englat);
    if (!n) return;

    const cx = x0 + side * 0.5;
    const cy = y0 + side * 0.5;

    const drawGuide = (x1, y1, x2, y2) => {
      this.rulerLayer
        .append("path")
        .attr("class", "flavor-ruler-line")
        .attr("fill", "none")
        .attr("d", `M ${x1} ${y1} L ${x2} ${y2}`);
      this.rulerLayer
        .append("circle")
        .attr("class", "flavor-ruler-dot")
        .attr("cx", x2)
        .attr("cy", y2)
        .attr("r", 3.5);
    };

    if (n.xTickX !== null) {
      drawGuide(cx, cy < this.blandY ? y0 + side : y0, n.xTickX, this.blandY);
    }
    if (n.yTickY !== null) {
      drawGuide(cx < this.blandX ? x0 + side : x0, cy, this.blandX, n.yTickY);
    }
  }

  /** Computes tooltip coordinates that dodge the active X/Y ruler lines. */
  getTooltipCoords(englat, x0, y0, side, ttW, ttH, stageH) {
    const offset = 8;
    let left = x0 + side + offset;
    let top = y0;

    const n = this.nodeByKey.get(englat);
    if (!n) return { left, top };

    const cx = x0 + side * 0.5;
    const cy = y0 + side * 0.5;

    if (n.yTickY !== null) {
      left = cx < this.blandX ? x0 - ttW - offset : x0 + side + offset;
    } else if (n.xTickX !== null) {
      left = n.xTickX > cx ? x0 - ttW - offset : x0 + side + offset;
    }

    if (n.xTickX !== null) {
      const rulerGoesDown = cy < this.blandY;
      top = rulerGoesDown ? y0 + side - ttH : y0;
      if (rulerGoesDown && y0 - ttH - offset >= 4) {
        top = y0 - ttH - offset;
      } else if (!rulerGoesDown && y0 + side + ttH + offset <= stageH - 4) {
        top = y0 + side + offset;
      }
    }

    return { left, top };
  }

  destroy() {
    this.sleep();
    this.sim = null;
  }

  // --------------------------------------------------------------------------
  // Internal Builders
  // --------------------------------------------------------------------------

  _renderAxes(flavors, xBand, yBand, xCenter, yCenter) {
    this.axesLayer.selectAll("*").remove();

    flavors.forEach((f) => {
      const sx = xBand(f) ?? 0;
      const cx = xCenter(f);
      this.axesLayer
        .append("line")
        .attr("class", "flavor-axis-segment")
        .attr("x1", sx)
        .attr("x2", sx + xBand.bandwidth())
        .attr("y1", this.blandY)
        .attr("y2", this.blandY);
      this.axesLayer
        .append("line")
        .attr("class", "flavor-axis-tick-mark")
        .attr("x1", cx)
        .attr("x2", cx)
        .attr("y1", this.blandY - 4)
        .attr("y2", this.blandY + 4);
      this.axesLayer
        .append("text")
        .attr("class", "flavor-axis-tick")
        .attr("text-anchor", "middle")
        .attr("dominant-baseline", "hanging")
        .attr("x", cx)
        .attr("y", this.blandY + 6)
        .text(f);

      const sy = yBand(f) ?? 0;
      const cy = yCenter(f);
      this.axesLayer
        .append("line")
        .attr("class", "flavor-axis-segment")
        .attr("x1", this.blandX)
        .attr("x2", this.blandX)
        .attr("y1", sy)
        .attr("y2", sy + yBand.bandwidth());
      this.axesLayer
        .append("line")
        .attr("class", "flavor-axis-tick-mark")
        .attr("x1", this.blandX - 4)
        .attr("x2", this.blandX + 4)
        .attr("y1", cy)
        .attr("y2", cy);
      this.axesLayer
        .append("text")
        .attr("class", "flavor-axis-tick")
        .attr("text-anchor", "end")
        .attr("dominant-baseline", "middle")
        .attr("x", this.blandX - 6)
        .attr("y", cy)
        .text(f);
    });

    this.axesLayer
      .append("text")
      .attr("class", "flavor-axis-title")
      .attr("x", this.blandX + 8)
      .attr("y", 14)
      .text("Y: Flavor (segmented, around bland)");

    this.axesLayer
      .append("text")
      .attr("class", "flavor-axis-title")
      .attr("text-anchor", "end")
      .attr("x", this.width - 8)
      .attr("y", this.height - 6)
      .text("X: Flavor (segmented, around bland)");
  }

  _initSimulation(leaves, xBand, yBand, xCenter, yCenter, minVal, maxVal) {
    const minBand = Math.min(xBand.bandwidth(), yBand.bandwidth());
    const minSide = clamp(minBand * 0.36, 15, 22);
    const maxSide = clamp(minBand * 1.08, 33, 66);
    const CLEAR = { above: 12, below: 22, left: 56, right: 12 };

    const cellLoad = new Map();
    const cellCount = new Map();
    const sortedLeaves = [...leaves].sort((a, b) => b.value - a.value);

    const nodes = sortedLeaves.map((leaf, nodeIdx) => {
      const side = lerp(minSide, maxSide, sqrtNorm(leaf.value, minVal, maxVal));
      const half = side * 0.5;
      const area = (side + 2) ** 2;
      const f0 = leaf.data.flavors?.[0] || "bland";
      const f1 = leaf.data.flavors?.[1] || null;
      const hasTwo = Boolean(f1 && f1 !== f0);

      let candidates;
      if (hasTwo) {
        candidates = [
          { slotKey: `${f0}|${f1}`, fx: f0, fy: f1, tx: xCenter(f0), ty: yCenter(f1), showX: true, showY: true, penalty: 0 },
          { slotKey: `${f1}|${f0}`, fx: f1, fy: f0, tx: xCenter(f1), ty: yCenter(f0), showX: true, showY: true, penalty: 0 },
        ];
      } else if (f0 === "bland") {
        candidates = [
          { slotKey: "bland|NE", fx: "bland", fy: "bland", tx: this.blandX + CLEAR.right + half + 8, ty: this.blandY - CLEAR.above - half - 8, showX: true, showY: false, penalty: 0 },
          { slotKey: "bland|SE", fx: "bland", fy: "bland", tx: this.blandX + CLEAR.right + half + 8, ty: this.blandY + CLEAR.below + half + 8, showX: true, showY: false, penalty: 0 },
          { slotKey: "bland|NW", fx: "bland", fy: "bland", tx: this.blandX - CLEAR.left - half - 8, ty: this.blandY - CLEAR.above - half - 8, showX: true, showY: false, penalty: 0 },
          { slotKey: "bland|SW", fx: "bland", fy: "bland", tx: this.blandX - CLEAR.left - half - 8, ty: this.blandY + CLEAR.below + half + 8, showX: true, showY: false, penalty: 0 },
        ];
      } else {
        const cx = xCenter(f0);
        const cy = yCenter(f0);
        candidates = [
          { slotKey: `X-above|${f0}`, fx: f0, fy: null, tx: cx, ty: this.blandY - CLEAR.above - half - 6, axisSideY: -1, showX: true, showY: false, penalty: 0 },
          { slotKey: `X-below|${f0}`, fx: f0, fy: null, tx: cx, ty: this.blandY + CLEAR.below + half + 6, axisSideY: 1, showX: true, showY: false, penalty: 0 },
          { slotKey: `Y-right|${f0}`, fx: null, fy: f0, tx: this.blandX + CLEAR.right + half + 6, ty: cy, axisSideX: 1, showX: false, showY: true, penalty: 0 },
          { slotKey: `Y-left|${f0}`, fx: null, fy: f0, tx: this.blandX - CLEAR.left - half - 6, ty: cy, axisSideX: -1, showX: false, showY: true, penalty: area * 0.25 },
          { slotKey: `diag|${f0}`, fx: f0, fy: f0, tx: cx, ty: cy, showX: true, showY: true, penalty: area * 1.4 },
        ];
      }

      const chosen = candidates.reduce((best, c) =>
        (cellLoad.get(c.slotKey) || 0) + c.penalty < (cellLoad.get(best.slotKey) || 0) + best.penalty ? c : best
      );

      cellLoad.set(chosen.slotKey, (cellLoad.get(chosen.slotKey) || 0) + area);
      const idx = cellCount.get(chosen.slotKey) || 0;
      cellCount.set(chosen.slotKey, idx + 1);

      const angle = idx * 2.399963;
      const radius = idx === 0 ? 0 : Math.sqrt(idx) * (side * 0.36);

      return {
        key: leaf.data.englat,
        side,
        collideR: side * 0.54 + 1,
        xTickX: chosen.showX && chosen.fx ? xCenter(chosen.fx) : null,
        yTickY: chosen.showY && chosen.fy ? yCenter(chosen.fy) : null,
        axisSideX: chosen.axisSideX || 0,
        axisSideY: chosen.axisSideY || 0,
        targetX: chosen.tx,
        targetY: chosen.ty,
        strengthX: chosen.fy && !chosen.fx ? 0.1 : 0.14,
        strengthY: chosen.fx && !chosen.fy ? 0.1 : 0.14,
        phaseX: (nodeIdx * 1.73) % (Math.PI * 2),
        phaseY: (nodeIdx * 2.91) % (Math.PI * 2),
        freqX: 0.00065 + (nodeIdx % 7) * 0.0001,
        freqY: 0.0006 + (nodeIdx % 5) * 0.00012,
        x: chosen.tx + Math.cos(angle) * radius,
        y: chosen.ty + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });

    const { blandX, blandY, width, height } = this;
    let driftActive = false;

    const axisAndBoundsForce = (alpha) => {
      const push = 0.32 * Math.max(alpha, 0.15);
      for (const n of nodes) {
        if (n.fx != null) continue;
        const half = n.side * 0.5;

        const minAboveY = blandY - CLEAR.above - half;
        const minBelowY = blandY + CLEAR.below + half;
        if (n.y > minAboveY && n.y < minBelowY) {
          const goUp = n.axisSideY < 0 || (n.axisSideY === 0 && n.targetY <= blandY);
          n.vy += ((goUp ? minAboveY : minBelowY) - n.y) * push;
        }

        const minLeftX = blandX - CLEAR.left - half;
        const minRightX = blandX + CLEAR.right + half;
        if (n.x > minLeftX && n.x < minRightX) {
          const goLeft = n.axisSideX < 0 || (n.axisSideX === 0 && n.targetX < blandX);
          n.vx += ((goLeft ? minLeftX : minRightX) - n.x) * push;
        }

        const pad = 8 + half;
        if (n.x < pad) n.vx += (pad - n.x) * 0.4;
        else if (n.x > width - pad) n.vx += (width - pad - n.x) * 0.4;

        if (n.y < pad) n.vy += (pad - n.y) * 0.4;
        else if (n.y > height - pad) n.vy += (height - pad - n.y) * 0.4;
      }
    };

    const waterCurrentForce = () => {
      if (!driftActive) return;
      const now = performance.now();
      for (const n of nodes) {
        if (n.fx != null) continue;
        n.vx += Math.sin(now * n.freqX + n.phaseX) * 0.018;
        n.vy += Math.cos(now * n.freqY + n.phaseY) * 0.018;
      }
    };

    this.sim = d3
      .forceSimulation(nodes)
      .velocityDecay(0.68)
      .alphaDecay(0.02)
      .force("x", d3.forceX((d) => d.targetX).strength((d) => d.strengthX))
      .force("y", d3.forceY((d) => d.targetY).strength((d) => d.strengthY))
      .force("collide", d3.forceCollide().radius((d) => d.collideR).strength(0.58).iterations(2))
      .force("bounds", axisAndBoundsForce)
      .force("water", waterCurrentForce)
      .stop();

    for (let i = 0; i < 160; i++) this.sim.tick();

    driftActive = true;
    this.nodeByKey = new Map(nodes.map((n) => [n.key, n]));

    this.sim.on("tick", () => {
      if (this.isRunning && this.sim.alpha() < 0.035) {
        this.sim.alpha(0.035);
      }
      this.onTick?.();
    });
  }
}