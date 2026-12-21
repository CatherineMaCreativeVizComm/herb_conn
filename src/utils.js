import * as d3 from "d3";
import {
  FLAVOR_ORDER,
  NATURE_ORDER,
  NATURE_SCORE_BY_KEY,
  SCORE_TO_NATURE_LABEL,
  MIN_NATURE_SCORE,
  MAX_NATURE_SCORE,
  STAGE_WINDOWS,
  GOLDEN_ANGLE,
} from "./constants.js";

const ALLOWED_FLAVORS = new Set(FLAVOR_ORDER);

// --------------------------------------------------------------------------
// General Math, Viewport, URL & Grid Helpers
// --------------------------------------------------------------------------

export const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
export const lerp = (a, b, t) => a + (b - a) * t;
export const safeNum = (val, fallback = 0) => (Number.isFinite(val) ? val : fallback);

export const getViewportSize = () => ({
  vw: document.documentElement.clientWidth || window.innerWidth || 1000,
  vh: window.innerHeight || 700,
});

export const toEnvUrl = (url) =>
  url && import.meta.env?.DEV
    ? url.replace("https://multimedia.scmp.com", "/api/multimedia")
    : url;

export function getGridSpan(val, minVal, maxVal, maxSpan = 4) {
  if (maxVal === minVal) return 1;
  const norm = (Math.sqrt(val) - Math.sqrt(minVal)) / (Math.sqrt(maxVal) - Math.sqrt(minVal));
  return clamp(Math.round(1 + norm * (maxSpan - 1)), 1, maxSpan);
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) [x, y] = [y, x % y];
  return x || 1;
}

function reduceRatio(nums) {
  if (!nums?.length) return [];
  const divisor = nums.reduce((acc, n) => gcd(acc, n), nums[0] || 1);
  return nums.map((n) => Math.max(1, Math.round(n / divisor)));
}

export function normalizeFlavor(raw) {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^slight(?:ly)?\s+/i, "")
    .trim();
  if (!s) return "";
  if (s === "astringent") return "sour";
  if (s === "bland") return "sweet";
  return s;
}

export function sanitizeFlavors(flavors, fallbackEmpty = true) {
  const mapped = [];
  for (const f of flavors || []) {
    const norm = normalizeFlavor(f);
    if (norm && ALLOWED_FLAVORS.has(norm) && !mapped.includes(norm)) mapped.push(norm);
  }
  return !mapped.length && fallbackEmpty ? ["sweet"] : mapped;
}

export function normalizeNature(raw) {
  const s = String(raw || "neutral").trim().toLowerCase();
  if (!s || s === "bland" || s === "neutral") return "neutral";
  if (/^(strong|strongly|extremely)\s+cold$/.test(s)) return "strongly cold";
  if (/^(light|lightly|slightly)\s+cold$/.test(s)) return "slightly cold";
  if (/^(light|lightly|slightly)\s+cool$/.test(s) || s === "cool") return "cool";
  if (/^(light|lightly|slightly)\s+warm$/.test(s)) return "slightly warm";
  if (/^(?:(?:strong|strongly)\s+)?(?:warm|hot)$/.test(s)) return "warm";
  return NATURE_SCORE_BY_KEY.has(s) ? s : "neutral";
}

export function splitCommaList(str) {
  if (!str) return [];
  return String(str)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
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
  if (!raw || raw.includes("适量")) return { isDefault: true, num: 0, raw: raw || "适量" };
  const match = raw.match(/(\d+(?:\.\d+)?)/);
  const num = match ? parseFloat(match[1]) : NaN;
  return Number.isFinite(num) && num > 0
    ? { isDefault: false, num, raw }
    : { isDefault: true, num: 0, raw };
}

// --------------------------------------------------------------------------
// Tea & Herb Domain Calculations
// --------------------------------------------------------------------------

export function hasSweetAndBitter(flavors) {
  const list = sanitizeFlavors(flavors, false);
  return list.includes("sweet") && list.includes("bitter");
}

export function getTopUsedHerbs(herbs, limit = 20) {
  const count = Math.max(0, Math.floor(limit));
  if (!count || !herbs?.length) return new Set();
  return new Set(
    [...herbs]
      .sort((a, b) => (b.count || 0) - (a.count || 0) || d3.ascending(a.englat, b.englat))
      .slice(0, count)
      .map((h) => h.englat)
  );
}

function getFormulaWeights(formula) {
  const measuredSum = d3.sum(formula, (f) =>
    !f.isDefault && Number.isFinite(f.proportion) ? f.proportion : 0
  );
  const useMeasured = measuredSum > 0;
  return formula.map((item) => {
    if (useMeasured) return !item.isDefault && Number.isFinite(item.proportion) ? item.proportion : 0;
    if (Number.isFinite(item.arcProp)) return item.arcProp;
    return formula.length > 0 ? 1 / formula.length : 0;
  });
}

export function computeNatureScore(tea) {
  const formula = tea?.formula || [];
  if (!formula.length) return 0;

  const weights = getFormulaWeights(formula);
  let weightedSum = 0;
  let totalWeight = 0;

  formula.forEach((f, i) => {
    const w = weights[i];
    if (w <= 0) return;
    const score = NATURE_SCORE_BY_KEY.get(normalizeNature(f.nature)) ?? 0;
    weightedSum += w * score;
    totalWeight += w;
  });

  return clamp(
    totalWeight > 0 ? weightedSum / totalWeight : 0,
    MIN_NATURE_SCORE,
    MAX_NATURE_SCORE
  );
}

export function computeTeaFlavorProfile(tea, flavors = FLAVOR_ORDER, herbFlavorsMap = null) {
  const rawMap = new Map(flavors.map((f) => [f, 0]));
  const formula = tea?.formula || [];
  const weights = getFormulaWeights(formula);
  let totalWeight = 0;

  formula.forEach((item, i) => {
    const w = weights[i];
    if (w <= 0) return;
    const rawFlList = herbFlavorsMap?.get(item.englat) || item.flavors || ["sweet"];
    const validList = sanitizeFlavors(rawFlList).filter((fl) => rawMap.has(fl));
    const effectiveList = validList.length ? validList : ["sweet"];
    const perFlavorWeight = w / effectiveList.length;

    effectiveList.forEach((fl) => rawMap.set(fl, (rawMap.get(fl) || 0) + perFlavorWeight));
    totalWeight += w;
  });

  const denom = totalWeight > 0 ? totalWeight : 1;
  const shareByFlavor = new Map();
  const scores = flavors.map((flavor) => {
    const share = clamp((rawMap.get(flavor) || 0) / denom, 0, 1);
    shareByFlavor.set(flavor, share);
    return { flavor, share };
  });

  return { scores, shareByFlavor };
}

export function formatHerbTeaUsage(herbData, totalTeas = 0) {
  const usedCount = Array.isArray(herbData?.teas)
    ? new Set(herbData.teas).size
    : herbData?.count || 0;
  const rawPct = totalTeas > 0 ? (usedCount / totalTeas) * 100 : 0;
  const pctStr = rawPct > 0 && rawPct < 1 ? rawPct.toFixed(1) : String(Math.round(rawPct));
  return `${pctStr}% tea use ${herbData?.englat || ""}`;
}

export function formatFormulaRatio(teaData) {
  const items = [...(teaData?.formula || [])]
    .filter((f) => (f.arcProp ?? f.proportion ?? 0) > 0.001)
    .sort(
      (a, b) =>
        (NATURE_ORDER.get(normalizeNature(a.nature)) ?? 99) -
        (NATURE_ORDER.get(normalizeNature(b.nature)) ?? 99)
    );

  if (!items.length) return "—";
  if (items.length === 1) return "1";

  const weights = items.map((f) =>
    f.arcProp > 0 ? f.arcProp : f.proportion > 0 ? f.proportion : 1
  );
  const total = d3.sum(weights) || 1;
  const norm = weights.map((w) => w / total);

  let bestCandidate = norm.map(() => 1);
  let bestErr = Infinity;

  for (let sumParts = items.length; sumParts <= 240; sumParts++) {
    const candidate = norm.map((p) => Math.max(1, Math.round(p * sumParts)));
    const candSum = d3.sum(candidate) || 1;
    const maxErr = d3.max(norm, (n, i) => Math.abs(n - candidate[i] / candSum)) || 0;
    if (maxErr < bestErr) {
      bestErr = maxErr;
      bestCandidate = candidate;
    }
    if (maxErr < 0.0035) break;
  }

  return reduceRatio(bestCandidate).join(":");
}

export function formatTeaNature(rawScore, teaData = null) {
  if (teaData?.nature) return teaData.nature;
  if (!Number.isFinite(rawScore)) return "Neutral (0.0)";
  const rounded = clamp(Math.round(rawScore), MIN_NATURE_SCORE, MAX_NATURE_SCORE);
  const label = SCORE_TO_NATURE_LABEL.get(rounded) || "Neutral";
  return `${label} (${rawScore > 0 ? "+" : ""}${rawScore.toFixed(1)})`;
}

export function formatFlavorSummary(flavorScores) {
  return (
    flavorScores
      ?.filter((s) => s.share > 0.005)
      .sort((a, b) => b.share - a.share)
      .map((s) => `${s.flavor} ${(s.share * 100).toFixed(0)}%`)
      .join(" · ") || "None"
  );
}

// --------------------------------------------------------------------------
// Shared DOM Templates, CSS Custom Properties, SVG & Simulation Helpers
// --------------------------------------------------------------------------

export function cloneTemplate(rootEl, selector) {
  const tpl = rootEl?.querySelector(selector);
  return tpl?.content?.firstElementChild?.cloneNode(true) || null;
}

export function setCssVars(node, vars) {
  if (!node) return;
  for (const [key, val] of Object.entries(vars)) {
    node.style.setProperty(key, String(val));
  }
}

export function bindImageFallback(imgNode, fallbackUrl, attr = "src") {
  if (!imgNode) return;
  imgNode.onerror = () => {
    if (imgNode.getAttribute(attr) !== fallbackUrl) imgNode.setAttribute(attr, fallbackUrl);
  };
}

export function setSvgLayerState(selection, opacity, interactive = false) {
  if (!selection) return 0;
  const op = safeNum(opacity, 0);
  const visible = op > 0.005;
  selection
    .attr("opacity", op)
    .classed("is-hidden", !visible)
    .classed("is-interactive", visible && interactive);
  return op;
}

export function syncCircleClipPaths(defs, className, idPrefix, items, getRadius, minR = 2) {
  if (!defs) return;
  defs
    .selectAll(`clipPath.${className}`)
    .data(items, (d) => d.key)
    .join("clipPath")
    .attr("class", className)
    .attr("id", (_, i) => `${idPrefix}-${i}`)
    .selectAll("circle")
    .data((d) => [d])
    .join("circle")
    .attr("cx", 0)
    .attr("cy", 0)
    .attr("r", (d) => Math.max(minR, getRadius(d)));
}

export function applyClippedImage(
  imgSel,
  href,
  fallbackUrl,
  radius,
  clipId,
  aspect = "xMidYMid meet"
) {
  imgSel
    .attr("href", href || fallbackUrl)
    .attr("x", -radius)
    .attr("y", -radius)
    .attr("width", radius * 2)
    .attr("height", radius * 2)
    .attr("preserveAspectRatio", aspect)
    .attr("clip-path", `url(#${clipId})`);
  bindImageFallback(imgSel.node(), fallbackUrl, "href");
}

export function createSimController() {
  let sim = null;
  let running = false;

  const sleep = () => {
    if (!sim) return;
    running = false;
    sim.alphaTarget(0).stop();
  };

  const destroy = () => {
    sleep();
    sim = null;
  };

  return {
    get sim() {
      return sim;
    },
    get isRunning() {
      return running;
    },
    attach(nextSim) {
      destroy();
      sim = nextSim;
      return sim;
    },
    wake(alpha = 0.14) {
      if (running || !sim) return;
      running = true;
      sim.alpha(Math.max(sim.alpha(), alpha)).restart();
    },
    sleep,
    reheat(target = 0.16) {
      if (!sim) return;
      running = true;
      sim.alphaTarget(target).restart();
    },
    coolDown: () => sim?.alphaTarget(0),
    destroy,
  };
}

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

export function computeTooltipPosition(x0, y0, boxW, stageW, stageH, ttNode, offset = 8) {
  const ttW = ttNode?.offsetWidth || 150;
  const ttH = ttNode?.offsetHeight || 110;
  let left = x0 + boxW + offset;
  if (left + ttW > stageW) left = Math.max(4, x0 - ttW - offset);
  return {
    left: clamp(left, 4, Math.max(4, stageW - ttW - 4)),
    top: clamp(y0, 4, Math.max(4, stageH - ttH - 4)),
  };
}

export function bindSvgPointerDrag(
  selection,
  { svgNode, canStartDrag, getActiveChart, getNode, getPad, getStageBounds, onDragStart, onDragMove, onDragEnd }
) {
  selection
    .on("pointerdown.drag", function (e, d) {
      if (e.button !== 0 || !canStartDrag()) return;
      const activeChart = getActiveChart();
      const node = getNode(d);
      if (!activeChart || !node) return;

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
// Chart Layout Geometry (Intro Orbits & Free Cloud)
// --------------------------------------------------------------------------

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

export function computeIntroOrbitLayout(nHerbs, herbSide, teaR, isFullCircle, maxRadius) {
  const count = Math.max(1, nHerbs);
  const minClearance = teaR + herbSide * 0.5 + 12;

  if (isFullCircle) {
    const neededR = (count * (herbSide + 7)) / (Math.PI * 2);
    const orbitR = clamp(Math.max(minClearance, neededR), minClearance, maxRadius);
    const angles = Array.from({ length: count }, (_, i) => -Math.PI * 0.5 + (i / count) * Math.PI * 2);
    return { orbitR, angles };
  }

  const sweep = (Math.PI * 5) / 6;
  const startAngle = -Math.PI * 0.5 - sweep * 0.5;
  const steps = Math.max(1, count - 1);
  const neededR = count === 1 ? minClearance : (steps * (herbSide + 10)) / sweep;
  const orbitR = clamp(Math.max(minClearance, neededR), minClearance, maxRadius);
  const angles =
    count === 1
      ? [-Math.PI * 0.5]
      : Array.from({ length: count }, (_, i) => startAngle + (i / steps) * sweep);

  return { orbitR, angles };
}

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
    const contour =
      1 +
      0.16 * Math.sin(theta * 3 + 0.7) +
      0.11 * Math.cos(theta * 5 - 1.2) +
      0.07 * Math.sin(theta * 2 + 2.1);

    const radial = clamp(baseFrac * contour + jitterB * 0.22, 0.04, 1.05);
    const waveY = Math.sin(((Math.cos(theta) * radial + 1) * 0.5) * Math.PI * 2.2) * (ry * 0.14);
    const targetX = clamp(centerX + Math.cos(theta) * rx * radial, padX, stageW - padX);
    const targetY = clamp(centerY + Math.sin(theta) * ry * radial + waveY, topY, botY);

    return {
      key: leaf.data.englat,
      targetX,
      targetY,
      collideR: r + 3.2 + (h % 5) * 0.9,
      x: targetX,
      y: targetY,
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
// 10-Stop Scroll Timeline & Morph Interpolation (0..9)
// --------------------------------------------------------------------------

export function resolveActiveStage(p) {
  for (const win of STAGE_WINDOWS) {
    if (p >= win.min && p <= win.max) return win.name;
  }
  return null;
}

export function resolveStepHighlightSets(phase, state) {
  const herbPhaseMap = {
    f2_sweet_bitter: state.sweetBitterHerbs,
    f3_top20: state.top20Herbs,
    f3_top1: state.top1Herb,
  };
  const activeHerbSet = herbPhaseMap[phase]?.size ? herbPhaseMap[phase] : null;

  let activeTeaKey = null;
  if (phase === "f4_tea_141" || phase === "f5_tea_141") {
    activeTeaKey = state.teaNameById.get("141") || null;
  } else if (phase === "f4_tea_17") {
    activeTeaKey = state.teaNameById.get("17") || null;
  }

  const targetTea = activeTeaKey ? state.teaByName.get(activeTeaKey) : null;
  const connectedHerbSet = targetTea?.formula?.length
    ? new Set(targetTea.formula.map((f) => f.englat))
    : null;

  return { activeHerbSet, activeTeaKey, connectedHerbSet };
}

/**
 * Interpolates stage dimensions across the 10 stops:
 * 0: Intro -> 1: TeaList -> 2: Cabinet Plain -> 3: Cabinet Colored -> 4: Flavor Bricks -> 5: Network -> 6..9: Beeswarm/Ridgeline
 */
export function interpolateStageSize(p, charts) {
  const { intro, teaList, cabinet, flavor, network, beeswarm, ridgeline } = charts;
  const stopsW = [
    intro.width,
    teaList.width,
    cabinet.width,
    cabinet.width,
    flavor.width,
    network.width,
    lerp(network.width, beeswarm.width, 0.5),
    beeswarm.width,
    lerp(beeswarm.width, ridgeline.width, 0.5),
    ridgeline.width,
  ];
  const stopsH = [
    intro.height,
    teaList.height,
    cabinet.height,
    cabinet.height,
    flavor.height,
    network.height,
    lerp(network.height, beeswarm.height, 0.5),
    beeswarm.height,
    lerp(beeswarm.height, ridgeline.height, 0.5),
    ridgeline.height,
  ];

  const idx = clamp(Math.floor(p), 0, 8);
  const t = clamp(p - idx, 0, 1);
  const width = lerp(stopsW[idx], stopsW[idx + 1], t);
  const height = lerp(stopsH[idx], stopsH[idx + 1], t);

  return { width, height, cabinetShiftX: (width - cabinet.width) * 0.5 };
}

export function interpolateTeaCenter(p, teaNode, charts) {
  const bPos = charts.beeswarm.getTeaPos(teaNode.key) || teaNode;
  const rPos = charts.ridgeline.getTeaPos(teaNode.key) || bPos;
  const midPoint = (a, b) => ({ x: lerp(a.x, b.x, 0.5), y: lerp(a.y, b.y, 0.5), r: lerp(a.r, b.r, 0.5) });

  const pts = [teaNode, midPoint(teaNode, bPos), bPos, midPoint(bPos, rPos), rPos];
  const shifted = clamp(p - 5, 0, 4);
  const seg = clamp(Math.floor(Math.min(shifted, 3.999)), 0, 3);
  const t = clamp(shifted - seg, 0, 1);

  return {
    x: lerp(pts[seg].x, pts[seg + 1].x, t),
    y: lerp(pts[seg].y, pts[seg + 1].y, t),
    r: lerp(pts[seg].r, pts[seg + 1].r, t),
  };
}

/**
 * Piecewise herb box interpolation across stops:
 * 0 (Intro) -> 1 (Free Cloud) -> 2 (Cabinet Plain) -> 3 (Cabinet Colored) -> 4 (Flavor Bricks) -> 5 (Network) -> 6+ (Beeswarm)
 */
export function interpolateHerbBox(p, key, charts, cabinetShiftX, freeCloudBoxes) {
  const rawCab = charts.cabinet.getHerbBox(key);
  const bCab = { x0: rawCab.x0 + cabinetShiftX, y0: rawCab.y0, side: rawCab.side };
  const bFlavor = charts.flavor.getHerbBox(key) || bCab;
  const bFree = freeCloudBoxes?.get(key) || bCab;
  const introBox = charts.intro.getHerbBox(key);
  const bIntro = introBox || bFree;
  const bNet = charts.network.getHerbBox(key) || bFlavor;
  const bBee = charts.beeswarm.getHerbBox(key) || bNet;

  const boxes = [bIntro, bFree, bCab, bCab, bFlavor, bNet, bBee];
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