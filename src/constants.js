import * as d3 from "d3";

const REMOTE_BASE =
  "https://multimedia.scmp.com/infographics/news/hong-kong/article/3369407/canton_herbal_tea";

export const URLS = {
  csv: `${REMOTE_BASE}/data/raw_dt_full.csv`,
  herbRoot: `${REMOTE_BASE}/image/herb/`,
  teaRoot: `${REMOTE_BASE}/image/tea/`,
  defaultHerb: `${REMOTE_BASE}/image/herb/herb_dft.png`,
  defaultTea: `${REMOTE_BASE}/image/tea/tea_dft.png`,
  cabBk1: `${REMOTE_BASE}/image/tradi_cab_bk1.png`, // or `${ASSET_ROOT}/image/tradi_cab_bk1.png` if URLS uses a full base URL
  cabBk2: `${REMOTE_BASE}/image/tradi_cab_bk2.png`,
};

export const TEA_CIRCLE_RADIUS = 15;

export const NATURE_CONFIG = [
  { key: "strongly cold", label: "Strongly Cold (大寒)", color: "rgba(30, 92, 199, 0.9)" },
  { key: "cold",          label: "Cold (寒)",            color: "rgba(2, 93, 158, 0.9)" },
  { key: "slightly cold", label: "Slightly Cold (微寒)", color: "rgba(40, 153, 191, 0.9)" },
  { key: "cool",          label: "Cool (凉)",            color: "rgba(86, 184, 208, 0.9)" },
  // { key: "slightly cool", label: "Slightly Cool (微凉)", color: "#B7D7D8" },
  { key: "neutral",       label: "Neutral (平)",         color: "rgba(222, 213, 192, 0.9)" },
  { key: "slightly warm", label: "Slightly Warm (微温)", color: "rgba(250, 155, 123, 0.9)" },
  { key: "warm",          label: "Warm (温)",            color: "rgba(197, 84, 88, 0.9)" },
];

export const NATURE_ORDER = new Map(NATURE_CONFIG.map((d, i) => [d.key, i]));

export const natureColorScale = d3
  .scaleOrdinal()
  .domain(NATURE_CONFIG.map((d) => d.key))
  .range(NATURE_CONFIG.map((d) => d.color))
  .unknown("#DED5C0");

export const FLAVOR_ORDER = [
  "sour",
  "sweet",
  "bitter",
  "pungent",
  "salty",
];

export const MAX_MORPH_P = 8;

export const PHASE_TO_BOX_ID = {
  f1_top: "frame1TopBox",
  f_tealist_top: "frameTeaListTopBox", // optional text box if present in HTML
  f2_top: "frame2TopBox",
  f2_sweet_bitter: "frame2SweetBitterBox",
  between_flavor_cabinet: "frameBetweenFlavorCabinetBox",
  f3_top: "frame3TopBox",
  f3_top20: "frame3Top20Box",
  f3_top1: "frame3Top1Box",
  f4_top: "frame4TopBox",
  f4_tea_141: "frame4Tea141Box",
  f4_tea_17: "frame4Tea17Box",
  between_network_donut: "frameBetweenNetworkDonutBox",
  f5_top: "frame5TopBox",
  f5_tea_141: "frame5Tea141Box",
  f6_top: "frame6TopBox",
};

export const STAGE_WINDOWS = [
  { name: "intro", min: -0.1, max: 0.25 },
  { name: "teaList", min: 0.75, max: 1.25 },
  { name: "flavor", min: 1.75, max: 2.25 },
  { name: "betweenFlavorCabinet", min: 2.75, max: 3.25 },
  { name: "cabinet", min: 3.75, max: 4.25 },
  { name: "network", min: 4.75, max: 5.25 },
  { name: "betweenNetworkDonut", min: 5.75, max: 6.25 },
  { name: "beeswarm", min: 6.75, max: 7.25 },
  { name: "ridgeline", min: 7.75, max: 8.1 },
];

export const GOLDEN_ANGLE = 2.399963229728653;

export const HIGHLIGHT_FLAVORS = new Set(["sweet", "bitter"]);

// Exact 8-stop mapping (-5 Strongly Cold -> +2 Warm) matching NATURE_CONFIG legend swatches
export const TEA_SMOKE_COLOR = d3
  .scaleLinear()
  .domain([-5, -4, -3, -2, -1, 0, 1, 2])
  .range(NATURE_CONFIG.map((d) => d.color))
  .clamp(true);

export const FLAVOR_4_3_POSITIONS = {
  sweet:   { x: 0.27, y: 0.26 },
  bitter:  { x: 0.73, y: 0.26 },
  sour:    { x: 0.19, y: 0.74 },
  salty:   { x: 0.50, y: 0.80 },
  pungent: { x: 0.81, y: 0.74 },
};