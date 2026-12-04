import * as d3 from "d3";
import { FLAVOR_ORDER, NATURE_CONFIG, NATURE_ORDER } from "../constants.js";
import { clamp, lerp } from "../utils.js";

// `sweet` and `bitter` sit in the upper region; other flavors sit lower toward the bottom.
const FLAVOR_4_3_POSITIONS = {
  sweet:      { x: 0.26, y: 0.22 },
  bitter:     { x: 0.74, y: 0.22 },
  sour:       { x: 0.14, y: 0.71 },
  bland:      { x: 0.36, y: 0.73 },
  pungent:    { x: 0.64, y: 0.73 },
  astringent: { x: 0.86, y: 0.71 },
  salty:      { x: 0.50, y: 0.87 },
};

const HIGHLIGHT_FLAVORS = new Set(["sweet", "bitter"]);

export class FlavorChart {
  constructor({ axesLayer, rulerLayer, onTick }) {
    this.labelsLayer = axesLayer;
    this.rulerLayer = rulerLayer;
    this.onTick = onTick;

    // Dragging is intentionally disabled in FlavorChart; enabled in NetworkChart
    this.isDraggable = false;

    this.width = 0;
    this.height = 0;
    this.nodeByKey = new Map();
    this.flavorCenters = new Map();
    this.groupCounts = new Map();
    this.sim = null;
    this.isRunning = false;
  }

  build(leaves, width, cabinetHeight) {
    this.destroy();
    this.rulerLayer?.selectAll("*").remove();

    this.width = width;
    const target43Height = width * 0.75;
    this.height = Math.max(cabinetHeight * 0.94, Math.min(target43Height, window.innerHeight * 0.88));

    const presentFlavors = new Set(
      leaves.flatMap((d) => (d.data.flavors?.length ? d.data.flavors : ["bland"]))
    );
    const flavors = [
      ...FLAVOR_ORDER.filter((f) => presentFlavors.has(f)),
      ...[...presentFlavors].filter((f) => !FLAVOR_ORDER.includes(f)).sort(),
    ];

    this._computeBalancedCenters(flavors, leaves);
    this._initSimulation(leaves);
    this._renderClusterOverlay(flavors);
  }

  getHerbBox(englat) {
    const n = this.nodeByKey.get(englat);
    return n ? { x0: n.x - n.side * 0.5, y0: n.y - n.side * 0.5, side: n.side } : null;
  }

  getDragNode() {
    return null;
  }

  setOpacity(opacity) {
    this.labelsLayer.style("opacity", opacity);
  }

  wake() {
    if (this.isRunning || !this.sim) return;
    this.isRunning = true;
    this.sim.alpha(0.14).restart();
  }

  sleep() {
    if (!this.sim) return;
    this.isRunning = false;
    this.sim.alphaTarget(0).stop();
  }

  reheat() {}
  coolDown() {}
  nudge() {}
  clearRulers() {}

  destroy() {
    this.sleep();
    this.sim = null;
  }

  // --------------------------------------------------------------------------
  // Internal Builders
  // --------------------------------------------------------------------------

  /** Maps any herb containing `bitter` to `bitter`; otherwise its primary flavor. */
  _resolveGroupKey(flavors) {
    const list = flavors?.length ? flavors : ["bland"];
    if (list.includes("bitter")) return "bitter";
    return list[0];
  }

  /** Returns the non-`sweet`/non-`bitter` flavor `xxx` (or fallback partner). */
  _getOtherFlavor(flavors, anchorFlavor) {
    const list = flavors?.length ? flavors : ["bland"];
    const other = list.find((f) => f !== anchorFlavor && f !== "sweet" && f !== "bitter");
    if (other) return other;
    return list.find((f) => f !== anchorFlavor) || "bland";
  }

  _computeBalancedCenters(flavors, leaves) {
    this.flavorCenters.clear();
    this.groupCounts.clear();

    leaves.forEach((l) => {
      const grp = this._resolveGroupKey(l.data.flavors);
      this.groupCounts.set(grp, (this.groupCounts.get(grp) || 0) + 1);
    });

    const fallbackSlots = [
      { x: 0.16, y: 0.72 },
      { x: 0.42, y: 0.76 },
      { x: 0.68, y: 0.76 },
      { x: 0.86, y: 0.72 },
      { x: 0.50, y: 0.87 },
    ];

    flavors.forEach((f, i) => {
      const preset = FLAVOR_4_3_POSITIONS[f] || fallbackSlots[i % fallbackSlots.length];
      const minY = HIGHLIGHT_FLAVORS.has(f) ? this.height * 0.16 : this.height * 0.58;
      const maxY = HIGHLIGHT_FLAVORS.has(f) ? this.height * 0.34 : this.height * 0.90;

      this.flavorCenters.set(f, {
        flavor: f,
        x: clamp(preset.x * this.width, this.width * 0.12, this.width * 0.88),
        y: clamp(preset.y * this.height, minY, maxY),
        count: this.groupCounts.get(f) || 0,
      });
    });

    const keys = Array.from(this.flavorCenters.keys());
    const minCenterDist = Math.min(this.width * 0.22, this.height * 0.24);

    for (let pass = 0; pass < 16; pass++) {
      for (let i = 0; i < keys.length; i++) {
        const a = this.flavorCenters.get(keys[i]);
        for (let j = i + 1; j < keys.length; j++) {
          const b = this.flavorCenters.get(keys[j]);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 1;
          if (dist < minCenterDist) {
            const push = (minCenterDist - dist) * 0.32;
            const ux = (dx / dist) * push;
            const uy = (dy / dist) * push;

            const aMinY = HIGHLIGHT_FLAVORS.has(a.flavor) ? this.height * 0.16 : this.height * 0.58;
            const aMaxY = HIGHLIGHT_FLAVORS.has(a.flavor) ? this.height * 0.34 : this.height * 0.90;
            const bMinY = HIGHLIGHT_FLAVORS.has(b.flavor) ? this.height * 0.16 : this.height * 0.58;
            const bMaxY = HIGHLIGHT_FLAVORS.has(b.flavor) ? this.height * 0.34 : this.height * 0.90;

            a.x = clamp(a.x - ux, this.width * 0.12, this.width * 0.88);
            a.y = clamp(a.y - uy, aMinY, aMaxY);
            b.x = clamp(b.x + ux, this.width * 0.12, this.width * 0.88);
            b.y = clamp(b.y + uy, bMinY, bMaxY);
          }
        }
      }
    }
  }

  /**
   * Computes exact target (x, y) for herbs inside `sweet` or `bitter`:
   * - pure `sweet`: top & top-left
   * - pure `bitter`: top & top-right
   * - `sweet` + `bitter`: right of `sweet` / left of `bitter`
   * - `sweet + xxx` or `bitter + xxx`: bottom of group, pulled toward `xxx` center for accuracy
   */
  _computeSweetOrBitterTarget(groupKey, flavors, center, side, subIdx, subTotal, otherFlavor, natNorm) {
    const hasSweet = flavors.includes("sweet");
    const hasBitter = flavors.includes("bitter");
    const isSingle = flavors.length === 1;
    const step = side + 2.5;

    if (groupKey === "sweet") {
      if (isSingle) {
        const cols = Math.max(2, Math.ceil(Math.sqrt(subTotal * 1.3)));
        const col = subIdx % cols;
        const row = Math.floor(subIdx / cols);
        const rows = Math.ceil(subTotal / cols);
        const blockW = Math.min(cols, subTotal) * step;
        const blockH = rows * step;

        return {
          subRole: "pure-top-left",
          x: center.x - blockW - 6 + col * step + side * 0.5 + natNorm * 3.5,
          y: center.y - blockH - 4 + row * step + side * 0.5,
        };
      }

      if (hasBitter) {
        const col = subIdx % 2;
        const row = Math.floor(subIdx / 2);
        const rows = Math.ceil(subTotal / 2);
        return {
          subRole: "sweet-bitter-right",
          x: center.x + 14 + col * step,
          y: center.y - (rows * step) * 0.5 + row * step + side * 0.5,
        };
      }

      // `sweet + xxx`: bottom of sweet group, shifted accurately toward `xxx` flavor center
      const xxxCenter = this.flavorCenters.get(otherFlavor);
      const dirToXxx = xxxCenter ? clamp((xxxCenter.x - center.x) / (this.width * 0.35), -1, 1) : 0;
      const baseBottomX = center.x + dirToXxx * Math.max(28, side * 2.6);
      const baseBottomY = center.y + 18 + (xxxCenter && xxxCenter.y > center.y ? 6 : 0);

      const localCol = (subIdx % 3) - 1;
      const localRow = Math.floor(subIdx / 3);
      return {
        subRole: "sweet-other-bottom",
        x: baseBottomX + localCol * step,
        y: baseBottomY + localRow * step + side * 0.5,
      };
    }

    // `groupKey === "bitter"`
    if (isSingle) {
      const cols = Math.max(2, Math.ceil(Math.sqrt(subTotal * 1.3)));
      const col = subIdx % cols;
      const row = Math.floor(subIdx / cols);
      const rows = Math.ceil(subTotal / cols);
      const blockH = rows * step;

      return {
        subRole: "pure-top-right",
        x: center.x + 6 + col * step + side * 0.5 + natNorm * 3.5,
        y: center.y - blockH - 4 + row * step + side * 0.5,
      };
    }

    if (hasSweet) {
      const col = subIdx % 2;
      const row = Math.floor(subIdx / 2);
      const rows = Math.ceil(subTotal / 2);
      return {
        subRole: "bitter-sweet-left",
        x: center.x - 14 - (2 - col) * step + side * 0.5,
        y: center.y - (rows * step) * 0.5 + row * step + side * 0.5,
      };
    }

    // `bitter + xxx`: bottom of bitter group, shifted accurately toward `xxx` flavor center
    const xxxCenter = this.flavorCenters.get(otherFlavor);
    const dirToXxx = xxxCenter ? clamp((xxxCenter.x - center.x) / (this.width * 0.35), -1, 1) : 0;
    const baseBottomX = center.x + dirToXxx * Math.max(28, side * 2.6);
    const baseBottomY = center.y + 18 + (xxxCenter && xxxCenter.y > center.y ? 6 : 0);

    const localCol = (subIdx % 3) - 1;
    const localRow = Math.floor(subIdx / 3);
    return {
      subRole: "bitter-other-bottom",
      x: baseBottomX + localCol * step,
      y: baseBottomY + localRow * step + side * 0.5,
    };
  }

  _initSimulation(leaves) {
    const { width, height } = this;
    const cx = width * 0.5;
    const cy = height * 0.52;
    const maxNatureIdx = Math.max(1, NATURE_CONFIG.length - 1);

    const sortedLeaves = [...leaves].sort((a, b) => {
      const ga = this._resolveGroupKey(a.data.flavors);
      const gb = this._resolveGroupKey(b.data.flavors);
      if (ga !== gb) return d3.ascending(ga, gb);

      const na = NATURE_ORDER.get(a.data.nature) ?? 5;
      const nb = NATURE_ORDER.get(b.data.nature) ?? 5;
      return na - nb || b.cabSide - a.cabSide || d3.ascending(a.data.englat, b.data.englat);
    });

    const subRoleTotals = new Map();
    sortedLeaves.forEach((leaf) => {
      const flavors = leaf.data.flavors?.length ? leaf.data.flavors : ["bland"];
      const grp = this._resolveGroupKey(flavors);
      if (grp === "sweet" || grp === "bitter") {
        const hasSweet = flavors.includes("sweet");
        const hasBitter = flavors.includes("bitter");
        const isSingle = flavors.length === 1;
        const roleKey = isSingle
          ? `${grp}:pure`
          : hasSweet && hasBitter
            ? `${grp}:sweet-bitter`
            : `${grp}:other:${this._getOtherFlavor(flavors, grp)}`;
        subRoleTotals.set(roleKey, (subRoleTotals.get(roleKey) || 0) + 1);
      }
    });

    const subRoleSeen = new Map();
    const otherGroupSeen = new Map();

    const nodes = sortedLeaves.map((leaf, nodeIdx) => {
      const side = leaf.cabSide;
      const flavors = leaf.data.flavors?.length ? leaf.data.flavors : ["bland"];
      const groupKey = this._resolveGroupKey(flavors);
      const center = this.flavorCenters.get(groupKey) || { x: cx, y: cy };

      const natIdx = NATURE_ORDER.get(leaf.data.nature) ?? 5;
      const natNorm = natIdx / maxNatureIdx - 0.5;

      let targetX, targetY, subRole = "other-flavor";

      if (groupKey === "sweet" || groupKey === "bitter") {
        const hasSweet = flavors.includes("sweet");
        const hasBitter = flavors.includes("bitter");
        const isSingle = flavors.length === 1;
        const otherFlavor = !isSingle ? this._getOtherFlavor(flavors, groupKey) : null;

        const roleKey = isSingle
          ? `${groupKey}:pure`
          : hasSweet && hasBitter
            ? `${groupKey}:sweet-bitter`
            : `${groupKey}:other:${otherFlavor}`;

        const subIdx = subRoleSeen.get(roleKey) || 0;
        subRoleSeen.set(roleKey, subIdx + 1);
        const subTotal = subRoleTotals.get(roleKey) || 1;

        const pt = this._computeSweetOrBitterTarget(
          groupKey,
          flavors,
          center,
          side,
          subIdx,
          subTotal,
          otherFlavor,
          natNorm
        );
        subRole = pt.subRole;
        targetX = pt.x;
        targetY = pt.y;
      } else {
        const idx = otherGroupSeen.get(groupKey) || 0;
        otherGroupSeen.set(groupKey, idx + 1);

        const cols = 4;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const step = side + 2.5;

        targetX = center.x + (col - (cols - 1) * 0.5) * step + natNorm * 8;
        targetY = center.y + row * step;
      }

      targetX = clamp(targetX, 18 + side * 0.5, width - 18 - side * 0.5);
      targetY = clamp(targetY, 34 + side * 0.5, height - 18 - side * 0.5);

      return {
        key: leaf.data.englat,
        nature: leaf.data.nature,
        natIdx,
        groupKey,
        subRole,
        side,
        collideR: side * 0.56 + 1.2,
        targetX,
        targetY,
        phaseX: (nodeIdx * 1.73) % (Math.PI * 2),
        phaseY: (nodeIdx * 2.91) % (Math.PI * 2),
        freqX: 0.0006 + (nodeIdx % 7) * 0.0001,
        freqY: 0.00055 + (nodeIdx % 5) * 0.00011,
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
      };
    });

    const groupRepulsionForce = (alpha) => {
      const k = 0.42 * Math.max(alpha, 0.14);

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (a.fx != null) continue;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (a.groupKey === b.groupKey) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minDist = a.collideR + b.collideR + 32;
          if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) continue;

          const dist = Math.hypot(dx, dy) || 1;
          if (dist < minDist) {
            const push = ((minDist - dist) / minDist) * k;
            const ux = (dx / dist) * push;
            const uy = (dy / dist) * push;
            a.vx -= ux;
            a.vy -= uy;
            if (b.fx == null) {
              b.vx += ux;
              b.vy += uy;
            }
          }
        }
      }
    };

    const viewportBoundsForce = () => {
      for (const n of nodes) {
        if (n.fx != null) continue;
        const pad = n.side * 0.5 + 8;
        if (n.x < pad) n.vx += (pad - n.x) * 0.45;
        else if (n.x > width - pad) n.vx += (width - pad - n.x) * 0.45;

        if (n.y < pad + 18) n.vy += (pad + 18 - n.y) * 0.45;
        else if (n.y > height - pad) n.vy += (height - pad - n.y) * 0.45;
      }
    };

    let driftActive = false;

    const waterCurrentForce = () => {
      if (!driftActive) return;
      const now = performance.now();
      for (const n of nodes) {
        if (n.fx != null) continue;
        n.vx += Math.sin(now * n.freqX + n.phaseX) * 0.012;
        n.vy += Math.cos(now * n.freqY + n.phaseY) * 0.012;
      }
    };

    this.sim = d3
      .forceSimulation(nodes)
      .velocityDecay(0.70)
      .alphaDecay(0.02)
      .force("x", d3.forceX((d) => d.targetX).strength(0.32))
      .force("y", d3.forceY((d) => d.targetY).strength(0.32))
      .force("collide", d3.forceCollide().radius((d) => d.collideR).strength(0.84).iterations(3))
      .force("groupGap", groupRepulsionForce)
      .force("bounds", viewportBoundsForce)
      .force("water", waterCurrentForce)
      .stop();

    for (let i = 0; i < 200; i++) this.sim.tick();

    driftActive = true;
    this.nodeByKey = new Map(nodes.map((n) => [n.key, n]));

    this.sim.on("tick", () => {
      if (this.isRunning && this.sim.alpha() < 0.03) {
        this.sim.alpha(0.03);
      }
      this._syncClusterOverlay();
      this.onTick?.();
    });
  }

  /** Renders a light dotted circle (sized by group amount) + title for each flavor group. */
  _renderClusterOverlay(flavors) {
    this.labelsLayer.selectAll("*").remove();

    const maxCount = Math.max(1, d3.max(Array.from(this.groupCounts.values())) || 1);

    const groups = this.labelsLayer
      .selectAll("g.flavor-cluster-group")
      .data(flavors, (f) => f)
      .join("g")
      .attr("class", (f) =>
        `flavor-cluster-group${HIGHLIGHT_FLAVORS.has(f) ? " is-highlight-flavor" : ""}`
      );

    groups
      .append("circle")
      .attr("class", "flavor-group-dotted-circle")
      .attr("r", (f) => {
        const count = this.groupCounts.get(f) || 1;
        const norm = Math.sqrt(count) / Math.sqrt(maxCount);
        return lerp(26, 78, norm);
      });

    groups
      .append("text")
      .attr("class", "flavor-cluster-title")
      .attr("text-anchor", "middle")
      .text((f) => f);

    this._syncClusterOverlay();
  }

  _syncClusterOverlay() {
    if (!this.labelsLayer) return;

    const boundsByGroup = new Map();
    this.nodeByKey.forEach((n) => {
      const gKey = n.groupKey;
      const cur = boundsByGroup.get(gKey) || { sumX: 0, sumY: 0, count: 0, minY: Infinity };
      cur.sumX += n.x;
      cur.sumY += n.y;
      cur.count += 1;
      cur.minY = Math.min(cur.minY, n.y - n.side * 0.5);
      boundsByGroup.set(gKey, cur);
    });

    this.labelsLayer.selectAll("g.flavor-cluster-group").each((f, i, nodes) => {
      const b = boundsByGroup.get(f);
      const fallback = this.flavorCenters.get(f) || { x: this.width * 0.5, y: this.height * 0.5 };
      const cx = b && b.count ? b.sumX / b.count : fallback.x;
      const cy = b && b.count ? b.sumY / b.count : fallback.y;
      const topY = b && b.count ? b.minY : cy - 20;

      const g = d3.select(nodes[i]);
      g.select(".flavor-group-dotted-circle").attr("cx", cx).attr("cy", cy);
      g.select(".flavor-cluster-title")
        .attr("x", cx)
        .attr("y", Math.max(14, topY - 8));
    });
  }
}