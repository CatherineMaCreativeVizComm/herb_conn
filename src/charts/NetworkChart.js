import * as d3 from "d3";
import {
  URLS,
  NATURE_CONFIG,
  NATURE_ORDER,
  natureColorScale,
} from "../constants.js";
import { clamp, lerp, sqrtNorm, bindImageFallback } from "../utils.js";

const TEA_IMG_RADIUS = 10;
const DONUT_GAP = 1;
const DONUT_THICKNESS = 9.5;
const TEA_OUTER_RADIUS = TEA_IMG_RADIUS + DONUT_GAP + DONUT_THICKNESS;

export class NetworkChart {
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
    this.teaNodes = [];
    this.links = [];
    this.sim = null;
    this.isRunning = false;
  }

  build(leaves, teas, rawLinks, netWidth, netHeight, minVal, maxVal) {
    this.destroy();

    this.width = Math.min(netWidth, window.innerWidth * 0.9);
    this.height = Math.min(netHeight, window.innerHeight * 0.9);

    this._initSimulation(leaves, teas, rawLinks, minVal, maxVal);
    this._renderDOM();
  }

  getHerbBox(englat) {
    const n = this.herbNodeByKey.get(englat);
    return n ? { x0: n.x - n.side * 0.5, y0: n.y - n.side * 0.5, side: n.side } : null;
  }

  getDragNode(englat) {
    return this.herbNodeByKey.get(englat) || null;
  }

  setVisibility(opacity, interactive) {
    this.linksLayer.style("opacity", opacity);
    this.teasLayer.style("opacity", opacity).style("pointer-events", interactive ? "auto" : "none");
  }

  syncPositions(curHerbCenters) {
    this.teasLayer
      .selectAll("g.tea-node")
      .attr("transform", (d) => `translate(${d.x}, ${d.y})`);

    this.linksLayer.selectAll("line.tea-herb-link").each(function (l) {
      const hc = curHerbCenters.get(l.englat);
      if (hc) {
        d3.select(this)
          .attr("x1", l.source.x)
          .attr("y1", l.source.y)
          .attr("x2", hc.cx)
          .attr("y2", hc.cy);
      }
    });
  }

  highlightByHerb(herbData) {
    const connectedTeas = new Set(herbData.teas);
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
    const connectedHerbs = new Set(teaNode.teaData.formula.map((f) => f.englat));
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

  /** Nature of the herb taking the largest share in a tea's formula. */
  _getDominantNature(tea) {
    if (!tea.formula?.length) return "neutral";
    let best = tea.formula[0];
    for (const item of tea.formula) {
      if ((item.arcProp || 0) > (best.arcProp || 0)) {
        best = item;
      }
    }
    return best?.nature || "neutral";
  }

  _initSimulation(leaves, teas, rawLinks, minVal, maxVal) {
    const { width, height } = this;
    const centerX = width * 0.5;
    const centerY = height * 0.5;

    // 1. Collect & order natures from Strongly Cold -> Strongly Hot
    const presentNatures = new Set(leaves.map((l) => l.data.nature));
    const teaDomNature = new Map(teas.map((t) => [t.name, this._getDominantNature(t)]));
    teaDomNature.forEach((nat) => presentNatures.add(nat));

    const orderedNatures = [
      ...NATURE_CONFIG.map((d) => d.key).filter((k) => presentNatures.has(k)),
      ...[...presentNatures].filter((k) => !NATURE_ORDER.has(k)).sort(),
    ];

    // Weight angular sectors by how many teas + herbs belong to each nature
    const teaCountByNat = d3.rollup(teas, (v) => v.length, (t) => teaDomNature.get(t.name));
    const herbCountByNat = d3.rollup(leaves, (v) => v.length, (l) => l.data.nature);

    const sectorWeight = (nat) =>
      Math.max(2.5, (teaCountByNat.get(nat) || 0) * 1.8 + (herbCountByNat.get(nat) || 0) * 0.35);

    const totalSectorWeight = d3.sum(orderedNatures, sectorWeight) || 1;
    const natureSector = new Map();
    let angleCursor = -Math.PI * 0.92;
    const fullSweep = Math.PI * 1.92;

    orderedNatures.forEach((nat) => {
      const span = (sectorWeight(nat) / totalSectorWeight) * fullSweep;
      natureSector.set(nat, {
        start: angleCursor,
        mid: angleCursor + span * 0.5,
        span,
      });
      angleCursor += span;
    });

    // Elliptical max semi-axes fitting inside 90vw x 90vh
    const maxRx = Math.max(150, width * 0.41);
    const maxRy = Math.max(120, height * 0.37);

    // 2. Group teas by dominant nature AND push teas with more herbs further outward
    const minHerbCount = d3.min(teas, (t) => t.herbCount) || 1;
    const maxHerbCount = d3.max(teas, (t) => t.herbCount) || 1;

    const teasByNature = d3.group(teas, (t) => teaDomNature.get(t.name));
    teasByNature.forEach((group) => {
      group.sort((a, b) => a.herbCount - b.herbCount || d3.ascending(a.name, b.name));
    });

    const teaSlotIndex = new Map();
    teasByNature.forEach((group) => {
      group.forEach((t, idx) => teaSlotIndex.set(t.name, { idx, total: group.length }));
    });

    this.teaNodes = teas.map((tea) => {
      const domNature = teaDomNature.get(tea.name);
      const sector = natureSector.get(domNature) || { mid: 0, span: 0.4 };
      const { idx, total } = teaSlotIndex.get(tea.name) || { idx: 0, total: 1 };

      // Radial distance: fewer herbs -> inner ring (0.16), more herbs -> outer ring (0.78)
      const countNorm =
        maxHerbCount === minHerbCount
          ? 0.5
          : (tea.herbCount - minHerbCount) / (maxHerbCount - minHerbCount);
      const radialFrac = lerp(0.16, 0.78, Math.pow(countNorm, 0.85));

      // Fan teas across their nature sector angle so same-count teas don't stack on one ray
      const fanOffset =
        total === 1
          ? 0
          : (((idx * 0.618034) % 1) - 0.5) * Math.min(sector.span * 0.76, 0.75);
      const angle = sector.mid + fanOffset;

      const targetX = centerX + Math.cos(angle) * maxRx * radialFrac;
      const targetY = centerY + Math.sin(angle) * maxRy * radialFrac;

      return {
        id: `tea:${tea.name}`,
        nodeType: "tea",
        key: tea.name,
        teaData: tea,
        dominantNature: domNature,
        imgR: TEA_IMG_RADIUS,
        r: TEA_OUTER_RADIUS,
        collideR: TEA_OUTER_RADIUS + 14,
        groupX: targetX,
        groupY: targetY,
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
      };
    });

    // 3. Seed herbs lightly around their nature sector & connected teas
    const herbSeenIdx = new Map();
    const herbNodes = leaves.map((leaf) => {
      const side = lerp(12, 28, sqrtNorm(leaf.value, minVal, maxVal));
      const nat = leaf.data.nature;
      const sector = natureSector.get(nat) || { mid: 0, span: 0.4 };

      const idx = herbSeenIdx.get(nat) || 0;
      herbSeenIdx.set(nat, idx + 1);
      const groupTotal = Math.max(1, herbCountByNat.get(nat) || 1);

      const localT = groupTotal === 1 ? 0 : idx / (groupTotal - 1) - 0.5;
      const angle = sector.mid + localT * Math.min(sector.span * 0.82, 0.8);
      const radialFrac = 0.42 + (idx % 4) * 0.13;

      const hintX = centerX + Math.cos(angle) * maxRx * radialFrac;
      const hintY = centerY + Math.sin(angle) * maxRy * radialFrac;

      return {
        id: `herb:${leaf.data.englat}`,
        nodeType: "herb",
        key: leaf.data.englat,
        nature: nat,
        side,
        collideR: side * 0.68 + 7,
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
        return source && target ? { ...l, source, target } : null;
      })
      .filter(Boolean);

    const maxArcProp = d3.max(this.links, (l) => l.arcProp) || 1;
    const lineWidthScale = d3.scaleLinear().domain([0, maxArcProp]).range([1, 8.5]);
    this.links.forEach((l) => {
      l.strokeWidth = l.isDefault ? 0.9 : lineWidthScale(l.arcProp);
    });

    // 4. Relaxed physics: Y-axis firmer than X-axis, teas guided to radial (nature + herbCount) targets
    const teaCharge = -130;
    const herbCharge = -36;
    const totalQ = this.teaNodes.length * Math.abs(teaCharge) + herbNodes.length * Math.abs(herbCharge);

    const baseGravityX = (2 * totalQ) / (maxRx * (maxRx + maxRy));
    const baseGravityY = (2 * totalQ) / (maxRy * (maxRx + maxRy));
    const gravityX = baseGravityX * 0.5;
    const gravityY = Math.max(baseGravityY * 1.1, gravityX * 2.2);

    const softViewportBounds = () => {
      const cushion = 42;
      for (const n of allNodes) {
        if (n.fx != null) continue;
        const pad = n.nodeType === "tea" ? n.r + 10 : n.side * 0.5 + 8;

        if (n.x < pad + cushion) {
          n.vx += ((pad + cushion - n.x) / cushion) * 0.9;
        } else if (n.x > width - pad - cushion) {
          n.vx -= ((n.x - (width - pad - cushion)) / cushion) * 0.9;
        }

        if (n.y < pad + cushion) {
          n.vy += ((pad + cushion - n.y) / cushion) * 1.1;
        } else if (n.y > height - pad - cushion) {
          n.vy -= ((n.y - (height - pad - cushion)) / cushion) * 1.1;
        }

        n.x = clamp(n.x, pad, width - pad);
        n.y = clamp(n.y, pad, height - pad);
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
          .distance((l) => (l.isDefault ? 120 : 90 - l.arcProp * 24))
          .strength((l) => (l.isDefault ? 0.05 : 0.09 + l.arcProp * 0.15))
      )
      .force(
        "charge",
        d3.forceManyBody().strength((d) => (d.nodeType === "tea" ? teaCharge : herbCharge)).distanceMax(360)
      )
      // Keeps teas organized in their nature sector & inner-to-outer herb-count ring while staying soft
      .force(
        "natureGroupX",
        d3.forceX((d) => d.groupX).strength((d) => (d.nodeType === "tea" ? 0.085 : 0.02))
      )
      .force(
        "natureGroupY",
        d3.forceY((d) => d.groupY).strength((d) => (d.nodeType === "tea" ? 0.11 : 0.028))
      )
      .force("gravityX", d3.forceX(centerX).strength(gravityX))
      .force("gravityY", d3.forceY(centerY).strength(gravityY))
      .force(
        "collide",
        d3
          .forceCollide()
          .radius((d) => d.collideR)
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
    this.linksLayer
      .selectAll("line.tea-herb-link")
      .data(this.links, (d) => `${d.teaName}|${d.englat}`)
      .join("line")
      .attr("class", (d) => `tea-herb-link${d.isDefault ? " is-default" : ""}`)
      .attr("stroke", (d) => natureColorScale(d.nature))
      .attr("stroke-width", (d) => d.strokeWidth);

    this.defs
      .selectAll("clipPath.tea-clip")
      .data(this.teaNodes, (d, i) => d.key || i)
      .join("clipPath")
      .attr("class", "tea-clip")
      .attr("id", (_, i) => `tea-clip-${i}`)
      .selectAll("circle")
      .data((d) => [d])
      .join("circle")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("r", (d) => Math.max(2, d.imgR));

    const arcGenerator = d3
      .arc()
      .innerRadius((d) => d.imgR + DONUT_GAP)
      .outerRadius((d) => d.r);

    const teaGroups = this.teasLayer
      .selectAll("g.tea-node")
      .data(this.teaNodes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "tea-node");
        g.append("circle").attr("class", "tea-circle-bg");
        g.append("image").attr("class", "tea-img");
        g.append("g").attr("class", "tea-donut-group");
        return g;
      });

    teaGroups.each(function (d, i) {
      const g = d3.select(this);
      g.select(".tea-circle-bg").attr("r", d.r);

      const imgSel = g
        .select(".tea-img")
        .attr("href", d.teaData.teaImg || URLS.defaultTea)
        .attr("x", -d.imgR)
        .attr("y", -d.imgR)
        .attr("width", d.imgR * 2)
        .attr("height", d.imgR * 2)
        .attr("preserveAspectRatio", "xMidYMid slice")
        .attr("clip-path", `url(#tea-clip-${i})`);

      bindImageFallback(imgSel.node(), URLS.defaultTea, "href");

      const donutArcs = d.teaData.formula
        .filter((f) => f.arcProp > 0.001)
        .map((f) => ({
          imgR: d.imgR,
          r: d.r,
          startAngle: f.startAngle,
          endAngle: f.endAngle,
          nature: f.nature,
          englat: f.englat,
        }));

      g.select(".tea-donut-group")
        .selectAll("path.tea-donut-arc")
        .data(donutArcs, (arc) => arc.englat)
        .join("path")
        .attr("class", "tea-donut-arc")
        .attr("fill", (arc) => natureColorScale(arc.nature))
        .attr("d", arcGenerator);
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
      getPad: (node) => node.r + 8,
    });
  }
}