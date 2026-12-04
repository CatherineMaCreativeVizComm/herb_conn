import * as d3 from "d3";
import { URLS, NATURE_ORDER, natureColorScale } from "../constants.js";
import { clamp, bindImageFallback } from "../utils.js";

const BASE_IMG_RADIUS = 10.5;
const DONUT_GAP = 1;
const BASE_DONUT_THICKNESS = 9;

// Exact Nature Score weights (-5 to +3), including common dataset spelling aliases
export const NATURE_SCORE_MAP = {
  "strongly cold": -5,
  "strong cold": -5,
  "extremely cold": -5,
  cold: -4,
  "lightly cold": -3,
  "slightly cold": -3,
  "light cold": -3,
  cool: -2,
  "slightly cool": -1,
  "lightly cool": -1,
  bland: 0,
  neutral: 0,
  "slightly warm": 1,
  "lightly warm": 1,
  warm: 2,
  "strong warm": 3,
  "strongly warm": 3,
  hot: 3,
  "strongly hot": 3,
};

const SCORE_TICKS = [
  { score: -5, label: "-5", sub: "Strongly Cold" },
  { score: -4, label: "-4", sub: "Cold" },
  { score: -3, label: "-3", sub: "Lightly Cold" },
  { score: -2, label: "-2", sub: "Cool" },
  { score: -1, label: "-1", sub: "Slightly Cool" },
  { score: 0, label: "0", sub: "Bland / Neutral" },
  { score: 1, label: "+1", sub: "Slightly Warm" },
  { score: 2, label: "+2", sub: "Warm" },
  { score: 3, label: "+3", sub: "Strong Warm" },
];

const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

export class NetworkChart {
  constructor({ defs, beeswarmLayer, onTick, onTeaHover, onTeaLeave, bindDrag }) {
    this.defs = defs;
    this.beeswarmLayer = beeswarmLayer;
    this.onTick = onTick;
    this.onTeaHover = onTeaHover;
    this.onTeaLeave = onTeaLeave;
    this.bindDrag = bindDrag;

    this.axisGroup = beeswarmLayer.append("g").attr("class", "beeswarm-axis-group");
    this.guideGroup = beeswarmLayer.append("g").attr("class", "beeswarm-hover-guide");
    this.donutsGroup = beeswarmLayer.append("g").attr("class", "beeswarm-donuts-group");

    this.isDraggable = true;
    this.width = 0;
    this.height = 0;
    this.axisY = 0;
    this.centerY = 0;
    this.xScale = null;

    this.teaNodes = [];
    this.teaNodeByKey = new Map();
    this.herbTargetByKey = new Map();
    this.sim = null;
    this.isRunning = false;
  }

  build(leaves, teas, maxNetWidth, maxViewportHeight) {
    this.destroy();

    const vw = document.documentElement.clientWidth || window.innerWidth || 800;
    const vh = window.innerHeight || 600;
    const candidateW = Math.min(safeNum(maxNetWidth, vw * 0.9), vw * 0.9);
    const maxWFromVh = safeNum(maxViewportHeight, vh * 0.9) / 0.6;

    this.width = Math.max(280, safeNum(Math.min(candidateW, maxWFromVh), 600));
    this.height = this.width * (3 / 5); // Matching 5:3 stage aspect ratio

    const plotLeft = Math.max(48, this.width * 0.065);
    const plotRight = this.width - Math.max(48, this.width * 0.065);
    this.centerY = this.height * 0.46;
    this.axisY = this.height - 44;

    this.xScale = d3.scaleLinear().domain([-5, 3]).range([plotLeft, plotRight]);

    this._initSimulation(teas || [], leaves || []);
    this._renderAxis(plotLeft, plotRight);
    this._renderDonuts();
  }

  /** Returns target coalesce box for herb squares as they fade into their connected tea donuts. */
  getHerbBox(englat) {
    return this.herbTargetByKey.get(englat) || null;
  }

  getTeaPos(teaName) {
    const n = this.teaNodeByKey.get(teaName);
    if (!n) return null;
    return {
      x: safeNum(n.x, this.width * 0.5),
      y: safeNum(n.y, this.centerY),
      r: n.r,
    };
  }

  getTeaScore(teaName) {
    const n = this.teaNodeByKey.get(teaName);
    return n ? n.natureScore : null;
  }

  setVisibility(opacity, interactive) {
    this.beeswarmLayer
      .style("opacity", safeNum(opacity, 0))
      .style("pointer-events", interactive ? "auto" : "none");
    if (opacity < 0.2) this.clearHighlight();
  }

  syncPositions(curTeaCenters) {
    const fallbackX = safeNum(this.width * 0.5, 0);
    const fallbackY = safeNum(this.centerY, 0);

    this.donutsGroup.selectAll("g.beeswarm-tea-node").attr("transform", (d) => {
      const tc = curTeaCenters?.get(d.key);
      const tx = safeNum(tc?.x, safeNum(d.x, fallbackX));
      const ty = safeNum(tc?.y, safeNum(d.y, fallbackY));
      return `translate(${tx}, ${ty})`;
    });
  }

  highlightByTea(teaNode) {
    const target = this.teaNodeByKey.get(teaNode.key) || teaNode;
    this.donutsGroup
      .selectAll("g.beeswarm-tea-node")
      .classed("is-dimmed", (t) => t.key !== target.key)
      .classed("is-active", (t) => t.key === target.key);

    this.guideGroup.selectAll("*").remove();
    if (target && this.xScale && Number.isFinite(target.natureScore)) {
      const scoreX = this.xScale(target.natureScore);
      this.guideGroup
        .append("line")
        .attr("class", "beeswarm-drop-line")
        .attr("x1", target.x)
        .attr("y1", target.y + target.r + 2)
        .attr("x2", scoreX)
        .attr("y2", this.axisY);

      this.guideGroup
        .append("circle")
        .attr("class", "beeswarm-drop-dot")
        .attr("cx", scoreX)
        .attr("cy", this.axisY)
        .attr("r", 3.5);
    }
  }

  clearHighlight() {
    this.donutsGroup
      .selectAll("g.beeswarm-tea-node")
      .classed("is-dimmed", false)
      .classed("is-active", false);
    this.guideGroup.selectAll("*").remove();
  }

  wake(alpha = 0.12) {
    if (this.isRunning || !this.sim) return;
    this.isRunning = true;
    this.sim.alpha(Math.max(this.sim.alpha(), alpha)).restart();
  }

  sleep() {
    if (!this.sim) return;
    this.isRunning = false;
    this.sim.alphaTarget(0).stop();
  }

  reheat(target = 0.16) {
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

  /** Weighted proportion sum across a tea's formula using NATURE_SCORE_MAP (-5 to +3). */
  _computeNatureScore(tea) {
    if (!tea?.formula?.length) return 0;

    const measuredSum = d3.sum(tea.formula, (f) =>
      !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
    );
    const useMeasured = measuredSum > 0;

    let weightedSum = 0;
    let totalWeight = 0;

    for (const f of tea.formula) {
      const w = useMeasured
        ? !f.isDefault && Number.isFinite(f.proportion)
          ? f.proportion
          : 0
        : Number.isFinite(f.arcProp)
          ? f.arcProp
          : 1 / tea.formula.length;

      if (w <= 0) continue;

      const normNat = String(f.nature || "neutral").trim().toLowerCase();
      const score = NATURE_SCORE_MAP[normNat] ?? 0;
      weightedSum += w * score;
      totalWeight += w;
    }

    return clamp(totalWeight > 0 ? weightedSum / totalWeight : 0, -5, 3);
  }

  _initSimulation(teas, leaves) {
    const { width, centerY, axisY } = this;
    const sizeScale = clamp(width / 1000, 0.78, 1.05);
    const imgR = BASE_IMG_RADIUS * sizeScale;
    const donutThick = BASE_DONUT_THICKNESS * sizeScale;
    const outerR = imgR + DONUT_GAP + donutThick;

    this.teaNodes = teas.map((tea, idx) => {
      const natureScore = this._computeNatureScore(tea);
      const targetX = this.xScale(natureScore);
      const seedOffsetY = ((idx % 5) - 2) * 8;

      return {
        id: `beeswarm-tea:${tea.name}`,
        nodeType: "tea",
        key: tea.name,
        teaData: tea,
        natureScore,
        imgR,
        r: outerR,
        collideR: outerR + 3,
        targetX,
        targetY: centerY,
        x: targetX,
        y: centerY + seedOffsetY,
        vx: 0,
        vy: 0,
      };
    });

    this.teaNodeByKey = new Map(this.teaNodes.map((t) => [t.key, t]));

    const minX = outerR + 12;
    const maxX = width - outerR - 12;
    const minY = outerR + 20;
    const maxY = axisY - outerR - 12;

    const boundsForce = () => {
      for (const n of this.teaNodes) {
        if (n.fx != null || n.fy != null) continue;
        if (n.x < minX) n.vx += (minX - n.x) * 0.5;
        else if (n.x > maxX) n.vx -= (n.x - maxX) * 0.5;

        if (n.y < minY) n.vy += (minY - n.y) * 0.5;
        else if (n.y > maxY) n.vy -= (n.y - maxY) * 0.5;

        n.x = clamp(n.x, minX, maxX);
        n.y = clamp(n.y, minY, maxY);
      }
    };

    // Classic Beeswarm physics: tight X lock to Nature Score, soft Y pack around centerline, crisp collision
    this.sim = d3
      .forceSimulation(this.teaNodes)
      .velocityDecay(0.62)
      .alphaDecay(0.022)
      .force("x", d3.forceX((d) => d.targetX).strength(0.88))
      .force("y", d3.forceY(centerY).strength(0.075))
      .force(
        "collide",
        d3
          .forceCollide()
          .radius((d) => d.collideR)
          .strength(0.95)
          .iterations(4)
      )
      .force("bounds", boundsForce)
      .stop();

    for (let i = 0; i < 240; i++) this.sim.tick();

    // Compute herb coalesce targets (average settled position of connected teas) for smooth Stage 3 -> 4 fade
    this.herbTargetByKey.clear();
    leaves.forEach((leaf) => {
      const key = leaf.data?.englat;
      const connected = (leaf.data?.teas || [])
        .map((tName) => this.teaNodeByKey.get(tName))
        .filter(Boolean);

      const cx = connected.length ? d3.mean(connected, (t) => t.x) : width * 0.5;
      const cy = connected.length ? d3.mean(connected, (t) => t.y) : centerY;
      const side = Math.max(4, (leaf.cabSide || 10) * 0.45);
      this.herbTargetByKey.set(key, { x0: cx - side * 0.5, y0: cy - side * 0.5, side });
    });

    this.sim.on("tick", () => {
      this.onTick?.();
    });
  }

  _renderAxis(plotLeft, plotRight) {
    this.axisGroup.selectAll("*").remove();

    // Faint centerline behind the beeswarm pod
    this.axisGroup
      .append("line")
      .attr("class", "beeswarm-center-guide")
      .attr("x1", plotLeft)
      .attr("x2", plotRight)
      .attr("y1", this.centerY)
      .attr("y2", this.centerY);

    // Vertical Neutral / Bland (0) reference line
    const zeroX = this.xScale(0);
    this.axisGroup
      .append("line")
      .attr("class", "beeswarm-zero-line")
      .attr("x1", zeroX)
      .attr("x2", zeroX)
      .attr("y1", 24)
      .attr("y2", this.axisY);

    // Main horizontal score axis
    this.axisGroup
      .append("line")
      .attr("class", "beeswarm-axis-line")
      .attr("x1", plotLeft)
      .attr("x2", plotRight)
      .attr("y1", this.axisY)
      .attr("y2", this.axisY);

    const ticks = this.axisGroup
      .selectAll("g.beeswarm-tick")
      .data(SCORE_TICKS, (d) => d.score)
      .join("g")
      .attr("class", "beeswarm-tick")
      .attr("transform", (d) => `translate(${this.xScale(d.score)}, ${this.axisY})`);

    ticks
      .append("line")
      .attr("class", "beeswarm-tick-mark")
      .attr("y1", -4)
      .attr("y2", 5);

    ticks
      .append("text")
      .attr("class", "beeswarm-tick-num")
      .attr("text-anchor", "middle")
      .attr("y", 17)
      .text((d) => d.label);

    ticks
      .filter((d) => d.score === -5 || d.score === -3 || d.score === 0 || d.score === 3)
      .append("text")
      .attr("class", "beeswarm-tick-sub")
      .attr("text-anchor", "middle")
      .attr("y", 31)
      .text((d) => d.sub);
  }

  _renderDonuts() {
    this.defs
      .selectAll("clipPath.beeswarm-tea-clip")
      .data(this.teaNodes, (d) => d.key)
      .join("clipPath")
      .attr("class", "beeswarm-tea-clip")
      .attr("id", (_, i) => `beeswarm-tea-clip-${i}`)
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

    const donutGroups = this.donutsGroup
      .selectAll("g.beeswarm-tea-node")
      .data(this.teaNodes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "beeswarm-tea-node");
        g.append("circle").attr("class", "tea-circle-bg");
        g.append("image").attr("class", "tea-img");
        g.append("g").attr("class", "tea-donut-group");
        return g;
      });

    donutGroups.each(function (d, i) {
      const g = d3.select(this);
      g.attr("transform", `translate(${d.x}, ${d.y})`);
      g.select(".tea-circle-bg").attr("r", d.r);

      const imgSel = g
        .select(".tea-img")
        .attr("href", d.teaData?.teaImg || URLS.defaultTea)
        .attr("x", -d.imgR)
        .attr("y", -d.imgR)
        .attr("width", d.imgR * 2)
        .attr("height", d.imgR * 2)
        .attr("preserveAspectRatio", "xMidYMid slice")
        .attr("clip-path", `url(#beeswarm-tea-clip-${i})`);

      bindImageFallback(imgSel.node(), URLS.defaultTea, "href");

      // Sort formula items Cold -> Hot so contiguous nature arcs form a clean spectrum ring
      const sortedFormula = [...(d.teaData?.formula || [])]
        .filter((f) => f.arcProp > 0.001)
        .sort((a, b) => (NATURE_ORDER.get(a.nature) ?? 5) - (NATURE_ORDER.get(b.nature) ?? 5));

      const arcSum = d3.sum(sortedFormula, (f) => f.arcProp) || 1;
      let cursor = 0;
      const donutArcs = sortedFormula.map((f) => {
        const span = (f.arcProp / arcSum) * Math.PI * 2;
        const arc = {
          imgR: d.imgR,
          r: d.r,
          startAngle: cursor,
          endAngle: cursor + span,
          nature: f.nature,
          englat: f.englat,
        };
        cursor += span;
        return arc;
      });

      g.select(".tea-donut-group")
        .selectAll("path.tea-donut-arc")
        .data(donutArcs, (arc) => arc.englat)
        .join("path")
        .attr("class", "tea-donut-arc")
        .attr("fill", (arc) => natureColorScale(arc.nature))
        .attr("d", arcGenerator);
    });

    const self = this;
    donutGroups
      .on("mouseenter", function (event, d) {
        self.onTeaHover?.(this, d, event);
      })
      .on("mouseleave", () => {
        self.onTeaLeave?.();
      });

    this.bindDrag?.(donutGroups, {
      isTea: true,
      getNode: (d) => d,
      getPad: (node) => node.r + 8,
    });
  }
}