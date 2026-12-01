import * as d3 from "d3";
import gsap from "gsap";
import herbconnHTML from "./herbconn.html?raw";
import herbconnCSS from "./herbconn.css?raw";

import { URLS, NATURE_CONFIG, NATURE_ORDER, natureColorScale } from "./constants.js";
import { clamp, lerp, smoothstep, bindImageFallback, clientToSvgPoint } from "./utils.js";
import { loadGraphDataset } from "./data_fetch.js";

import { CabinetChart } from "./charts/CabinetChart.js";
import { FlavorChart } from "./charts/FlavorChart.js";
import { NetworkChart } from "./charts/NetworkChart.js";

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
      minVal: 1,
      maxVal: 1,
      top50Herbs: new Set(),
      hoveredHerb: null,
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
      linksLayer: svg.append("g").attr("class", "network-links-layer"),
      rulerLayer: svg.append("g").attr("class", "flavor-ruler-layer"),
      drawerLayer: svg.append("g").attr("class", "cabinet-drawer-layer"),
      teasLayer: svg.append("g").attr("class", "network-teas-layer"),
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

    this.charts.network = new NetworkChart({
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
  // Build All 3 Charts & Shared Herb Drawers
  // --------------------------------------------------------------------------

  rebuildAll() {
const { drawerLayer } = this.els;
    const { herbs, teas, links } = this.data;
    const { minVal, maxVal } = this.state;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;

    const baseWidth = Math.max(280, Math.min(vw * 0.7, 1920));
    const netWidth = Math.max(baseWidth, Math.min(vw * 0.9, 1920));
    const cabHeight = Math.max(320, vh * 0.7);
    const netHeight = Math.max(360, vh * 0.9); // Network allowed up to 90vh

    const leaves = this.charts.cabinet.build(herbs, baseWidth, cabHeight, minVal, maxVal);
    this.charts.flavor.build(leaves, baseWidth, this.charts.cabinet.height, minVal, maxVal);
    this.charts.network.build(leaves, teas, links, netWidth, netHeight, minVal, maxVal);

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
        this.isNetworkStage()
          ? this.charts.network.getDragNode(d.data.englat)
          : this.charts.flavor.getDragNode(d.data.englat),
      getPad: (node) => node.side * 0.5 + 8,
    });

    this.progress.value = this.computeScrollProgress();
    this.applyProgress(this.progress.value);
  }

  // --------------------------------------------------------------------------
  // Unified Shadow-DOM Pointer Drag Delegation
  // --------------------------------------------------------------------------

  isFlavorStage() {
    return this.progress.value >= 0.65 && this.progress.value < 1.3;
  }

  isNetworkStage() {
    return this.progress.value >= 1.3;
  }

  bindPointerDrag(selection, { isTea, getNode, getPad }) {
    const self = this;
    const svgNode = this.els.svg.node();

    selection
      .on("pointerdown.drag", function (e, d) {
        const canDrag = isTea ? self.progress.value >= 1.25 : self.progress.value >= 0.5;
        if (e.button !== 0 || !canDrag) return;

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
          activeChart: isTea || self.isNetworkStage() ? self.charts.network : self.charts.flavor,
          keepRuler: !isTea && !self.isNetworkStage(),
          offsetX: node.x - pt.x,
          offsetY: node.y - pt.y,
        };

        self.state.isDragging = true;
        self.els.svg.classed("is-dragging", true);

        if (this.__drag.keepRuler) {
          self.els.tooltip.style("opacity", 0);
          self.state.hoveredHerb = d;
          self.charts.flavor.renderRulers(
            d.data.englat,
            node.x - node.side * 0.5,
            node.y - node.side * 0.5,
            node.side
          );
        } else {
          self.hideHoverGuides();
        }

        node.fx = node.x;
        node.fy = node.y;
        this.__drag.activeChart.reheat();
      })
      .on("pointermove.drag", function (e, d) {
        const st = this.__drag;
        if (!st || e.pointerId !== st.pointerId) return;
        e.preventDefault();

        const pt = clientToSvgPoint(svgNode, e.clientX, e.clientY);
        const pad = getPad(st.node);
        const boundW = st.activeChart.width || self.state.width;
        const boundH = st.activeChart.height || self.state.height;

        st.node.fx = clamp(pt.x + st.offsetX, pad, boundW - pad);
        st.node.fy = clamp(pt.y + st.offsetY, pad, boundH - pad);
        st.node.x = st.node.fx;
        st.node.y = st.node.fy;

        if (!isTea && st.activeChart === self.charts.network && self.progress.value < 1.98) {
          const shiftX = (self.state.width - self.charts.cabinet.width) * 0.5;
          const fn = self.charts.flavor.getDragNode(d.data.englat);
          if (fn) {
            fn.x = st.node.fx - shiftX;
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

        if (st.keepRuler) {
          const hit = self.shadowRoot.elementFromPoint(e.clientX, e.clientY);
          if (!hit || !this.contains(hit)) self.hideHoverGuides();
        }
      });
  }

  // --------------------------------------------------------------------------
  // Scrollytelling Morph & Stage Blending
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
    if (u <= 0.1) return 0;
    if (u <= 0.36) return smoothstep(0.1, 0.36, u);
    if (u <= 0.58) return 1;
    if (u <= 0.82) return 1 + smoothstep(0.58, 0.82, u);
    return 2;
  }

  applyProgress(rawP) {
    const p = rawP <= 0.001 ? 0 : clamp(rawP, 0, 2);
    const { cabinet, flavor, network } = this.charts;
    const { ctnEl, legendEl, svg, axesLayer } = this.els;

    if (p >= 0.2 && p <= 1.8) flavor.wake();
    else flavor.sleep();

    if (p >= 1.1) network.wake();
    else network.sleep();

    const width = p <= 1 ? cabinet.width : lerp(cabinet.width, network.width, p - 1);
    const height = p <= 1 ? lerp(cabinet.height, flavor.height, p) : lerp(flavor.height, network.height, p - 1);
    const flavorShiftX = p <= 1 ? 0 : (width - cabinet.width) * 0.5;

    this.state.width = width;
    this.state.height = height;

    ctnEl.style.width = `${width}px`;
    ctnEl.style.height = `${height}px`;
    if (legendEl) legendEl.style.width = `${width}px`;

    axesLayer.attr("transform", `translate(${flavorShiftX}, 0)`);

    svg
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height)
      .classed("is-draggable-stage", p >= 0.5);

    const axesOpacity = p <= 1 ? p : Math.max(0, 1 - (p - 1) * 1.6);
    const netOpacity = p <= 1 ? 0 : Math.min(1, (p - 1) * 1.25);

    flavor.setOpacity(axesOpacity);
    network.setVisibility(netOpacity, p >= 1.25);

    this.renderMorphFrame(p);
  }

  renderMorphFrame(rawP) {
    const p = rawP <= 0.001 ? 0 : clamp(rawP, 0, 2);
    const { cabinet, flavor, network } = this.charts;
    const { drawerLayer } = this.els;
    const { width, top50Herbs, hoveredHerb } = this.state;
    if (!drawerLayer) return;

    const flavorShiftX = p <= 1 ? 0 : (width - cabinet.width) * 0.5;
    const handleOpacity = Math.max(0, 1 - Math.min(1, p) * 0.9);
    const labelOpacity = p <= 1 ? 1 : Math.max(0, 1 - (p - 1) * 3);
    const curHerbCenters = new Map();

    drawerLayer.selectAll("g.herb-drawer").each(function (d) {
      const key = d.data.englat;
      const b0 = cabinet.getHerbBox(key);
      const rawB1 = flavor.getHerbBox(key) || b0;
      const b1 = { x0: rawB1.x0 + flavorShiftX, y0: rawB1.y0, side: rawB1.side };
      const b2 = network.getHerbBox(key) || b1;

      const t = p <= 1 ? p : p - 1;
      const from = p <= 1 ? b0 : b1;
      const to = p <= 1 ? b1 : b2;

      const x0 = lerp(from.x0, to.x0, t);
      const y0 = lerp(from.y0, to.y0, t);
      const side = lerp(from.side, to.side, t);

      curHerbCenters.set(key, { cx: x0 + side * 0.5, cy: y0 + side * 0.5, x0, y0, side });

      const g = d3
        .select(this)
        .attr("transform", `translate(${x0}, ${y0})`)
        .attr("data-cur-x0", x0)
        .attr("data-cur-y0", y0)
        .attr("data-cur-side", side);

      g.select(".drawer-face").attr("width", side).attr("height", side);

      const pullY = side * 0.72;
      const ringR = clamp(side * 0.085, 2.0, 6.2);

      g.select(".brass-plate")
        .attr("cx", side / 2)
        .attr("cy", pullY)
        .attr("r", clamp(side * 0.055, 1.4, 4.2))
        .style("opacity", handleOpacity);

      g.select(".brass-ring")
        .attr("cx", side / 2)
        .attr("cy", pullY + ringR * 0.55)
        .attr("r", ringR)
        .style("opacity", handleOpacity);

      const label = g.select(".drawer-label");
      if (top50Herbs.has(key) && side >= 16 && labelOpacity > 0.02) {
        const pad = clamp(side * 0.07, 2, 6);
        label
          .style("display", "block")
          .style("opacity", labelOpacity)
          .attr("x", pad)
          .attr("y", pad)
          .style("font-size", `${clamp(side * 0.14, 8, 13)}px`)
          .text(key);
      } else {
        label.style("display", "none");
      }
    });

    if (hoveredHerb && this.isFlavorStage()) {
      const cur = curHerbCenters.get(hoveredHerb.data.englat);
      if (cur) flavor.renderRulers(hoveredHerb.data.englat, cur.x0, cur.y0, cur.side);
    }

    if (p > 1) network.syncPositions(curHerbCenters);
  }

  // --------------------------------------------------------------------------
  // Hover & Tooltip Delegation
  // --------------------------------------------------------------------------

  hideHoverGuides() {
    this.state.hoveredHerb = null;
    this.els.tooltip.style("opacity", 0);
    this.charts.flavor?.clearRulers();
    this.charts.network?.clearHighlight();
  }

  onHerbEnter(nodeEl, d, event) {
    if (nodeEl.nextSibling) nodeEl.parentNode.appendChild(nodeEl);
    this.state.hoveredHerb = d;

    const g = d3.select(nodeEl);
    const x0 = Number(g.attr("data-cur-x0") ?? 0);
    const y0 = Number(g.attr("data-cur-y0") ?? 0);
    const side = Number(g.attr("data-cur-side") ?? 20);

    if (this.isFlavorStage()) {
      if (event) {
        const pt = clientToSvgPoint(this.els.svg.node(), event.clientX, event.clientY);
        const dx = x0 + side * 0.5 - pt.x;
        const dy = y0 + side * 0.5 - pt.y;
        const len = Math.hypot(dx, dy) || 1;
        this.charts.flavor.nudge(d.data.englat, (dx / len) * 0.4, (dy / len) * 0.4);
      }
      this.charts.flavor.renderRulers(d.data.englat, x0, y0, side);
    } else if (this.isNetworkStage()) {
      this.charts.network.highlightByHerb(d.data);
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
    if (nodeEl.nextSibling) nodeEl.parentNode.appendChild(nodeEl);
    this.charts.network.highlightByTea(d);

    const formulaRows = d.teaData.formula
      .slice(0, 10)
      .map((f) => {
        const pct = f.isDefault ? `${f.rawLabel} (default)` : `${(f.proportion * 100).toFixed(1)}%`;
        return `<div>• ${f.englat}: <strong>${pct}</strong></div>`;
      })
      .join("");
    const moreNote =
      d.teaData.formula.length > 10 ? `<div>… +${d.teaData.formula.length - 10} more</div>` : "";

    const teaImgSrc = d.teaData.teaImg || URLS.defaultTea;

    this.els.tooltip
      .html(`
        <div class="tt-img-wrap"><img class="tt-img" src="${teaImgSrc}" alt="${d.teaData.name}" /></div>
        <div class="tt-title">${d.teaData.name}</div>
        <div class="tt-row">Herb types: <strong>${d.teaData.herbCount}</strong></div>
        <div class="tt-formula-list">${formulaRows}${moreNote}</div>
      `)
      .style("opacity", 1);

    bindImageFallback(this.els.tooltip.select("img.tt-img").node(), URLS.defaultTea, "src");
    this.positionTooltip(null, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
  }

  positionTooltip(englat, x0, y0, boxW, boxH) {
    const ttNode = this.els.tooltip.node();
    const ttW = ttNode?.offsetWidth || 210;
    const ttH = ttNode?.offsetHeight || 140;
    const offset = 8;

    let left = x0 + boxW + offset;
    let top = y0;

    if (englat && this.isFlavorStage()) {
      ({ left, top } = this.charts.flavor.getTooltipCoords(englat, x0, y0, boxW, ttW, ttH, this.state.height));
    } else if (left + ttW > this.state.width) {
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