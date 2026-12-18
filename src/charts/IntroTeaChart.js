import * as d3 from "d3";
import { URLS } from "../constants.js";
import {
  clamp,
  safeNum,
  bindImageFallback,
  isFullCircleIntroTea,
  computeIntroOrbitLayout,
} from "../utils.js";

export const FEATURED_TEA_IDS = ["8", "18", "96", "141", "142"];

const DUMMY_TEA_TEXT =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor.";

// Replace dummy values per tea ID when your final copy is ready
export const INTRO_TEA_DESCRIPTIONS = {
  "8": DUMMY_TEA_TEXT,
  "18": DUMMY_TEA_TEXT,
  "96": DUMMY_TEA_TEXT,
  "141": DUMMY_TEA_TEXT,
  "142": DUMMY_TEA_TEXT,
};

function computeOutwardLabelPlacement(hx, hy, cx, cy, side) {
  const dx = hx - cx;
  const dy = hy - cy;
  const onLeft = dx < -1.5;
  const anchorSide = onLeft ? "left" : "right";

  const x = onLeft ? -6 : side + 6;
  let y = side * 0.5;
  if (dy < -side * 0.65) y = -4;
  else if (dy > side * 0.65) y = side + 6;

  return { anchorSide, x, y };
}

export function IntroTeaChart({
  defs,
  introLayer,
  drawerLayer,
}) {
  const clonesGroup = introLayer.append("g").attr("class", "intro-herb-clones-group");
  const teasGroup = introLayer.append("g").attr("class", "intro-teas-group");

  let width = 0;
  let height = 0;
  let herbSide = 28;
  let teaBoxWidth = 190;
  let teaNodes = [];
  let duplicateClones = [];
  let primaryBoxByHerb = new Map();
  let teaKeysByHerb = new Map();
  let featuredHerbSet = new Set();

  function computeLayout(leaves, teas) {
    primaryBoxByHerb.clear();
    teaKeysByHerb.clear();
    featuredHerbSet.clear();
    teaNodes = [];
    duplicateClones = [];

    const leafDataByKey = new Map((leaves || []).map((l) => [l.data?.englat, l.data]));
    const teaById = new Map((teas || []).map((t) => [String(t.id ?? "").trim(), t]));

    const selectedTeas = FEATURED_TEA_IDS.map((id) => teaById.get(id)).filter(Boolean);
    const row1Teas = selectedTeas.slice(0, 3);
    const row2Teas = selectedTeas.slice(3, 5);

    const rows = [
      { items: row1Teas, yFrac: 0.27, cols: 3 },
      { items: row2Teas, yFrac: 0.72, cols: 2 },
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
        const nHerbs = formula.length;

        const isFullCircle = isFullCircleIntroTea(tea);
        const cy = isFullCircle ? baseCy : baseCy + herbSide * 0.35;
        const maxOrbitR = Math.min(colStep * 0.35, height * 0.20);

        const { orbitR, angles } = computeIntroOrbitLayout(
          nHerbs,
          herbSide,
          teaR,
          isFullCircle,
          maxOrbitR
        );

        const herbKeys = [];

        formula.forEach((item, hIdx) => {
          const key = item.englat;
          if (!key) return;

          featuredHerbSet.add(key);
          herbKeys.push(key);

          if (!teaKeysByHerb.has(key)) teaKeysByHerb.set(key, new Set());
          teaKeysByHerb.get(key).add(tea.name);

          const angle = angles[hIdx] ?? -Math.PI * 0.5;
          const hx = cx + Math.cos(angle) * orbitR;
          const hy = cy + Math.sin(angle) * orbitR;

          const herbData = leafDataByKey.get(key) || {
            englat: key,
            herbImg: URLS.defaultHerb,
          };
          const placement = computeOutwardLabelPlacement(hx, hy, cx, cy, herbSide);

          const box = {
            x0: hx - herbR,
            y0: hy - herbR,
            cx: hx,
            cy: hy,
            side: herbSide,
            placement,
          };

          if (!primaryBoxByHerb.has(key)) {
            primaryBoxByHerb.set(key, box);
          } else {
            duplicateClones.push({
              id: `clone:${tea.name}:${key}:${hIdx}`,
              teaKey: tea.name,
              englat: key,
              herbData,
              ...box,
            });
          }
        });

        const teaIdStr = String(tea.id ?? "").trim();
        teaNodes.push({
          id: `intro-tea:${teaIdStr || tea.name}`,
          teaId: teaIdStr,
          nodeType: "tea",
          key: tea.name,
          teaData: tea,
          descText: INTRO_TEA_DESCRIPTIONS[teaIdStr] || DUMMY_TEA_TEXT,
          isFullCircle,
          herbKeys,
          x: cx,
          y: cy,
          r: teaR,
          orbitR,
        });
      });
    });
  }

  function renderDOM() {
    defs
      .selectAll("clipPath.intro-tea-clip")
      .data(teaNodes, (d) => d.key)
      .join("clipPath")
      .attr("class", "intro-tea-clip")
      .attr("id", (_, i) => `intro-tea-clip-${i}`)
      .selectAll("circle")
      .data((d) => [d])
      .join("circle")
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("r", (d) => Math.max(4, d.r));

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
      const g = d3.select(this);
      g.attr("transform", `translate(${d.x0}, ${d.y0})`);

      g.select(".drawer-face")
        .attr("width", d.side)
        .attr("height", d.side)
        .attr("rx", d.side * 0.5)
        .attr("ry", d.side * 0.5)
        .attr("fill", "transparent");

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
        const fo = g.append("foreignObject").attr("class", "intro-tea-desc-fo");
        fo.append("xhtml:div").attr("class", "intro-tea-textbox");
        return g;
      });

    teaSel.each(function (d, i) {
      const g = d3.select(this);
      g.attr("transform", `translate(${d.x}, ${d.y})`);

      g.select(".tea-circle-bg")
        .attr("r", d.r)
        .attr("filter", "url(#teaCupShadow)");

      const imgSel = g
        .select(".tea-img")
        .attr("href", d.teaData?.teaImg || URLS.defaultTea)
        .attr("x", -d.r)
        .attr("y", -d.r)
        .attr("width", d.r * 2)
        .attr("height", d.r * 2)
        .attr("preserveAspectRatio", "xMidYMid meet")
        .attr("clip-path", `url(#intro-tea-clip-${i})`);

      bindImageFallback(imgSel.node(), URLS.defaultTea, "href");

      // Place title right under the tea cup for semi-circles, or below the full ring for 24-flavor
      const titleY = d.isFullCircle ? d.orbitR + herbSide * 0.5 + 18 : d.r + 16;
      g.select(".intro-tea-title")
        .attr("x", 0)
        .attr("y", titleY)
        .text(d.key);

      // Text box positioned directly underneath the tea title
      const boxH = 74;
      const fo = g
        .select(".intro-tea-desc-fo")
        .attr("x", -teaBoxWidth * 0.5)
        .attr("y", titleY + 6)
        .attr("width", teaBoxWidth)
        .attr("height", boxH);

      fo.select(".intro-tea-textbox").text(d.descText);
    });
  }

  function build(leaves, teas, maxStageWidth, maxViewportHeight) {
    const vw = document.documentElement.clientWidth || window.innerWidth || 1000;
    const vh = window.innerHeight || 700;

    width = Math.max(360, Math.min(safeNum(maxStageWidth, vw * 0.92), vw * 0.92));
    height = Math.max(420, Math.min(safeNum(maxViewportHeight, vh * 0.86), width * 0.70));

    computeLayout(leaves || [], teas || []);
    renderDOM();
  }

  function getHerbBox(englat) {
    const b = primaryBoxByHerb.get(englat);
    if (!b) return null;
    return {
      x0: b.x0,
      y0: b.y0,
      side: b.side,
      placement: b.placement,
    };
  }

  function hasHerb(englat) {
    return featuredHerbSet.has(englat);
  }

  function getTeaPos(teaName) {
    const t = teaNodes.find((n) => n.key === teaName);
    return t ? { x: t.x, y: t.y, r: t.r } : null;
  }

  function setVisibility(opacity) {
    const op = safeNum(opacity, 0);
    introLayer
      .style("opacity", op)
      .style("display", op <= 0.005 ? "none" : null)
      .style("pointer-events", "none");

    teasGroup
      .selectAll("g.intro-tea-node, g.intro-tea-node *")
      .style("pointer-events", "none");

    clonesGroup
      .selectAll("g.intro-herb-clone, g.intro-herb-clone *")
      .style("pointer-events", "none");

    clearHighlight();
  }

  function clearHighlight() {
    teasGroup.selectAll("g.intro-tea-node").style("opacity", null);
    clonesGroup.selectAll("g.intro-herb-clone").style("opacity", null);
    drawerLayer?.selectAll("g.herb-drawer").classed("is-dimmed", false);
  }

  function destroy() {
    clearHighlight();
  }

  return {
    isDraggable: false,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    build,
    getHerbBox,
    hasHerb,
    getTeaPos,
    setVisibility,
    clearHighlight,
    destroy,
  };
}

export const createIntroTeaChart = IntroTeaChart;