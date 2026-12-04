import * as d3 from "d3";
import { URLS, FLAVOR_ORDER, natureColorScale } from "../constants.js";
import { clamp, lerp, smoothstep, bindImageFallback } from "../utils.js";
import { NATURE_SCORE_MAP } from "./NetworkChart.js";

const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

// Cold (-5) -> Neutral (0) -> Warm (+3) smoke tint per vertical tea plume
const TEA_SMOKE_COLOR = d3
  .scaleLinear()
  .domain([-5, -2.5, 0, 1.5, 3])
  .range(["#2b5c8f", "#4d82a8", "#7d857b", "#c97a4b", "#b33c2f"])
  .clamp(true);

export class RidgelineChart {
  constructor({ defs, ridgelineLayer, onTeaHover, onTeaLeave }) {
    this.defs = defs;
    this.ridgelineLayer = ridgelineLayer;
    this.onTeaHover = onTeaHover;
    this.onTeaLeave = onTeaLeave;

    this.axisGroup = ridgelineLayer.append("g").attr("class", "ridgeline-axis-group");
    this.plumesGroup = ridgelineLayer.append("g").attr("class", "ridgeline-plumes-group");

    this.isDraggable = false;
    this.width = 0;
    this.height = 0;
    this.riseProgress = 0;
    this.flavors = [];
    this.xScale = null;
    this.yScale = null;
    this.teaPlumes = [];
    this.teaPosByKey = new Map();
  }

  build(leaves, teas) {
    const vw = document.documentElement.clientWidth || window.innerWidth || 1000;
    const vh = window.innerHeight || 700;

    // Exact 70vw width x 50vh height target (with safe minimums on tiny screens)
    this.width = Math.max(320, Math.min(vw * 0.7, 1920));
    this.height = Math.max(280, vh * 0.5);

    const herbFlavorsMap = new Map();
    const presentFlavors = new Set();

    (leaves || []).forEach((l) => {
      const fl = l.data?.flavors?.length ? l.data.flavors : ["bland"];
      herbFlavorsMap.set(l.data?.englat, fl);
      fl.forEach((f) => presentFlavors.add(f));
    });

    this.flavors = [
      ...FLAVOR_ORDER.filter((f) => presentFlavors.has(f)),
      ...[...presentFlavors].filter((f) => !FLAVOR_ORDER.includes(f)).sort(),
    ];
    if (!this.flavors.length) this.flavors = [...FLAVOR_ORDER];

    this._computeLayout(teas || [], herbFlavorsMap);
    this._ensureVerticalSmokeDefs();
    this._renderAxes();
    this._renderTeaPlumes();
    this.setRiseProgress(this.riseProgress);
  }

  getTeaPos(teaName) {
    return this.teaPosByKey.get(teaName) || null;
  }

  getTeaFlavorScores(teaName) {
    const p = this.teaPlumes.find((t) => t.key === teaName);
    return p ? p.scores : null;
  }

  setVisibility(opacity, interactive) {
    this.ridgelineLayer
      .style("opacity", safeNum(opacity, 0))
      .style("pointer-events", interactive ? "auto" : "none");
    if (opacity < 0.2) this.clearHighlight();
  }

  /**
   * Animates smoke rising upward from the tea cups at the bottom (`t = 0`) to the top (`t = 1`).
   */
  setRiseProgress(rawT) {
    const t = clamp(safeNum(rawT, 0), 0, 1);
    this.riseProgress = t;
    if (!this.defs) return;

    const bottomY = (this.cupY ?? this.height) - 2;
    const topTargetY = 0;

    // Delay smoke start slightly (0.12 -> 1.0) so tea cups settle toward bottom first, then smoke rises up
    const smokeT = smoothstep(0.1, 0.98, t);
    const curTopY = lerp(bottomY, topTargetY, smokeT);
    const curH = Math.max(0, bottomY - curTopY);

    this.defs
      .select("clipPath#plumesRisingClip rect")
      .attr("x", 0)
      .attr("y", curTopY)
      .attr("width", this.width)
      .attr("height", curH);

    // Soft fade-in on the smoke body as it rises
    this.plumesGroup
      .selectAll("g.plume-smoke-body")
      .style("opacity", clamp(smokeT * 1.25, 0, 1));
  }

  syncPositions(curTeaCenters) {
    this.plumesGroup.selectAll("g.ridgeline-tea-cup").attr("transform", (d) => {
      const tc = curTeaCenters?.get(d.key);
      const tx = safeNum(tc?.x, d.x);
      const ty = safeNum(tc?.y, d.cupY);
      return `translate(${tx}, ${ty})`;
    });
  }

  highlightByTea(teaNode) {
    const targetKey = teaNode?.key;

    this.plumesGroup
      .selectAll("g.ridgeline-tea-plume")
      .classed("is-active", (p) => p.key === targetKey)
      .classed("is-dimmed", (p) => p.key !== targetKey);

    this.plumesGroup
      .selectAll("g.ridgeline-tea-plume")
      .filter((p) => p.key === targetKey)
      .raise();

    const hovered = this.teaPlumes.find((p) => p.key === targetKey);
    const activeFlavors = new Set(
      (hovered?.scores || []).filter((s) => s.share > 0.002).map((s) => s.flavor)
    );

    this.axisGroup
      .selectAll("g.ridgeline-y-row")
      .classed("is-active", (f) => activeFlavors.has(f))
      .classed("is-dimmed", (f) => activeFlavors.size > 0 && !activeFlavors.has(f));
  }

  clearHighlight() {
    this.plumesGroup
      .selectAll("g.ridgeline-tea-plume")
      .classed("is-active", false)
      .classed("is-dimmed", false);

    this.axisGroup
      .selectAll("g.ridgeline-y-row")
      .classed("is-active", false)
      .classed("is-dimmed", false);
  }

  destroy() {}

  // --------------------------------------------------------------------------
  // Internal Builders
  // --------------------------------------------------------------------------

  _computeNatureScore(tea) {
    const formula = tea?.formula || [];
    if (!formula.length) return 0;

    const measuredSum = d3.sum(formula, (f) =>
      !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
    );
    const useMeasured = measuredSum > 0;

    let weightedSum = 0;
    let totalWeight = 0;

    for (const f of formula) {
      const w = useMeasured
        ? !f.isDefault && Number.isFinite(f.proportion)
          ? f.proportion
          : 0
        : Number.isFinite(f.arcProp)
          ? f.arcProp
          : 1 / formula.length;

      if (w <= 0) continue;

      const normNat = String(f.nature || "neutral").trim().toLowerCase();
      const score = NATURE_SCORE_MAP[normNat] ?? 0;
      weightedSum += w * score;
      totalWeight += w;
    }

    return clamp(totalWeight > 0 ? weightedSum / totalWeight : 0, -5, 3);
  }

  _computeTeaFlavorProfile(tea, herbFlavorsMap) {
    const rawMap = new Map(this.flavors.map((f) => [f, 0]));
    const formula = tea?.formula || [];

    const measuredSum = d3.sum(formula, (f) =>
      !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
    );
    const useMeasured = measuredSum > 0;

    let totalWeight = 0;

    formula.forEach((item) => {
      const w = useMeasured
        ? !item.isDefault && Number.isFinite(item.proportion)
          ? item.proportion
          : 0
        : Number.isFinite(item.arcProp)
          ? item.arcProp
          : formula.length
            ? 1 / formula.length
            : 0;

      if (w <= 0) return;

      const flList = herbFlavorsMap.get(item.englat) || item.flavors || ["bland"];
      const validList = flList.length ? flList : ["bland"];
      const perFlavorWeight = w / validList.length;

      validList.forEach((fl) => {
        rawMap.set(fl, (rawMap.get(fl) || 0) + perFlavorWeight);
      });
      totalWeight += w;
    });

    const normDenom = totalWeight > 0 ? totalWeight : 1;
    const shareByFlavor = new Map();

    const scores = this.flavors.map((flavor) => {
      const share = clamp((rawMap.get(flavor) || 0) / normDenom, 0, 1);
      shareByFlavor.set(flavor, share);
      return { flavor, share };
    });

    return { scores, shareByFlavor };
  }

  _computeLayout(teas, herbFlavorsMap) {
    this.teaPosByKey.clear();

    // Compact paddings tuned for 70vw x 50vh proportions
    const leftPad = clamp(this.width * 0.11, 76, 108);
    const rightPad = Math.max(28, this.width * 0.04);
    const topPad = 36;
    const bottomPad = 76;

    this.plotLeft = leftPad;
    this.plotRight = Math.max(leftPad + 160, this.width - rightPad);
    this.plotTop = topPad;
    this.plotBottom = Math.max(topPad + 120, this.height - bottomPad);

    const enriched = teas.map((tea) => {
      const natureScore = this._computeNatureScore(tea);
      const { scores, shareByFlavor } = this._computeTeaFlavorProfile(tea, herbFlavorsMap);
      return {
        key: tea.name,
        teaData: tea,
        natureScore,
        scores,
        shareByFlavor,
      };
    });

    enriched.sort((a, b) => a.natureScore - b.natureScore || d3.ascending(a.key, b.key));

    const teaKeys = enriched.map((d) => d.key);
    this.xScale = d3.scalePoint().domain(teaKeys).range([this.plotLeft, this.plotRight]).padding(0.48);
    this.yScale = d3.scalePoint().domain(this.flavors).range([this.plotTop, this.plotBottom]).padding(0.22);

    const nTeas = Math.max(1, enriched.length);
    const colStep =
      nTeas > 1
        ? (this.plotRight - this.plotLeft) / Math.max(1, nTeas - 1)
        : this.plotRight - this.plotLeft;
    this.colStep = colStep;

    const cupR = clamp(colStep * 0.34, 5.5, 10);
    const cupY = this.plotBottom + 24;
    this.cupY = cupY;

    // Thicker smoke ribbons: allow billows up to ~1.45x column step (20px..54px half-width)
    const maxHalfWidth = clamp(colStep * 1.45, 20, 54);

    let globalMaxShare = 0.25;
    enriched.forEach((t) => {
      t.scores.forEach((s) => {
        if (s.share > globalMaxShare) globalMaxShare = s.share;
      });
    });

    this.halfWidthScale = d3
      .scalePow()
      .exponent(0.68) // Fuller body for medium proportions too
      .domain([0, globalMaxShare])
      .range([0.55, maxHalfWidth]);

    const flavorStep =
      this.flavors.length > 1
        ? (this.plotBottom - this.plotTop) / (this.flavors.length - 1)
        : 36;
    const topWispLen = Math.min(20, flavorStep * 0.55);

    this.teaPlumes = enriched.map((d, tIdx) => {
      const baseX = this.xScale(d.key) ?? this.plotLeft;
      const color = TEA_SMOKE_COLOR(d.natureScore);

      const flavorPoints = this.flavors.map((flavor, fIdx) => {
        const y = this.yScale(flavor) ?? this.plotTop;
        const share = d.shareByFlavor.get(flavor) || 0;
        const halfW = share > 0.002 ? this.halfWidthScale(share) : 0.55;

        const curlAmp = share > 0.002 ? Math.min(5, halfW * 0.18) : 0;
        const centerX = baseX + Math.sin(fIdx * 1.35 + tIdx * 0.9) * curlAmp;

        return {
          teaKey: d.key,
          flavor,
          y,
          baseX,
          centerX,
          xLeft: centerX - halfW,
          xRight: centerX + halfW,
          share,
          halfW,
        };
      });

      const topY = Math.max(8, (flavorPoints[0]?.y ?? this.plotTop) - topWispLen);
      const stemBottomY = cupY - cupR - 1;

      const paddedPoints = [
        {
          y: topY,
          centerX: baseX,
          xLeft: baseX - 0.4,
          xRight: baseX + 0.4,
          share: 0,
          isCap: true,
        },
        ...flavorPoints,
        {
          y: stemBottomY,
          centerX: baseX,
          xLeft: baseX - 1.2,
          xRight: baseX + 1.2,
          share: 0,
          isCap: true,
        },
      ];

      this.teaPosByKey.set(d.key, { x: baseX, y: cupY, r: cupR });

      return {
        ...d,
        colIndex: tIdx,
        x: baseX,
        cupY,
        r: cupR,
        color,
        gradId: `tea-plume-grad-${tIdx}`,
        flavorPoints,
        paddedPoints,
      };
    });
  }

  _ensureVerticalSmokeDefs() {
    if (!this.defs) return;

    // Clip-path that wipes upward from tea cups at bottom to the top of the chart
    const riseClip = this.defs
      .selectAll("clipPath#plumesRisingClip")
      .data([null])
      .join("clipPath")
      .attr("id", "plumesRisingClip");

    riseClip
      .selectAll("rect")
      .data([null])
      .join("rect")
      .attr("x", 0)
      .attr("y", this.height)
      .attr("width", this.width)
      .attr("height", 0);

    const filter = this.defs
      .selectAll("filter#verticalSmokeBlur")
      .data([null])
      .join("filter")
      .attr("id", "verticalSmokeBlur")
      .attr("x", "-90%")
      .attr("y", "-8%")
      .attr("width", "280%")
      .attr("height", "116%");

    filter.selectAll("*").remove();
    filter.append("feGaussianBlur").attr("in", "SourceGraphic").attr("stdDeviation", "4.5 2.5");

    const grads = this.defs
      .selectAll("linearGradient.tea-plume-grad")
      .data(this.teaPlumes, (d) => d.key)
      .join("linearGradient")
      .attr("class", "tea-plume-grad")
      .attr("id", (d) => d.gradId)
      .attr("x1", "0%")
      .attr("y1", "100%")
      .attr("x2", "0%")
      .attr("y2", "0%");

    grads.each(function (d) {
      const lg = d3.select(this);
      lg.selectAll("*").remove();
      lg.append("stop").attr("offset", "0%").attr("stop-color", d.color).attr("stop-opacity", 0.32);
      lg.append("stop").attr("offset", "12%").attr("stop-color", d.color).attr("stop-opacity", 0.72);
      lg.append("stop").attr("offset", "86%").attr("stop-color", d.color).attr("stop-opacity", 0.68);
      lg.append("stop").attr("offset", "100%").attr("stop-color", d.color).attr("stop-opacity", 0.08);
    });
  }

  _renderAxes() {
    this.axisGroup.selectAll("*").remove();

    const yRows = this.axisGroup
      .selectAll("g.ridgeline-y-row")
      .data(this.flavors, (f) => f)
      .join("g")
      .attr("class", "ridgeline-y-row")
      .attr("transform", (f) => `translate(0, ${this.yScale(f)})`);

    yRows
      .append("line")
      .attr("class", "ridgeline-flavor-guide")
      .attr("x1", this.plotLeft - 14)
      .attr("x2", this.plotRight + 14)
      .attr("y1", 0)
      .attr("y2", 0);

    yRows
      .append("text")
      .attr("class", "ridgeline-y-flavor")
      .attr("x", this.plotLeft - 20)
      .attr("y", 0)
      .attr("text-anchor", "end")
      .attr("dominant-baseline", "middle")
      .text((f) => f);

    this.axisGroup
      .append("text")
      .attr("class", "ridgeline-axis-title")
      .attr("x", this.plotLeft - 20)
      .attr("y", 15)
      .attr("text-anchor", "end")
      .text("Flavors");

    this.axisGroup
      .append("text")
      .attr("class", "ridgeline-axis-title")
      .attr("x", (this.plotLeft + this.plotRight) * 0.5)
      .attr("y", 15)
      .attr("text-anchor", "middle")
      .text("Tea Flavor Smoke Plumes (Cold → Warm by Nature Score)");
  }

  _renderTeaPlumes() {
    this.defs
      .selectAll("clipPath.ridgeline-tea-clip")
      .data(this.teaPlumes, (d) => d.key)
      .join("clipPath")
      .attr("class", "ridgeline-tea-clip")
      .attr("id", (_, i) => `ridgeline-tea-clip-${i}`)
      .selectAll("circle")
      .data((d) => [d])
      .join("circle")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("r", (d) => Math.max(2, d.r));

    const verticalPlumeArea = d3
      .area()
      .y((p) => p.y)
      .x0((p) => p.xLeft)
      .x1((p) => p.xRight)
      .curve(d3.curveCatmullRom.alpha(0.5));

    const verticalSpineLine = d3
      .line()
      .x((p) => p.centerX)
      .y((p) => p.y)
      .curve(d3.curveCatmullRom.alpha(0.5));

    const verticalEdgeWisp = d3
      .line()
      .x((p) => p.xRight)
      .y((p) => p.y)
      .curve(d3.curveCatmullRom.alpha(0.5));

    const plumes = this.plumesGroup
      .selectAll("g.ridgeline-tea-plume")
      .data(this.teaPlumes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "ridgeline-tea-plume");

        // Clipped smoke wrapper that rises upward from the tea cup at bottom -> top
        const smokeBody = g
          .append("g")
          .attr("class", "plume-smoke-body")
          .attr("clip-path", "url(#plumesRisingClip)");

        smokeBody.append("path").attr("class", "plume-thin-link");
        smokeBody.append("path").attr("class", "plume-halo-area");
        smokeBody.append("path").attr("class", "plume-core-area");
        smokeBody.append("path").attr("class", "plume-wisp-edge");
        smokeBody.append("g").attr("class", "plume-markers");

        const cup = g.append("g").attr("class", "ridgeline-tea-cup");
        cup.append("circle").attr("class", "tea-circle-bg");
        cup.append("image").attr("class", "tea-img");

        g.append("text").attr("class", "ridgeline-x-tea-label");
        g.append("rect").attr("class", "ridgeline-col-hitbox");
        return g;
      });

    const self = this;

    plumes.each(function (d, i) {
      const g = d3.select(this);
      const smokeBody = g.select(".plume-smoke-body");
      const areaD = verticalPlumeArea(d.paddedPoints);

      smokeBody
        .select(".plume-thin-link")
        .attr("stroke", d.color)
        .attr("d", verticalSpineLine(d.paddedPoints));

      smokeBody
        .select(".plume-halo-area")
        .attr("fill", `url(#${d.gradId})`)
        .attr("filter", "url(#verticalSmokeBlur)")
        .attr("d", areaD);

      smokeBody
        .select(".plume-core-area")
        .attr("fill", `url(#${d.gradId})`)
        .attr("d", areaD);

      smokeBody
        .select(".plume-wisp-edge")
        .attr("stroke", d.color)
        .attr("d", verticalEdgeWisp(d.paddedPoints));

      const markers = smokeBody
        .select(".plume-markers")
        .selectAll("g.plume-node-marker")
        .data(d.flavorPoints, (p) => p.flavor)
        .join((enter) => {
          const mg = enter.append("g").attr("class", "plume-node-marker");
          mg.append("circle").attr("class", "plume-node-dot");
          mg.append("text").attr("class", "plume-node-pct");
          return mg;
        });

      markers
        .attr("transform", (p) => `translate(${p.centerX}, ${p.y})`)
        .each(function (p) {
          const mg = d3.select(this);
          const hasFlavor = p.share > 0.002;
          mg.select(".plume-node-dot")
            .attr("r", hasFlavor ? 2.4 : 1.0)
            .attr("fill", d.color)
            .style("opacity", hasFlavor ? 0.8 : 0.28);

          mg.select(".plume-node-pct")
            .attr("x", p.halfW + 5)
            .attr("y", 0)
            .attr("text-anchor", "start")
            .attr("dominant-baseline", "middle")
            .text(hasFlavor ? `${Math.round(p.share * 100)}%` : "");
        });

      const cup = g
        .select(".ridgeline-tea-cup")
        .attr("transform", `translate(${d.x}, ${d.cupY})`);

      cup
        .select(".tea-circle-bg")
        .attr("r", d.r)
        .style("stroke", natureColorScale(d.teaData?.formula?.[0]?.nature || "neutral"));

      const imgSel = cup
        .select(".tea-img")
        .attr("href", d.teaData?.teaImg || URLS.defaultTea)
        .attr("x", -d.r)
        .attr("y", -d.r)
        .attr("width", d.r * 2)
        .attr("height", d.r * 2)
        .attr("preserveAspectRatio", "xMidYMid slice")
        .attr("clip-path", `url(#ridgeline-tea-clip-${i})`);

      bindImageFallback(imgSel.node(), URLS.defaultTea, "href");

      const scoreStr = `${d.natureScore > 0 ? "+" : ""}${d.natureScore.toFixed(1)}`;
      const labelY = d.cupY + d.r + 6;

      g.select(".ridgeline-x-tea-label")
        .attr("transform", `translate(${d.x}, ${labelY}) rotate(-36)`)
        .attr("text-anchor", "end")
        .attr("dominant-baseline", "hanging")
        .text(`${d.key} (${scoreStr})`);

      const hitW = Math.max(12, self.colStep);
      g.select(".ridgeline-col-hitbox")
        .attr("x", d.x - hitW * 0.5)
        .attr("y", self.plotTop - 16)
        .attr("width", hitW)
        .attr("height", self.height - self.plotTop + 12)
        .attr("fill", "transparent");
    });

    plumes
      .on("mouseenter", function (event, d) {
        self.onTeaHover?.(this, d, event);
      })
      .on("mouseleave", () => {
        self.onTeaLeave?.();
      });
  }
}