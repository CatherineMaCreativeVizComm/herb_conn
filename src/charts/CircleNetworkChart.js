import * as d3 from "d3";
import {
  URLS,
  NATURE_CONFIG,
  NATURE_ORDER,
  natureColorScale,
} from "../constants.js";
import { clamp, lerp, sqrtNorm, bindImageFallback } from "../utils.js";

const NETWORK_SQUARE_SCALE = 0.82;
const MIN_TEA_RADIUS = 13;
const MAX_TEA_RADIUS = 24;
const UNIFORM_LINK_WIDTH = 1.35;

const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

export class CircleNetworkChart {
  constructor({ defs, linksLayer, teasLayer, drawerLayer, onTick, onTeaHover, onTeaLeave, bindDrag }) {
    this.defs = defs;
    this.linksLayer = linksLayer;
    this.teasLayer = teasLayer;
    this.drawerLayer = drawerLayer;
    this.onTick = onTick;
    this.onTeaHover = onTeaHover;
    this.onTeaLeave = onTeaLeave;
    this.bindDrag = bindDrag;

    this.width = 0;
    this.height = 0;
    this.herbNodeByKey = new Map();
    this.teaNodeByKey = new Map();
    this.teaNodes = [];
    this.links = [];
    this.sim = null;
    this.isRunning = false;
  }

  build(leaves, teas, rawLinks, maxNetWidth, maxViewportHeight) {
    this.destroy();

    const vw = document.documentElement.clientWidth || window.innerWidth || 800;
    const vh = window.innerHeight || 600;
    const candidateW = Math.min(safeNum(maxNetWidth, vw * 0.9), vw * 0.9);
    const maxWFromVh = safeNum(maxViewportHeight, vh * 0.9) / 0.6;
    this.width = Math.max(280, safeNum(Math.min(candidateW, maxWFromVh), 600));
    this.height = this.width * (3 / 5); // 5:3 aspect ratio

    this._ensureCupShadowFilter();
    this._initSimulation(leaves || [], teas || [], rawLinks || []);
    this._renderDOM();
  }

  getHerbBox(englat) {
    const n = this.herbNodeByKey.get(englat);
    if (!n) return null;
    const side = safeNum(n.side, 12);
    return {
      x0: safeNum(n.x, this.width * 0.5) - side * 0.5,
      y0: safeNum(n.y, this.height * 0.5) - side * 0.5,
      side,
    };
  }

  getTeaPos(teaName) {
    const n = this.teaNodeByKey.get(teaName);
    if (!n) return null;
    return {
      x: safeNum(n.x, this.width * 0.5),
      y: safeNum(n.y, this.height * 0.5),
      r: safeNum(n.r, MIN_TEA_RADIUS),
    };
  }

  getDragNode(englat) {
    return this.herbNodeByKey.get(englat) || null;
  }

  setVisibility(linksOpacity, teasOpacity, teasInteractive) {
    this.linksLayer.style("opacity", safeNum(linksOpacity, 0));
    this.teasLayer
      .style("opacity", safeNum(teasOpacity, 0))
      .style("pointer-events", teasInteractive ? "auto" : "none");
  }

  syncPositions(curTeaCenters, curHerbCenters) {
    const fallbackX = safeNum(this.width * 0.5, 0);
    const fallbackY = safeNum(this.height * 0.5, 0);

    this.teasLayer.selectAll("g.tea-node").attr("transform", (d) => {
      const tc = curTeaCenters?.get(d.key);
      const tx = safeNum(tc?.x, safeNum(d.x, fallbackX));
      const ty = safeNum(tc?.y, safeNum(d.y, fallbackY));
      return `translate(${tx}, ${ty})`;
    });

    this.linksLayer.selectAll("line.tea-herb-link").each(function (l) {
      const tc = curTeaCenters?.get(l.teaName);
      const hc = curHerbCenters?.get(l.englat);

      const x1 = safeNum(tc?.x, safeNum(l.source?.x, fallbackX));
      const y1 = safeNum(tc?.y, safeNum(l.source?.y, fallbackY));
      const x2 = safeNum(hc?.cx ?? hc?.x, safeNum(l.target?.x, fallbackX));
      const y2 = safeNum(hc?.cy ?? hc?.y, safeNum(l.target?.y, fallbackY));

      d3.select(this)
        .attr("x1", x1)
        .attr("y1", y1)
        .attr("x2", x2)
        .attr("y2", y2);
    });
  }

  highlightByHerb(herbData) {
    const connectedTeas = new Set(herbData.teas || []);
    this.linksLayer
      .selectAll(".tea-herb-link")
      .classed("is-active", (l) => l.englat === herbData.englat)
      .classed("is-dimmed", (l) => l.englat !== herbData.englat);
    this.drawerLayer
      .selectAll(".herb-drawer")
      .classed("is-dimmed", (h) => h.data.englat !== herbData.englat);
    this.teasLayer
      .selectAll(".tea-node")
      .classed("is-dimmed", (t) => !connectedTeas.has(t.key));
  }

  highlightByTea(teaNode) {
    const connectedHerbs = new Set((teaNode.teaData?.formula || []).map((f) => f.englat));
    this.linksLayer
      .selectAll(".tea-herb-link")
      .classed("is-active", (l) => l.teaName === teaNode.key)
      .classed("is-dimmed", (l) => l.teaName !== teaNode.key);
    this.drawerLayer
      .selectAll(".herb-drawer")
      .classed("is-dimmed", (h) => !connectedHerbs.has(h.data.englat));
    this.teasLayer
      .selectAll(".tea-node")
      .classed("is-dimmed", (t) => t.key !== teaNode.key);
  }

  clearHighlight() {
    this.linksLayer.selectAll(".tea-herb-link").classed("is-dimmed", false).classed("is-active", false);
    this.drawerLayer.selectAll(".herb-drawer").classed("is-dimmed", false);
    this.teasLayer.selectAll(".tea-node").classed("is-dimmed", false);
  }

  wake(alpha = 0.14) {
    if (this.isRunning || !this.sim) return;
    this.isRunning = true;
    this.sim.alpha(Math.max(this.sim.alpha(), alpha)).restart();
  }

  sleep() {
    if (!this.sim) return;
    this.isRunning = false;
    this.sim.alphaTarget(0).stop();
  }

  reheat(target = 0.14) {
    if (!this.sim) return;
    this.isRunning = true;
    this.sim.alphaTarget(target).restart();
  }

  coolDown() {
    this.sim?.alphaTarget(0);
  }

  destroy() {
    this.sleep();
    this.sim = null;
  }

  // --------------------------------------------------------------------------
  // Internal Builders
  // --------------------------------------------------------------------------

  _ensureCupShadowFilter() {
    if (!this.defs) return;
    const filter = this.defs
      .selectAll("filter#teaCupShadow")
      .data([null])
      .join("filter")
      .attr("id", "teaCupShadow")
      .attr("x", "-35%")
      .attr("y", "-25%")
      .attr("width", "175%")
      .attr("height", "185%");

    filter.selectAll("*").remove();
    filter
      .append("feDropShadow")
      .attr("dx", "0")
      .attr("dy", "4.5")
      .attr("stdDeviation", "3.2")
      .attr("flood-color", "#1a140c")
      .attr("flood-opacity", "0.28");
  }

  _getDominantNature(tea) {
    if (!tea.formula?.length) return "neutral";
    let best = tea.formula[0];
    for (const item of tea.formula) {
      if (safeNum(item.arcProp, 0) > safeNum(best.arcProp, 0)) {
        best = item;
      }
    }
    return best?.nature || "neutral";
  }

  _initSimulation(leaves, teas, rawLinks) {
    const { width, height } = this;
    const centerX = width * 0.5;
    const centerY = height * 0.5;

    const presentNatures = new Set(leaves.map((l) => l.data?.nature || "neutral"));
    const teaDomNature = new Map(teas.map((t) => [t.name, this._getDominantNature(t)]));
    teaDomNature.forEach((nat) => presentNatures.add(nat));

    const hasNatureOrderSet = NATURE_ORDER instanceof Set;
    const orderedNatures = [
      ...NATURE_CONFIG.map((d) => d.key).filter((k) => presentNatures.has(k)),
      ...[...presentNatures]
        .filter((k) => (hasNatureOrderSet ? !NATURE_ORDER.has(k) : !NATURE_CONFIG.some((d) => d.key === k)))
        .sort(),
    ];

    const teaCountByNat = d3.rollup(teas, (v) => v.length, (t) => teaDomNature.get(t.name));
    const herbCountByNat = d3.rollup(leaves, (v) => v.length, (l) => l.data?.nature || "neutral");

    const sectorWeight = (nat) =>
      Math.max(2.5, (teaCountByNat.get(nat) || 0) * 1.8 + (herbCountByNat.get(nat) || 0) * 0.35);

    const totalSectorWeight = d3.sum(orderedNatures, sectorWeight) || 1;
    const natureSector = new Map();
    let angleCursor = -Math.PI * 0.92;
    const fullSweep = Math.PI * 1.92;

    orderedNatures.forEach((nat) => {
      const span = (sectorWeight(nat) / totalSectorWeight) * fullSweep;
      natureSector.set(nat, { mid: angleCursor + span * 0.5, span });
      angleCursor += span;
    });

    const maxRx = Math.max(140, width * 0.42);
    const maxRy = Math.max(100, height * 0.38);

    const minHerbCount = Math.max(0, d3.min(teas, (t) => safeNum(t.herbCount, 1)) ?? 1);
    const maxHerbCount = Math.max(minHerbCount + 1, d3.max(teas, (t) => safeNum(t.herbCount, 1)) ?? 1);

    const teasByNature = d3.group(teas, (t) => teaDomNature.get(t.name));
    teasByNature.forEach((group) => {
      group.sort((a, b) => safeNum(a.herbCount, 0) - safeNum(b.herbCount, 0) || d3.ascending(a.name, b.name));
    });

    const teaNatSlot = new Map();
    teasByNature.forEach((group) => {
      group.forEach((t, idx) => teaNatSlot.set(t.name, { idx, total: group.length }));
    });

    this.teaNodes = teas.map((tea, teaIdx) => {
      const domNature = teaDomNature.get(tea.name);
      const sector = natureSector.get(domNature) || { mid: 0, span: 0.4 };
      const { idx, total } = teaNatSlot.get(tea.name) || { idx: teaIdx, total: Math.max(1, teas.length) };

      const hCount = Math.max(0, safeNum(tea.herbCount, 1));
      const normRadius = safeNum(sqrtNorm(hCount, minHerbCount, maxHerbCount), 0.5);
      const r = safeNum(lerp(MIN_TEA_RADIUS, MAX_TEA_RADIUS, normRadius), MIN_TEA_RADIUS);

      // Clamp countNorm to [0, 1] so Math.pow never receives a negative base
      const countNorm =
        maxHerbCount === minHerbCount
          ? 0.5
          : clamp((hCount - minHerbCount) / (maxHerbCount - minHerbCount), 0, 1);
      const radialFrac = lerp(0.18, 0.78, Math.pow(safeNum(countNorm, 0.5), 0.85));

      const fanOffset =
        total === 1 ? 0 : (((idx * 0.618034) % 1) - 0.5) * Math.min(sector.span * 0.85, 0.85);
      const angle = sector.mid + fanOffset + ((teaIdx % 3) - 1) * 0.08;

      const targetX = safeNum(centerX + Math.cos(angle) * maxRx * radialFrac, centerX);
      const targetY = safeNum(centerY + Math.sin(angle) * maxRy * radialFrac, centerY);

      return {
        id: `tea:${tea.name}`,
        nodeType: "tea",
        key: tea.name,
        teaData: tea,
        dominantNature: domNature,
        r,
        collideR: r + 14,
        targetX,
        targetY,
        groupX: targetX, // Required by d3.forceX("natureGroupX")
        groupY: targetY, // Required by d3.forceY("natureGroupY")
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
      };
    });

    this.teaNodeByKey = new Map(this.teaNodes.map((t) => [t.key, t]));

    const herbSeenIdx = new Map();
    const herbNodes = leaves.map((leaf, leafIdx) => {
      const side = Math.max(4, safeNum(leaf.cabSide, 12) * NETWORK_SQUARE_SCALE);
      const nat = leaf.data?.nature || "neutral";
      const sector = natureSector.get(nat) || { mid: 0, span: 0.4 };

      const idx = herbSeenIdx.get(nat) || 0;
      herbSeenIdx.set(nat, idx + 1);
      const groupTotal = Math.max(1, herbCountByNat.get(nat) || 1);

      const localT = groupTotal === 1 ? 0 : idx / (groupTotal - 1) - 0.5;
      const angle = sector.mid + localT * Math.min(sector.span * 0.82, 0.8) + (leafIdx % 2 === 0 ? 0.03 : -0.03);
      const radialFrac = 0.42 + (idx % 4) * 0.13;

      const hintX = safeNum(centerX + Math.cos(angle) * maxRx * radialFrac, centerX);
      const hintY = safeNum(centerY + Math.sin(angle) * maxRy * radialFrac, centerY);

      return {
        id: `herb:${leaf.data.englat}`,
        nodeType: "herb",
        key: leaf.data.englat,
        nature: nat,
        side,
        collideR: side * 0.62 + 4,
        targetX: hintX,
        targetY: hintY,
        groupX: hintX,
        groupY: hintY,
        x: hintX,
        y: hintY,
        vx: 0,
        vy: 0,
      };
    });

    this.herbNodeByKey = new Map(herbNodes.map((h) => [h.key, h]));

    const allNodes = [...this.teaNodes, ...herbNodes];
    const nodeById = new Map(allNodes.map((n) => [n.id, n]));

    this.links = rawLinks
      .map((l) => {
        const source = nodeById.get(`tea:${l.teaName}`);
        const target = nodeById.get(`herb:${l.englat}`);
        return source && target
          ? { ...l, source, target, strokeWidth: UNIFORM_LINK_WIDTH }
          : null;
      })
      .filter(Boolean);

    const teaCharge = -135;
    const herbCharge = -32;
    const totalQ = Math.max(
      1,
      this.teaNodes.length * Math.abs(teaCharge) + herbNodes.length * Math.abs(herbCharge)
    );

    const baseGravityX = (2 * totalQ) / (maxRx * (maxRx + maxRy));
    const baseGravityY = (2 * totalQ) / (maxRy * (maxRx + maxRy));
    const gravityX = safeNum(baseGravityX * 0.5, 0.04);
    const gravityY = safeNum(Math.max(baseGravityY * 1.1, gravityX * 2.2), 0.08);

    const softViewportBounds = () => {
      const cushion = 38;
      for (const n of allNodes) {
        if (!Number.isFinite(n.vx)) n.vx = 0;
        if (!Number.isFinite(n.vy)) n.vy = 0;
        if (!Number.isFinite(n.x)) n.x = safeNum(n.groupX, centerX);
        if (!Number.isFinite(n.y)) n.y = safeNum(n.groupY, centerY);
        if (n.fx != null || n.fy != null) continue;

        const pad = n.nodeType === "tea" ? safeNum(n.r, MIN_TEA_RADIUS) + 10 : safeNum(n.side, 12) * 0.5 + 7;
        const maxX = Math.max(pad, width - pad);
        const maxY = Math.max(pad, height - pad);

        if (n.x < pad + cushion) {
          n.vx += ((pad + cushion - n.x) / cushion) * 0.9;
        } else if (n.x > maxX - cushion) {
          n.vx -= ((n.x - (maxX - cushion)) / cushion) * 0.9;
        }

        if (n.y < pad + cushion) {
          n.vy += ((pad + cushion - n.y) / cushion) * 1.1;
        } else if (n.y > maxY - cushion) {
          n.vy -= ((n.y - (maxY - cushion)) / cushion) * 1.1;
        }

        n.x = clamp(n.x, pad, maxX);
        n.y = clamp(n.y, pad, maxY);
      }
    };

    this.sim = d3
      .forceSimulation(allNodes)
      .velocityDecay(0.58)
      .alphaDecay(0.022)
      .force(
        "link",
        d3
          .forceLink(this.links)
          .id((d) => d.id)
          .distance((l) => (l.isDefault ? 110 : 84 - safeNum(l.arcProp, 0) * 20))
          .strength((l) => (l.isDefault ? 0.05 : 0.09 + safeNum(l.arcProp, 0) * 0.15))
      )
      .force(
        "charge",
        d3
          .forceManyBody()
          .strength((d) => (d.nodeType === "tea" ? teaCharge : herbCharge))
          .distanceMax(340)
      )
      .force(
        "natureGroupX",
        d3
          .forceX((d) => safeNum(d.groupX ?? d.targetX, centerX))
          .strength((d) => (d.nodeType === "tea" ? 0.085 : 0.02))
      )
      .force(
        "natureGroupY",
        d3
          .forceY((d) => safeNum(d.groupY ?? d.targetY, centerY))
          .strength((d) => (d.nodeType === "tea" ? 0.11 : 0.028))
      )
      .force("gravityX", d3.forceX(centerX).strength(gravityX))
      .force("gravityY", d3.forceY(centerY).strength(gravityY))
      .force(
        "collide",
        d3
          .forceCollide()
          .radius((d) => safeNum(d.collideR, MIN_TEA_RADIUS))
          .strength(0.72)
          .iterations(2)
      )
      .force("bounds", softViewportBounds)
      .stop();

    for (let i = 0; i < 200; i++) this.sim.tick();

    this.sim.on("tick", () => {
      this.onTick?.();
    });
  }

  _renderDOM() {
    const fallbackX = safeNum(this.width * 0.5, 0);
    const fallbackY = safeNum(this.height * 0.5, 0);

    this.linksLayer
      .selectAll("line.tea-herb-link")
      .data(this.links, (d) => `${d.teaName}|${d.englat}`)
      .join("line")
      .attr("class", "tea-herb-link")
      .attr("stroke", (d) => natureColorScale(d.nature))
      .attr("stroke-width", UNIFORM_LINK_WIDTH)
      .attr("x1", (d) => safeNum(d.source?.x, fallbackX))
      .attr("y1", (d) => safeNum(d.source?.y, fallbackY))
      .attr("x2", (d) => safeNum(d.target?.x, fallbackX))
      .attr("y2", (d) => safeNum(d.target?.y, fallbackY));

    this.defs
      .selectAll("clipPath.tea-clip")
      .data(this.teaNodes, (d) => d.key)
      .join("clipPath")
      .attr("class", "tea-clip")
      .attr("id", (_, i) => `tea-clip-${i}`)
      .selectAll("circle")
      .data((d) => [d])
      .join("circle")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("r", (d) => Math.max(4, safeNum(d.r, MIN_TEA_RADIUS)));

    const teaGroups = this.teasLayer
      .selectAll("g.tea-node")
      .data(this.teaNodes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "tea-node");
        g.append("ellipse").attr("class", "tea-table-shadow");
        g.append("circle").attr("class", "tea-circle-bg");
        g.append("image").attr("class", "tea-img");
        return g;
      });

    teaGroups.each(function (d, i) {
      const g = d3.select(this);
      const r = Math.max(4, safeNum(d.r, MIN_TEA_RADIUS));
      const tx = safeNum(d.x, fallbackX);
      const ty = safeNum(d.y, fallbackY);

      g.attr("transform", `translate(${tx}, ${ty})`);
      g.select(".tea-donut-group").remove();

      g.select(".tea-table-shadow")
        .attr("cx", 0)
        .attr("cy", r * 0.42)
        .attr("rx", r * 0.92)
        .attr("ry", r * 0.45);

      g.select(".tea-circle-bg")
        .attr("r", r)
        .attr("filter", "url(#teaCupShadow)");

      const imgSel = g
        .select(".tea-img")
        .attr("href", d.teaData?.teaImg || URLS.defaultTea)
        .attr("x", -r)
        .attr("y", -r)
        .attr("width", r * 2)
        .attr("height", r * 2)
        .attr("preserveAspectRatio", "xMidYMid slice")
        .attr("clip-path", `url(#tea-clip-${i})`);

      bindImageFallback(imgSel.node(), URLS.defaultTea, "href");
    });

    const self = this;
    teaGroups
      .on("mouseenter", function (event, d) {
        self.onTeaHover?.(this, d, event);
      })
      .on("mouseleave", () => {
        self.onTeaLeave?.();
      });

    this.bindDrag?.(teaGroups, {
      isTea: true,
      getNode: (d) => d,
      getPad: (node) => safeNum(node.r, MIN_TEA_RADIUS) + 8,
    });
  }
}