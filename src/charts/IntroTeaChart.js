import * as d3 from "d3";
import { URLS } from "../constants.js";
import {
  clamp,
  safeNum,
  getViewportSize,
  cloneTemplate,
  bindImageFallback,
  setSvgLayerState,
  syncCircleClipPaths,
  applyClippedImage,
  isFullCircleIntroTea,
  computeIntroOrbitLayout,
} from "../utils.js";

export const FEATURED_TEA_IDS = ["8", "18", "96", "141", "142"];

const DUMMY_TEA_TEXT =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor.";

export const INTRO_TEA_DESCRIPTIONS = {
  "8": DUMMY_TEA_TEXT,
  "18": DUMMY_TEA_TEXT,
  "96": DUMMY_TEA_TEXT,
  "141": DUMMY_TEA_TEXT,
  "142": DUMMY_TEA_TEXT,
};

function computeOutwardLabelPlacement(hx, hy, cx, cy, side) {
  const onLeft = hx - cx < -1.5;
  const dy = hy - cy;
  let y = side * 0.5;
  if (dy < -side * 0.65) y = -4;
  else if (dy > side * 0.65) y = side + 6;
  return { anchorSide: onLeft ? "left" : "right", x: onLeft ? -6 : side + 6, y };
}

export function IntroTeaChart({ rootEl, defs, introLayer }) {
  const clonesGroup = introLayer.append("g").attr("class", "intro-herb-clones-group");
  const teasGroup = introLayer.append("g").attr("class", "intro-teas-group");

  let width = 0;
  let height = 0;
  let herbSide = 28;
  let teaBoxWidth = 190;
  let teaNodes = [];
  let duplicateClones = [];
  const primaryBoxByHerb = new Map();

  function computeLayout(leaves, teas) {
    primaryBoxByHerb.clear();
    teaNodes = [];
    duplicateClones = [];

    const leafDataByKey = new Map((leaves || []).map((l) => [l.data?.englat, l.data]));
    const teaById = new Map((teas || []).map((t) => [String(t.id ?? "").trim(), t]));
    const selectedTeas = FEATURED_TEA_IDS.map((id) => teaById.get(id)).filter(Boolean);

    const rows = [
      { items: selectedTeas.slice(0, 3), yFrac: 0.27, cols: 3 },
      { items: selectedTeas.slice(3, 5), yFrac: 0.72, cols: 2 },
    ].filter((r) => r.items.length > 0);

    const sidePad = clamp(width * 0.06, 36, 80);
    const usableW = Math.max(260, width - sidePad * 2);
    const baseColStep = usableW / 3;

    const teaR = clamp(baseColStep * 0.115, 22, 30);
    herbSide = clamp(baseColStep * 0.11, 24, 32);
    teaBoxWidth = clamp(baseColStep * 0.76, 150, 230);
    const herbR = herbSide * 0.5;

    rows.forEach((row) => {
      const colStep = usableW / row.cols;
      const baseCy = height * row.yFrac;

      row.items.forEach((tea, idxInRow) => {
        const cx = sidePad + colStep * (idxInRow + 0.5);
        const formula = tea.formula || [];
        const isFullCircle = isFullCircleIntroTea(tea);
        const cy = isFullCircle ? baseCy : baseCy + herbSide * 0.35;
        const maxOrbitR = Math.min(colStep * 0.35, height * 0.2);

        const { orbitR, angles } = computeIntroOrbitLayout(
          formula.length,
          herbSide,
          teaR,
          isFullCircle,
          maxOrbitR
        );

        formula.forEach((item, hIdx) => {
          const key = item.englat;
          if (!key) return;

          const angle = angles[hIdx] ?? -Math.PI * 0.5;
          const hx = cx + Math.cos(angle) * orbitR;
          const hy = cy + Math.sin(angle) * orbitR;
          const herbData = leafDataByKey.get(key) || { englat: key, herbImg: URLS.defaultHerb };
          const box = {
            x0: hx - herbR,
            y0: hy - herbR,
            side: herbSide,
            placement: computeOutwardLabelPlacement(hx, hy, cx, cy, herbSide),
          };

          if (!primaryBoxByHerb.has(key)) {
            primaryBoxByHerb.set(key, box);
          } else {
            duplicateClones.push({
              id: `clone:${tea.name}:${key}:${hIdx}`,
              englat: key,
              herbData,
              ...box,
            });
          }
        });

        const teaIdStr = String(tea.id ?? "").trim();
        teaNodes.push({
          key: tea.name,
          teaData: tea,
          descText: INTRO_TEA_DESCRIPTIONS[teaIdStr] || DUMMY_TEA_TEXT,
          isFullCircle,
          x: cx,
          y: cy,
          r: teaR,
          orbitR,
        });
      });
    });
  }

  function renderDOM() {
    syncCircleClipPaths(defs, "intro-tea-clip", "intro-tea-clip", teaNodes, (d) => d.r, 4);

    const cloneSel = clonesGroup
      .selectAll("g.intro-herb-clone")
      .data(duplicateClones, (d) => d.id)
      .join((enter) => {
        const g = enter.append("g").attr("class", "intro-herb-clone");
        g.append("rect").attr("class", "drawer-face is-photo-circle");
        g.append("image")
          .attr("class", "herb-node-img")
          .attr("preserveAspectRatio", "xMidYMid meet")
          .attr("clip-path", "url(#herbNodeRoundedClip)");
        g.append("text").attr("class", "intro-herb-label");
        return g;
      });

    cloneSel.each(function (d) {
      const g = d3.select(this).attr("transform", `translate(${d.x0}, ${d.y0})`);
      g.select(".drawer-face")
        .attr("width", d.side)
        .attr("height", d.side)
        .attr("rx", d.side * 0.5)
        .attr("ry", d.side * 0.5);

      const imgSel = g
        .select(".herb-node-img")
        .attr("href", d.herbData.herbImg || URLS.defaultHerb)
        .attr("width", d.side)
        .attr("height", d.side);
      bindImageFallback(imgSel.node(), URLS.defaultHerb, "href");

      const { anchorSide, x, y } = d.placement;
      g.select(".intro-herb-label")
        .classed("intro-herb-label-left", anchorSide === "left")
        .classed("intro-herb-label-right", anchorSide === "right")
        .attr("x", x)
        .attr("y", y)
        .text(d.englat);
    });

    const teaSel = teasGroup
      .selectAll("g.intro-tea-node")
      .data(teaNodes, (d) => d.key)
      .join((enter) => {
        const g = enter.append("g").attr("class", "intro-tea-node");
        g.append("circle").attr("class", "tea-circle-bg");
        g.append("image").attr("class", "tea-img");
        g.append("text").attr("class", "intro-tea-title");
        g.append("foreignObject")
          .attr("class", "intro-tea-desc-fo")
          .append(() => cloneTemplate(rootEl, "#introTeaTextboxTpl"));
        return g;
      });

    teaSel.each(function (d, i) {
      const g = d3.select(this).attr("transform", `translate(${d.x}, ${d.y})`);
      g.select(".tea-circle-bg").attr("r", d.r);
      applyClippedImage(
        g.select(".tea-img"),
        d.teaData?.teaImg,
        URLS.defaultTea,
        d.r,
        `intro-tea-clip-${i}`
      );

      const titleY = d.isFullCircle ? d.orbitR + herbSide * 0.5 + 18 : d.r + 16;
      g.select(".intro-tea-title").attr("x", 0).attr("y", titleY).text(d.key);

      g.select(".intro-tea-desc-fo")
        .attr("x", -teaBoxWidth * 0.5)
        .attr("y", titleY + 6)
        .attr("width", teaBoxWidth)
        .attr("height", 74);

      g.select(".intro-tea-textbox").text(d.descText);
    });
  }

  function build(leaves, teas, maxStageWidth, maxViewportHeight) {
    const { vw, vh } = getViewportSize();
    width = Math.max(360, Math.min(safeNum(maxStageWidth, vw * 0.92), vw * 0.92));
    height = Math.max(420, Math.min(safeNum(maxViewportHeight, vh * 0.86), width * 0.7));

    computeLayout(leaves || [], teas || []);
    renderDOM();
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    build,
    getHerbBox: (englat) => primaryBoxByHerb.get(englat) || null,
    setVisibility: (opacity) => setSvgLayerState(introLayer, opacity, false),
    destroy() {},
  };
}