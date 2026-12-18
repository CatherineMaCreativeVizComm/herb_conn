import * as d3 from "d3";
import gsap from "gsap";
import { FLAVOR_ORDER, FLAVOR_4_3_POSITIONS, HIGHLIGHT_FLAVORS } from "../constants.js";
import {
  clamp,
  sanitizeFlavors,
  seedInCircularPod,
  repelClusterCenters,
  computeSweetOrBitterPod,
} from "../utils.js";

// Enlarged herb circle diameter (34px, up from 26px)
const FLAVOR_CIRCLE_DIAMETER = 40;

const resolveGroupKey = (flavors) => {
  const list = sanitizeFlavors(flavors);
  return list.includes("bitter") ? "bitter" : list[0];
};

const getOtherFlavor = (flavors, anchor) => {
  const list = sanitizeFlavors(flavors);
  return (
    list.find((f) => f !== anchor && f !== "sweet" && f !== "bitter") ||
    list.find((f) => f !== anchor) ||
    "sour"
  );
};

export function FlavorChart({ axesLayer, rulerLayer, onTick }) {
  let width = 0;
  let height = 0;
  let nodeByKey = new Map();
  let overlayBounds = new Map();
  const flavorCenters = new Map();
  let sim = null;
  let isRunning = false;

  function computeBalancedCenters(flavors, leaves) {
    flavorCenters.clear();
    const counts = d3.rollup(leaves, (v) => v.length, (l) => resolveGroupKey(l.data.flavors));

    flavors.forEach((f) => {
      const preset = FLAVOR_4_3_POSITIONS[f] || { x: 0.5, y: 0.76 };
      const [minY, maxY] = HIGHLIGHT_FLAVORS.has(f)
        ? [height * 0.20, height * 0.38]
        : [height * 0.58, height * 0.86];

      flavorCenters.set(f, {
        flavor: f,
        x: clamp(preset.x * width, width * 0.15, width * 0.85),
        y: clamp(preset.y * height, minY, maxY),
        count: counts.get(f) || 0,
      });
    });

    repelClusterCenters(flavorCenters, width, height);
  }

  function initSimulation(leaves) {
    const side = FLAVOR_CIRCLE_DIAMETER;
    const radius = side * 0.5;
    const sorted = [...leaves].sort(
      (a, b) =>
        d3.ascending(resolveGroupKey(a.data.flavors), resolveGroupKey(b.data.flavors)) ||
        d3.ascending(a.data.englat, b.data.englat)
    );

    const roleKeyFor = (grp, fl) =>
      fl.length === 1
        ? `${grp}:pure`
        : fl.includes("sweet") && fl.includes("bitter")
          ? `${grp}:sweet-bitter`
          : `${grp}:other:${getOtherFlavor(fl, grp)}`;

    const subRoleTotals = new Map();
    sorted.forEach((l) => {
      const fl = sanitizeFlavors(l.data.flavors);
      const grp = resolveGroupKey(fl);
      if (HIGHLIGHT_FLAVORS.has(grp)) {
        const rk = roleKeyFor(grp, fl);
        subRoleTotals.set(rk, (subRoleTotals.get(rk) || 0) + 1);
      }
    });

    const seen = new Map();
    const nodes = sorted.map((leaf, idx) => {
      const flavors = sanitizeFlavors(leaf.data.flavors);
      const groupKey = resolveGroupKey(flavors);
      const center = flavorCenters.get(groupKey) || { x: width * 0.5, y: height * 0.5 };

      let podKey = groupKey;
      let pod;

      if (HIGHLIGHT_FLAVORS.has(groupKey)) {
        podKey = roleKeyFor(groupKey, flavors);
        const subIdx = seen.get(podKey) || 0;
        seen.set(podKey, subIdx + 1);

        pod = computeSweetOrBitterPod({
          groupKey,
          flavors,
          center,
          side,
          subIdx,
          subTotal: subRoleTotals.get(podKey) || 1,
          pureTotal: subRoleTotals.get(`${groupKey}:pure`) || 1,
          otherFlavor: flavors.length > 1 ? getOtherFlavor(flavors, groupKey) : null,
          flavorCenters,
          width,
        });
      } else {
        const subIdx = seen.get(groupKey) || 0;
        seen.set(groupKey, subIdx + 1);
        pod = seedInCircularPod(center.x, center.y, subIdx, side);
      }

      const minX = 20 + radius;
      const maxX = width - 20 - radius;
      const minY = 38 + radius;
      const maxY = height - 20 - radius;

      return {
        key: leaf.data.englat,
        groupKey,
        podKey,
        side,
        collideR: radius + 3.2,
        baseTargetX: clamp(pod.podX, minX, maxX),
        baseTargetY: clamp(pod.podY, minY, maxY),
        phaseX: (idx * 1.93) % (Math.PI * 2),
        phaseY: (idx * 2.77) % (Math.PI * 2),
        phaseOrbit: (idx * 1.17) % (Math.PI * 2),
        freqX: 0.00085 + (idx % 7) * 0.00014,
        freqY: 0.00078 + (idx % 5) * 0.00016,
        x: clamp(pod.seedX, minX, maxX),
        y: clamp(pod.seedY, minY, maxY),
        vx: 0,
        vy: 0,
      };
    });

    let driftActive = false;

    const podSeparationForce = (alpha) => {
      const k = 0.38 * Math.max(alpha, 0.14);
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (a.podKey === b.podKey) continue;
          const sameMacro = a.groupKey === b.groupKey;
          const minDist = a.collideR + b.collideR + (sameMacro ? 12 : 38);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) continue;
          const dist = Math.hypot(dx, dy) || 1;
          if (dist < minDist) {
            const push = ((minDist - dist) / minDist) * (sameMacro ? k * 0.6 : k);
            a.vx -= (dx / dist) * push;
            a.vy -= (dy / dist) * push;
            b.vx += (dx / dist) * push;
            b.vy += (dy / dist) * push;
          }
        }
      }
    };

    const boundsAndFloatForce = () => {
      const pad = radius + 10;
      const now = performance.now();
      for (const n of nodes) {
        if (n.x < pad) n.vx += (pad - n.x) * 0.4;
        else if (n.x > width - pad) n.vx += (width - pad - n.x) * 0.4;
        if (n.y < pad + 22) n.vy += (pad + 22 - n.y) * 0.4;
        else if (n.y > height - pad) n.vy += (height - pad - n.y) * 0.4;

        if (driftActive) {
          n.vx += Math.sin(now * n.freqX + n.phaseX) * 0.036 + Math.cos(now * n.freqY * 0.6 + n.phaseOrbit) * 0.018;
          n.vy += Math.cos(now * n.freqY + n.phaseY) * 0.036 + Math.sin(now * n.freqX * 0.65 + n.phaseOrbit) * 0.018;
        }
      }
    };

    sim = d3
      .forceSimulation(nodes)
      .velocityDecay(0.58)
      .alphaDecay(0.018)
      .force("x", d3.forceX((d) => d.baseTargetX).strength(0.095))
      .force("y", d3.forceY((d) => d.baseTargetY).strength(0.095))
      .force("collide", d3.forceCollide((d) => d.collideR).strength(0.86).iterations(3))
      .force("podGap", podSeparationForce)
      .force("boundsAndFloat", boundsAndFloatForce)
      .stop();

    for (let i = 0; i < 240; i++) sim.tick();

    // Recenter settled bounding box cleanly to the exact center of [width, height]
    if (nodes.length) {
      const minNX = d3.min(nodes, (n) => n.x - radius) ?? 0;
      const maxNX = d3.max(nodes, (n) => n.x + radius) ?? width;
      const minNY = d3.min(nodes, (n) => n.y - radius) ?? 0;
      const maxNY = d3.max(nodes, (n) => n.y + radius) ?? height;
      const shiftX = width * 0.5 - (minNX + maxNX) * 0.5;
      const shiftY = height * 0.52 - (minNY + maxNY) * 0.5;

      nodes.forEach((n) => {
        n.x += shiftX;
        n.y += shiftY;
        n.baseTargetX += shiftX;
        n.baseTargetY += shiftY;
      });
    }

    driftActive = true;
    nodeByKey = new Map(nodes.map((n) => [n.key, n]));

    overlayBounds = new Map();
    d3.group(nodes, (n) => n.groupKey).forEach((list, f) => {
      const cx = d3.mean(list, (n) => n.x);
      const cy = d3.mean(list, (n) => n.y);
      const maxR = d3.max(list, (n) => Math.hypot(n.x - cx, n.y - cy) + n.side * 0.5) || 32;
      overlayBounds.set(f, { cx, cy, r: Math.max(32, maxR + 12) });
    });

    sim.on("tick", () => {
      if (isRunning && sim.alpha() < 0.055) sim.alpha(0.055);
      onTick?.();
    });
  }

  function renderClusterOverlay(flavors) {
    axesLayer.selectAll("*").remove();
    const groups = axesLayer
      .selectAll("g.flavor-cluster-group")
      .data(flavors, (f) => f)
      .join("g")
      .attr("class", (f) => `flavor-cluster-group${HIGHLIGHT_FLAVORS.has(f) ? " is-highlight-flavor" : ""}`);

    groups
      .append("circle")
      .attr("class", "flavor-group-dotted-circle")
      .attr("cx", (f) => overlayBounds.get(f)?.cx ?? 0)
      .attr("cy", (f) => overlayBounds.get(f)?.cy ?? 0)
      .attr("r", (f) => overlayBounds.get(f)?.r ?? 34);

    groups
      .append("text")
      .attr("class", "flavor-cluster-title")
      .attr("x", (f) => overlayBounds.get(f)?.cx ?? 0)
      .attr("y", (f) => {
        const b = overlayBounds.get(f);
        return Math.max(14, (b?.cy ?? 34) - (b?.r ?? 34) - 8);
      })
      .text((f) => f);
  }

  function sleep() {
    if (!sim) return;
    isRunning = false;
    sim.alphaTarget(0).stop();
  }

  function wake() {
    if (isRunning || !sim) return;
    isRunning = true;
    sim.alpha(0.16).restart();
  }

  function destroy() {
    sleep();
    sim = null;
  }

  function build(leaves, nextWidth, cabinetHeight) {
    destroy();
    rulerLayer?.selectAll("*").remove();
    width = nextWidth;
    height = Math.max(cabinetHeight * 0.96, Math.min(width * 0.78, window.innerHeight * 0.86));

    const present = new Set(leaves.map((d) => resolveGroupKey(d.data.flavors)));
    const flavors = FLAVOR_ORDER.filter((f) => present.has(f));

    computeBalancedCenters(flavors, leaves);
    initSimulation(leaves);
    renderClusterOverlay(flavors);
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
    getHerbBox(englat) {
      const n = nodeByKey.get(englat);
      return n ? { x0: n.x - n.side * 0.5, y0: n.y - n.side * 0.5, side: n.side } : null;
    },
    getDragNode: () => null,
    setOpacity: (opacity) => gsap.set(axesLayer.node(), { opacity }),
    nudge(englat, vx = 0, vy = 0) {
      const n = nodeByKey.get(englat);
      if (!n) return;
      n.vx += vx;
      n.vy += vy;
      if (isRunning && sim) sim.alpha(Math.max(sim.alpha(), 0.08)).restart();
    },
    wake,
    sleep,
    clearRulers() {},
    destroy,
  };
}

export const createFlavorChart = FlavorChart;