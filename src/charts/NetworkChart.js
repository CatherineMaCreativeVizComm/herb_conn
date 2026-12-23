import * as d3 from "d3";
import {
  URLS,
  NATURE_CONFIG,
  NATURE_ORDER,
  MIN_NATURE_SCORE,
  MAX_NATURE_SCORE,
  natureColorScale,
} from "../constants.js";
import {
  clamp,
  safeNum,
  setSvgLayerState,
  syncCircleClipPaths,
  applyClippedImage,
  createSimController,
  normalizeNature,
  computeNatureScore,
} from "../utils.js";

const BASE_IMG_RADIUS = 10.5;
const DONUT_GAP = 1;
const BASE_DONUT_THICKNESS = 9;

export function NetworkChart({ defs, beeswarmLayer, onTick, onTeaHover, onTeaLeave }) {
  const simCtrl = createSimController();
  const axisGroup = beeswarmLayer.append("g").attr("class", "beeswarm-axis-group");
  const guideGroup = beeswarmLayer.append("g").attr("class", "beeswarm-hover-guide");
  const donutsGroup = beeswarmLayer.append("g").attr("class", "beeswarm-donuts-group");

  let width = 0;
  let height = 0;
  let axisY = 0;
  let centerY = 0;
  let xScale = null;

  let teaNodes = [];
  let teaNodeByKey = new Map();
  const herbTargetByKey = new Map();

  function clearHighlight() {
    donutsGroup
      .selectAll("g.beeswarm-tea-node")
      .classed("is-dimmed", false)
      .classed("is-active", false);
    guideGroup.selectAll("*").remove();
  }

  function initSimulation(teas, leaves) {
    const sizeScale = clamp(Math.min(width / 1000, height / 520), 0.72, 1.08);
    const imgR = BASE_IMG_RADIUS * sizeScale;
    const outerR = imgR + DONUT_GAP + BASE_DONUT_THICKNESS * sizeScale;

    teaNodes = teas.map((tea, idx) => {
      const natureScore = computeNatureScore(tea);
      const targetX = xScale(natureScore);
      return {
        key: tea.name,
        teaData: tea,
        natureScore,
        imgR,
        r: outerR,
        collideR: outerR + 3,
        targetX,
        x: targetX,
        y: centerY + ((idx % 5) - 2) * 8,
        vx: 0,
        vy: 0,
      };
    });

    teaNodeByKey = new Map(teaNodes.map((t) => [t.key, t]));

    const minX = outerR + 12;
    const maxX = width - outerR - 12;
    const minY = outerR + 18;
    const maxY = axisY - outerR - 12;

    const boundsForce = () => {
      for (const n of teaNodes) {
        if (n.x < minX) n.vx += (minX - n.x) * 0.5;
        else if (n.x > maxX) n.vx -= (n.x - maxX) * 0.5;
        if (n.y < minY) n.vy += (minY - n.y) * 0.5;
        else if (n.y > maxY) n.vy -= (n.y - maxY) * 0.5;
        n.x = clamp(n.x, minX, maxX);
        n.y = clamp(n.y, minY, maxY);
      }
    };

    const sim = simCtrl.attach(
      d3
        .forceSimulation(teaNodes)
        .velocityDecay(0.62)
        .alphaDecay(0.022)
        .force("x", d3.forceX((d) => d.targetX).strength(0.88))
        .force("y", d3.forceY(centerY).strength(0.075))
        .force("collide", d3.forceCollide((d) => d.collideR).strength(0.95).iterations(4))
        .force("bounds", boundsForce)
        .stop()
    );

    for (let i = 0; i < 240; i++) sim.tick();

    herbTargetByKey.clear();
    leaves.forEach((leaf) => {
      const connected = (leaf.data?.teas || [])
        .map((tName) => teaNodeByKey.get(tName))
        .filter(Boolean);
      const cx = connected.length ? d3.mean(connected, (t) => t.x) : width * 0.5;
      const cy = connected.length ? d3.mean(connected, (t) => t.y) : centerY;
      const side = Math.max(4, (leaf.cabSide || 10) * 0.45);
      herbTargetByKey.set(leaf.data?.englat, { x0: cx - side * 0.5, y0: cy - side * 0.5, side });
    });

    sim.on("tick", () => onTick?.());
  }

  function renderAxis(plotLeft, plotRight) {
    axisGroup.selectAll("*").remove();

    axisGroup
      .append("line")
      .attr("class", "beeswarm-center-guide")
      .attr("x1", plotLeft)
      .attr("x2", plotRight)
      .attr("y1", centerY)
      .attr("y2", centerY);

    const zeroX = xScale(0);
    axisGroup
      .append("line")
      .attr("class", "beeswarm-zero-line")
      .attr("x1", zeroX)
      .attr("x2", zeroX)
      .attr("y1", 20)
      .attr("y2", axisY);

    axisGroup
      .append("line")
      .attr("class", "beeswarm-axis-line")
      .attr("x1", plotLeft)
      .attr("x2", plotRight)
      .attr("y1", axisY)
      .attr("y2", axisY);

    const ticks = axisGroup
      .selectAll("g.beeswarm-tick")
      .data(NATURE_CONFIG, (d) => d.score)
      .join("g")
      .attr("class", "beeswarm-tick")
      .attr("transform", (d) => `translate(${xScale(d.score)}, ${axisY})`);

    ticks.append("line").attr("class", "beeswarm-tick-mark").attr("y1", -4).attr("y2", 5);
    ticks
      .append("text")
      .attr("class", "beeswarm-tick-num")
      .attr("y", 17)
      .text((d) => (d.score > 0 ? `+${d.score}` : String(d.score)));

    ticks
      .filter(
        (d) =>
          d.score === MIN_NATURE_SCORE ||
          d.score === -2 ||
          d.score === 0 ||
          d.score === MAX_NATURE_SCORE
      )
      .append("text")
      .attr("class", "beeswarm-tick-sub")
      .attr("y", 31)
      .text((d) => d.short);
  }

  function renderDonuts() {
    syncCircleClipPaths(defs, "beeswarm-tea-clip", "beeswarm-tea-clip", teaNodes, (d) => d.imgR, 2);

    const arcGenerator = d3
      .arc()
      .innerRadius((d) => d.imgR + DONUT_GAP)
      .outerRadius((d) => d.r);

    const donutGroups = donutsGroup
      .selectAll("g.beeswarm-tea-node")
      .data(teaNodes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "beeswarm-tea-node");
        g.append("circle").attr("class", "tea-circle-bg");
        g.append("image").attr("class", "tea-img");
        g.append("g").attr("class", "tea-donut-group");
        return g;
      });

    donutGroups.each(function (d, i) {
      const g = d3.select(this).attr("transform", `translate(${d.x}, ${d.y})`);
      g.select(".tea-circle-bg").attr("r", d.r);
      applyClippedImage(
        g.select(".tea-img"),
        d.teaData?.teaImg,
        URLS.defaultTea,
        d.imgR,
        `beeswarm-tea-clip-${i}`
      );

      const sortedFormula = [...(d.teaData?.formula || [])]
        .filter((f) => f.arcProp > 0.001)
        .sort(
          (a, b) =>
            (NATURE_ORDER.get(normalizeNature(a.nature)) ?? 99) -
            (NATURE_ORDER.get(normalizeNature(b.nature)) ?? 99)
        );

      const arcSum = d3.sum(sortedFormula, (f) => f.arcProp) || 1;
      let cursor = 0;
      const donutArcs = sortedFormula.map((f) => {
        const span = (f.arcProp / arcSum) * Math.PI * 2;
        const arc = {
          imgR: d.imgR,
          r: d.r,
          startAngle: cursor,
          endAngle: cursor + span,
          nature: normalizeNature(f.nature),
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

    donutGroups
      .on("mouseenter", function (event, d) {
        onTeaHover?.(this, d, event);
      })
      .on("mouseleave", () => onTeaLeave?.());
  }

  function build(leaves, teas, stageWidth, stageHeight) {
    simCtrl.destroy();

    width = Math.max(320, safeNum(stageWidth, 960));
    height = Math.max(280, safeNum(stageHeight, 560));

    const plotPad = clamp(width * 0.06, 36, 84);
    const plotLeft = plotPad;
    const plotRight = width - plotPad;
    centerY = height * 0.46;
    axisY = height - 42;

    xScale = d3
      .scaleLinear()
      .domain([MIN_NATURE_SCORE, MAX_NATURE_SCORE])
      .range([plotLeft, plotRight]);

    initSimulation(teas || [], leaves || []);
    renderAxis(plotLeft, plotRight);
    renderDonuts();
  }

  return {
    ...simCtrl,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    build,
    getHerbBox: (englat) => herbTargetByKey.get(englat) || null,
    getTeaPos(teaName) {
      const n = teaNodeByKey.get(teaName);
      return n ? { x: safeNum(n.x, width * 0.5), y: safeNum(n.y, centerY), r: n.r } : null;
    },
    getTeaScore: (teaName) => teaNodeByKey.get(teaName)?.natureScore ?? null,
    setVisibility(opacity, interactive) {
      const op = setSvgLayerState(beeswarmLayer, opacity, interactive);
      if (!interactive || op < 0.2) clearHighlight();
    },
    syncPositions(curTeaCenters) {
      const fallbackX = safeNum(width * 0.5, 0);
      const fallbackY = safeNum(centerY, 0);
      donutsGroup.selectAll("g.beeswarm-tea-node").attr("transform", (d) => {
        const tc = curTeaCenters?.get(d.key);
        return `translate(${safeNum(tc?.x, safeNum(d.x, fallbackX))}, ${safeNum(tc?.y, safeNum(d.y, fallbackY))})`;
      });
    },
    highlightByTea(teaNode) {
      const target = teaNodeByKey.get(teaNode.key) || teaNode;
      donutsGroup
        .selectAll("g.beeswarm-tea-node")
        .classed("is-dimmed", (t) => t.key !== target.key)
        .classed("is-active", (t) => t.key === target.key);

      guideGroup.selectAll("*").remove();
      if (target && xScale && Number.isFinite(target.natureScore)) {
        const scoreX = xScale(target.natureScore);
        guideGroup
          .append("line")
          .attr("class", "beeswarm-drop-line")
          .attr("x1", target.x)
          .attr("y1", target.y + target.r + 2)
          .attr("x2", scoreX)
          .attr("y2", axisY);

        guideGroup
          .append("circle")
          .attr("class", "beeswarm-drop-dot")
          .attr("cx", scoreX)
          .attr("cy", axisY)
          .attr("r", 3.5);
      }
    },
    clearHighlight,
    destroy() {
      clearHighlight();
      simCtrl.destroy();
    },
  };
}