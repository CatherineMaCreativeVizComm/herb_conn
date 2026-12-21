import * as d3 from "d3";
import gsap from "gsap";
import { URLS } from "../constants.js";
import {
  clamp,
  safeNum,
  cloneTemplate,
  setCssVars,
  bindImageFallback,
  clientToSvgPoint,
} from "../utils.js";

const CAROUSEL_TOP_OFFSET = 56;

export function TeaListChart({ rootEl, onTeaHover, onTeaLeave }) {
  const wrapNode = rootEl.querySelector("#teaCreditsViewport");
  const trackNode = rootEl.querySelector("#teaCreditsTrack");
  const wrap = d3.select(wrapNode);
  const track = d3.select(trackNode);

  let width = 0;
  let height = 0;
  let carouselW = 0;
  let carouselH = 0;
  let rollTween = null;
  let isRolling = false;
  let isInteractive = false;
  let isHoverPaused = false;
  let isExternalPaused = false;

  const setDimmed = (predicate) =>
    track.selectAll("div.tea-credit-item").classed("is-dimmed", predicate);

  function syncRollPlayState() {
    if (!rollTween) return;
    isRolling && !isHoverPaused && !isExternalPaused ? rollTween.play() : rollTween.pause();
  }

  function stopRoll() {
    isRolling = false;
    isHoverPaused = false;
    isExternalPaused = false;
    rollTween?.pause();
  }

  function rectToAnchorPoint(svgNode, rect, wrapRect) {
    const clientX = rect.left + Math.min(rect.width * 0.35, 50);
    const clientY = clamp(rect.bottom - 1, wrapRect.top + 6, wrapRect.bottom - 2);
    return clientToSvgPoint(svgNode, clientX, clientY);
  }

  function build(teas, stageWidth, stageHeight) {
    stopRoll();
    rollTween?.kill();

    width = safeNum(stageWidth, 1100);
    height = safeNum(stageHeight, 660);
    carouselW = clamp(Math.min(width * 0.88, height * 0.2 * 5), 320, 1120);
    carouselH = carouselW * 0.2;

    setCssVars(wrapNode, {
      "--carousel-w": `${carouselW}px`,
      "--carousel-h": `${carouselH}px`,
    });

    const sortedTeas = [...(teas || [])].sort((a, b) => d3.ascending(a.name, b.name));
    const rem = sortedTeas.length % 3;
    const padded = rem === 0 ? sortedTeas : [...sortedTeas, ...sortedTeas.slice(0, 3 - rem)];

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
      .join((enter) => enter.append(() => cloneTemplate(rootEl, "#teaCreditItemTpl")));

    items.each(function (d) {
      const el = d3.select(this);
      const img = el.select(".tea-credit-img").attr("src", d.teaImg).attr("alt", d.name);
      bindImageFallback(img.node(), URLS.defaultTea, "src");
      el.select(".tea-credit-name").text(d.name);
    });

    const clearHoverState = () => {
      isHoverPaused = false;
      setDimmed(false);
      onTeaLeave?.();
      syncRollPlayState();
    };

    items
      .on("mouseenter", function (event, d) {
        if (!isInteractive) return;
        event.stopPropagation();
        isExternalPaused = false;
        isHoverPaused = true;
        syncRollPlayState();
        setDimmed((item) => item.key !== d.key);
        onTeaHover?.(this, d, event);
      })
      .on("mouseleave", (event) => {
        if (!isInteractive) return;
        event.stopPropagation();
        clearHoverState();
      });

    wrap.on("mouseleave", () => {
      if (isInteractive && isHoverPaused) clearHoverState();
    });

    gsap.set(trackNode, { yPercent: 0 });
    rollTween = gsap.to(trackNode, {
      yPercent: -50,
      ease: "none",
      duration: Math.max(4, padded.length / 3) * 2.6,
      repeat: -1,
      paused: true,
    });
  }

  function findBestTeaElements(teaKeySet, wrapRect) {
    const wrapMidY = (wrapRect.top + wrapRect.bottom) * 0.5;
    const bestByTea = new Map();

    track.selectAll("div.tea-credit-item").each(function (d) {
      if (!teaKeySet.has(d.key)) return;
      const r = this.getBoundingClientRect();
      const isVisible = r.bottom >= wrapRect.top + 3 && r.top <= wrapRect.bottom - 3;
      const dist = Math.abs((r.top + r.bottom) * 0.5 - wrapMidY);
      const prev = bestByTea.get(d.key);

      if (
        !prev ||
        (isVisible && !prev.isVisible) ||
        (isVisible === prev.isVisible && dist < prev.dist)
      ) {
        bestByTea.set(d.key, { rect: r, isVisible, dist });
      }
    });

    return bestByTea;
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get carouselBottomY() {
      return CAROUSEL_TOP_OFFSET + carouselH;
    },
    build,
    getTeaAnchorInSvg(svgNode, teaName, hoveredEl = null) {
      const fallback = { x: width * 0.5, y: CAROUSEL_TOP_OFFSET + carouselH };
      const wrapRect = wrapNode?.getBoundingClientRect();
      if (!svgNode || !wrapRect) return fallback;

      if (hoveredEl) return rectToAnchorPoint(svgNode, hoveredEl.getBoundingClientRect(), wrapRect);
      if (!teaName) return fallback;

      const match = findBestTeaElements(new Set([teaName]), wrapRect).get(teaName);
      return match ? rectToAnchorPoint(svgNode, match.rect, wrapRect) : fallback;
    },
    getVisibleTeaAnchorsInSvg(svgNode, teaKeySet) {
      const wrapRect = wrapNode?.getBoundingClientRect();
      if (!svgNode || !teaKeySet?.size || !wrapRect || wrapRect.height <= 0) return [];

      const anchors = [];
      findBestTeaElements(teaKeySet, wrapRect).forEach(({ rect }, teaName) => {
        anchors.push({ teaName, ...rectToAnchorPoint(svgNode, rect, wrapRect) });
      });
      return anchors;
    },
    pauseAndHighlightTeas(teaKeySet) {
      if (isHoverPaused) return;
      isExternalPaused = true;
      syncRollPlayState();
      const hasMatches = Boolean(teaKeySet?.size);
      setDimmed((d) => (hasMatches ? !teaKeySet.has(d.key) : true));
    },
    clearExternalHighlight() {
      if (!isExternalPaused) return;
      isExternalPaused = false;
      if (!isHoverPaused) setDimmed(false);
      syncRollPlayState();
    },
    setStepHighlightTea(teaName) {
      if (!isHoverPaused && !isExternalPaused) {
        setDimmed((d) => Boolean(teaName && d.key !== teaName));
      }
    },
    setVisibility(opacity, interactive = false) {
      const op = safeNum(opacity, 0);
      const visible = op > 0.005;
      const wasInteractive = isInteractive;
      isInteractive = Boolean(interactive && op > 0.4);

      setCssVars(wrapNode, { "--carousel-op": op });
      wrap.classed("is-hidden", !visible).classed("is-interactive", isInteractive);

      if (wasInteractive && !isInteractive) {
        isHoverPaused = false;
        isExternalPaused = false;
        setDimmed(false);
      }
      if (op > 0.08) {
        if (rollTween && !isRolling) {
          isRolling = true;
          syncRollPlayState();
        }
      } else {
        stopRoll();
      }
    },
    destroy() {
      rollTween?.kill();
      rollTween = null;
      stopRoll();
      track.selectAll("*").remove();
    },
  };
}