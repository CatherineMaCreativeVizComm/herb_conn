import * as d3 from "d3";

const REMOTE_BASE =
  "https://multimedia.scmp.com/infographics/news/hong-kong/article/3369407/canton_herbal_tea";

export const URLS = {
  csv: `${REMOTE_BASE}/data/raw_dt_full.csv`,
  herbRoot: `${REMOTE_BASE}/image/herb/`,
  teaRoot: `${REMOTE_BASE}/image/tea/`,
  defaultHerb: `${REMOTE_BASE}/image/herb/herb_dft.png`,
  defaultTea: `${REMOTE_BASE}/image/tea/tea_dft.png`,
  cabBk: `${REMOTE_BASE}/image/tradi_cab_bk.png`,
  cabSqr: `${REMOTE_BASE}/image/cab_sqr.png`,
};

export const CABINET_PADDING = 32;
export const CABINET_UNCOLORED_FILL = "rgba(214, 198, 174, 0.45)";

export const NATURE_CONFIG = [
  { key: "strongly cold", score: -4, short: "Strongly Cold", label: "Strongly Cold (大寒)", color: "#324355" },
  { key: "cold",          score: -3, short: "Cold",          label: "Cold (寒)",            color: "#025D9E" },
  { key: "slightly cold", score: -2, short: "Slightly Cold", label: "Slightly Cold (微寒)", color: "#289ABF" },
  { key: "cool",          score: -1, short: "Cool",          label: "Cool (凉)",            color: "#56B8D0" },
  { key: "neutral",       score:  0, short: "Neutral",       label: "Neutral (平)",         color: "#B6AC77" },
  { key: "slightly warm", score:  1, short: "Slightly Warm", label: "Slightly Warm (微温)", color: "#D78E32" },
  { key: "warm",          score:  2, short: "Warm",          label: "Warm (温)",            color: "#C55458" },
];

export const MIN_NATURE_SCORE = NATURE_CONFIG[0].score;
export const MAX_NATURE_SCORE = NATURE_CONFIG[NATURE_CONFIG.length - 1].score;

export const NATURE_ORDER = new Map(NATURE_CONFIG.map((d, i) => [d.key, i]));
export const NATURE_SCORE_BY_KEY = new Map(NATURE_CONFIG.map((d) => [d.key, d.score]));
export const SCORE_TO_NATURE_LABEL = new Map(NATURE_CONFIG.map((d) => [d.score, d.short]));

export const natureColorScale = d3
  .scaleOrdinal()
  .domain(NATURE_CONFIG.map((d) => d.key))
  .range(NATURE_CONFIG.map((d) => d.color))
  .unknown("#DED5C0");

export const TEA_SMOKE_COLOR = d3
  .scaleLinear()
  .domain(NATURE_CONFIG.map((d) => d.score))
  .range(NATURE_CONFIG.map((d) => d.color))
  .clamp(true);

export const FLAVOR_ORDER = ["sour", "sweet", "bitter", "pungent", "salty"];
export const HIGHLIGHT_FLAVORS = new Set(["sweet", "bitter"]);

export const GOLDEN_ANGLE = 2.399963229728653;
export const MAX_MORPH_P = 7;

export const PHASE_TO_BOX_ID = {
  f1_top: "frame1TopBox",
  f_tealist_top: "frameTeaListTopBox",
  between_cloud_cabinet: "frameBetweenFlavorCabinetBox",
  between_cloud_cabinet_2: "frameBetweenFlavorCabinetExtraBox",
  f3_top: "frame3TopBox",
  f3_top20: "frame3Top20Box",
  f3_between_20_1: "frame3Between20And1Box",
  f3_top1: "frame3Top1Box",
  between_cabinet_flavor: "frameBetweenCabinetFlavorBox",
  f2_top: "frame2TopBox",
  f2_mid_1: "frame2Mid1Box",
  f2_mid_2: "frame2Mid2Box",
  f2_sweet_bitter: "frame2SweetBitterBox",
  f4_top: "frame4TopBox",
  f4_tea_141: "frame4Tea141Box",
  f4_tea_17: "frame4Tea17Box",
  between_network_donut: "frameBetweenNetworkDonutBox",
  f5_top: "frame5TopBox",
  f5_tea_141: "frame5Tea141Box",
  f5_extra_1: "frame5Extra1Box",
  f5_extra_2: "frame5Extra2Box",
  between_donut_ribbon: "frameBetweenDonutRibbonBox",
  f6_top: "frame6TopBox",
  f6_extra_1: "frame6Extra1Box",
  f6_extra_2: "frame6Extra2Box",
  f6_extra_3: "frame6Extra3Box",
};

export const STAGE_WINDOWS = [
  { name: "intro", min: -0.1, max: 0.25 },
  { name: "teaList", min: 0.75, max: 1.25 },
  { name: "cabinetPlain", min: 1.75, max: 2.25 },
  { name: "cabinet", min: 2.75, max: 3.25 },
  { name: "flavor", min: 3.75, max: 4.25 },
  { name: "network", min: 4.75, max: 5.25 },
  { name: "beeswarm", min: 5.75, max: 6.25 },
  { name: "ridgeline", min: 6.75, max: 7.1 },
];