import * as d3 from "d3";
import {
  FLAVOR_ORDER,
  NATURE_ORDER,
  STAGE_WINDOWS,
  GOLDEN_ANGLE,
  HIGHLIGHT_FLAVORS,
} from "./constants.js";

const ALLOWED_FLAVORS = new Set(FLAVOR_ORDER);

// --------------------------------------------------------------------------
// General Math & Grid Helpers
// --------------------------------------------------------------------------

export const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
export const lerp = (a, b, t) => a + (b - a) * t;
export const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function sqrtNorm(val, minVal, maxVal, fallback = 0.5) {
  if (maxVal === minVal) return fallback;
  return (Math.sqrt(val) - Math.sqrt(minVal)) / (Math.sqrt(maxVal) - Math.sqrt(minVal));
}

export function getGridSpan(val, minVal, maxVal, maxSpan = 4) {
  if (maxVal === minVal) return 1;
  return clamp(Math.round(1 + sqrtNorm(val, minVal, maxVal) * (maxSpan - 1)), 1, maxSpan);
}

export function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function reduceRatio(nums) {
  if (!nums?.length) return [];
  const divisor = nums.reduce((acc, n) => gcd(acc, n), nums[0] || 1);
  return nums.map((n) => Math.max(1, Math.round(n / divisor)));
}

export function normalizeFlavor(raw) {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^slightly\s+/i, "")
    .replace(/^slight\s+/i, "")
    .trim();

  if (!s) return "";
  if (s === "astringent") return "sour";
  if (s === "bland") return "sweet";
  return s;
}

/**
 * Filters & deduplicates an array of raw flavor strings into the 5 allowed flavors,
 * defaulting to ["sweet"] when empty unless `fallbackEmpty` is false.
 */
export function sanitizeFlavors(flavors, fallbackEmpty = true) {
  const mapped = [];
  for (const f of flavors || []) {
    const norm = normalizeFlavor(f);
    if (norm && ALLOWED_FLAVORS.has(norm) && !mapped.includes(norm)) {
      mapped.push(norm);
    }
  }
  if (!mapped.length && fallbackEmpty) return ["sweet"];
  return mapped;
}

/**
 * Normalizes nature strings into the 8 valid keys ("strongly cold" ... "warm"),
 * capping any "hot" / "strongly hot" / "strong warm" values at "warm".
 */
export function normalizeNature(raw) {
  const s = String(raw || "neutral").trim().toLowerCase();
  if (!s || s === "bland" || s === "neutral") return "neutral";
  if (s === "strong cold" || s === "extremely cold" || s === "strongly cold") return "strongly cold";
  if (s === "lightly cold" || s === "light cold" || s === "slightly cold") return "slightly cold";
  if (s === "lightly cool" || s === "slightly cool") return "slightly cool";
  if (s === "lightly warm" || s === "slightly warm") return "slightly warm";
  if (
    s === "warm" ||
    s === "hot" ||
    s === "strongly hot" ||
    s === "strong hot" ||
    s === "strong warm" ||
    s === "strongly warm"
  ) {
    return "warm";
  }
  return s;
}

export function splitCommaList(str, dictionary = null) {
  if (!str) return [];
  return String(str)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => (dictionary ? dictionary[item] || item : item));
}

export function resolveAssetUrl(rawPath, rootUrl, fallbackUrl) {
  const raw = String(rawPath || "").trim();
  if (!raw) return fallbackUrl;
  if (/^https?:\/\//i.test(raw)) return raw;
  const cleanFile = raw.replace(/^\/?api\/multimedia\/?/i, "").replace(/^\/+/, "");
  return `${rootUrl}${cleanFile}`;
}

export function parseFormulaValue(rawVal) {
  const raw = String(rawVal ?? "").trim();
  if (!raw || raw.includes("适量")) {
    return { isDefault: true, num: 0, raw: raw || "适量" };
  }
  const match = raw.match(/(\d+(?:\.\d+)?)/);
  const num = match ? parseFloat(match[1]) : NaN;
  if (!Number.isFinite(num) || num <= 0) {
    return { isDefault: true, num: 0, raw };
  }
  return { isDefault: false, num, raw };
}

// --------------------------------------------------------------------------
// Tea & Herb Domain Calculations (Scoring, Proportions, Formatting)
// --------------------------------------------------------------------------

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
  neutral: 0,
  "slightly warm": 1,
  "lightly warm": 1,
  warm: 2,
  "strong warm": 2,
  "strongly warm": 2,
  hot: 2,
  "strongly hot": 2,
};

export const SCORE_NATURE_LABELS = new Map([
  [-5, "Strongly cold"],
  [-4, "Cold"],
  [-3, "Slightly cold"],
  [-2, "Cool"],
  [-1, "Slightly cool"],
  [0, "Neutral"],
  [1, "Slightly warm"],
  [2, "Warm"],
]);

/** Returns true when normalized flavors contain both "sweet" and "bitter". */
export function hasSweetAndBitter(flavors) {
  const list = sanitizeFlavors(flavors, false);
  return list.includes("sweet") && list.includes("bitter");
}

/** Returns a Set of top-N most used herb `englat` keys sorted by usage count. */
export function getTopUsedHerbs(herbs, limit = 20) {
  const count = Math.max(0, Math.floor(limit));
  if (!count || !Array.isArray(herbs) || !herbs.length) return new Set();
  return new Set(
    [...herbs]
      .sort((a, b) => (b.count || 0) - (a.count || 0) || d3.ascending(a.englat, b.englat))
      .slice(0, count)
      .map((h) => h.englat)
  );
}

/** Returns the effective formula weight for a single herb item inside a tea formula. */
export function getFormulaItemWeight(item, useMeasured, formulaLength) {
  if (useMeasured) {
    return !item.isDefault && Number.isFinite(item.proportion) ? item.proportion : 0;
  }
  if (Number.isFinite(item.arcProp)) return item.arcProp;
  return formulaLength > 0 ? 1 / formulaLength : 0;
}

/** Weighted Nature Score (-5 to +2) across a tea's formula. */
export function computeNatureScore(tea) {
  const formula = tea?.formula || [];
  if (!formula.length) return 0;

  const measuredSum = d3.sum(formula, (f) =>
    !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
  );
  const useMeasured = measuredSum > 0;

  let weightedSum = 0;
  let totalWeight = 0;

  for (const f of formula) {
    const w = getFormulaItemWeight(f, useMeasured, formula.length);
    if (w <= 0) continue;

    const normNat = normalizeNature(f.nature);
    const score = NATURE_SCORE_MAP[normNat] ?? 0;
    weightedSum += w * score;
    totalWeight += w;
  }

  return clamp(totalWeight > 0 ? weightedSum / totalWeight : 0, -5, 2);
}

/** Dominant nature of a tea based on its largest formula arcProp. */
export function getDominantNature(tea) {
  if (!tea?.formula?.length) return "neutral";
  let best = tea.formula[0];
  for (const item of tea.formula) {
    if (safeNum(item.arcProp, 0) > safeNum(best.arcProp, 0)) {
      best = item;
    }
  }
  return normalizeNature(best?.nature);
}

/**
 * Calculates tea flavor proportions exclusively across the 5 active flavors:
 * sour (includes astringent), sweet (includes bland), bitter, pungent, salty.
 */
export function computeTeaFlavorProfile(tea, flavors = FLAVOR_ORDER, herbFlavorsMap = null) {
  const rawMap = new Map(flavors.map((f) => [f, 0]));
  const formula = tea?.formula || [];

  const measuredSum = d3.sum(formula, (f) =>
    !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
  );
  const useMeasured = measuredSum > 0;

  let totalWeight = 0;

  formula.forEach((item) => {
    const w = getFormulaItemWeight(item, useMeasured, formula.length);
    if (w <= 0) return;

    const rawFlList = herbFlavorsMap?.get(item.englat) || item.flavors || ["sweet"];
    const validList = sanitizeFlavors(rawFlList).filter((fl) => rawMap.has(fl));
    const effectiveList = validList.length ? validList : ["sweet"];
    const perFlavorWeight = w / effectiveList.length;

    effectiveList.forEach((fl) => {
      if (rawMap.has(fl)) {
        rawMap.set(fl, (rawMap.get(fl) || 0) + perFlavorWeight);
      }
    });
    totalWeight += w;
  });

  const normDenom = totalWeight > 0 ? totalWeight : 1;
  const shareByFlavor = new Map();

  const scores = flavors.map((flavor) => {
    const share = clamp((rawMap.get(flavor) || 0) / normDenom, 0, 1);
    shareByFlavor.set(flavor, share);
    return { flavor, share };
  });

  return { scores, shareByFlavor };
}

/** Formats herb usage across teas, e.g. "50% tea use Chrysanthemum". */
export function formatHerbTeaUsage(herbData, totalTeas = 0) {
  const usedCount = Array.isArray(herbData?.teas)
    ? new Set(herbData.teas).size
    : herbData?.count || 0;
  const rawPct = totalTeas > 0 ? (usedCount / totalTeas) * 100 : 0;
  const pctStr =
    rawPct > 0 && rawPct < 1 ? rawPct.toFixed(1) : String(Math.round(rawPct));
  return `${pctStr}% tea use ${herbData?.englat || ""}`;
}

/** Formats a tea's herb proportions into reduced integer ratio notation, e.g. "3:5:6". */
export function formatFormulaRatio(teaData) {
  const items = [...(teaData?.formula || [])]
    .filter((f) => (f.arcProp ?? f.proportion ?? 0) > 0.001)
    .sort(
      (a, b) =>
        (NATURE_ORDER.get(normalizeNature(a.nature)) ?? 5) -
        (NATURE_ORDER.get(normalizeNature(b.nature)) ?? 5)
    );

  if (!items.length) return "—";
  if (items.length === 1) return "1";

  const weights = items.map((f) =>
    Number.isFinite(f.arcProp) && f.arcProp > 0
      ? f.arcProp
      : Number.isFinite(f.proportion) && f.proportion > 0
        ? f.proportion
        : 1
  );
  const total = d3.sum(weights) || 1;
  const norm = weights.map((w) => w / total);

  let bestCandidate = norm.map(() => 1);
  let bestErr = Infinity;

  for (let sumParts = items.length; sumParts <= 240; sumParts++) {
    const candidate = norm.map((p) => Math.max(1, Math.round(p * sumParts)));
    const candSum = d3.sum(candidate) || 1;
    let maxErr = 0;
    for (let i = 0; i < norm.length; i++) {
      const err = Math.abs(norm[i] - candidate[i] / candSum);
      if (err > maxErr) maxErr = err;
    }
    if (maxErr < bestErr) {
      bestErr = maxErr;
      bestCandidate = candidate;
    }
    if (maxErr < 0.0035) {
      return reduceRatio(candidate).join(":");
    }
  }

  return reduceRatio(bestCandidate).join(":");
}

/** Formats a tea's weighted nature score into a human-readable label, e.g. "Cool (-2.1)". */
export function formatTeaNature(rawScore, teaData = null) {
  if (teaData?.nature) return teaData.nature;
  if (!Number.isFinite(rawScore)) return "Neutral (0.0)";
  const rounded = clamp(Math.round(rawScore), -5, 2);
  const label = SCORE_NATURE_LABELS.get(rounded) || "Neutral";
  const scoreStr = `${rawScore > 0 ? "+" : ""}${rawScore.toFixed(1)}`;
  return `${label} (${scoreStr})`;
}

/** Formats a tea's flavor score array into a summary string, e.g. "sweet 60% · bitter 40%". */
export function formatFlavorSummary(flavorScores) {
  return (
    flavorScores
      ?.filter((s) => s.share > 0.005)
      .sort((a, b) => b.share - a.share)
      .map((s) => `${s.flavor} ${(s.share * 100).toFixed(0)}%`)
      .join(" · ") || "None"
  );
}

/** Returns `{ natureText, flavorText }` for a tea across the 5 active flavors. */
export function summarizeTeaMeta(tea, herbFlavorsMap = null) {
  const score = computeNatureScore(tea);
  const natureText = formatTeaNature(score, tea);

  const { scores } = computeTeaFlavorProfile(tea, FLAVOR_ORDER, herbFlavorsMap);
  const topFlavors = [...scores]
    .filter((s) => s.share > 0.02)
    .sort((a, b) => b.share - a.share)
    .slice(0, 2)
    .map((s) => s.flavor);

  const flavorText = topFlavors.length ? topFlavors.join(" · ") : "sweet";
  return { natureText, flavorText };
}

// --------------------------------------------------------------------------
// DOM, SVG & Pointer Drag Helpers
// --------------------------------------------------------------------------

export function bindImageFallback(imgNode, fallbackUrl, attr = "src") {
  if (!imgNode) return;
  imgNode.onerror = () => {
    if (imgNode.getAttribute(attr) !== fallbackUrl) {
      imgNode.setAttribute(attr, fallbackUrl);
    }
  };
}

/** Converts viewport clientX/clientY into exact SVG viewBox coordinates. */
export function clientToSvgPoint(svgEl, clientX, clientY) {
  if (!svgEl) return { x: clientX, y: clientY };
  const ctm = svgEl.getScreenCTM();
  if (ctm) {
    const pt = svgEl.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const mapped = pt.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  }
  const rect = svgEl.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/** Resolves axis-aligned square overlap between two nodes `a` and `b`. */
export function resolveBoxOverlap(a, b, gap, weighted = false, idxA = 0, idxB = 1) {
  const minDist = (a.side + b.side) * 0.5 + gap;
  let dx = b.x - a.x;
  let dy = b.y - a.y;

  if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) return;

  if (dx === 0 && dy === 0) {
    dx = (idxA % 2 === 0 ? 1 : -1) * 0.5;
    dy = (idxB % 2 === 0 ? 1 : -1) * 0.5;
  }

  const overlapX = minDist - Math.abs(dx);
  const overlapY = minDist - Math.abs(dy);
  const totalSide = a.side + b.side;
  const wA = weighted ? b.side / totalSide : 0.5;
  const wB = weighted ? a.side / totalSide : 0.5;

  if (overlapX < overlapY) {
    const sign = dx >= 0 ? 1 : -1;
    a.x -= sign * overlapX * wA;
    b.x += sign * overlapX * wB;
  } else {
    const sign = dy >= 0 ? 1 : -1;
    a.y -= sign * overlapY * wA;
    b.y += sign * overlapY * wB;
  }
}

/** Computes clamped `{ left, top }` tooltip coordinates inside `{ width, height }`. */
export function computeTooltipPosition(x0, y0, boxW, stageW, stageH, ttNode, offset = 8) {
  const ttW = ttNode?.offsetWidth || 210;
  const ttH = ttNode?.offsetHeight || 140;
  let left = x0 + boxW + offset;
  if (left + ttW > stageW) left = Math.max(4, x0 - ttW - offset);

  return {
    left: clamp(left, 4, Math.max(4, stageW - ttW - 4)),
    top: clamp(y0, 4, Math.max(4, stageH - ttH - 4)),
  };
}

/** Reusable SVG pointer-drag binder for tea and herb force nodes. */
export function bindSvgPointerDrag(
  selection,
  {
    svgNode,
    canStartDrag,
    getActiveChart,
    getNode,
    getPad,
    getStageBounds,
    onDragStart,
    onDragMove,
    onDragEnd,
  }
) {
  selection
    .on("pointerdown.drag", function (e, d) {
      if (e.button !== 0 || !canStartDrag()) return;
      const activeChart = getActiveChart();
      if (!activeChart || activeChart.isDraggable === false) return;

      const node = getNode(d);
      if (!node) return;

      e.preventDefault();
      e.stopPropagation();
      if (this.nextSibling) this.parentNode.appendChild(this);
      this.setPointerCapture(e.pointerId);

      const pt = clientToSvgPoint(svgNode, e.clientX, e.clientY);
      this.__drag = {
        pointerId: e.pointerId,
        node,
        activeChart,
        offsetX: node.x - pt.x,
        offsetY: node.y - pt.y,
      };

      onDragStart?.();
      node.fx = node.x;
      node.fy = node.y;
      activeChart.reheat();
    })
    .on("pointermove.drag", function (e) {
      const st = this.__drag;
      if (!st || e.pointerId !== st.pointerId) return;
      e.preventDefault();

      const pt = clientToSvgPoint(svgNode, e.clientX, e.clientY);
      const pad = getPad(st.node);
      const fallback = getStageBounds();
      const boundW = st.activeChart.width || fallback.width;
      const boundH = st.activeChart.height || fallback.height;

      st.node.fx = clamp(pt.x + st.offsetX, pad, boundW - pad);
      st.node.fy = clamp(pt.y + st.offsetY, pad, boundH - pad);
      st.node.x = st.node.fx;
      st.node.y = st.node.fy;

      onDragMove?.();
    })
    .on("pointerup.drag pointercancel.drag", function (e) {
      const st = this.__drag;
      if (!st || e.pointerId !== st.pointerId) return;
      if (this.hasPointerCapture(st.pointerId)) this.releasePointerCapture(st.pointerId);
      this.__drag = null;

      st.node.fx = null;
      st.node.fy = null;
      st.activeChart.coolDown();
      onDragEnd?.();
    });
}

// --------------------------------------------------------------------------
// Chart Layout Geometry (Intro Orbits, Free Cloud, Flavor Pods)
// --------------------------------------------------------------------------

export function podRadius(count, side) {
  return Math.sqrt(Math.max(1, count)) * (side * 0.62) + 4;
}

export function seedInCircularPod(podX, podY, idx, side) {
  const stepR = idx === 0 ? 0 : Math.sqrt(idx) * (side * 0.68);
  const theta = idx * GOLDEN_ANGLE;
  return {
    podX,
    podY,
    seedX: podX + Math.cos(theta) * stepR,
    seedY: podY + Math.sin(theta) * stepR,
  };
}

/** Iteratively pushes cluster centers apart while respecting upper/lower flavor bands. */
export function repelClusterCenters(flavorCenters, width, height, passes = 16) {
  const keys = Array.from(flavorCenters.keys());
  const minDist = Math.min(width * 0.24, height * 0.27);
  const bandY = (fl) =>
    HIGHLIGHT_FLAVORS.has(fl) ? [height * 0.18, height * 0.36] : [height * 0.58, height * 0.90];

  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < keys.length; i++) {
      const a = flavorCenters.get(keys[i]);
      for (let j = i + 1; j < keys.length; j++) {
        const b = flavorCenters.get(keys[j]);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;

        if (dist < minDist) {
          const push = (minDist - dist) * 0.32;
          const ux = (dx / dist) * push;
          const uy = (dy / dist) * push;
          const [aMinY, aMaxY] = bandY(a.flavor);
          const [bMinY, bMaxY] = bandY(b.flavor);

          a.x = clamp(a.x - ux, width * 0.14, width * 0.86);
          a.y = clamp(a.y - uy, aMinY, aMaxY);
          b.x = clamp(b.x + ux, width * 0.14, width * 0.86);
          b.y = clamp(b.y + uy, bMinY, bMaxY);
        }
      }
    }
  }
}

/** Computes sub-pod coordinates for single vs. multi-flavor sweet/bitter herbs. */
export function computeSweetOrBitterPod({
  groupKey,
  flavors,
  center,
  side,
  subIdx,
  subTotal,
  pureTotal,
  otherFlavor,
  flavorCenters,
  width,
}) {
  const isSweet = groupKey === "sweet";
  const sign = isSweet ? -1 : 1;
  const pureR = podRadius(pureTotal, side);
  const subR = podRadius(subTotal, side);

  if (flavors.length === 1) {
    return {
      subRole: isSweet ? "pure-top-left" : "pure-top-right",
      ...seedInCircularPod(
        center.x + sign * (pureR * 0.58 + 6),
        center.y - pureR * 0.54 - 6,
        subIdx,
        side
      ),
    };
  }

  if (flavors.includes("sweet") && flavors.includes("bitter")) {
    return {
      subRole: isSweet ? "sweet-bitter-right" : "bitter-sweet-left",
      ...seedInCircularPod(center.x - sign * (subR + 18), center.y - 2, subIdx, side),
    };
  }

  const target = flavorCenters.get(otherFlavor);
  const dir = target ? clamp((target.x - center.x) / (width * 0.34), -1, 1) : 0;
  const span = Math.max(pureR * 0.95, 44);
  return {
    subRole: `${groupKey}-other-bottom`,
    ...seedInCircularPod(
      center.x + dir * span,
      center.y + subR + 22 + Math.abs(dir) * 4,
      subIdx,
      side
    ),
  };
}

/** Checks whether a tea should use a full 360° ring (e.g., 24-Flavors / 廿四味) rather than a semi-circle. */
export function isFullCircleIntroTea(tea) {
  const id = String(tea?.id ?? "").trim();
  const name = String(tea?.name ?? "").toLowerCase();
  const count = tea?.formula?.length || 0;
  return (
    count >= 14 ||
    name.includes("24") ||
    name.includes("twenty-four") ||
    name.includes("廿四") ||
    (id === "141" && count > 10)
  );
}

/**
 * Computes orbit radius dynamically from herb count, herb node diameter, and whether
 * the layout is a full circle (2π) or upper semi-circle (~0.86π).
 */
export function computeIntroOrbitLayout(nHerbs, herbSide, teaR, isFullCircle, maxRadius) {
  const count = Math.max(1, nHerbs);
  const minClearance = teaR + herbSide * 0.5 + 12;

  if (isFullCircle) {
    const arcPerNode = herbSide + 7;
    const neededR = (count * arcPerNode) / (Math.PI * 2);
    const orbitR = clamp(Math.max(minClearance, neededR), minClearance, maxRadius);
    const angles = Array.from(
      { length: count },
      (_, i) => -Math.PI * 0.5 + (i / count) * Math.PI * 2
    );
    return { orbitR, angles };
  }

  // Upper semi-circle from -165° to -15° (span = 150° = 5π/6)
  const sweep = (Math.PI * 5) / 6;
  const startAngle = -Math.PI * 0.5 - sweep * 0.5;
  const steps = Math.max(1, count - 1);
  const arcPerNode = herbSide + 10;
  const neededR = count === 1 ? minClearance : (steps * arcPerNode) / sweep;
  const orbitR = clamp(Math.max(minClearance, neededR), minClearance, maxRadius);

  const angles =
    count === 1
      ? [-Math.PI * 0.5]
      : Array.from({ length: count }, (_, i) => startAngle + (i / steps) * sweep);

  return { orbitR, angles };
}

/**
 * Arranges all herbs freely together in a single ungrouped elliptical cloud
 * positioned underneath the 5:2 tea carousel (`carouselBottomY .. stageH`).
 */
/**
 * Arranges all herbs freely together in a wide, organic, ungrouped cloud
 * spanning the lower stage underneath the 5:1 tea carousel (`carouselBottomY .. stageH`).
 */
export function computeFreeHerbCloudBoxes(leaves, stageW, stageH, carouselBottomY) {
  const n = Math.max(1, leaves?.length || 1);
  const side = clamp(Math.min(stageW, stageH) * 0.048, 26, 36);
  const r = side * 0.5;

  const padX = 14 + r;
  const topY = carouselBottomY + 18 + r;
  const botY = Math.max(topY + 120, stageH - 14 - r);
  const availH = botY - topY;

  const centerX = stageW * 0.5;
  const centerY = topY + availH * 0.5;
  const rx = Math.max(180, stageW * 0.46);
  const ry = Math.max(70, availH * 0.47);

  const hashStr = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  };

  const mingled = [...(leaves || [])].sort(
    (a, b) => hashStr(a.data?.englat || "") - hashStr(b.data?.englat || "")
  );

  const nodes = mingled.map((leaf, i) => {
    const h = hashStr(leaf.data?.englat || String(i));
    const jitterA = ((h & 0xffff) / 0xffff - 0.5) * 0.34;
    const jitterB = (((h >>> 16) & 0xffff) / 0xffff - 0.5) * 0.28;

    const baseFrac = Math.pow((i + 0.5) / n, 0.56);
    const theta = i * GOLDEN_ANGLE + jitterA;

    // Multi-harmonic wave modulation breaks up any oval outline into an organic cloud contour
    const organicContour =
      1 +
      0.16 * Math.sin(theta * 3 + 0.7) +
      0.11 * Math.cos(theta * 5 - 1.2) +
      0.07 * Math.sin(theta * 2 + 2.1);

    const radial = clamp(baseFrac * organicContour + jitterB * 0.22, 0.04, 1.05);
    const waveY = Math.sin(((Math.cos(theta) * radial + 1) * 0.5) * Math.PI * 2.2) * (ry * 0.14);

    const targetX = clamp(centerX + Math.cos(theta) * rx * radial, padX, stageW - padX);
    const targetY = clamp(centerY + Math.sin(theta) * ry * radial + waveY, topY, botY);

    return {
      key: leaf.data.englat,
      targetX,
      targetY,
      collideR: r + 3.2 + (h % 5) * 0.9, // slight per-node breathing room variance
      x: targetX,
      y: targetY,
      vx: 0,
      vy: 0,
    };
  });

  const sim = d3
    .forceSimulation(nodes)
    .velocityDecay(0.55)
    .force("x", d3.forceX((d) => d.targetX).strength(0.06))
    .force("y", d3.forceY((d) => d.targetY).strength(0.075))
    .force("charge", d3.forceManyBody().strength(-14).distanceMax(side * 3.2))
    .force("collide", d3.forceCollide((d) => d.collideR).strength(0.92).iterations(3))
    .stop();

  for (let t = 0; t < 160; t++) {
    sim.tick();
    for (const nd of nodes) {
      nd.x = clamp(nd.x, padX, stageW - padX);
      nd.y = clamp(nd.y, topY, botY);
    }
  }

  return new Map(nodes.map((nd) => [nd.key, { x0: nd.x - r, y0: nd.y - r, side }]));
}

// --------------------------------------------------------------------------
// 9-Stop Scroll Timeline & Morph Interpolation (0..8)
// --------------------------------------------------------------------------

/** Resolves the settled stage name for morph progress `p`, or `null` during transitions. */
export function resolveActiveStage(p) {
  for (const win of STAGE_WINDOWS) {
    if (p >= win.min && p <= win.max) return win.name;
  }
  return null;
}

/** Computes `{ activeHerbSet, activeTeaKey, connectedHerbSet }` for the current scroll narrative phase. */
export function resolveStepHighlightSets(phase, data, state) {
  let activeHerbSet = null;
  if (phase === "f2_sweet_bitter") {
    activeHerbSet = state.sweetBitterHerbs?.size ? state.sweetBitterHerbs : null;
  } else if (phase === "f3_top20") {
    activeHerbSet = state.top20Herbs?.size ? state.top20Herbs : null;
  } else if (phase === "f3_top1") {
    activeHerbSet = state.top1Herb?.size ? state.top1Herb : null;
  }

  let activeTeaKey = null;
  if (phase === "f4_tea_141" || phase === "f5_tea_141") {
    activeTeaKey = state.teaNameById.get("141") || null;
  } else if (phase === "f4_tea_17") {
    activeTeaKey = state.teaNameById.get("17") || null;
  }

  let connectedHerbSet = null;
  if (activeTeaKey && data?.teas) {
    const targetTea = data.teas.find((t) => t.name === activeTeaKey);
    if (targetTea?.formula?.length) {
      connectedHerbSet = new Set(targetTea.formula.map((f) => f.englat));
    }
  }

  return { activeHerbSet, activeTeaKey, connectedHerbSet };
}

/** Interpolates container `{ width, height, cabinetShiftX }` across the 9 morph stops (0..8). */
/** Interpolates container `{ width, height, cabinetShiftX }` across the 9 morph stops (0..8). */
export function interpolateStageSize(p, charts) {
  const { intro, teaList, flavor, cabinet, network, beeswarm, ridgeline } = charts;
  const midNBW = lerp(network.width, beeswarm.width, 0.5);
  const midNBH = lerp(network.height, beeswarm.height, 0.5);

  const stopsW = [
    intro.width,
    teaList.width,
    flavor.width,
    cabinet.width, // p = 3 (Between Flavor & Cabinet): exact same width as Cabinet
    cabinet.width, // p = 4 (Cabinet)
    network.width,
    midNBW,
    beeswarm.width,
    ridgeline.width,
  ];
  const stopsH = [
    intro.height,
    teaList.height,
    flavor.height,
    cabinet.height, // p = 3 (Between Flavor & Cabinet): exact same height as Cabinet
    cabinet.height, // p = 4 (Cabinet)
    network.height,
    midNBH,
    beeswarm.height,
    ridgeline.height,
  ];

  const idx = clamp(Math.floor(p), 0, 7);
  const t = clamp(p - idx, 0, 1);
  const width = lerp(stopsW[idx], stopsW[idx + 1], t);
  const height = lerp(stopsH[idx], stopsH[idx + 1], t);
  const cabinetShiftX = (width - cabinet.width) * 0.5;

  return { width, height, cabinetShiftX };
}

/**
 * Piecewise herb box interpolation across stops:
 * 0 (Intro) -> 1 (Free Cloud under Tea List) -> 2 (Flavor) -> 3 (Bridge) -> 4 (Cabinet) -> 5 (Network) -> 6+ (Beeswarm).
 */
export function interpolateHerbBox(p, key, charts, cabinetShiftX, freeCloudBoxes) {
  const rawCab = charts.cabinet.getHerbBox(key);
  const bFlavor = charts.flavor.getHerbBox(key) || rawCab;
  const bFree = freeCloudBoxes?.get(key) || bFlavor;
  const introBox = charts.intro.getHerbBox(key);
  const bIntro = introBox || bFree;

  const bBridge = {
    x0: bFlavor.x0,
    y0: clamp(bFlavor.y0 * 0.92, 16, Math.max(16, (charts.flavor.height || 400) - 24)),
    side: bFlavor.side,
  };
  const bCab = { x0: rawCab.x0 + cabinetShiftX, y0: rawCab.y0, side: rawCab.side };
  const bNet = charts.network.getHerbBox(key) || bCab;
  const bBee = charts.beeswarm.getHerbBox(key) || bNet;

  const boxes = [bIntro, bFree, bFlavor, bBridge, bCab, bNet, bBee];
  const seg = clamp(Math.floor(Math.min(p, 5.999)), 0, 5);
  const t = clamp(p - seg, 0, 1);
  const from = boxes[seg];
  const to = boxes[seg + 1];

  return {
    x0: lerp(from.x0, to.x0, t),
    y0: lerp(from.y0, to.y0, t),
    side: lerp(from.side, to.side, t),
    introBox,
    isFeaturedInIntro: Boolean(introBox),
  };
}

/** Piecewise tea center `{ x, y, r }` interpolation across stops 5 (Network) -> 6 (Bridge) -> 7 (Beeswarm) -> 8 (Ridgeline). */
export function interpolateTeaCenter(p, teaNode, charts) {
  const bPos = charts.beeswarm.getTeaPos(teaNode.key) || teaNode;
  const rPos = charts.ridgeline.getTeaPos(teaNode.key) || bPos;
  const mid = {
    x: lerp(teaNode.x, bPos.x, 0.5),
    y: lerp(teaNode.y, bPos.y, 0.5),
    r: lerp(teaNode.r, bPos.r, 0.5),
  };

  const pts = [teaNode, mid, bPos, rPos];
  const shifted = clamp(p - 5, 0, 3);
  const seg = clamp(Math.floor(Math.min(shifted, 2.999)), 0, 2);
  const t = clamp(shifted - seg, 0, 1);

  return {
    x: lerp(pts[seg].x, pts[seg + 1].x, t),
    y: lerp(pts[seg].y, pts[seg + 1].y, t),
    r: lerp(pts[seg].r, pts[seg + 1].r, t),
  };
}