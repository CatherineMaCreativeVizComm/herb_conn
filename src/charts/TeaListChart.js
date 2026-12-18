import * as d3 from "d3";
import gsap from "gsap";
import { URLS } from "../constants.js";
import { clamp, safeNum, bindImageFallback, clientToSvgPoint } from "../utils.js";

const CAROUSEL_TOP_OFFSET = 56;

export function TeaListChart({ ctnEl, onTeaHover, onTeaLeave }) {
  const wrap = d3
    .select(ctnEl)
    .append("div")
    .attr("class", "tea-credits-viewport")
    .style("top", `${CAROUSEL_TOP_OFFSET}px`)
    .style("display", "none")
    .style("opacity", 0);

  const track = wrap.append("div").attr("class", "tea-credits-track");

  let width = 0;
  let height = 0;
  let carouselW = 0;
  let carouselH = 0;
  let rollTween = null;
  let isRolling = false;
  let isInteractive = false;
  let isHoverPaused = false;
  let isExternalPaused = false;

  function syncRollPlayState() {
    if (!rollTween) return;
    if (isRolling && !isHoverPaused && !isExternalPaused) {
      rollTween.play();
    } else {
      rollTween.pause();
    }
  }

  function build(teas, stageWidth, stageHeight) {
    stopRoll();

    width = safeNum(stageWidth, 1100);
    height = safeNum(stageHeight, 660);

    const maxWByHeight = height * 0.20 * 5;
    carouselW = clamp(Math.min(width * 0.88, maxWByHeight), 320, 1120);
    carouselH = carouselW * 0.2; // 5:1 aspect ratio

    wrap
      .style("width", `${carouselW}px`)
      .style("height", `${carouselH}px`);

    const sortedTeas = [...(teas || [])].sort((a, b) => d3.ascending(a.name, b.name));
    const remainder = sortedTeas.length % 3;
    const padded =
      remainder === 0
        ? sortedTeas
        : [...sortedTeas, ...sortedTeas.slice(0, 3 - remainder)];

    const loopItems = [...padded, ...padded].map((tea, idx) => ({
      uid: `${tea.id || tea.name}-${idx}`,
      key: tea.name,
      name: tea.name,
      teaData: tea,
      teaImg: tea.teaImg || URLS.defaultTea,
    }));

    const items = track
      .selectAll("div.tea-credit-item")
      .data(loopItems, (d) => d.uid)
      .join((enter) => {
        const row = enter.append("div").attr("class", "tea-credit-item");
        row.append("img").attr("class", "tea-credit-img").attr("loading", "lazy");
        row.append("span").attr("class", "tea-credit-name");
        return row;
      });

    items.each(function (d) {
      const el = d3.select(this);
      const img = el
        .select(".tea-credit-img")
        .attr("src", d.teaImg)
        .attr("alt", d.name);
      bindImageFallback(img.node(), URLS.defaultTea, "src");
      el.select(".tea-credit-name").text(d.name);
    });

    items
      .on("mouseenter", function (event, d) {
        if (!isInteractive) return;
        event.stopPropagation();
        isExternalPaused = false;
        isHoverPaused = true;
        syncRollPlayState();

        track
          .selectAll("div.tea-credit-item")
          .classed("is-dimmed", (item) => item.key !== d.key);

        onTeaHover?.(this, d, event);
      })
      .on("mouseleave", function (event) {
        if (!isInteractive) return;
        event.stopPropagation();
        isHoverPaused = false;

        track.selectAll("div.tea-credit-item").classed("is-dimmed", false);
        onTeaLeave?.();

        syncRollPlayState();
      });

    wrap.on("mouseleave", () => {
      if (!isInteractive || !isHoverPaused) return;
      isHoverPaused = false;
      track.selectAll("div.tea-credit-item").classed("is-dimmed", false);
      onTeaLeave?.();
      syncRollPlayState();
    });

    gsap.set(track.node(), { yPercent: 0 });
    // Slower, calmer film-credit scroll speed (2.6s per row instead of 1.05s)
    const secsPerRow = 2.6;
    const totalRows = Math.max(4, padded.length / 3);

    rollTween = gsap.to(track.node(), {
      yPercent: -50,
      ease: "none",
      duration: totalRows * secsPerRow,
      repeat: -1,
      paused: true,
    });
  }

  function startRoll() {
    if (!rollTween || isRolling) return;
    isRolling = true;
    syncRollPlayState();
  }

  function stopRoll() {
    isRolling = false;
    isHoverPaused = false;
    isExternalPaused = false;
    rollTween?.pause();
  }

  function getTeaAnchorInSvg(svgNode, teaName, hoveredEl = null) {
    if (!svgNode) return { x: width * 0.5, y: CAROUSEL_TOP_OFFSET + carouselH };

    const wrapRect = wrap.node()?.getBoundingClientRect();
    let targetEl = hoveredEl;

    if (!targetEl && teaName && wrapRect) {
      const wrapMidY = (wrapRect.top + wrapRect.bottom) * 0.5;
      let bestDist = Infinity;

      track.selectAll("div.tea-credit-item").each(function (d) {
        if (d.key !== teaName) return;
        const r = this.getBoundingClientRect();
        const midY = (r.top + r.bottom) * 0.5;
        const dist = Math.abs(midY - wrapMidY);
        if (dist < bestDist) {
          bestDist = dist;
          targetEl = this;
        }
      });
    }

    if (targetEl && wrapRect) {
      const r = targetEl.getBoundingClientRect();
      const clientX = r.left + Math.min(r.width * 0.35, 50);
      const clientY = clamp(r.bottom - 1, wrapRect.top + 6, wrapRect.bottom - 2);
      return clientToSvgPoint(svgNode, clientX, clientY);
    }

    return { x: width * 0.5, y: CAROUSEL_TOP_OFFSET + carouselH };
  }

  function getVisibleTeaAnchorsInSvg(svgNode, teaKeySet) {
    if (!svgNode || !teaKeySet?.size) return [];

    const wrapRect = wrap.node()?.getBoundingClientRect();
    if (!wrapRect || wrapRect.height <= 0) return [];

    const wrapMidY = (wrapRect.top + wrapRect.bottom) * 0.5;
    const bestByTea = new Map();

    track.selectAll("div.tea-credit-item").each(function (d) {
      if (!teaKeySet.has(d.key)) return;
      const r = this.getBoundingClientRect();
      const midY = (r.top + r.bottom) * 0.5;
      const isVisible = r.bottom >= wrapRect.top + 3 && r.top <= wrapRect.bottom - 3;
      const dist = Math.abs(midY - wrapMidY);

      const prev = bestByTea.get(d.key);
      if (
        !prev ||
        (isVisible && !prev.isVisible) ||
        (isVisible === prev.isVisible && dist < prev.dist)
      ) {
        bestByTea.set(d.key, { el: this, rect: r, isVisible, dist });
      }
    });

    const anchors = [];
    bestByTea.forEach(({ rect }, teaName) => {
      const clientX = rect.left + Math.min(rect.width * 0.35, 50);
      const clientY = clamp(rect.bottom - 1, wrapRect.top + 6, wrapRect.bottom - 2);
      const pt = clientToSvgPoint(svgNode, clientX, clientY);
      anchors.push({ teaName, x: pt.x, y: pt.y });
    });

    return anchors;
  }

  function pauseAndHighlightTeas(teaKeySet) {
    if (isHoverPaused) return;
    isExternalPaused = true;
    syncRollPlayState();

    const hasMatches = Boolean(teaKeySet?.size);
    track
      .selectAll("div.tea-credit-item")
      .classed("is-dimmed", (d) => (hasMatches ? !teaKeySet.has(d.key) : true));
  }

  function clearExternalHighlight() {
    if (!isExternalPaused) return;
    isExternalPaused = false;
    if (!isHoverPaused) {
      track.selectAll("div.tea-credit-item").classed("is-dimmed", false);
    }
    syncRollPlayState();
  }

  function setStepHighlightTea(teaName) {
    if (isHoverPaused || isExternalPaused) return;
    track
      .selectAll("div.tea-credit-item")
      .classed("is-dimmed", (d) => Boolean(teaName && d.key !== teaName));
  }

  function setVisibility(opacity, interactive = false) {
    const op = safeNum(opacity, 0);
    const visible = op > 0.005;
    const wasInteractive = isInteractive;
    isInteractive = Boolean(interactive && op > 0.4);

    wrap
      .classed("is-interactive", isInteractive)
      .style("opacity", op)
      .style("display", visible ? "block" : "none")
      .style("pointer-events", isInteractive ? "auto" : "none");

    if (wasInteractive && !isInteractive) {
      isHoverPaused = false;
      isExternalPaused = false;
      track.selectAll("div.tea-credit-item").classed("is-dimmed", false);
    }

    if (op > 0.08) startRoll();
    else stopRoll();
  }

  function destroy() {
    rollTween?.kill();
    rollTween = null;
    isRolling = false;
    isHoverPaused = false;
    isExternalPaused = false;
    wrap.remove();
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get carouselHeight() {
      return carouselH;
    },
    get carouselBottomY() {
      return CAROUSEL_TOP_OFFSET + carouselH;
    },
    get isHoverPaused() {
      return isHoverPaused || isExternalPaused;
    },
    build,
    getTeaAnchorInSvg,
    getVisibleTeaAnchorsInSvg,
    pauseAndHighlightTeas,
    clearExternalHighlight,
    setStepHighlightTea,
    setVisibility,
    destroy,
  };
}

export const createTeaListChart = TeaListChart;