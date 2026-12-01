import * as d3 from "d3";

const REMOTE_BASE =
  "https://multimedia.scmp.com/infographics/news/hong-kong/article/3369407/canton_herbal_tea";

export const URLS = {
  csv: `${REMOTE_BASE}/data/raw_dt_full.csv`,
  herbRoot: `${REMOTE_BASE}/image/herb/`,
  teaRoot: `${REMOTE_BASE}/image/tea/`,
  defaultHerb: `${REMOTE_BASE}/image/herb/herb_dft.png`,
  defaultTea: `${REMOTE_BASE}/image/tea/tea_dft.png`,
};

export const TEA_CIRCLE_RADIUS = 15;

export const NATURE_CONFIG = [
  { key: "strongly cold", label: "Strongly Cold (大寒)", color: "#3b6e9c" },
  { key: "cold",          label: "Cold (寒)",            color: "#588bae" },
  { key: "slightly cold", label: "Slightly Cold (微寒)", color: "#76a8bd" },
  { key: "cool",          label: "Cool (凉)",            color: "#8fc0b5" },
  { key: "slightly cool", label: "Slightly Cool (微凉)", color: "#add1c3" },
  { key: "neutral",       label: "Neutral (平)",         color: "#d4c29a" },
  { key: "slightly warm", label: "Slightly Warm (微温)", color: "#e3a871" },
  { key: "warm",          label: "Warm (温)",            color: "#d97854" },
  { key: "hot",           label: "Hot (热)",             color: "#c44d42" },
  { key: "strongly hot",  label: "Strongly Hot (大热)",  color: "#9e2f2b" },
];

export const NATURE_ORDER = new Map(NATURE_CONFIG.map((d, i) => [d.key, i]));

export const natureColorScale = d3
  .scaleOrdinal()
  .domain(NATURE_CONFIG.map((d) => d.key))
  .range(NATURE_CONFIG.map((d) => d.color))
  .unknown("#b8ae9c");

export const FLAVOR_ORDER = [
  "slightly sweet",
  "sweet",
  "slightly sour",
  "sour",
  "slightly bitter",
  "bitter",
  "slightly salty",
  "salty",
  "bland",
  "slightly pungent",
  "pungent",
  "slightly astringent",
  "astringent",
];

export const SEASON_MAP = {
  "立春": "Beginning of Spring", "雨水": "Rain Water", "惊蛰": "Waking of Insects",
  "春分": "Spring Equinox", "清明": "Pure Brightness", "谷雨": "Grain Rain",
  "立夏": "Beginning of Summer", "小满": "Grain Full", "芒种": "Grain in Ear",
  "夏至": "Summer Solstice", "小暑": "Slight Heat", "大暑": "Great Heat",
  "立秋": "Beginning of Autumn", "处暑": "Limit of Heat", "白露": "White Dew",
  "秋分": "Autumnal Equinox", "寒露": "Cold Dew", "霜降": "Descent of Frost",
  "立冬": "Beginning of Winter", "小雪": "Slight Snow", "大雪": "Great Snow",
  "冬至": "Winter Solstice", "小寒": "Slight Cold", "大寒": "Great Cold",
};

export const GROUP_MAP = {
  "清热解表": "Heat-Clearing and Exterior-Releasing",
  "肺系化痰止咳": "Phlegm-Resolving and Cough-Relieving",
  "脾胃消食导滞": "Digestion-Promoting and Stagnation-Removing",
  "肝胆气血调经": "Qi-Blood and Menstruation-Regulating",
  "滋阴补益": "Yin-Nourishing and Deficiency-Tonifying",
  "安神平肝定惊": "Mind-Calming, Liver-Pacifying, and Convulsion-Relieving",
};