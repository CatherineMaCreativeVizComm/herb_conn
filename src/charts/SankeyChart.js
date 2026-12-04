import * as d3 from "d3";
import { URLS, FLAVOR_ORDER, NATURE_ORDER, natureColorScale } from "../constants.js";
import { clamp, lerp, sqrtNorm, bindImageFallback } from "../utils.js";

const NETWORK_SQUARE_SCALE = 0.82;
const MIN_TEA_RADIUS = 13;
const MAX_TEA_RADIUS = 24;
const UNIFORM_LINK_WIDTH = 1.35;

const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

// Balanced macro slots inside a 5:3 stage so flavor groups have breathing room
const FLAVOR_ANCHOR_SLOTS = [
  { x: 0.22, y: 0.24 },
  { x: 0.50, y: 0.20 },
  { x: 0.78, y: 0.24 },
  { x: 0.18, y: 0.74 },
  { x: 0.42, y: 0.78 },
  { x: 0.66, y: 0.78 },
  { x: 0.84, y: 0.72 },
];

export class SankeyChart {
  constructor({ defs, sankeyLayer, drawerLayer, teasLayer, onTick, bindDrag }) {
    this.defs = defs;
    this.sankeyLayer = sankeyLayer;
    this.drawerLayer = drawerLayer;
    this.teasLayer = teasLayer;
    this.onTick = onTick;
    this.bindDrag = bindDrag;

    this.labelsGroup = sankeyLayer.append("g").attr("class", "flavor-net-labels");
    this.linksGroup = sankeyLayer.append("g").attr("class", "flavor-net-links");

    this.isDraggable = true;
    this.width = 0;
    this.height = 0;
    this.flavorCenters = new Map();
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

    const presentFlavors = new Set(
      (leaves || []).flatMap((d) => (d.data?.flavors?.length ? [d.data.flavors[0]] : ["bland"]))
    );
    const flavors = [
      ...FLAVOR_ORDER.filter((f) => presentFlavors.has(f)),
      ...[...presentFlavors].filter((f) => !FLAVOR_ORDER.includes(f)).sort(),
    ];

    this._ensureCupShadowFilter();
    this._computeFlavorCenters(flavors, leaves || []);
    this._initSimulation(leaves || [], teas || [], rawLinks || []);
    this._renderLabels(flavors);
    this._renderLinks();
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

  setOpacity(opacity) {
    this.sankeyLayer.style("opacity", safeNum(opacity, 0));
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

  syncPositions(curTeaCenters, curHerbCenters) {
    const fallbackX = safeNum(this.width * 0.5, 0);
    const fallbackY = safeNum(this.height * 0.5, 0);

    this._syncLabelPositions();

    this.linksGroup.selectAll("line.flavor-net-link").each(function (l) {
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
    this.linksGroup
      .selectAll(".flavor-net-link")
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
    this.linksGroup
      .selectAll(".flavor-net-link")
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
    this.linksGroup
      .selectAll(".flavor-net-link")
      .classed("is-dimmed", false)
      .classed("is-active", false);
  }

  destroy() {
    this.sleep();
    this.sim = null;
  }

  // --------------------------------------------------------------------------
  // Internal Force Network Builders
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

  _computeFlavorCenters(flavors, leaves) {
    this.flavorCenters.clear();

    const counts = new Map(flavors.map((f) => [f, 0]));
    leaves.forEach((l) => {
      const f0 = l.data?.flavors?.[0] || "bland";
      counts.set(f0, (counts.get(f0) || 0) + 1);
    });

    flavors.forEach((f, i) => {
      const slot = FLAVOR_ANCHOR_SLOTS[i % FLAVOR_ANCHOR_SLOTS.length];
      const angle = (i / Math.max(1, flavors.length)) * Math.PI * 2 - Math.PI * 0.5;
      const fx =
        i < FLAVOR_ANCHOR_SLOTS.length
          ? slot.x * this.width
          : this.width * (0.5 + Math.cos(angle) * 0.34);
      const fy =
        i < FLAVOR_ANCHOR_SLOTS.length
          ? slot.y * this.height
          : this.height * (0.5 + Math.sin(angle) * 0.32);

      this.flavorCenters.set(f, {
        flavor: f,
        x: clamp(fx, this.width * 0.12, this.width * 0.88),
        y: clamp(fy, this.height * 0.15, this.height * 0.86),
        count: counts.get(f) || 0,
      });
    });
  }

  _initSimulation(leaves, teas, rawLinks) {
    const { width, height } = this;
    const centerX = width * 0.5;
    const centerY = height * 0.5;

    const maxRx = Math.max(140, width * 0.42);
    const maxRy = Math.max(100, height * 0.38);

    const minHerbCount = Math.max(0, d3.min(teas, (t) => safeNum(t.herbCount, 1)) ?? 1);
    const maxHerbCount = Math.max(minHerbCount + 1, d3.max(teas, (t) => safeNum(t.herbCount, 1)) ?? 1);

    const sortedLeaves = [...leaves].sort((a, b) => {
      const fa = a.data?.flavors?.[0] || "bland";
      const fb = b.data?.flavors?.[0] || "bland";
      if (fa !== fb) return d3.ascending(fa, fb);
      const na = NATURE_ORDER.get(a.data?.nature) ?? 5;
      const nb = NATURE_ORDER.get(b.data?.nature) ?? 5;
      return na - nb || d3.ascending(a.data?.englat || "", b.data?.englat || "");
    });

    const flavorSeenIdx = new Map();

    const herbNodes = sortedLeaves.map((leaf, leafIdx) => {
      const side = Math.max(4, safeNum(leaf.cabSide, 12) * NETWORK_SQUARE_SCALE);
      const primaryFlavor = leaf.data?.flavors?.[0] || "bland";
      const anchor = this.flavorCenters.get(primaryFlavor) || { x: centerX, y: centerY };

      const idx = flavorSeenIdx.get(primaryFlavor) || 0;
      flavorSeenIdx.set(primaryFlavor, idx + 1);
      const goldenAngle = idx * 2.399963;
      const spread = 14 + Math.sqrt(idx) * (side * 0.65);

      const hintX = safeNum(
        clamp(anchor.x + Math.cos(goldenAngle) * spread + (leafIdx % 2 === 0 ? 2 : -2), side, width - side),
        centerX
      );
      const hintY = safeNum(
        clamp(anchor.y + Math.sin(goldenAngle) * spread, side + 18, height - side),
        centerY
      );

      return {
        id: `herb:${leaf.data.englat}`,
        nodeType: "herb",
        key: leaf.data.englat,
        nature: leaf.data?.nature || "neutral",
        primaryFlavor,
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

    this.teaNodes = teas.map((tea, teaIdx) => {
      let sumX = 0, sumY = 0, sumW = 0;
      (tea.formula || []).forEach((f) => {
        const hn = this.herbNodeByKey.get(f.englat);
        if (!hn) return;
        const w = f.isDefault ? 0.2 : Math.max(0.25, safeNum(f.proportion, 0.25));
        sumX += hn.x * w;
        sumY += hn.y * w;
        sumW += w;
      });

      const hCount = Math.max(0, safeNum(tea.herbCount, 1));
      const normRadius = safeNum(sqrtNorm(hCount, minHerbCount, maxHerbCount), 0.5);
      const r = safeNum(lerp(MIN_TEA_RADIUS, MAX_TEA_RADIUS, normRadius), MIN_TEA_RADIUS);

      const fallbackAngle = (teaIdx / Math.max(1, teas.length)) * Math.PI * 2;
      const seedX = sumW > 0 ? lerp(centerX, sumX / sumW, 0.72) : centerX + Math.cos(fallbackAngle) * 90;
      const seedY = sumW > 0 ? lerp(centerY, sumY / sumW, 0.72) : centerY + Math.sin(fallbackAngle) * 70;

      const targetX = safeNum(clamp(seedX, r + 12, width - r - 12), centerX);
      const targetY = safeNum(clamp(seedY, r + 22, height - r - 12), centerY);

      return {
        id: `tea:${tea.name}`,
        nodeType: "tea",
        key: tea.name,
        teaData: tea,
        r,
        collideR: r + 14,
        targetX,
        targetY,
        groupX: targetX,
        groupY: targetY,
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
      };
    });

    this.teaNodeByKey = new Map(this.teaNodes.map((t) => [t.key, t]));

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
        const topPad = pad + (n.nodeType === "herb" ? 14 : 0);
        const maxX = Math.max(pad, width - pad);
        const maxY = Math.max(topPad, height - pad);

        if (n.x < pad + cushion) {
          n.vx += ((pad + cushion - n.x) / cushion) * 0.9;
        } else if (n.x > maxX - cushion) {
          n.vx -= ((n.x - (maxX - cushion)) / cushion) * 0.9;
        }

        if (n.y < topPad + cushion) {
          n.vy += ((topPad + cushion - n.y) / cushion) * 1.1;
        } else if (n.y > maxY - cushion) {
          n.vy -= ((n.y - (maxY - cushion)) / cushion) * 1.1;
        }

        n.x = clamp(n.x, pad, maxX);
        n.y = clamp(n.y, topPad, maxY);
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
        "flavorGroupX",
        d3
          .forceX((d) => (d.nodeType === "herb" ? safeNum(d.groupX, centerX) : centerX))
          .strength((d) => (d.nodeType === "herb" ? 0.095 : 0.02))
      )
      .force(
        "flavorGroupY",
        d3
          .forceY((d) => (d.nodeType === "herb" ? safeNum(d.groupY, centerY) : centerY))
          .strength((d) => (d.nodeType === "herb" ? 0.12 : 0.028))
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

  _renderLabels(flavors) {
    this.labelsGroup.selectAll("*").remove();

    this.labelsGroup
      .selectAll("text.flavor-net-group-label")
      .data(flavors, (f) => f)
      .join("text")
      .attr("class", "flavor-net-group-label")
      .attr("text-anchor", "middle")
      .text((f) => f);

    this._syncLabelPositions();
  }

  _syncLabelPositions() {
    const stats = new Map();
    this.herbNodeByKey.forEach((n) => {
      const f = n.primaryFlavor;
      const cur = stats.get(f) || { sumX: 0, count: 0, minY: Infinity };
      cur.sumX += safeNum(n.x, this.width * 0.5);
      cur.count += 1;
      cur.minY = Math.min(cur.minY, safeNum(n.y, this.height * 0.5) - safeNum(n.side, 12) * 0.5);
      stats.set(f, cur);
    });

    this.labelsGroup.selectAll("text.flavor-net-group-label").each((f, i, els) => {
      const s = stats.get(f);
      const fallback = this.flavorCenters.get(f) || { x: this.width * 0.5, y: this.height * 0.5 };
      const lx = s && s.count ? s.sumX / s.count : fallback.x;
      const ly = Math.max(14, (s && s.count ? s.minY : fallback.y - 16) - 6);

      d3.select(els[i]).attr("x", lx).attr("y", ly);
    });
  }

  _renderLinks() {
    const fallbackX = safeNum(this.width * 0.5, 0);
    const fallbackY = safeNum(this.height * 0.5, 0);

    this.linksGroup
      .selectAll("line.flavor-net-link")
      .data(this.links, (d) => `${d.teaName}|${d.englat}`)
      .join("line")
      .attr("class", "flavor-net-link")
      .attr("stroke", (d) => natureColorScale(d.nature))
      .attr("stroke-width", UNIFORM_LINK_WIDTH)
      .attr("x1", (d) => safeNum(d.source?.x, fallbackX))
      .attr("y1", (d) => safeNum(d.source?.y, fallbackY))
      .attr("x2", (d) => safeNum(d.target?.x, fallbackX))
      .attr("y2", (d) => safeNum(d.target?.y, fallbackY));
  }
}