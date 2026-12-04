export const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
export const lerp = (a, b, t) => a + (b - a) * t;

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

/** Merges any "slightly xx" / "slight xx" flavor into its base "xx" flavor. */
export function normalizeFlavor(raw) {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^slightly\s+/i, "")
    .replace(/^slight\s+/i, "")
    .trim();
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