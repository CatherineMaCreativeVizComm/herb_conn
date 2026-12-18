import * as d3 from "d3";
import { natureColorScale } from "../constants.js";
import { safeNum, normalizeNature } from "../utils.js";

const SEPARATION_EXPANSION = 1.045; // Subtle separation while keeping cabinet tight & cohesive
const SQUARE_SHRINK = 0.92;         // Clean, modest gap between neighboring squares
const LINK_STROKE_WIDTH = 1.45;

export function CircleNetworkChart({
  defs,
  linksLayer,
  teasLayer,
}) {
  let width = 0;
  let height = 0;
  let herbBoxByKey = new Map();
  let teaNodes = [];
  let teaByKey = new Map();

  let activeTeaKey = null;
  let activeAnchor = null;

  let activeHerbData = null;
  let activeHerbTeaAnchors = null;

  let lastHerbCenters = null;

  function ensureCupShadowFilter() {
    if (!defs) return;
    const filter = defs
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

  function computeSeparatedCabinetLayout(leaves, teas, carouselBottomY) {
    herbBoxByKey.clear();
    teaByKey.clear();

    const list = leaves || [];
    if (!list.length) {
      teaNodes = [];
      return;
    }

    const minX = d3.min(list, (l) => l.cabX0) ?? 0;
    const maxX = d3.max(list, (l) => l.cabX0 + l.cabSide) ?? width;
    const minY = d3.min(list, (l) => l.cabY0) ?? 0;
    const maxY = d3.max(list, (l) => l.cabY0 + l.cabSide) ?? height;

    const cabW = Math.max(1, maxX - minX);
    const cabH = Math.max(1, maxY - minY);
    const origCx = (minX + maxX) * 0.5;
    const origCy = (minY + maxY) * 0.5;

    const topClearY = carouselBottomY + 22;
    const availH = Math.max(200, height - topClearY - 12);
    const availW = Math.max(260, width - 36);

    const fitScale = Math.min(
      1,
      availW / (cabW * SEPARATION_EXPANSION),
      availH / (cabH * SEPARATION_EXPANSION)
    );
    const spread = SEPARATION_EXPANSION * fitScale;

    const targetCx = width * 0.5;
    const targetCy = topClearY + availH * 0.5;

    list.forEach((leaf) => {
      const key = leaf.data.englat;
      const origNodeCx = leaf.cabX0 + leaf.cabSide * 0.5;
      const origNodeCy = leaf.cabY0 + leaf.cabSide * 0.5;

      const nx = targetCx + (origNodeCx - origCx) * spread;
      const ny = targetCy + (origNodeCy - origCy) * spread;
      const side = Math.max(6, leaf.cabSide * SQUARE_SHRINK * fitScale);

      herbBoxByKey.set(key, {
        x0: nx - side * 0.5,
        y0: ny - side * 0.5,
        cx: nx,
        cy: ny,
        side,
      });
    });

    const sortedTeas = [...(teas || [])].sort((a, b) => d3.ascending(a.name, b.name));
    teaNodes = sortedTeas.map((tea, idx) => {
      const col = idx % 3;
      const anchorX = width * (0.24 + col * 0.26);
      const anchorY = carouselBottomY - 10;
      const node = {
        id: `tea:${tea.name}`,
        nodeType: "tea",
        key: tea.name,
        teaData: tea,
        x: anchorX,
        y: anchorY,
        r: 14,
      };
      teaByKey.set(tea.name, node);
      return node;
    });
  }

  function renderConnectionPaths() {
    let activeLinks = [];

    if (activeTeaKey && activeAnchor) {
      const teaNode = teaByKey.get(activeTeaKey);
      const formula = teaNode?.teaData?.formula || [];
      const sx = safeNum(activeAnchor.x, width * 0.5);
      const sy = safeNum(activeAnchor.y, 120);

      activeLinks = formula
        .map((item) => {
          const cur = lastHerbCenters?.get(item.englat) || herbBoxByKey.get(item.englat);
          if (!cur) return null;
          const tx = safeNum(cur.cx ?? cur.x0 + cur.side * 0.5, sx);
          const ty = safeNum(cur.cy ?? cur.y0 + cur.side * 0.5, sy);
          return {
            id: `tea:${activeTeaKey}|${item.englat}`,
            nature: normalizeNature(item.nature),
            sx,
            sy,
            tx,
            ty,
          };
        })
        .filter(Boolean);
    } else if (activeHerbData && activeHerbTeaAnchors?.length) {
      const key = activeHerbData.englat;
      const cur = lastHerbCenters?.get(key) || herbBoxByKey.get(key);
      if (cur) {
        const tx = safeNum(cur.cx ?? cur.x0 + cur.side * 0.5, width * 0.5);
        const ty = safeNum(cur.cy ?? cur.y0 + cur.side * 0.5, height * 0.5);
        const herbNature = normalizeNature(activeHerbData.nature);

        activeLinks = activeHerbTeaAnchors.map((anc) => ({
          id: `herb:${key}|${anc.teaName}`,
          nature: herbNature,
          sx: safeNum(anc.x, width * 0.5),
          sy: safeNum(anc.y, 120),
          tx,
          ty,
        }));
      }
    }

    if (!activeLinks.length) {
      linksLayer.selectAll("path.tea-herb-link").remove();
      return;
    }

    linksLayer
      .selectAll("path.tea-herb-link")
      .data(activeLinks, (d) => d.id)
      .join("path")
      .attr("class", "tea-herb-link is-active")
      .attr("fill", "none")
      .attr("stroke", (d) => natureColorScale(d.nature))
      .attr("stroke-width", LINK_STROKE_WIDTH)
      .attr("d", (d) => {
        const dy = Math.max(24, (d.ty - d.sy) * 0.45);
        return `M ${d.sx},${d.sy} C ${d.sx},${d.sy + dy} ${d.tx},${d.ty - dy} ${d.tx},${d.ty}`;
      });
  }

  function build(leaves, teas, _rawLinks, stageWidth, stageHeight, carouselBottomY = 180) {
    width = Math.max(320, safeNum(stageWidth, 1100));
    height = Math.max(380, safeNum(stageHeight, 660));

    teasLayer?.selectAll("*").remove();
    linksLayer?.selectAll("*").remove();

    ensureCupShadowFilter();
    computeSeparatedCabinetLayout(leaves, teas, carouselBottomY);
  }

  function getHerbBox(englat) {
    const b = herbBoxByKey.get(englat);
    return b ? { x0: b.x0, y0: b.y0, side: b.side } : null;
  }

  function getTeaPos(teaName) {
    const n = teaByKey.get(teaName);
    return n ? { x: n.x, y: n.y, r: n.r } : null;
  }

  function setVisibility(linksOpacity, _teasOpacity, interactive) {
    const lOp = safeNum(linksOpacity, 0);
    linksLayer
      .style("opacity", lOp)
      .style("display", lOp <= 0.005 ? "none" : null)
      .style("pointer-events", "none");

    teasLayer?.style("display", "none").style("pointer-events", "none");

    if (!interactive && lOp <= 0.05) {
      clearHighlight();
    }
  }

  function syncPositions(_curTeaCenters, curHerbCenters) {
    lastHerbCenters = curHerbCenters;
    if ((activeTeaKey && activeAnchor) || (activeHerbData && activeHerbTeaAnchors?.length)) {
      renderConnectionPaths();
    }
  }

  function highlightTeaFromCarousel(teaName, anchorPt) {
    const teaNode = teaByKey.get(teaName);
    if (!teaNode) return;

    activeHerbData = null;
    activeHerbTeaAnchors = null;
    activeTeaKey = teaName;
    activeAnchor = anchorPt || { x: teaNode.x, y: teaNode.y };

    renderConnectionPaths();
  }

  function highlightByHerb(herbData, teaAnchors = []) {
    activeTeaKey = null;
    activeAnchor = null;
    activeHerbData = herbData;
    activeHerbTeaAnchors = teaAnchors;

    renderConnectionPaths();
  }

  function clearHighlight() {
    activeTeaKey = null;
    activeAnchor = null;
    activeHerbData = null;
    activeHerbTeaAnchors = null;
    linksLayer?.selectAll("path.tea-herb-link").remove();
  }

  return {
    isDraggable: false,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get teaNodes() {
      return teaNodes;
    },
    build,
    getHerbBox,
    getTeaPos,
    getDragNode: () => null,
    setVisibility,
    syncPositions,
    highlightTeaFromCarousel,
    highlightByHerb,
    clearHighlight,
    wake() {},
    sleep() {},
    reheat() {},
    coolDown() {},
    destroy() {
      clearHighlight();
    },
  };
}

export const createCircleNetworkChart = CircleNetworkChart;