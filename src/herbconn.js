import * as d3 from "d3";
import gsap from "gsap";
import herbconnHTML from "./herbconn.html?raw";
import herbconnCSS from "./herbconn.css?raw";

import { URLS, NATURE_CONFIG, NATURE_ORDER, natureColorScale } from "./constants.js";
import { clamp, lerp, smoothstep, bindImageFallback, clientToSvgPoint } from "./utils.js";
import { loadGraphDataset } from "./data_fetch.js";

import { CabinetChart } from "./charts/CabinetChart.js";
import { FlavorChart } from "./charts/FlavorChart.js";
import { CircleNetworkChart } from "./charts/CircleNetworkChart.js";
import { SankeyChart } from "./charts/SankeyChart.js";
import { NetworkChart } from "./charts/NetworkChart.js";      // Frame 5 (p=4): Beeswarm-Donut Nature Score
import { RidgelineChart } from "./charts/RidgelineChart.js";  // Frame 6 (p=5): Ridgeline Flavor Score

class HerbConnVis extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this.els = {};
    this.charts = {};
    this.data = null;
    this.progress = { value: 0 };

    this.state = {
      width: 0,
      height: 0,
      flavorShiftX: 0,
      minVal: 1,
      maxVal: 1,
      top50Herbs: new Set(),
      isDragging: false,
    };

    this._resizeTimer = null;
    this._onScroll = null;
    this._onResize = null;
    this._rafId = null;
  }

  async connectedCallback() {
    this.shadowRoot.innerHTML = `<style>${herbconnCSS}</style>${herbconnHTML}`;

    const csvUrl = import.meta.env.DEV
      ? URLS.csv.replace("https://multimedia.scmp.com", "/api/multimedia")
      : URLS.csv;

    const graphData = await loadGraphDataset(csvUrl);
    if (graphData?.herbs.length) this.initVisualization(graphData);
  }

  disconnectedCallback() {
    clearTimeout(this._resizeTimer);
    this.charts.flavor?.destroy();
    this.charts.network?.destroy();
    this.charts.sankey?.destroy();
    this.charts.beeswarm?.destroy();
    this.charts.ridgeline?.destroy();

    if (this._onScroll) window.removeEventListener("scroll", this._onScroll);
    if (this._onResize) window.removeEventListener("resize", this._onResize);
    if (this._rafId) cancelAnimationFrame(this._rafId);
    gsap.killTweensOf(this.progress);
  }

  // --------------------------------------------------------------------------
  // Setup & Chart Instantiation
  // --------------------------------------------------------------------------

  initVisualization(graphData) {
    const ctnEl = this.shadowRoot.querySelector("#baiziguiCtn");
    if (!ctnEl) return;

    this.data = graphData;
    this.state.minVal = d3.min(graphData.herbs, (d) => d.count) || 1;
    this.state.maxVal = d3.max(graphData.herbs, (d) => d.count) || 1;
    this.state.top50Herbs = new Set(
      [...graphData.herbs]
        .sort((a, b) => {
          if (b.count !== a.count) return b.count - a.count;
          const na = NATURE_ORDER.get(a.nature) ?? 99;
          const nb = NATURE_ORDER.get(b.nature) ?? 99;
          return na - nb || d3.ascending(a.englat, b.englat);
        })
        .slice(0, 50)
        .map((d) => d.englat)
    );

    this.initDOM(ctnEl);
    this.initCharts();
    this.renderLegend();
    this.rebuildAll();
    this.bindScrollAndResize();
  }

  initDOM(ctnEl) {
    const ctn = d3.select(ctnEl);
    ctn.selectAll("*").remove();

    const svg = ctn.append("svg").attr("class", "baizigui-svg");

    this.els = {
      ctnEl,
      trackEl: this.shadowRoot.querySelector("#scrollyTrack"),
      legendEl: this.shadowRoot.querySelector("#baiziguiLegend"),
      svg,
      defs: svg.append("defs"),
      axesLayer: svg.append("g").attr("class", "flavor-axes-layer"),
      sankeyLayer: svg.append("g").attr("class", "sankey-flow-layer"),
      linksLayer: svg.append("g").attr("class", "network-links-layer"),
      rulerLayer: svg.append("g").attr("class", "flavor-ruler-layer"),
      drawerLayer: svg.append("g").attr("class", "cabinet-drawer-layer"),
      teasLayer: svg.append("g").attr("class", "network-teas-layer"),
      beeswarmLayer: svg.append("g").attr("class", "beeswarm-donut-layer"),
      ridgelineLayer: svg.append("g").attr("class", "ridgeline-flavor-layer"),
      tooltip: ctn.append("div").attr("class", "herb-tooltip"),
    };

    ctn.on("mouseleave", () => {
      if (!this.state.isDragging) this.hideHoverGuides();
    });
  }

  initCharts() {
    const onSimTick = () => this.renderMorphFrame(this.progress.value);

    this.charts.cabinet = new CabinetChart();

    this.charts.flavor = new FlavorChart({
      axesLayer: this.els.axesLayer,
      rulerLayer: this.els.rulerLayer,
      onTick: onSimTick,
    });

    this.charts.network = new CircleNetworkChart({
      defs: this.els.defs,
      linksLayer: this.els.linksLayer,
      teasLayer: this.els.teasLayer,
      drawerLayer: this.els.drawerLayer,
      onTick: onSimTick,
      onTeaHover: (nodeEl, d, event) => {
        if (!this.state.isDragging && event.buttons === 0) this.onTeaEnter(nodeEl, d);
      },
      onTeaLeave: () => {
        if (!this.state.isDragging) this.hideHoverGuides();
      },
      bindDrag: (sel, opts) => this.bindPointerDrag(sel, opts),
    });

    this.charts.sankey = new SankeyChart({
      defs: this.els.defs,
      sankeyLayer: this.els.sankeyLayer,
      drawerLayer: this.els.drawerLayer,
      teasLayer: this.els.teasLayer,
      onTick: onSimTick,
      bindDrag: (sel, opts) => this.bindPointerDrag(sel, opts),
    });

    this.charts.beeswarm = new NetworkChart({
      defs: this.els.defs,
      beeswarmLayer: this.els.beeswarmLayer,
      onTick: onSimTick,
      onTeaHover: (nodeEl, d, event) => {
        if (!this.state.isDragging && event.buttons === 0) this.onTeaEnter(nodeEl, d);
      },
      onTeaLeave: () => {
        if (!this.state.isDragging) this.hideHoverGuides();
      },
      bindDrag: (sel, opts) => this.bindPointerDrag(sel, opts),
    });

    this.charts.ridgeline = new RidgelineChart({
      defs: this.els.defs,
      ridgelineLayer: this.els.ridgelineLayer,
      onTeaHover: (nodeEl, d, event) => {
        if (!this.state.isDragging && event.buttons === 0) this.onTeaEnter(nodeEl, d);
      },
      onTeaLeave: () => {
        if (!this.state.isDragging) this.hideHoverGuides();
      },
    });
  }

  renderLegend() {
    if (!this.els.legendEl) return;

    const presentNatures = new Set(this.data.herbs.map((d) => d.nature));
    const items = [
      ...NATURE_CONFIG.filter((d) => presentNatures.has(d.key)),
      ...[...presentNatures]
        .filter((n) => !NATURE_ORDER.has(n))
        .map((n) => ({ key: n, label: n, color: natureColorScale(n) })),
    ];

    const sel = d3
      .select(this.els.legendEl)
      .selectAll(".legend-item")
      .data(items, (d) => d.key)
      .join("div")
      .attr("class", "legend-item");

    sel.selectAll("*").remove();
    sel.append("span").attr("class", "legend-swatch").style("background", (d) => d.color);
    sel.append("span").text((d) => d.label);
  }

  // --------------------------------------------------------------------------
  // Build All 6 Charts & Shared Herb Drawers
  // --------------------------------------------------------------------------

  rebuildAll() {
    const { drawerLayer } = this.els;
    const { herbs, teas, links } = this.data;
    const { minVal, maxVal } = this.state;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;

    const baseWidth = Math.max(280, Math.min(vw * 0.7, 1920));
    const wideWidth = Math.max(baseWidth, Math.min(vw * 0.9, 1920));
    const cabHeight = Math.max(320, vh * 0.7);
    const maxNetHeight = Math.min(vh * 0.9, wideWidth * 0.6);
    const maxRidgeHeight = vh * 0.88;

    const leaves = this.charts.cabinet.build(herbs, baseWidth, cabHeight, minVal, maxVal);
    this.charts.flavor.build(leaves, baseWidth, this.charts.cabinet.height);
    this.charts.network.build(leaves, teas, links, wideWidth, maxNetHeight);
    this.charts.sankey.build(leaves, teas, links, wideWidth, maxNetHeight);
    this.charts.beeswarm.build(leaves, teas, wideWidth, maxNetHeight);
    this.charts.ridgeline.build(leaves, teas, wideWidth, maxRidgeHeight);

    const drawers = drawerLayer
      .selectAll("g.herb-drawer")
      .data(leaves, (d) => d.data.englat)
      .join((enter) => {
        const g = enter.append("g").attr("class", "herb-drawer");
        g.append("rect").attr("class", "drawer-face");
        g.append("circle").attr("class", "brass-plate");
        g.append("circle").attr("class", "brass-ring");
        g.append("text").attr("class", "drawer-label");
        return g;
      });

    drawers.select(".drawer-face").attr("fill", (d) => natureColorScale(d.data.nature));

    const self = this;
    drawers
      .on("mouseenter", function (event, d) {
        if (!self.state.isDragging && event.buttons === 0) self.onHerbEnter(this, d, event);
      })
      .on("mouseleave", () => {
        if (!self.state.isDragging) self.hideHoverGuides();
      });

    this.bindPointerDrag(drawers, {
      isTea: false,
      getNode: (d) =>
        this.isSankeyStage()
          ? this.charts.sankey.getDragNode(d.data.englat)
          : this.isNetworkStage()
            ? this.charts.network.getDragNode(d.data.englat)
            : this.charts.flavor.getDragNode(d.data.englat),
      getPad: (node) => node.side * 0.5 + 8,
    });

    this.progress.value = this.computeScrollProgress();
    this.applyProgress(this.progress.value);
  }

  // --------------------------------------------------------------------------
  // Stage Helpers & Drag Delegation
  // 0: Cabinet | 1: Flavor | 2: Network | 3: Flavor-Net | 4: Beeswarm | 5: Ridgeline
  // --------------------------------------------------------------------------

  isFlavorStage() {
    return this.progress.value >= 0.5 && this.progress.value < 1.35;
  }

  isNetworkStage() {
    return this.progress.value >= 1.35 && this.progress.value < 2.45;
  }

  isSankeyStage() {
    return this.progress.value >= 2.45 && this.progress.value < 3.45;
  }

  isBeeswarmStage() {
    return this.progress.value >= 3.45 && this.progress.value < 4.45;
  }

  isRidgelineStage() {
    return this.progress.value >= 4.45;
  }

  _getActiveChartForDrag(isTea) {
    if (this.isRidgelineStage()) return this.charts.ridgeline;
    if (this.isBeeswarmStage()) return this.charts.beeswarm;
    if (this.isSankeyStage()) return this.charts.sankey;
    if (isTea || this.isNetworkStage()) return this.charts.network;
    return this.charts.flavor;
  }

  bindPointerDrag(selection, { isTea, getNode, getPad }) {
    const self = this;
    const svgNode = this.els.svg.node();

    selection
      .on("pointerdown.drag", function (e, d) {
        if (self.isRidgelineStage() || (!isTea && self.isBeeswarmStage())) return;
        const activeChart = self._getActiveChartForDrag(isTea);
        const canDrag = activeChart.isDraggable !== false && self.progress.value >= 0.5;
        if (e.button !== 0 || !canDrag) return;

        const node =
          isTea && activeChart === self.charts.sankey
            ? self.charts.sankey.teaNodeByKey.get(d.key)
            : getNode(d);
        if (!node) return;

        e.preventDefault();
        e.stopPropagation();
        if (this.nextSibling) this.parentNode.appendChild(this);
        this.setPointerCapture(e.pointerId);

        const inFlavor = activeChart === self.charts.flavor;
        const shiftX = inFlavor ? self.state.flavorShiftX : 0;
        const pt = clientToSvgPoint(svgNode, e.clientX, e.clientY);

        this.__drag = {
          pointerId: e.pointerId,
          node,
          activeChart,
          inFlavor,
          offsetX: node.x + shiftX - pt.x,
          offsetY: node.y - pt.y,
        };

        self.state.isDragging = true;
        self.els.svg.classed("is-dragging", true);
        self.hideHoverGuides();

        node.fx = node.x;
        node.fy = node.y;
        activeChart.reheat();
      })
      .on("pointermove.drag", function (e, d) {
        const st = this.__drag;
        if (!st || e.pointerId !== st.pointerId) return;
        e.preventDefault();

        const pt = clientToSvgPoint(svgNode, e.clientX, e.clientY);
        const shiftX = st.inFlavor ? self.state.flavorShiftX : 0;
        const pad = getPad(st.node);
        const boundW = st.activeChart.width || self.state.width;
        const boundH = st.activeChart.height || self.state.height;

        st.node.fx = clamp(pt.x + st.offsetX - shiftX, pad, boundW - pad);
        st.node.fy = clamp(pt.y + st.offsetY, pad, boundH - pad);
        st.node.x = st.node.fx;
        st.node.y = st.node.fy;

        if (!isTea && st.activeChart === self.charts.network && self.progress.value < 1.98) {
          const fn = self.charts.flavor.getDragNode(d.data.englat);
          if (fn) {
            fn.x = st.node.fx - self.state.flavorShiftX;
            fn.y = st.node.fy;
          }
        }
        self.renderMorphFrame(self.progress.value);
      })
      .on("pointerup.drag pointercancel.drag", function (e) {
        const st = this.__drag;
        if (!st || e.pointerId !== st.pointerId) return;

        if (this.hasPointerCapture(st.pointerId)) this.releasePointerCapture(st.pointerId);
        this.__drag = null;

        self.state.isDragging = false;
        self.els.svg.classed("is-dragging", false);
        st.node.fx = null;
        st.node.fy = null;
        st.activeChart.coolDown();
      });
  }

  // --------------------------------------------------------------------------
  // 6-Stage Scrollytelling Morph (0 -> 1 -> 2 -> 3 -> 4 -> 5)
  // --------------------------------------------------------------------------

  computeScrollProgress() {
    const { trackEl } = this.els;
    if (!trackEl || window.scrollY <= 8) return 0;

    const rect = trackEl.getBoundingClientRect();
    const scrolledPastTop = -rect.top;
    if (scrolledPastTop <= 8) return 0;

    const scrollable = rect.height - window.innerHeight;
    if (scrollable <= 0) return 0;

    const u = clamp((scrolledPastTop - 8) / (scrollable - 8), 0, 1);

    if (u <= 0.05) return 0;
    if (u <= 0.16) return smoothstep(0.05, 0.16, u);
    if (u <= 0.24) return 1;
    if (u <= 0.35) return 1 + smoothstep(0.24, 0.35, u);
    if (u <= 0.43) return 2;
    if (u <= 0.54) return 2 + smoothstep(0.43, 0.54, u);
    if (u <= 0.62) return 3;
    if (u <= 0.73) return 3 + smoothstep(0.62, 0.73, u);
    if (u <= 0.81) return 4;
    if (u <= 0.93) return 4 + smoothstep(0.81, 0.93, u);
    return 5;
  }

  applyProgress(rawP) {
    const p = rawP <= 0.001 ? 0 : clamp(rawP, 0, 5);
    const { cabinet, flavor, network, sankey, beeswarm, ridgeline } = this.charts;
    const { ctnEl, legendEl, svg, axesLayer, drawerLayer } = this.els;

    if (p >= 0.2 && p <= 1.8) flavor.wake();
    else flavor.sleep();

    if (p >= 1.1 && p <= 2.55) network.wake();
    else network.sleep();

    if (p >= 2.1 && p <= 3.55) sankey.wake();
    else sankey.sleep();

    if (p >= 3.1 && p <= 4.55) beeswarm.wake();
    else beeswarm.sleep();

    let width, height;
    if (p <= 1) {
      width = cabinet.width;
      height = lerp(cabinet.height, flavor.height, p);
    } else if (p <= 2) {
      const t12 = p - 1;
      width = lerp(cabinet.width, network.width, t12);
      height = lerp(flavor.height, network.height, t12);
    } else if (p <= 3) {
      const t23 = p - 2;
      width = lerp(network.width, sankey.width, t23);
      height = lerp(network.height, sankey.height, t23);
    } else if (p <= 4) {
      const t34 = p - 3;
      width = lerp(sankey.width, beeswarm.width, t34);
      height = lerp(sankey.height, beeswarm.height, t34);
    } else {
      const t45 = p - 4;
      width = lerp(beeswarm.width, ridgeline.width, t45);
      height = lerp(beeswarm.height, ridgeline.height, t45);
    }

    const flavorShiftX = p <= 1 ? 0 : (width - cabinet.width) * 0.5;

    this.state.width = width;
    this.state.height = height;
    this.state.flavorShiftX = flavorShiftX;

    ctnEl.style.width = `${width}px`;
    ctnEl.style.height = `${height}px`;
    if (legendEl) legendEl.style.width = `${width}px`;

    axesLayer.attr("transform", `translate(${flavorShiftX}, 0)`);

    svg
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height)
      .classed("is-draggable-stage", p >= 1.25 && p < 4.45);

    // Layer crossfades across all 6 frames
    const axesOpacity = p <= 1 ? p : Math.max(0, 1 - (p - 1) * 1.6);

    const drawersOpacity = p <= 3 ? 1 : Math.max(0, 1 - (p - 3) * 1.8);
    drawerLayer
      .style("opacity", drawersOpacity)
      .style("pointer-events", p < 3.35 ? "auto" : "none");

    let plainTeasOpacity = 0;
    if (p > 1 && p <= 3) plainTeasOpacity = Math.min(1, (p - 1) * 1.25);
    else if (p > 3) plainTeasOpacity = Math.max(0, 1 - (p - 3) * 1.5);

    const netLinksOpacity = p <= 2 ? plainTeasOpacity : Math.max(0, 1 - (p - 2) * 1.6);

    let sankeyOpacity = 0;
    if (p > 2 && p <= 3) sankeyOpacity = Math.min(1, (p - 2) * 1.35);
    else if (p > 3) sankeyOpacity = Math.max(0, 1 - (p - 3) * 1.8);

    let beeswarmOpacity = 0;
    if (p > 3 && p <= 4) beeswarmOpacity = Math.min(1, (p - 3) * 1.35);
    else if (p > 4) beeswarmOpacity = Math.max(0, 1 - (p - 4) * 1.6);

const t45 = clamp(p - 4, 0, 1);
    const ridgelineOpacity = p <= 4 ? 0 : Math.min(1, t45 * 2.2);

    flavor.setOpacity(axesOpacity);
    network.setVisibility(netLinksOpacity, plainTeasOpacity, p >= 1.25 && p < 3.45);
    sankey.setOpacity(sankeyOpacity);
    beeswarm.setVisibility(beeswarmOpacity, p >= 3.45 && p < 4.45);
    ridgeline.setVisibility(ridgelineOpacity, p >= 4.45);
    ridgeline.setRiseProgress(t45);

    this.renderMorphFrame(p);
  }


  renderMorphFrame(rawP) {
    const p = rawP <= 0.001 ? 0 : clamp(rawP, 0, 5);
    const { cabinet, flavor, network, sankey, beeswarm, ridgeline } = this.charts;
    const { drawerLayer } = this.els;
    const { flavorShiftX, top50Herbs } = this.state;
    if (!drawerLayer) return;

    const handleOpacity = Math.max(0, 1 - Math.min(1, p) * 0.9);
    const labelOpacity = p <= 1 ? 1 : Math.max(0, 1 - (p - 1) * 3);

    const curHerbCenters = new Map();
    const curTeaCenters = new Map();

    // 1. Morph Herb Squares (Stages 0 -> 4)
    if (p < 3.65) {
      drawerLayer.selectAll("g.herb-drawer").each(function (d) {
        const key = d.data.englat;
        const b0 = cabinet.getHerbBox(key);
        const rawB1 = flavor.getHerbBox(key) || b0;
        const b1 = { x0: rawB1.x0 + flavorShiftX, y0: rawB1.y0, side: b0.side };
        const b2 = network.getHerbBox(key) || b1;
        const b3 = sankey.getHerbBox(key) || b2;
        const b4 = beeswarm.getHerbBox(key) || b3;

        let from, to, t, side;
        if (p <= 1) {
          from = b0;
          to = b1;
          t = p;
          side = lerp(b0.side, b1.side, t);
        } else if (p <= 2) {
          from = b1;
          to = b2;
          t = p - 1;
          side = lerp(b1.side, b2.side, t);
        } else if (p <= 3) {
          from = b2;
          to = b3;
          t = p - 2;
          side = lerp(b2.side, b3.side, t);
        } else {
          from = b3;
          to = b4;
          t = p - 3;
          side = lerp(b3.side, b4.side, t);
        }

        const x0 = lerp(from.x0, to.x0, t);
        const y0 = lerp(from.y0, to.y0, t);

        curHerbCenters.set(key, { cx: x0 + side * 0.5, cy: y0 + side * 0.5, x0, y0, side });

        const g = d3
          .select(this)
          .attr("transform", `translate(${x0}, ${y0})`)
          .attr("data-cur-x0", x0)
          .attr("data-cur-y0", y0)
          .attr("data-cur-side", side);

        g.select(".drawer-face").attr("width", side).attr("height", side);

        const pullY = side * 0.72;
        const ringR = clamp(side * 0.085, 1.4, 5.0);

        g.select(".brass-plate")
          .attr("cx", side / 2)
          .attr("cy", pullY)
          .attr("r", clamp(side * 0.055, 1.0, 3.4))
          .style("opacity", handleOpacity);

        g.select(".brass-ring")
          .attr("cx", side / 2)
          .attr("cy", pullY + ringR * 0.55)
          .attr("r", ringR)
          .style("opacity", handleOpacity);

        const label = g.select(".drawer-label");
        if (top50Herbs.has(key) && side >= 12 && labelOpacity > 0.02) {
          const pad = clamp(side * 0.07, 1.5, 5);
          label
            .style("display", "block")
            .style("opacity", labelOpacity)
            .attr("x", pad)
            .attr("y", pad)
            .style("font-size", `${clamp(side * 0.16, 7.5, 12)}px`)
            .text(key);
        } else {
          label.style("display", "none");
        }
      });
    }

    // 2. Interpolate Tea Positions across Stage 2 -> Stage 3 -> Stage 4 -> Stage 5 (Ridgeline Y-axis)
    if (p > 1) {
      network.teaNodes.forEach((tn) => {
        const sPos = sankey.getTeaPos(tn.key) || tn;
        const bPos = beeswarm.getTeaPos(tn.key) || sPos;
        const rPos = ridgeline.getTeaPos(tn.key) || bPos;

        let x, y, r;
        if (p <= 2) {
          x = tn.x;
          y = tn.y;
          r = tn.r;
        } else if (p <= 3) {
          const t23 = p - 2;
          x = lerp(tn.x, sPos.x, t23);
          y = lerp(tn.y, sPos.y, t23);
          r = lerp(tn.r, sPos.r, t23);
        } else if (p <= 4) {
          const t34 = p - 3;
          x = lerp(sPos.x, bPos.x, t34);
          y = lerp(sPos.y, bPos.y, t34);
          r = lerp(sPos.r, bPos.r, t34);
        } else {
          const t45 = p - 4;
          x = lerp(bPos.x, rPos.x, t45);
          y = lerp(bPos.y, rPos.y, t45);
          r = lerp(bPos.r, rPos.r, t45);
        }
        curTeaCenters.set(tn.key, { x, y, r });
      });

      if (p < 3.7) network.syncPositions(curTeaCenters, curHerbCenters);
      if (p > 2 && p < 3.65) sankey.syncPositions(curTeaCenters, curHerbCenters);
      if (p > 2.95 && p < 4.7) beeswarm.syncPositions(curTeaCenters);
      if (p > 3.95) ridgeline.syncPositions(curTeaCenters);
    }
  }

  // --------------------------------------------------------------------------
  // Hover & Tooltip Delegation
  // --------------------------------------------------------------------------

  hideHoverGuides() {
    this.els.tooltip.style("opacity", 0);
    this.charts.flavor?.clearRulers();
    this.charts.network?.clearHighlight();
    this.charts.sankey?.clearHighlight();
    this.charts.beeswarm?.clearHighlight();
    this.charts.ridgeline?.clearHighlight();
  }

  onHerbEnter(nodeEl, d, event) {
    if (this.isBeeswarmStage() || this.isRidgelineStage()) return;
    if (nodeEl.nextSibling) nodeEl.parentNode.appendChild(nodeEl);

    const g = d3.select(nodeEl);
    const x0 = Number(g.attr("data-cur-x0") ?? 0);
    const y0 = Number(g.attr("data-cur-y0") ?? 0);
    const side = Number(g.attr("data-cur-side") ?? 16);

    if (this.isFlavorStage()) {
      if (event) {
        const pt = clientToSvgPoint(this.els.svg.node(), event.clientX, event.clientY);
        const dx = x0 + side * 0.5 - pt.x;
        const dy = y0 + side * 0.5 - pt.y;
        const len = Math.hypot(dx, dy) || 1;
        this.charts.flavor.nudge(d.data.englat, (dx / len) * 0.4, (dy / len) * 0.4);
      }
    } else if (this.isNetworkStage()) {
      this.charts.network.highlightByHerb(d.data);
    } else if (this.isSankeyStage()) {
      this.charts.sankey.highlightByHerb(d.data);
    }

    const imgSrc = d.data.herbImg || URLS.defaultHerb;
    const flavorText = d.data.flavors.length ? d.data.flavors.join(" · ") : "None";

    this.els.tooltip
      .html(`
        <div class="tt-img-wrap"><img class="tt-img" src="${imgSrc}" alt="${d.data.englat}" /></div>
        <div class="tt-title">${d.data.englat}</div>
        <div class="tt-row">Nature: ${d.data.nature}</div>
        <div class="tt-row">Flavor: ${flavorText}</div>
      `)
      .style("opacity", 1);

    bindImageFallback(this.els.tooltip.select("img.tt-img").node(), URLS.defaultHerb, "src");
    this.positionTooltip(d.data.englat, x0, y0, side, side);
  }

  onTeaEnter(nodeEl, d) {
    if (nodeEl.nextSibling && !this.isRidgelineStage()) {
      nodeEl.parentNode.appendChild(nodeEl);
    }

    const p = this.progress.value;
    let curX = d.x ?? 0;
    let curY = d.y ?? 0;
    let curR = d.r ?? 13;

    if (this.isRidgelineStage()) {
      this.charts.ridgeline.highlightByTea(d);
      const rPos = this.charts.ridgeline.getTeaPos(d.key);
      if (rPos) {
        curX = rPos.x;
        curY = rPos.y;
        curR = rPos.r;
      }
    } else if (this.isBeeswarmStage()) {
      this.charts.beeswarm.highlightByTea(d);
      const bPos = this.charts.beeswarm.getTeaPos(d.key);
      if (bPos) {
        curX = bPos.x;
        curY = bPos.y;
        curR = bPos.r;
      }
    } else if (this.isSankeyStage()) {
      this.charts.sankey.highlightByTea(d);
      const sPos = this.charts.sankey.getTeaPos(d.key);
      if (sPos) {
        curX = lerp(d.x, sPos.x, clamp(p - 2, 0, 1));
        curY = lerp(d.y, sPos.y, clamp(p - 2, 0, 1));
      }
    } else {
      this.charts.network.highlightByTea(d);
    }

    const rawScore = d.natureScore ?? this.charts.beeswarm?.getTeaScore(d.key);
    const scoreStr = Number.isFinite(rawScore)
      ? `${rawScore > 0 ? "+" : ""}${rawScore.toFixed(2)}`
      : "0.00";

    const flavorScores = d.scores ?? this.charts.ridgeline?.getTeaFlavorScores(d.key);
    const flavorSummary = flavorScores
      ? flavorScores
          .filter((s) => s.share > 0.005)
          .sort((a, b) => b.share - a.share)
          .map((s) => `${s.flavor} ${(s.share * 100).toFixed(0)}%`)
          .join(" · ")
      : "";

    const formulaRows = d.teaData.formula
      .slice(0, 10)
      .map((f) => {
        const pct = f.isDefault ? `${f.rawLabel} (default)` : `${(f.proportion * 100).toFixed(1)}%`;
        return `<div>• ${f.englat} <em>(${f.nature})</em>: <strong>${pct}</strong></div>`;
      })
      .join("");
    const moreNote =
      d.teaData.formula.length > 10 ? `<div>… +${d.teaData.formula.length - 10} more</div>` : "";

    const teaImgSrc = d.teaData.teaImg || URLS.defaultTea;

    this.els.tooltip
      .html(`
        <div class="tt-img-wrap"><img class="tt-img" src="${teaImgSrc}" alt="${d.teaData.name}" /></div>
        <div class="tt-title">${d.teaData.name}</div>
        <div class="tt-row">Nature score: <strong>${scoreStr}</strong></div>
        ${flavorSummary ? `<div class="tt-row">Flavor mix: <strong>${flavorSummary}</strong></div>` : ""}
        <div class="tt-row">Herb types: <strong>${d.teaData.herbCount}</strong></div>
        <div class="tt-formula-list">${formulaRows}${moreNote}</div>
      `)
      .style("opacity", 1);

    bindImageFallback(this.els.tooltip.select("img.tt-img").node(), URLS.defaultTea, "src");
    this.positionTooltip(null, curX - curR, curY - curR, curR * 2, curR * 2);
  }

  positionTooltip(_englat, x0, y0, boxW, _boxH) {
    const ttNode = this.els.tooltip.node();
    const ttW = ttNode?.offsetWidth || 210;
    const ttH = ttNode?.offsetHeight || 140;
    const offset = 8;

    let left = x0 + boxW + offset;
    let top = y0;

    if (left + ttW > this.state.width) {
      left = Math.max(4, x0 - ttW - offset);
    }

    left = clamp(left, 4, Math.max(4, this.state.width - ttW - 4));
    top = clamp(top, 4, Math.max(4, this.state.height - ttH - 4));

    this.els.tooltip.style("left", `${left}px`).style("top", `${top}px`);
  }

  // --------------------------------------------------------------------------
  // Scroll & Resize Listeners
  // --------------------------------------------------------------------------

  bindScrollAndResize() {
    this._onScroll = () => {
      if (!this.state.isDragging) this.hideHoverGuides();
      if (this._rafId) return;

      this._rafId = requestAnimationFrame(() => {
        this._rafId = null;
        const targetP = this.computeScrollProgress();

        gsap.killTweensOf(this.progress);
        gsap.to(this.progress, {
          value: targetP,
          duration: targetP === 0 ? 0.22 : 0.25,
          ease: "power2.out",
          onUpdate: () => this.applyProgress(this.progress.value),
          onComplete: () => {
            if (targetP === 0) {
              this.progress.value = 0;
              this.applyProgress(0);
            }
          },
        });
      });
    };

    let lastVw = document.documentElement.clientWidth || window.innerWidth;
    let lastVh = window.innerHeight;

    this._onResize = () => {
      this._onScroll();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      if (Math.abs(vw - lastVw) < 2 && Math.abs(vh - lastVh) < 2) return;
      lastVw = vw;
      lastVh = vh;
      clearTimeout(this._resizeTimer);
      this._resizeTimer = setTimeout(() => this.rebuildAll(), 120);
    };

    window.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("resize", this._onResize, { passive: true });
  }
}

customElements.define("herbconn-vis", HerbConnVis);