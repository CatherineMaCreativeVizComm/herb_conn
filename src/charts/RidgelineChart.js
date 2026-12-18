import * as d3 from "d3";
import gsap from "gsap";
import { URLS, FLAVOR_ORDER, natureColorScale, TEA_SMOKE_COLOR } from "../constants.js";
import {
  clamp,
  safeNum,
  bindImageFallback,
  sanitizeFlavors,
  normalizeNature,
  computeNatureScore,
  computeTeaFlavorProfile,
} from "../utils.js";

export function RidgelineChart({ defs, ridgelineLayer, onTeaHover, onTeaLeave }) {
  const axisGroup = ridgelineLayer.append("g").attr("class", "ridgeline-axis-group");
  const plumesGroup = ridgelineLayer.append("g").attr("class", "ridgeline-plumes-group");

  let width = 0;
  let height = 0;
  let riseProgress = 0;
  let flavors = [...FLAVOR_ORDER];
  let xScale = null;
  let yScale = null;
  let plotLeft = 0;
  let plotRight = 0;
  let plotTop = 36;
  let plotBottom = 0;
  let colStep = 0;
  let cupY = 0;
  let teaPlumes = [];
  const teaPosByKey = new Map();

  function computeLayout(teas, herbFlavorsMap) {
    teaPosByKey.clear();

    plotLeft = clamp(width * 0.11, 76, 108);
    plotRight = Math.max(plotLeft + 160, width - Math.max(28, width * 0.04));
    plotBottom = Math.max(plotTop + 120, height - 76);

    const enriched = teas
      .map((tea) => ({
        key: tea.name,
        teaData: tea,
        natureScore: computeNatureScore(tea),
        ...computeTeaFlavorProfile(tea, flavors, herbFlavorsMap),
      }))
      .sort((a, b) => a.natureScore - b.natureScore || d3.ascending(a.key, b.key));

    xScale = d3.scalePoint().domain(enriched.map((d) => d.key)).range([plotLeft, plotRight]).padding(0.48);
    yScale = d3.scalePoint().domain(flavors).range([plotTop, plotBottom]).padding(0.22);

    colStep = enriched.length > 1 ? (plotRight - plotLeft) / (enriched.length - 1) : plotRight - plotLeft;
    const cupR = clamp(colStep * 0.34, 5.5, 10);
    cupY = plotBottom + 24;

    const maxShare = Math.max(
      0.25,
      d3.max(enriched, (t) => d3.max(t.scores, (s) => s.share)) || 0.25
    );
    const halfWidthScale = d3
      .scalePow()
      .exponent(0.68)
      .domain([0, maxShare])
      .range([0.55, clamp(colStep * 1.45, 20, 54)]);

    const topWispLen = Math.min(20, ((plotBottom - plotTop) / Math.max(1, flavors.length - 1)) * 0.55);

    teaPlumes = enriched.map((d, tIdx) => {
      const baseX = xScale(d.key) ?? plotLeft;
      const color = TEA_SMOKE_COLOR(d.natureScore);

      const flavorPoints = flavors.map((flavor, fIdx) => {
        const y = yScale(flavor) ?? plotTop;
        const share = d.shareByFlavor.get(flavor) || 0;
        const halfW = share > 0.002 ? halfWidthScale(share) : 0.55;
        const curl = share > 0.002 ? Math.min(5, halfW * 0.18) : 0;
        const centerX = baseX + Math.sin(fIdx * 1.35 + tIdx * 0.9) * curl;
        return { flavor, y, centerX, xLeft: centerX - halfW, xRight: centerX + halfW, share, halfW };
      });

      const topY = Math.max(8, (flavorPoints[0]?.y ?? plotTop) - topWispLen);
      const botY = cupY - cupR - 1;
      const paddedPoints = [
        { y: topY, centerX: baseX, xLeft: baseX - 0.4, xRight: baseX + 0.4 },
        ...flavorPoints,
        { y: botY, centerX: baseX, xLeft: baseX - 1.2, xRight: baseX + 1.2 },
      ];

      teaPosByKey.set(d.key, { x: baseX, y: cupY, r: cupR });
      return { ...d, x: baseX, cupY, r: cupR, color, gradId: `tea-plume-grad-${tIdx}`, flavorPoints, paddedPoints };
    });
  }

  function ensureSmokeDefs() {
    if (!defs) return;

    defs
      .selectAll("clipPath#plumesRisingClip")
      .data([null])
      .join("clipPath")
      .attr("id", "plumesRisingClip")
      .selectAll("rect")
      .data([null])
      .join("rect")
      .attr("width", width)
      .attr("y", height)
      .attr("height", 0);

    const filter = defs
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

    const stops = [
      ["0%", 0.32],
      ["12%", 0.72],
      ["86%", 0.68],
      ["100%", 0.08],
    ];

    defs
      .selectAll("linearGradient.tea-plume-grad")
      .data(teaPlumes, (d) => d.key)
      .join("linearGradient")
      .attr("class", "tea-plume-grad")
      .attr("id", (d) => d.gradId)
      .attr("x1", "0%")
      .attr("y1", "100%")
      .attr("x2", "0%")
      .attr("y2", "0%")
      .each(function (d) {
        d3.select(this)
          .selectAll("stop")
          .data(stops)
          .join("stop")
          .attr("offset", (s) => s[0])
          .attr("stop-color", d.color)
          .attr("stop-opacity", (s) => s[1]);
      });
  }

  function renderAxes() {
    axisGroup.selectAll("*").remove();
    const rows = axisGroup
      .selectAll("g.ridgeline-y-row")
      .data(flavors, (f) => f)
      .join("g")
      .attr("class", "ridgeline-y-row")
      .attr("transform", (f) => `translate(0, ${yScale(f)})`);

    rows.append("line").attr("class", "ridgeline-flavor-guide").attr("x1", plotLeft - 14).attr("x2", plotRight + 14);
    rows.append("text").attr("class", "ridgeline-y-flavor").attr("x", plotLeft - 20).text((f) => f);

    axisGroup.append("text").attr("class", "ridgeline-axis-title").attr("x", plotLeft - 20).attr("y", 15).text("Flavors");
    axisGroup
      .append("text")
      .attr("class", "ridgeline-axis-title")
      .attr("x", (plotLeft + plotRight) * 0.5)
      .attr("y", 15)
      .text("Tea Flavor Smoke Plumes (Cold → Warm by Nature Score)");
  }

  function renderPlumes() {
    defs
      .selectAll("clipPath.ridgeline-tea-clip")
      .data(teaPlumes, (d) => d.key)
      .join("clipPath")
      .attr("class", "ridgeline-tea-clip")
      .attr("id", (_, i) => `ridgeline-tea-clip-${i}`)
      .selectAll("circle")
      .data((d) => [d])
      .join("circle")
      .attr("r", (d) => Math.max(2, d.r));

    const curve = d3.curveCatmullRom.alpha(0.5);
    const areaGen = d3.area().y((p) => p.y).x0((p) => p.xLeft).x1((p) => p.xRight).curve(curve);
    const spineGen = d3.line().x((p) => p.centerX).y((p) => p.y).curve(curve);
    const edgeGen = d3.line().x((p) => p.xRight).y((p) => p.y).curve(curve);

    const plumes = plumesGroup
      .selectAll("g.ridgeline-tea-plume")
      .data(teaPlumes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "ridgeline-tea-plume");
        const body = g.append("g").attr("class", "plume-smoke-body").attr("clip-path", "url(#plumesRisingClip)");
        body.append("path").attr("class", "plume-thin-link");
        body.append("path").attr("class", "plume-halo-area");
        body.append("path").attr("class", "plume-core-area");
        body.append("path").attr("class", "plume-wisp-edge");
        body.append("g").attr("class", "plume-markers");

        const cup = g.append("g").attr("class", "ridgeline-tea-cup");
        cup.append("circle").attr("class", "tea-circle-bg");
        cup.append("image").attr("class", "tea-img");

        g.append("text").attr("class", "ridgeline-x-tea-label");
        g.append("rect").attr("class", "ridgeline-col-hitbox");
        return g;
      });

    plumes.each(function (d, i) {
      const g = d3.select(this);
      const body = g.select(".plume-smoke-body");
      const areaD = areaGen(d.paddedPoints);

      body.select(".plume-thin-link").attr("stroke", d.color).attr("d", spineGen(d.paddedPoints));
      body.select(".plume-halo-area").attr("fill", `url(#${d.gradId})`).attr("filter", "url(#verticalSmokeBlur)").attr("d", areaD);
      body.select(".plume-core-area").attr("fill", `url(#${d.gradId})`).attr("d", areaD);
      body.select(".plume-wisp-edge").attr("stroke", d.color).attr("d", edgeGen(d.paddedPoints));

      body
        .select(".plume-markers")
        .selectAll("g.plume-node-marker")
        .data(d.flavorPoints, (p) => p.flavor)
        .join((enter) => {
          const mg = enter.append("g").attr("class", "plume-node-marker");
          mg.append("circle").attr("class", "plume-node-dot");
          mg.append("text").attr("class", "plume-node-pct");
          return mg;
        })
        .attr("transform", (p) => `translate(${p.centerX}, ${p.y})`)
        .each(function (p) {
          const active = p.share > 0.002;
          const mg = d3.select(this);
          mg.select(".plume-node-dot")
            .attr("r", active ? 2.4 : 1.0)
            .attr("fill", d.color)
            .style("opacity", active ? 0.8 : 0.28);
          mg.select(".plume-node-pct")
            .attr("x", p.halfW + 5)
            .text(active ? `${Math.round(p.share * 100)}%` : "");
        });

      const cup = g.select(".ridgeline-tea-cup").attr("transform", `translate(${d.x}, ${d.cupY})`);
      cup
        .select(".tea-circle-bg")
        .attr("r", d.r)
        .style("stroke", natureColorScale(normalizeNature(d.teaData?.formula?.[0]?.nature)));

      const img = cup
        .select(".tea-img")
        .attr("href", d.teaData?.teaImg || URLS.defaultTea)
        .attr("x", -d.r)
        .attr("y", -d.r)
        .attr("width", d.r * 2)
        .attr("height", d.r * 2)
        .attr("preserveAspectRatio", "xMidYMid slice")
        .attr("clip-path", `url(#ridgeline-tea-clip-${i})`);
      bindImageFallback(img.node(), URLS.defaultTea, "href");

      const scoreStr = `${d.natureScore > 0 ? "+" : ""}${d.natureScore.toFixed(1)}`;
      g.select(".ridgeline-x-tea-label")
        .attr("transform", `translate(${d.x}, ${d.cupY + d.r + 6}) rotate(-36)`)
        .text(`${d.key} (${scoreStr})`);

      const hitW = Math.max(12, colStep);
      g.select(".ridgeline-col-hitbox")
        .attr("x", d.x - hitW * 0.5)
        .attr("y", plotTop - 16)
        .attr("width", hitW)
        .attr("height", height - plotTop + 12);
    });

    plumes
      .on("mouseenter", function (e, d) {
        onTeaHover?.(this, d, e);
      })
      .on("mouseleave", () => onTeaLeave?.());
  }

  function clearHighlight() {
    plumesGroup.selectAll("g.ridgeline-tea-plume").classed("is-active", false).classed("is-dimmed", false);
    axisGroup.selectAll("g.ridgeline-y-row").classed("is-active", false).classed("is-dimmed", false);
  }

  function setRiseProgress(rawT) {
    riseProgress = clamp(safeNum(rawT, 0), 0, 1);
    if (!defs) return;

    const bottomY = (cupY || height) - 2;
    const smokeT = clamp(gsap.utils.mapRange(0.08, 0.98, 0, 1, riseProgress), 0, 1);
    const curTopY = gsap.utils.interpolate(bottomY, 0, smokeT);

    const clipRect = defs.select("clipPath#plumesRisingClip rect").node();
    if (clipRect) {
      gsap.set(clipRect, { attr: { x: 0, y: curTopY, width, height: Math.max(0, bottomY - curTopY) } });
    }
    gsap.set(plumesGroup.selectAll("g.plume-smoke-body").nodes(), {
      opacity: clamp(smokeT * 1.25, 0, 1),
    });
  }

  function build(leaves, teas) {
    const vw = document.documentElement.clientWidth || window.innerWidth || 1000;
    const vh = window.innerHeight || 700;
    width = Math.max(320, Math.min(vw * 0.7, 1920));
    height = Math.max(280, vh * 0.5);

    const herbFlavorsMap = new Map(
      (leaves || []).map((l) => [l.data?.englat, sanitizeFlavors(l.data?.flavors)])
    );
    flavors = [...FLAVOR_ORDER];

    computeLayout(teas || [], herbFlavorsMap);
    ensureSmokeDefs();
    renderAxes();
    renderPlumes();
    setRiseProgress(riseProgress);
  }

  return {
    isDraggable: false,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get riseProgress() {
      return riseProgress;
    },
    build,
    getTeaPos: (name) => teaPosByKey.get(name) || null,
    getTeaFlavorScores: (name) => teaPlumes.find((t) => t.key === name)?.scores || null,
    setVisibility(opacity, interactive) {
      const op = safeNum(opacity, 0);
      gsap.set(ridgelineLayer.node(), {
        opacity: op,
        display: op <= 0.005 ? "none" : "inline",
        pointerEvents: interactive ? "auto" : "none",
      });
      gsap.set(
        plumesGroup.selectAll("g.ridgeline-tea-plume, .ridgeline-col-hitbox").nodes(),
        { pointerEvents: interactive ? "auto" : "none" }
      );
      if (!interactive || op < 0.2) clearHighlight();
    },
    setRiseProgress,
    syncPositions(curTeaCenters) {
      plumesGroup.selectAll("g.ridgeline-tea-cup").attr("transform", (d) => {
        const tc = curTeaCenters?.get(d.key);
        return `translate(${safeNum(tc?.x, d.x)}, ${safeNum(tc?.y, d.cupY)})`;
      });
    },
    highlightByTea(teaNode) {
      const key = teaNode?.key;
      plumesGroup
        .selectAll("g.ridgeline-tea-plume")
        .classed("is-active", (p) => p.key === key)
        .classed("is-dimmed", (p) => p.key !== key)
        .filter((p) => p.key === key)
        .raise();

      const hovered = teaPlumes.find((p) => p.key === key);
      const active = new Set((hovered?.scores || []).filter((s) => s.share > 0.002).map((s) => s.flavor));
      axisGroup
        .selectAll("g.ridgeline-y-row")
        .classed("is-active", (f) => active.has(f))
        .classed("is-dimmed", (f) => active.size > 0 && !active.has(f));
    },
    clearHighlight,
    destroy() {},
  };
}

export const createRidgelineChart = RidgelineChart;