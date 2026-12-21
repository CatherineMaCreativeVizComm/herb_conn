import * as d3 from "d3";
import {
  FLAVOR_ORDER,
  HIGHLIGHT_FLAVORS,
  NATURE_ORDER,
} from "../constants.js";
import {
  clamp,
  getViewportSize,
  getGridSpan,
  sanitizeFlavors,
  setSvgLayerState,
} from "../utils.js";

// Match cabinet square scale (1.0 = full cabinet drawer size); adaptively steps down only if needed
const FLAVOR_SQUARE_SCALE = 1.0;
const STAGE_PAD_X = 12;
const STAGE_PAD_Y = 12;

function classifyFlavorBucket(flavors) {
  const hasSweet = flavors.includes("sweet");
  const hasBitter = flavors.includes("bitter");
  const hasOther = flavors.some((f) => !HIGHLIGHT_FLAVORS.has(f));

  if (flavors.length === 1) {
    return HIGHLIGHT_FLAVORS.has(flavors[0]) ? "top-pure" : "bot-pure";
  }
  if (hasSweet && hasBitter && !hasOther) {
    return "top-sb";
  }
  if (hasSweet || hasBitter) {
    return "mid-cross";
  }
  return "bot-double";
}

function canPlaceStrict(x0, y0, side, gap, placed, bounds) {
  if (
    x0 < bounds.minX ||
    x0 + side > bounds.maxX ||
    y0 < bounds.minY ||
    y0 + side > bounds.maxY
  ) {
    return false;
  }

  const gx0 = x0 - gap;
  const gy0 = y0 - gap;
  const gx1 = x0 + side + gap;
  const gy1 = y0 + side + gap;

  for (let i = 0; i < placed.length; i++) {
    const b = placed[i];
    if (gx0 < b.x1 && gx1 > b.x0 && gy0 < b.y1 && gy1 > b.y0) {
      return false;
    }
  }
  return true;
}

function countOverlaps(boxes, gap) {
  let count = 0;
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (
        a.x0 - gap < b.x1 &&
        a.x1 + gap > b.x0 &&
        a.y0 - gap < b.y1 &&
        a.y1 + gap > b.y0
      ) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Separates any overlapping boxes in-place using minimum-translation-vector pushes,
 * keeping each box inside its own vertical zone (and stage X bounds).
 */
function resolveOverlapsInPlace(boxes, gap, width, height, passes = 40) {
  for (let pass = 0; pass < passes; pass++) {
    let moved = false;

    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];

        const minDx = (a.side + b.side) * 0.5 + gap;
        const minDy = (a.side + b.side) * 0.5 + gap;
        const acx = (a.x0 + a.x1) * 0.5;
        const acy = (a.y0 + a.y1) * 0.5;
        const bcx = (b.x0 + b.x1) * 0.5;
        const bcy = (b.y0 + b.y1) * 0.5;

        const dx = bcx - acx;
        const dy = bcy - acy;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const sameZone = a.zone === b.zone;
          const pushX = !sameZone || overlapX <= overlapY;

          if (pushX) {
            const sign = dx >= 0 ? 1 : -1;
            const half = overlapX * 0.5 + 0.25;
            a.x0 -= sign * half;
            a.x1 -= sign * half;
            b.x0 += sign * half;
            b.x1 += sign * half;
          } else {
            const sign = dy >= 0 ? 1 : -1;
            const half = overlapY * 0.5 + 0.25;
            a.y0 -= sign * half;
            a.y1 -= sign * half;
            b.y0 += sign * half;
            b.y1 += sign * half;
          }
        }
      }
    }

    for (const box of boxes) {
      const s = box.side;
      if (box.x0 < STAGE_PAD_X) {
        box.x0 = STAGE_PAD_X;
        box.x1 = STAGE_PAD_X + s;
      } else if (box.x1 > width - STAGE_PAD_X) {
        box.x1 = width - STAGE_PAD_X;
        box.x0 = width - STAGE_PAD_X - s;
      }

      const zMin = box.zoneBounds?.minY ?? STAGE_PAD_Y;
      const zMax = box.zoneBounds?.maxY ?? height - STAGE_PAD_Y;
      if (box.y0 < zMin) {
        box.y0 = zMin;
        box.y1 = zMin + s;
      } else if (box.y1 > zMax) {
        box.y1 = zMax;
        box.y0 = zMax - s;
      }
    }

    if (!moved) break;
  }
}

function placeStrictGroup(
  items,
  placed,
  { anchorX, anchorY, dir, gap, bounds, expandedBounds, zone, horizWeight = 0.65 }
) {
  if (!items.length) return;

  const step = Math.max(2, (d3.min(items, (d) => d.side) || 8) * 0.3);

  const searchInBounds = (item, bnd) => {
    const s = item.side;
    const maxDx = Math.max(bnd.maxX - anchorX, anchorX - bnd.minX);
    const maxDy = Math.max(bnd.maxY - bnd.minY, 0);
    let bestBox = null;
    let bestCost = Infinity;

    for (let dy = 0; dy <= maxDy; dy += step) {
      if (dy * 1.6 >= bestCost) break;

      const yCandidates =
        dir === "up"
          ? [anchorY - dy - s]
          : dir === "down"
            ? [anchorY + dy]
            : dy === 0
              ? [anchorY - s * 0.5]
              : [anchorY - s * 0.5 - dy, anchorY - s * 0.5 + dy];

      for (const y0 of yCandidates) {
        if (y0 < bnd.minY || y0 + s > bnd.maxY) continue;

        for (let dx = 0; dx <= maxDx; dx += step) {
          const cost = dy * 1.6 + dx * horizWeight;
          if (cost >= bestCost) break;

          const xCandidates =
            dx === 0
              ? [anchorX - s * 0.5]
              : [anchorX - s * 0.5 - dx, anchorX - s * 0.5 + dx];

          for (const x0 of xCandidates) {
            if (canPlaceStrict(x0, y0, s, gap, placed, bnd)) {
              bestCost = cost;
              bestBox = {
                key: item.key,
                x0,
                y0,
                x1: x0 + s,
                y1: y0 + s,
                side: s,
                zone,
                zoneBounds: { minY: bounds.minY, maxY: bounds.maxY },
              };
              break;
            }
          }
        }
      }
    }
    return bestBox;
  };

  for (const item of items) {
    let box = searchInBounds(item, bounds);
    if (!box && expandedBounds) {
      box = searchInBounds(item, expandedBounds);
    }
    if (!box) {
      const s = item.side;
      const y0 = clamp(
        dir === "up" ? anchorY - s : dir === "down" ? anchorY : anchorY - s * 0.5,
        bounds.minY,
        Math.max(bounds.minY, bounds.maxY - s)
      );
      const x0 = clamp(anchorX - s * 0.5, STAGE_PAD_X, Math.max(STAGE_PAD_X, bounds.maxX - s));
      box = {
        key: item.key,
        x0,
        y0,
        x1: x0 + s,
        y1: y0 + s,
        side: s,
        zone,
        zoneBounds: { minY: bounds.minY, maxY: bounds.maxY },
      };
    }
    placed.push(box);
  }
}

export function FlavorChart({ axesLayer }) {
  let width = 0;
  let height = 0;
  let boxByKey = new Map();
  let axisMeta = null;

  function build(
    leaves,
    _nextWidth,
    _cabinetHeight,
    minVal = 1,
    maxVal = 1,
    cabinetCell = 14,
    cabinetGap = 2.4
  ) {
    const { vw, vh } = getViewportSize();
    width = Math.max(320, Math.min(vw * 0.9, 1799));
    height = Math.max(320, vh * 0.8);
    boxByKey = new Map();

    const maxSpan = maxVal === minVal ? 1 : 4;
    const comboKey = (fl) =>
      [...fl].sort((a, b) => FLAVOR_ORDER.indexOf(a) - FLAVOR_ORDER.indexOf(b)).join("+");

    const tryLayout = (scale) => {
      const gap = Math.max(1.8, cabinetGap * scale);

      const enriched = (leaves || []).map((leaf) => {
        const flavors = sanitizeFlavors(leaf.data.flavors);
        const span =
          leaf.cabSpan || getGridSpan(leaf.value ?? leaf.data.count ?? 1, minVal, maxVal, maxSpan);
        const baseCabSide = leaf.cabSide ?? Math.max(5, span * cabinetCell - cabinetGap);
        const side = Math.max(5, baseCabSide * scale);
        return {
          key: leaf.data.englat,
          nature: leaf.data.nature,
          count: leaf.data.count || 1,
          flavors,
          bucket: classifyFlavorBucket(flavors),
          span,
          side,
        };
      });

      const sortSquares = (list) =>
        [...list].sort((a, b) => {
          if (b.span !== a.span) return b.span - a.span;
          const na = NATURE_ORDER.get(a.nature) ?? 99;
          const nb = NATURE_ORDER.get(b.nature) ?? 99;
          return na - nb || b.count - a.count || d3.ascending(a.key, b.key);
        });

      const bandHalfSpan = Math.min(width * 0.34, 520);
      const axisLeft = width * 0.5 - bandHalfSpan;
      const axisRight = width * 0.5 + bandHalfSpan;

      const xScale = d3
        .scalePoint()
        .domain(FLAVOR_ORDER)
        .range([axisLeft, axisRight])
        .padding(0.14);

      const colStep =
        FLAVOR_ORDER.length > 1
          ? (axisRight - axisLeft) / (FLAVOR_ORDER.length - 1)
          : width * 0.2;

      const fx = (f) => xScale(f) ?? width * 0.5;
      const sweetX = fx("sweet");
      const bitterX = fx("bitter");
      const sbMidX = (sweetX + bitterX) * 0.5;

      const midY = height * 0.54;
      const midBandHalfH = clamp(Math.max(height * 0.11, 36), 34, height * 0.17);
      const topBaseY = midY - midBandHalfH;
      const botBaseY = midY + midBandHalfH;

      const topBoundsBase = { minY: STAGE_PAD_Y, maxY: topBaseY - 18 };
      const midBoundsBase = { minY: topBaseY + 3, maxY: botBaseY - 3 };
      const botBoundsBase = { minY: botBaseY + 18, maxY: height - STAGE_PAD_Y };

      const stageXBounds = { minX: STAGE_PAD_X, maxX: width - STAGE_PAD_X };
      const placed = [];

      // 1. TOP: sweet + bitter strictly between sweetX and bitterX
      const topSbItems = sortSquares(enriched.filter((d) => d.bucket === "top-sb"));
      const sbHalfCorridor = Math.max(24, (bitterX - sweetX) * 0.34);
      placeStrictGroup(topSbItems, placed, {
        anchorX: sbMidX,
        anchorY: topBoundsBase.maxY,
        dir: "up",
        gap,
        zone: "top",
        bounds: { ...topBoundsBase, minX: sbMidX - sbHalfCorridor, maxX: sbMidX + sbHalfCorridor },
        expandedBounds: { ...topBoundsBase, minX: sweetX + colStep * 0.12, maxX: bitterX - colStep * 0.12 },
        horizWeight: 0.9,
      });

      // 2. TOP: pure sweet & pure bitter
      const sweetItems = sortSquares(
        enriched.filter((d) => d.bucket === "top-pure" && d.flavors[0] === "sweet")
      );
      placeStrictGroup(sweetItems, placed, {
        anchorX: sweetX,
        anchorY: topBoundsBase.maxY,
        dir: "up",
        gap,
        zone: "top",
        bounds: { ...topBoundsBase, minX: STAGE_PAD_X, maxX: sbMidX - 4 },
        expandedBounds: { ...topBoundsBase, minX: STAGE_PAD_X, maxX: bitterX - 6 },
      });

      const bitterItems = sortSquares(
        enriched.filter((d) => d.bucket === "top-pure" && d.flavors[0] === "bitter")
      );
      placeStrictGroup(bitterItems, placed, {
        anchorX: bitterX,
        anchorY: topBoundsBase.maxY,
        dir: "up",
        gap,
        zone: "top",
        bounds: { ...topBoundsBase, minX: sbMidX + 4, maxX: width - STAGE_PAD_X },
        expandedBounds: { ...topBoundsBase, minX: sweetX + 6, maxX: width - STAGE_PAD_X },
      });

      // 3. MIDDLE: sweet-xx / bitter-xx cross-tier dual flavors
      const midGroups = Array.from(
        d3.group(
          enriched.filter((d) => d.bucket === "mid-cross"),
          (d) => comboKey(d.flavors)
        ).entries()
      )
        .map(([, list]) => {
          const fls = list[0].flavors;
          const meanX = d3.mean(fls, fx) ?? width * 0.5;
          const minFX = Math.min(...fls.map(fx));
          const maxFX = Math.max(...fls.map(fx));
          return { list: sortSquares(list), meanX, minFX, maxFX };
        })
        .sort((a, b) => b.list.length - a.list.length || a.meanX - b.meanX);

      for (const grp of midGroups) {
        const pad = colStep * 0.45;
        placeStrictGroup(grp.list, placed, {
          anchorX: grp.meanX,
          anchorY: midY,
          dir: "mid",
          gap,
          zone: "mid",
          bounds: {
            ...midBoundsBase,
            minX: Math.max(STAGE_PAD_X, grp.minFX - pad),
            maxX: Math.min(width - STAGE_PAD_X, grp.maxFX + pad),
          },
          expandedBounds: { ...midBoundsBase, ...stageXBounds },
          horizWeight: 0.75,
        });
      }

      // 4. BOTTOM: other single flavors (sour, pungent, salty)
      const botFlavors = FLAVOR_ORDER.filter((f) => !HIGHLIGHT_FLAVORS.has(f));
      botFlavors.forEach((flavor, idx) => {
        const items = sortSquares(
          enriched.filter((d) => d.bucket === "bot-pure" && d.flavors[0] === flavor)
        );
        if (!items.length) return;

        const center = fx(flavor);
        const prevCenter = idx > 0 ? fx(botFlavors[idx - 1]) : STAGE_PAD_X;
        const nextCenter =
          idx < botFlavors.length - 1 ? fx(botFlavors[idx + 1]) : width - STAGE_PAD_X;

        placeStrictGroup(items, placed, {
          anchorX: center,
          anchorY: botBoundsBase.minY,
          dir: "down",
          gap,
          zone: "bot",
          bounds: {
            ...botBoundsBase,
            minX: idx === 0 ? STAGE_PAD_X : (prevCenter + center) * 0.5 + 3,
            maxX:
              idx === botFlavors.length - 1
                ? width - STAGE_PAD_X
                : (center + nextCenter) * 0.5 - 3,
          },
          expandedBounds: { ...botBoundsBase, ...stageXBounds },
        });
      });

      // 5. BOTTOM: other double flavors (neither sweet nor bitter)
      const botDoubleGroups = Array.from(
        d3.group(
          enriched.filter((d) => d.bucket === "bot-double"),
          (d) => comboKey(d.flavors)
        ).entries()
      )
        .map(([, list]) => {
          const fls = list[0].flavors;
          const meanX = d3.mean(fls, fx) ?? width * 0.5;
          const minFX = Math.min(...fls.map(fx));
          const maxFX = Math.max(...fls.map(fx));
          return { list: sortSquares(list), meanX, minFX, maxFX };
        })
        .sort((a, b) => b.list.length - a.list.length || a.meanX - b.meanX);

      for (const grp of botDoubleGroups) {
        const pad = colStep * 0.4;
        placeStrictGroup(grp.list, placed, {
          anchorX: grp.meanX,
          anchorY: botBoundsBase.minY,
          dir: "down",
          gap,
          zone: "bot",
          bounds: {
            ...botBoundsBase,
            minX: Math.max(STAGE_PAD_X, grp.minFX - pad),
            maxX: Math.min(width - STAGE_PAD_X, grp.maxFX + pad),
          },
          expandedBounds: { ...botBoundsBase, ...stageXBounds },
          horizWeight: 0.75,
        });
      }

      resolveOverlapsInPlace(placed, gap, width, height, 60);

      return {
        placed,
        gap,
        overlaps: countOverlaps(placed, gap),
        hasTopSb: topSbItems.length > 0,
        sbMidX,
        axisLeft,
        axisRight,
        colStep,
        fx,
        midY,
        topBaseY,
        botBaseY,
      };
    };

    let scale = FLAVOR_SQUARE_SCALE;
    let result = tryLayout(scale);
    for (let attempt = 0; attempt < 6 && result.overlaps > 0; attempt++) {
      scale *= 0.92;
      result = tryLayout(scale);
    }

    const {
      placed,
      hasTopSb,
      sbMidX,
      axisLeft,
      axisRight,
      colStep,
      fx,
      midY,
      topBaseY,
      botBaseY,
    } = result;

    if (placed.length) {
      const minX = d3.min(placed, (b) => b.x0) ?? STAGE_PAD_X;
      const maxX = d3.max(placed, (b) => b.x1) ?? width - STAGE_PAD_X;
      const minY = d3.min(placed, (b) => b.y0) ?? STAGE_PAD_Y;
      const maxY = d3.max(placed, (b) => b.y1) ?? height - STAGE_PAD_Y;

      const shiftX = clamp(
        width * 0.5 - (minX + maxX) * 0.5,
        STAGE_PAD_X - minX,
        width - STAGE_PAD_X - maxX
      );
      const shiftY = clamp(
        height * 0.5 - (minY + maxY) * 0.5,
        STAGE_PAD_Y - minY,
        height - STAGE_PAD_Y - maxY
      );

      for (const b of placed) {
        boxByKey.set(b.key, {
          x0: b.x0 + shiftX,
          y0: b.y0 + shiftY,
          side: b.side,
        });
      }

      const shiftedTopY = topBaseY + shiftY;
      const shiftedBotY = botBaseY + shiftY;

      const ticks = FLAVOR_ORDER.map((flavor) => {
        const isTop = HIGHLIGHT_FLAVORS.has(flavor);
        return {
          key: flavor,
          label: flavor,
          isHighlight: isTop,
          showGuide: true,
          x: fx(flavor) + shiftX,
          y: isTop ? shiftedTopY - 4 : shiftedBotY + 13,
        };
      });

      if (hasTopSb) {
        ticks.push({
          key: "sweet-bitter",
          label: "sweet · bitter",
          isHighlight: true,
          showGuide: false,
          x: sbMidX + shiftX,
          y: shiftedTopY - 4,
        });
      }

      axisMeta = {
        lineLeft: clamp(axisLeft + shiftX - colStep * 0.45, STAGE_PAD_X, width - STAGE_PAD_X),
        lineRight: clamp(axisRight + shiftX + colStep * 0.45, STAGE_PAD_X, width - STAGE_PAD_X),
        midY: midY + shiftY,
        topBaseY: shiftedTopY,
        botBaseY: shiftedBotY,
        ticks,
      };
    }

    renderAxis();
  }

  function renderAxis() {
    axesLayer.selectAll("*").remove();
    if (!axisMeta) return;

    const { lineLeft, lineRight, midY, topBaseY, botBaseY, ticks } = axisMeta;

    axesLayer
      .append("line")
      .attr("class", "flavor-axis-band-line")
      .attr("x1", lineLeft)
      .attr("x2", lineRight)
      .attr("y1", topBaseY)
      .attr("y2", topBaseY);

    axesLayer
      .append("line")
      .attr("class", "flavor-axis-band-line")
      .attr("x1", lineLeft)
      .attr("x2", lineRight)
      .attr("y1", botBaseY)
      .attr("y2", botBaseY);

    axesLayer
      .append("text")
      .attr("class", "flavor-midband-label")
      .attr("x", lineLeft)
      .attr("y", midY)
      .text("Sweet / Bitter + Other");

    const groups = axesLayer
      .selectAll("g.flavor-cluster-group")
      .data(ticks, (d) => d.key)
      .join("g")
      .attr("class", (d) =>
        `flavor-cluster-group${d.isHighlight ? " is-highlight-flavor" : ""}`
      );

    groups
      .filter((d) => d.showGuide)
      .append("line")
      .attr("class", "flavor-axis-guide")
      .attr("x1", (d) => d.x)
      .attr("x2", (d) => d.x)
      .attr("y1", topBaseY)
      .attr("y2", botBaseY);

    groups
      .append("text")
      .attr("class", "flavor-cluster-title")
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .text((d) => d.label);
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    build,
    getHerbBox: (englat) => boxByKey.get(englat) || null,
    setVisibility: (opacity) => setSvgLayerState(axesLayer, opacity, false),
    destroy() {
      axesLayer?.selectAll("*").remove();
    },
  };
}