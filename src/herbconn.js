import * as d3 from "d3";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import herbconnHTML from "./herbconn.html?raw";
import herbconnCSS from "./herbconn.css?raw";

import {
  URLS,
  NATURE_CONFIG,
  natureColorScale,
  MAX_MORPH_P,
  PHASE_TO_BOX_ID,
} from "./constants.js";
import {
  clamp,
  bindImageFallback,
  clientToSvgPoint,
  formatHerbTeaUsage,
  formatFormulaRatio,
  formatTeaNature,
  formatFlavorSummary,
  hasSweetAndBitter,
  getTopUsedHerbs,
  resolveActiveStage,
  interpolateStageSize,
  interpolateHerbBox,
  interpolateTeaCenter,
  resolveStepHighlightSets,
  computeTooltipPosition,
  bindSvgPointerDrag,
  computeFreeHerbCloudBoxes,
} from "./utils.js";
import { loadGraphDataset } from "./data_fetch.js";

import { IntroTeaChart } from "./charts/IntroTeaChart.js";
import { TeaListChart } from "./charts/TeaListChart.js";
import { FlavorChart } from "./charts/FlavorChart.js";
import { CabinetChart } from "./charts/CabinetChart.js";
import { CircleNetworkChart } from "./charts/CircleNetworkChart.js";
import { NetworkChart } from "./charts/NetworkChart.js";
import { RidgelineChart } from "./charts/RidgelineChart.js";

gsap.registerPlugin(ScrollTrigger);

export function createHerbConnVis(hostEl) {
  if (!hostEl) throw new Error("createHerbConnVis requires a host DOM element.");

  const shadowRoot = hostEl.shadowRoot || hostEl.attachShadow({ mode: "open" });

  let els = {};
  let charts = {};
  let data = null;
  let masterTl = null;
  let resizeTimer = null;
  let onResize = null;
  let observer = null;
  let destroyed = false;

  let hoveredCarouselTeaKey = null;
  let hoveredCarouselItemEl = null;
  let hoveredNetworkHerbKey = null;

  const INITIAL_TL_STATE = {
    _hold: 0,
    morphP: 0,
    phase: "f1_top",
    bgScale: 1,
    circleRatio: 1,
    herbImg: 1,
    nonFeaturedHerb: 0,
    introLabel: 1,
    teaList: 0,
    cabBk1: 0,
    cabBk2: 0,
    handle: 0,
    drawerLabel: 0,
    legend: 0,
    intro: 1,
    axes: 0,
    drawers: 1,
    plainTeas: 0,
    netLinks: 0,
    beeswarm: 0,
    ridgeline: 0,
    rise: 0,
  };

  const tlState = { ...INITIAL_TL_STATE };

  const state = {
    width: 0,
    height: 0,
    cabinetShiftX: 0,
    minVal: 1,
    maxVal: 1,
    top50Herbs: new Set(),
    top20Herbs: new Set(),
    top1Herb: new Set(),
    sweetBitterHerbs: new Set(),
    teaNameById: new Map(),
    teaByName: new Map(),
    freeCloudBoxes: new Map(),
    isDragging: false,
  };

  // --------------------------------------------------------------------------
  // Hover & Tooltip Delegation
  // --------------------------------------------------------------------------

  function hideHoverGuides() {
    hoveredCarouselTeaKey = null;
    hoveredCarouselItemEl = null;
    hoveredNetworkHerbKey = null;
    els.tooltip?.style("opacity", 0);
    els.networkLabelsLayer?.selectAll("*").remove();
    charts.teaList?.clearExternalHighlight();
    charts.intro?.clearHighlight();
    charts.flavor?.clearRulers();
    charts.network?.clearHighlight();
    charts.beeswarm?.clearHighlight();
    charts.ridgeline?.clearHighlight();
  }

  function showTooltip(fields, x0, y0, boxW) {
    els.ttTitle?.text(fields.title || "");
    for (const [key, rowEl, valEl] of [
      ["flavor", els.ttRowFlavor, els.ttValFlavor],
      ["nature", els.ttRowNature, els.ttValNature],
      ["usage", els.ttRowUsage, els.ttValUsage],
      ["proportion", els.ttRowProportion, els.ttValProportion],
    ]) {
      const val = fields[key];
      rowEl?.style("display", val != null ? "block" : "none");
      if (val != null) valEl?.text(val);
    }

    const { left, top } = computeTooltipPosition(
      x0,
      y0,
      boxW,
      state.width,
      state.height,
      els.tooltip?.node()
    );
    els.tooltip?.style("left", `${left}px`).style("top", `${top}px`).style("opacity", 1);
  }

  function onCarouselTeaEnter(itemEl, d) {
    if (resolveActiveStage(tlState.morphP) !== "network") return;
    hoveredNetworkHerbKey = null;
    hoveredCarouselTeaKey = d.key;
    hoveredCarouselItemEl = itemEl;
    els.tooltip?.style("opacity", 0);

    const anchorPt = charts.teaList.getTeaAnchorInSvg(els.svg.node(), d.key, itemEl);
    charts.network.highlightTeaFromCarousel(d.key, anchorPt);
    renderFrame();
  }

  function onCarouselTeaLeave() {
    hoveredCarouselTeaKey = null;
    hoveredCarouselItemEl = null;
    charts.network?.clearHighlight();
    renderFrame();
  }

  function getConnectedTeaSetForHerb(herbData) {
    if (Array.isArray(herbData?.teas) && herbData.teas.length) {
      return new Set(herbData.teas);
    }
    const matches = new Set();
    for (const tea of data?.teas || []) {
      if (tea.formula?.some((f) => f.englat === herbData?.englat)) {
        matches.add(tea.name);
      }
    }
    return matches;
  }

  function onHerbEnter(nodeEl, d, event) {
    const stage = resolveActiveStage(tlState.morphP);
    if (stage !== "flavor" && stage !== "cabinet" && stage !== "network") return;
    if (stage === "network" && hoveredCarouselTeaKey) return;

    const g = d3.select(nodeEl);
    const x0 = Number(g.attr("data-cur-x0") ?? 0);
    const y0 = Number(g.attr("data-cur-y0") ?? 0);
    const side = Number(g.attr("data-cur-side") ?? 16);

    if (stage === "flavor") {
      if (nodeEl.nextSibling) nodeEl.parentNode.appendChild(nodeEl);
      if (event) {
        const pt = clientToSvgPoint(els.svg.node(), event.clientX, event.clientY);
        const dx = x0 + side * 0.5 - pt.x;
        const dy = y0 + side * 0.5 - pt.y;
        const len = Math.hypot(dx, dy) || 1;
        charts.flavor.nudge(d.data.englat, (dx / len) * 0.4, (dy / len) * 0.4);
      }
      showTooltip(
        { title: d.data.englat, flavor: d.data.flavors?.join(" · ") || "None" },
        x0,
        y0,
        side
      );
    } else if (stage === "cabinet") {
      showTooltip(
        {
          title: d.data.englat,
          nature: d.data.nature,
          usage: formatHerbTeaUsage(d.data, data?.teas?.length || 0),
        },
        x0,
        y0,
        side
      );
    } else if (stage === "network") {
      hoveredNetworkHerbKey = d.data.englat;
      const connectedTeaSet = getConnectedTeaSetForHerb(d.data);
      charts.teaList.pauseAndHighlightTeas(connectedTeaSet);

      const teaAnchors = charts.teaList.getVisibleTeaAnchorsInSvg(
        els.svg.node(),
        connectedTeaSet
      );
      charts.network.highlightByHerb(d.data, teaAnchors);

      showTooltip(
        {
          title: d.data.englat,
          nature: d.data.nature,
          usage: formatHerbTeaUsage(d.data, data?.teas?.length || 0),
        },
        x0,
        y0,
        side
      );
      renderFrame();
    }
  }

  function onHerbLeave() {
    if (state.isDragging || hoveredCarouselTeaKey) return;
    const hadNetHerb = Boolean(hoveredNetworkHerbKey);
    hoveredNetworkHerbKey = null;
    els.tooltip?.style("opacity", 0);
    charts.teaList?.clearExternalHighlight();
    charts.network?.clearHighlight();
    if (hadNetHerb) renderFrame();
  }

  function onTeaEnter(nodeEl, d, sourceStage) {
    const stage = resolveActiveStage(tlState.morphP);
    if (!stage || stage !== sourceStage) return;
    if (nodeEl.nextSibling && stage !== "ridgeline") nodeEl.parentNode.appendChild(nodeEl);

    const pos =
      (stage === "ridgeline" && charts.ridgeline.getTeaPos(d.key)) ||
      (stage === "beeswarm" && charts.beeswarm.getTeaPos(d.key)) ||
      { x: d.x ?? 0, y: d.y ?? 0, r: d.r ?? 13 };

    if (stage === "ridgeline") {
      charts.ridgeline.highlightByTea(d);
      const rawScore = d.natureScore ?? charts.beeswarm?.getTeaScore(d.key);
      const scores = d.scores ?? charts.ridgeline?.getTeaFlavorScores(d.key);
      showTooltip(
        {
          title: d.teaData.name,
          flavor: formatFlavorSummary(scores),
          nature: formatTeaNature(rawScore, d.teaData),
        },
        pos.x - pos.r,
        pos.y - pos.r,
        pos.r * 2
      );
    } else if (stage === "beeswarm") {
      charts.beeswarm.highlightByTea(d);
      showTooltip(
        { title: d.teaData.name, proportion: formatFormulaRatio(d.teaData) },
        pos.x - pos.r,
        pos.y - pos.r,
        pos.r * 2
      );
    }
  }

  // --------------------------------------------------------------------------
  // Strict Layer Isolation & Unified Highlight Computation
  // --------------------------------------------------------------------------

  /** Prevents elements from other frames (e.g. beeswarm `.tea-circle-bg` with `pointer-events: all`) from intercepting hovers. */
  function enforceLayerPointerIsolation(activeStage, beeswarmOp, ridgelineOp, drawersInteractive) {
    const isBeeswarm = activeStage === "beeswarm" && beeswarmOp > 0.1;
    const isRidgeline = activeStage === "ridgeline" && ridgelineOp > 0.1;

    els.introLayer?.style("pointer-events", "none");
    els.axesLayer?.style("pointer-events", "none");
    els.cabinetBgLayer?.style("pointer-events", "none");
    els.linksLayer?.style("pointer-events", "none");
    els.networkLabelsLayer?.style("pointer-events", "none");
    els.teasLayer?.style("display", "none").style("pointer-events", "none");

    els.beeswarmLayer
      ?.style("display", beeswarmOp <= 0.005 ? "none" : null)
      .style("pointer-events", isBeeswarm ? "auto" : "none");
    els.beeswarmLayer
      ?.selectAll("*")
      .style("pointer-events", isBeeswarm ? null : "none");

    els.ridgelineLayer
      ?.style("display", ridgelineOp <= 0.005 ? "none" : null)
      .style("pointer-events", isRidgeline ? "auto" : "none");
    els.ridgelineLayer
      ?.selectAll("*")
      .style("pointer-events", isRidgeline ? null : "none");

    els.drawerLayer?.style("pointer-events", drawersInteractive ? "auto" : "none");
  }

  /** Resolves the exact set of focused herbs (for dimming non-focused herbs & showing labels) in one place. */
  function computeActiveFocusState(activeStage) {
    const activeBoxId = PHASE_TO_BOX_ID[tlState.phase] || null;
    els.textBoxes?.each(function () {
      const show = this.id === activeBoxId;
      this.style.display = show ? "block" : "none";
      this.style.opacity = show ? "1" : "0";
    });

    const { activeHerbSet, activeTeaKey, connectedHerbSet } = resolveStepHighlightSets(
      tlState.phase,
      data,
      state
    );

    // Beeswarm step highlight
    els.beeswarmLayer
      ?.selectAll("g.beeswarm-tea-node")
      .classed("is-step-highlighted", (t) => Boolean(activeTeaKey && t.key === activeTeaKey))
      .classed("is-step-dimmed", (t) => Boolean(activeTeaKey && t.key !== activeTeaKey));

    // 1. Direct pointer hover on a tea in the Network carousel
    if (activeStage === "network" && hoveredCarouselTeaKey) {
      const tea = state.teaByName.get(hoveredCarouselTeaKey);
      const herbSet = new Set((tea?.formula || []).map((f) => f.englat));
      const anchorPt = charts.teaList.getTeaAnchorInSvg(
        els.svg.node(),
        hoveredCarouselTeaKey,
        hoveredCarouselItemEl
      );
      charts.network.highlightTeaFromCarousel(hoveredCarouselTeaKey, anchorPt);
      return { focusedHerbs: herbSet, showNetHerbNames: true };
    }

    // 2. Direct pointer hover on a separated cabinet herb square in Network
    if (activeStage === "network" && hoveredNetworkHerbKey) {
      return { focusedHerbs: new Set([hoveredNetworkHerbKey]), showNetHerbNames: true };
    }

    // 3. Scroll-driven narrative highlight on Network (e.g., tea 141 or tea 17)
    if (activeStage === "network") {
      charts.teaList?.setStepHighlightTea(activeTeaKey || null);
      if (activeTeaKey && connectedHerbSet?.size) {
        const anchorPt = charts.teaList.getTeaAnchorInSvg(els.svg.node(), activeTeaKey, null);
        charts.network.highlightTeaFromCarousel(activeTeaKey, anchorPt);
        return { focusedHerbs: connectedHerbSet, showNetHerbNames: true };
      }
      charts.network.clearHighlight();
      return { focusedHerbs: null, showNetHerbNames: false };
    }

    // 4. Scroll-driven herb highlight on Flavor (sweet+bitter) or Cabinet (top20 / top1)
    charts.teaList?.setStepHighlightTea(null);
    return { focusedHerbs: activeHerbSet || null, showNetHerbNames: false };
  }

  function renderFrame() {
    if (!els.drawerLayer || !data) return;

    const p = tlState.morphP;
    const bg = tlState.bgScale;
    const activeStage = resolveActiveStage(p);

    if (!activeStage && !state.isDragging) hideHoverGuides();

    // Wake only active physics simulations
    p >= 1.15 && p <= 3.45 ? charts.flavor.wake() : charts.flavor.sleep();
    p >= 5.9 && p <= 7.55 ? charts.beeswarm.wake() : charts.beeswarm.sleep();

    // Stage viewport sizing across stops 0..8
    const { width, height, cabinetShiftX } = interpolateStageSize(p, charts);
    state.width = width;
    state.height = height;
    state.cabinetShiftX = cabinetShiftX;

    const cabBounds = charts.cabinet.getCabinetBounds?.() || {
      x: 0,
      y: 0,
      width: charts.cabinet.width,
      height: charts.cabinet.height,
    };
    const cabX = cabBounds.x + cabinetShiftX;
    const cabY = cabBounds.y;

    for (const [imgSel, op] of [
      [els.cabBk1Img, tlState.cabBk1],
      [els.cabBk2Img, tlState.cabBk2],
    ]) {
      imgSel
        ?.attr("x", cabX)
        .attr("y", cabY)
        .attr("width", cabBounds.width)
        .attr("height", cabBounds.height)
        .style("opacity", op)
        .style("display", op <= 0.005 ? "none" : "block");
    }

    els.ctnEl.style.width = `${width}px`;
    els.ctnEl.style.height = `${height}px`;
    if (els.legendEl) {
      els.legendEl.style.width = `${width}px`;
      els.legendEl.style.opacity = String(tlState.legend * bg);
    }

    els.svg
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height)
      .classed("is-draggable-stage", activeStage === "beeswarm");

    els.defs
      ?.select("#herbNodeClipRect")
      .attr("rx", 0.5 * tlState.circleRatio)
      .attr("ry", 0.5 * tlState.circleRatio);

    const axesOp = tlState.axes * bg;
    els.axesLayer.style("display", axesOp <= 0.005 ? "none" : null);
    charts.flavor.setOpacity(axesOp);

    const drawersOp = tlState.drawers * bg;
    const drawersInteractive =
      bg > 0.65 &&
      drawersOp > 0.2 &&
      (activeStage === "flavor" || activeStage === "cabinet" || activeStage === "network");

    els.drawerLayer
      .style("opacity", drawersOp)
      .style("display", drawersOp <= 0.005 ? "none" : null);

    const beeswarmOp = tlState.beeswarm * bg;
    const ridgelineOp = tlState.ridgeline;

    charts.intro.setVisibility(tlState.intro * bg);
    charts.teaList.setVisibility(tlState.teaList * bg, activeStage === "network");
    charts.network.setVisibility(
      tlState.netLinks * bg,
      tlState.plainTeas * bg,
      activeStage === "network"
    );
    charts.beeswarm.setVisibility(beeswarmOp, activeStage === "beeswarm");
    charts.ridgeline.setVisibility(ridgelineOp, activeStage === "ridgeline");
    charts.ridgeline.setRiseProgress(tlState.rise);

    // Strictly isolate pointer events so other frames' hidden SVG nodes cannot steal hovers
    enforceLayerPointerIsolation(activeStage, beeswarmOp, ridgelineOp, drawersInteractive);

    const { focusedHerbs, showNetHerbNames } = computeActiveFocusState(activeStage);

    const curHerbCenters = new Map();
    const curTeaCenters = new Map();
    const netLabelItems = [];

    if (p < 6.65) {
      els.drawerLayer.selectAll("g.herb-drawer").each(function (d) {
        const gNode = this;
        const key = d.data.englat;
        const { x0, y0, side, introBox, isFeaturedInIntro } = interpolateHerbBox(
          p,
          key,
          charts,
          cabinetShiftX,
          state.freeCloudBoxes
        );
        const cornerR = side * 0.5 * tlState.circleRatio;
        const cx = x0 + side * 0.5;
        const cy = y0 + side * 0.5;
        curHerbCenters.set(key, { cx, cy, x0, y0, side });

        const hasFocusFilter = Boolean(focusedHerbs && focusedHerbs.size > 0);
        const isFocused = hasFocusFilter ? focusedHerbs.has(key) : false;
        const isDimmed = hasFocusFilter && !isFocused;

        // Fade non-included herbs clearly (0.18 on Network, 0.26 on Flavor/Cabinet)
        const dimMultiplier = isDimmed ? (activeStage === "network" ? 0.18 : 0.26) : 1;
        const nodeOp = (isFeaturedInIntro ? 1 : tlState.nonFeaturedHerb) * bg * dimMultiplier;

        const allowPointer =
          drawersInteractive && (activeStage === "network" || (!isDimmed && nodeOp > 0.15));

        const g = d3
          .select(gNode)
          .attr("transform", `translate(${x0}, ${y0})`)
          .attr("data-cur-x0", x0)
          .attr("data-cur-y0", y0)
          .attr("data-cur-side", side)
          .style("opacity", nodeOp)
          .style("display", nodeOp <= 0.005 ? "none" : null)
          .style("cursor", allowPointer ? "pointer" : "default")
          .style("pointer-events", allowPointer ? "auto" : "none");

        const natColor = natureColorScale(d.data.nature);
        const faceFill =
          tlState.herbImg >= 0.98
            ? "rgba(0, 0, 0, 0)"
            : gsap.utils.interpolate(natColor, "rgba(0, 0, 0, 0)", tlState.herbImg);

        g.select(".drawer-face")
          .attr("width", side)
          .attr("height", side)
          .attr("rx", cornerR)
          .attr("ry", cornerR)
          .attr("fill", faceFill)
          .classed("is-photo-circle", tlState.herbImg > 0.5);

        g.select(".herb-node-img")
          .style("display", tlState.herbImg > 0.01 ? "block" : "none")
          .style("opacity", tlState.herbImg)
          .attr("width", side)
          .attr("height", side);

        let introLbl = g.select(".intro-herb-label");
        if (isFeaturedInIntro && tlState.introLabel > 0.02) {
          const pl = introBox.placement || { anchorSide: "right", x: side + 5, y: side * 0.5 };
          if (introLbl.empty()) {
            introLbl = g.append("text").attr("class", "intro-herb-label");
          }
          introLbl
            .style("display", "block")
            .style("opacity", tlState.introLabel)
            .classed("intro-herb-label-left", pl.anchorSide === "left")
            .classed("intro-herb-label-right", pl.anchorSide === "right")
            .attr("x", pl.x)
            .attr("y", pl.y)
            .text(key);
        } else if (!introLbl.empty()) {
          introLbl.style("display", "none");
        }

        const pullY = side * 0.72;
        const ringR = clamp(side * 0.085, 1.4, 5.0);
        g.select(".brass-plate")
          .attr("cx", side * 0.5)
          .attr("cy", pullY)
          .attr("r", clamp(side * 0.055, 1.0, 3.4))
          .style("opacity", tlState.handle);
        g.select(".brass-ring")
          .attr("cx", side * 0.5)
          .attr("cy", pullY + ringR * 0.55)
          .attr("r", ringR)
          .style("opacity", tlState.handle);

        // Cabinet internal top-50 labels
        const lbl = g.select(".drawer-label");
        if (state.top50Herbs.has(key) && side >= 12 && tlState.drawerLabel > 0.02) {
          const pad = clamp(side * 0.07, 1.5, 5);
          lbl
            .style("display", "block")
            .style("opacity", tlState.drawerLabel)
            .attr("x", pad)
            .attr("y", pad)
            .style("font-size", `${clamp(side * 0.16, 7.5, 12)}px`)
            .text(key);
        } else {
          lbl.style("display", "none");
        }

        if (showNetHerbNames && isFocused) {
          netLabelItems.push({ key, x: cx, y: y0 - 4 });
        }
      });
    }

    // Render connected herb names cleanly above squares & connection lines on Network stage
    els.networkLabelsLayer
      ?.selectAll("text.net-connected-herb-label")
      .data(netLabelItems, (d) => d.key)
      .join("text")
      .attr("class", "net-connected-herb-label")
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .attr("text-anchor", "middle")
      .style("font-size", "11px")
      .style("font-weight", "600")
      .style("fill", "#1f1912")
      .style("paint-order", "stroke")
      .style("stroke", "rgba(245, 241, 232, 0.92)")
      .style("stroke-width", "3px")
      .style("stroke-linejoin", "round")
      .style("pointer-events", "none")
      .text((d) => d.key);

    if (p > 4) {
      charts.network.teaNodes.forEach((tn) => {
        curTeaCenters.set(tn.key, interpolateTeaCenter(p, tn, charts));
      });
      if (p < 6.7) charts.network.syncPositions(curTeaCenters, curHerbCenters);
      if (p > 5.95 && p < 7.7) charts.beeswarm.syncPositions(curTeaCenters);
      if (p > 6.95) charts.ridgeline.syncPositions(curTeaCenters);
    }
  }

  // --------------------------------------------------------------------------
  // Declarative GSAP Master Timeline + ScrollTrigger
  // --------------------------------------------------------------------------

  function buildMasterTimeline() {
    const prevProgress = masterTl?.scrollTrigger ? masterTl.scrollTrigger.progress : 0;
    masterTl?.scrollTrigger?.kill();
    masterTl?.kill();

    Object.assign(tlState, INITIAL_TL_STATE);

    const triggerTarget = els.trackEl || hostEl;
    if (!triggerTarget) return;

    const tl = gsap.timeline({
      defaults: { ease: "none" },
      onUpdate: renderFrame,
      scrollTrigger: {
        trigger: triggerTarget,
        start: "top top",
        end: "bottom bottom",
        scrub: 0.65,
        invalidateOnRefresh: true,
        snap: {
          snapTo: "labelsDirectional",
          duration: { min: 0.2, max: 0.45 },
          delay: 0.08,
          ease: "power2.out",
        },
      },
    });

    const hold = (label, phase, dur = 1.5) => {
      const half = dur * 0.5;
      tl.set(tlState, { phase })
        .to(tlState, { _hold: "+=0.5", duration: half })
        .addLabel(label)
        .to(tlState, { _hold: "+=0.5", duration: half });
    };

    const morph = (vars, dur = 1.2) =>
      tl.set(tlState, { phase: "transition" }).to(tlState, {
        ...vars,
        ease: "power1.inOut",
        duration: dur,
      });

    // Stop 0: Intro (morphP = 0)
    hold("stop_f1", "f1_top", 1.5);

    // Transition 0 -> 1: Intro -> 5:1 Tea Credits Carousel + Free Ungrouped Herb Cloud
    morph(
      {
        morphP: 1,
        intro: 0,
        introLabel: 0,
        nonFeaturedHerb: 1,
        teaList: 1,
      },
      1.2
    );
    hold("stop_tealist", "f_tealist_top", 1.8);

    // Transition 1 -> 2: Tea Credits + Free Cloud -> Flavor Clusters
    morph({ morphP: 2, teaList: 0, axes: 1 }, 1.2);

    // Stop 2: Flavor + Sweet/Bitter Highlight (locked at morphP = 2)
    hold("stop_f2_top", "f2_top", 1.5);
    hold("stop_f2_sb", "f2_sweet_bitter", 1.8);

    // Transition 2 -> 3: Flavor -> Faded Background Bridge Frame + tradi_cab_bk1.png
    morph({ morphP: 3, axes: 0, bgScale: 0.14, cabBk1: 1 }, 1.1);
    hold("stop_bridge_fc", "between_flavor_cabinet", 1.5);

    // Transition 3 -> 4: Bridge (bk1) -> Cabinet Squares with tradi_cab_bk2.png background
    morph(
      {
        morphP: 4,
        bgScale: 1,
        cabBk1: 0,
        cabBk2: 1,
        circleRatio: 0,
        herbImg: 0,
        handle: 1,
        drawerLabel: 1,
        legend: 1,
      },
      1.3
    );

    // Stop 4: Cabinet + Top-20 + Top-1 Highlights (locked at morphP = 4)
    hold("stop_f3_top", "f3_top", 1.5);
    hold("stop_f3_top20", "f3_top20", 1.6);
    hold("stop_f3_top1", "f3_top1", 1.6);

    // Transition 4 -> 5: Cabinet -> Top Tea Carousel + Separated Cabinet Network (cabBk2 disappears)
    morph(
      {
        morphP: 5,
        cabBk2: 0,
        handle: 0,
        drawerLabel: 0,
        teaList: 1,
        plainTeas: 0,
        netLinks: 1,
      },
      1.3
    );

    // Stop 5: Separated Cabinet Network + Top Carousel + Tea 141 + Tea 17 Highlights (locked at morphP = 5)
    hold("stop_f4_top", "f4_top", 1.5);
    hold("stop_f4_141", "f4_tea_141", 1.6);
    hold("stop_f4_17", "f4_tea_17", 1.6);

    // Transition 5 -> 6: Network -> Faded Background Bridge Frame
    morph({ morphP: 6, teaList: 0, netLinks: 0, plainTeas: 0, bgScale: 0.14 }, 1.1);
    hold("stop_bridge_nd", "between_network_donut", 1.5);

    // Transition 6 -> 7: Bridge -> Donut Beeswarm
    morph({ morphP: 7, bgScale: 1, drawers: 0, plainTeas: 0, beeswarm: 1 }, 1.3);

    // Stop 7: Donut Beeswarm + Tea 141 Highlight (locked at morphP = 7)
    hold("stop_f5_top", "f5_top", 1.5);
    hold("stop_f5_141", "f5_tea_141", 1.6);

    // Transition 7 -> 8: Donut Beeswarm -> Ridgeline Smoke Plumes
    morph({ morphP: 8, beeswarm: 0, ridgeline: 1, rise: 1 }, 1.4);
    hold("stop_f6_top", "f6_top", 1.5);

    masterTl = tl;
    ScrollTrigger.refresh();
    if (prevProgress > 0) {
      masterTl.progress(prevProgress);
    }
    renderFrame();
  }

  // --------------------------------------------------------------------------
  // DOM, Charts & Lifecycle
  // --------------------------------------------------------------------------

  function makeDragBinder(isTea) {
    return (selection, opts) =>
      bindSvgPointerDrag(selection, {
        svgNode: els.svg.node(),
        canStartDrag: () => isTea && resolveActiveStage(tlState.morphP) === "beeswarm",
        getActiveChart: () => charts.beeswarm,
        getNode: opts.getNode,
        getPad: opts.getPad,
        getStageBounds: () => state,
        onDragStart: () => {
          state.isDragging = true;
          els.svg.classed("is-dragging", true);
          hideHoverGuides();
        },
        onDragMove: renderFrame,
        onDragEnd: () => {
          state.isDragging = false;
          els.svg.classed("is-dragging", false);
        },
      });
  }

  function initDOM(ctnEl) {
    const overlays = Array.from(ctnEl.querySelectorAll(".frame-textbox, #herbTooltip"));
    overlays.forEach((n) => n.remove());

    const ctn = d3.select(ctnEl);
    ctn.selectAll("*").remove();

    const svg = ctn.append("svg").attr("class", "baizigui-svg");
    const defs = svg.append("defs");
    overlays.forEach((n) => ctnEl.appendChild(n));

    defs
      .append("clipPath")
      .attr("id", "herbNodeRoundedClip")
      .attr("clipPathUnits", "objectBoundingBox")
      .append("rect")
      .attr("id", "herbNodeClipRect")
      .attr("width", 1)
      .attr("height", 1)
      .attr("rx", 0.5)
      .attr("ry", 0.5);

    const introLayer = svg.append("g").attr("class", "intro-teas-layer");
    const axesLayer = svg.append("g").attr("class", "flavor-axes-layer");
    const rulerLayer = svg.append("g").attr("class", "flavor-ruler-layer");

    const cabinetBgLayer = svg.append("g").attr("class", "cabinet-bg-layer");
    const cabBk1Img = cabinetBgLayer
      .append("image")
      .attr("class", "cabinet-bk-img cabinet-bk-img--1")
      .attr("preserveAspectRatio", "xMidYMid meet")
      .style("display", "none")
      .style("opacity", 0);
    const cabBk2Img = cabinetBgLayer
      .append("image")
      .attr("class", "cabinet-bk-img cabinet-bk-img--2")
      .attr("preserveAspectRatio", "xMidYMid meet")
      .style("display", "none")
      .style("opacity", 0);

    const drawerLayer = svg.append("g").attr("class", "cabinet-drawer-layer");
    const linksLayer = svg.append("g").attr("class", "network-links-layer");
    const networkLabelsLayer = svg.append("g").attr("class", "network-labels-layer");
    const teasLayer = svg.append("g").attr("class", "network-teas-layer");
    const beeswarmLayer = svg.append("g").attr("class", "beeswarm-donut-layer");
    const ridgelineLayer = svg.append("g").attr("class", "ridgeline-flavor-layer");

    const tooltip = ctn.select("#herbTooltip");
    els = {
      ctnEl,
      trackEl: shadowRoot.querySelector("#scrollyTrack"),
      legendEl: shadowRoot.querySelector("#baiziguiLegend"),
      svg,
      defs,
      introLayer,
      axesLayer,
      linksLayer,
      networkLabelsLayer,
      rulerLayer,
      cabinetBgLayer,
      cabBk1Img,
      cabBk2Img,
      drawerLayer,
      teasLayer,
      beeswarmLayer,
      ridgelineLayer,
      textBoxes: ctn.selectAll(".frame-textbox"),
      tooltip,
      ttTitle: tooltip.select("#ttTitle"),
      ttRowFlavor: tooltip.select("#ttRowFlavor"),
      ttValFlavor: tooltip.select("#ttValFlavor"),
      ttRowNature: tooltip.select("#ttRowNature"),
      ttValNature: tooltip.select("#ttValNature"),
      ttRowUsage: tooltip.select("#ttRowUsage"),
      ttValUsage: tooltip.select("#ttValUsage"),
      ttRowProportion: tooltip.select("#ttRowProportion"),
      ttValProportion: tooltip.select("#ttValProportion"),
    };

    ctn.on("mouseleave", () => {
      if (!state.isDragging) {
        hideHoverGuides();
        renderFrame();
      }
    });
  }

  function initCharts() {
    const hoverCallbacks = (stageName) => ({
      onTeaHover: (el, d, e) => !state.isDragging && e.buttons === 0 && onTeaEnter(el, d, stageName),
      onTeaLeave: () => !state.isDragging && hideHoverGuides(),
    });

    charts.intro = new IntroTeaChart({
      defs: els.defs,
      introLayer: els.introLayer,
      drawerLayer: els.drawerLayer,
    });
    charts.teaList = new TeaListChart({
      ctnEl: els.ctnEl,
      onTeaHover: (itemEl, d) => onCarouselTeaEnter(itemEl, d),
      onTeaLeave: () => onCarouselTeaLeave(),
    });
    charts.cabinet = new CabinetChart();
    charts.flavor = new FlavorChart({
      axesLayer: els.axesLayer,
      rulerLayer: els.rulerLayer,
      onTick: renderFrame,
    });
    charts.network = new CircleNetworkChart({
      defs: els.defs,
      linksLayer: els.linksLayer,
      teasLayer: els.teasLayer,
    });
    charts.beeswarm = new NetworkChart({
      defs: els.defs,
      beeswarmLayer: els.beeswarmLayer,
      onTick: renderFrame,
      bindDrag: makeDragBinder(true),
      ...hoverCallbacks("beeswarm"),
    });
    charts.ridgeline = new RidgelineChart({
      defs: els.defs,
      ridgelineLayer: els.ridgelineLayer,
      ...hoverCallbacks("ridgeline"),
    });
  }

  function renderLegend() {
    if (!els.legendEl || !data) return;
    const present = new Set(data.herbs.map((d) => d.nature));
    const items = NATURE_CONFIG.filter((d) => present.has(d.key));

    const sel = d3
      .select(els.legendEl)
      .selectAll(".legend-item")
      .data(items, (d) => d.key)
      .join("div")
      .attr("class", "legend-item");

    sel.selectAll("*").remove();
    sel.append("span").attr("class", "legend-swatch").style("background", (d) => d.color);
    sel.append("span").text((d) => d.label);
  }

  function rebuildAll() {
    if (!data || !els.drawerLayer) return;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const cabWidth = Math.max(320, Math.min(vw * 0.85, 1440));
    const flavorWidth = Math.max(320, Math.min(vw * 0.85, 1920));
    const wideWidth = Math.max(flavorWidth, Math.min(vw * 0.9, 1920));
    const cabHeight = Math.max(360, vh * 0.82);
    const maxNetHeight = Math.min(vh * 0.9, wideWidth * 0.6);

    const leaves = charts.cabinet.build(data.herbs, cabWidth, cabHeight, state.minVal, state.maxVal);

    const toEnvUrl = (url) =>
      import.meta.env.DEV
        ? url.replace("https://multimedia.scmp.com", "/api/multimedia")
        : url;
    if (URLS.cabBk1) els.cabBk1Img?.attr("href", toEnvUrl(URLS.cabBk1));
    if (URLS.cabBk2) els.cabBk2Img?.attr("href", toEnvUrl(URLS.cabBk2));

    charts.intro.build(leaves, data.teas, wideWidth, maxNetHeight);
    charts.flavor.build(leaves, flavorWidth, charts.cabinet.height);

    const teaListHeight = Math.max(charts.flavor.height, vh * 0.84);
    charts.teaList.build(data.teas, wideWidth, teaListHeight);
    state.freeCloudBoxes = computeFreeHerbCloudBoxes(
      leaves,
      wideWidth,
      teaListHeight,
      charts.teaList.carouselBottomY
    );

    const netStageHeight = Math.max(cabHeight, vh * 0.86);
    charts.network.build(
      leaves,
      data.teas,
      data.links,
      wideWidth,
      netStageHeight,
      charts.teaList.carouselBottomY
    );
    charts.beeswarm.build(leaves, data.teas, wideWidth, maxNetHeight);
    charts.ridgeline.build(leaves, data.teas);

    const drawers = els.drawerLayer
      .selectAll("g.herb-drawer")
      .data(leaves, (d) => d.data.englat)
      .join((enter) => {
        const g = enter.append("g").attr("class", "herb-drawer");
        g.append("rect").attr("class", "drawer-face");
        g.append("image")
          .attr("class", "herb-node-img")
          .attr("preserveAspectRatio", "xMidYMid meet")
          .attr("clip-path", "url(#herbNodeRoundedClip)");
        g.append("circle").attr("class", "brass-plate");
        g.append("circle").attr("class", "brass-ring");
        g.append("text").attr("class", "drawer-label");
        return g;
      });

    drawers.each(function (d) {
      const g = d3.select(this);
      g.select(".drawer-face").attr("fill", natureColorScale(d.data.nature));
      const img = g.select(".herb-node-img").attr("href", d.data.herbImg || URLS.defaultHerb);
      bindImageFallback(img.node(), URLS.defaultHerb, "href");
    });

    drawers
      .on("mouseenter", function (e, d) {
        if (!state.isDragging && e.buttons === 0) onHerbEnter(this, d, e);
      })
      .on("mouseleave", () => onHerbLeave());

    renderFrame();
  }

  function initVisualization(graphData) {
    const ctnEl = shadowRoot.querySelector("#baiziguiCtn");
    if (!ctnEl) return;

    data = graphData;
    state.minVal = d3.min(data.herbs, (d) => d.count) || 1;
    state.maxVal = d3.max(data.herbs, (d) => d.count) || 1;
    state.top50Herbs = getTopUsedHerbs(data.herbs, 50);
    state.top20Herbs = getTopUsedHerbs(data.herbs, 20);
    state.top1Herb = getTopUsedHerbs(data.herbs, 1);
    state.sweetBitterHerbs = new Set(
      data.herbs.filter((h) => hasSweetAndBitter(h.flavors)).map((h) => h.englat)
    );
    state.teaNameById = new Map(
      data.teas.filter((t) => t.id).map((t) => [String(t.id).trim(), t.name])
    );
    state.teaByName = new Map(data.teas.map((t) => [t.name, t]));

    initDOM(ctnEl);
    initCharts();
    renderLegend();
    rebuildAll();
    buildMasterTimeline();

    let lastVw = window.innerWidth;
    let lastVh = window.innerHeight;
    onResize = () => {
      if (Math.abs(window.innerWidth - lastVw) < 2 && Math.abs(window.innerHeight - lastVh) < 2) {
        return;
      }
      lastVw = window.innerWidth;
      lastVh = window.innerHeight;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        rebuildAll();
        buildMasterTimeline();
      }, 120);
    };
    window.addEventListener("resize", onResize, { passive: true });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    observer?.disconnect();
    clearTimeout(resizeTimer);
    masterTl?.scrollTrigger?.kill();
    masterTl?.kill();
    Object.values(charts).forEach((c) => c.destroy?.());
    if (onResize) window.removeEventListener("resize", onResize);
  }

  async function mount() {
    shadowRoot.innerHTML = `<style>${herbconnCSS}</style>${herbconnHTML}`;
    if (hostEl.parentNode && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => !hostEl.isConnected && destroy());
      observer.observe(hostEl.parentNode, { childList: true });
    }
    const csvUrl = import.meta.env.DEV
      ? URLS.csv.replace("https://multimedia.scmp.com", "/api/multimedia")
      : URLS.csv;
    const graphData = await loadGraphDataset(csvUrl);
    if (!destroyed && graphData?.herbs.length) initVisualization(graphData);
  }

  mount();

  return {
    get progress() {
      return tlState.morphP;
    },
    get data() {
      return data;
    },
    rebuild: rebuildAll,
    setProgress(p) {
      if (masterTl) masterTl.progress(clamp(p / MAX_MORPH_P, 0, 1));
    },
    destroy,
  };
}

if (!customElements.get("herbconn-vis")) {
  customElements.define(
    "herbconn-vis",
    class extends HTMLElement {
      connectedCallback() {
        this._vis = createHerbConnVis(this);
      }
      disconnectedCallback() {
        this._vis?.destroy();
      }
    }
  );
}