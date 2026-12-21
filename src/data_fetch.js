import * as d3 from "d3";
import { URLS } from "./constants.js";
import {
  splitCommaList,
  sanitizeFlavors,
  normalizeNature,
  resolveAssetUrl,
  parseFormulaValue,
} from "./utils.js";

export async function loadGraphDataset(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    return parseGraphFromCSV(await response.text());
  } catch (error) {
    console.error("[data_fetch] Error loading or processing CSV:", error);
    return null;
  }
}

function parseGraphFromCSV(csvText) {
  const rows = d3.csvParseRows(csvText.trim());
  const rawTeaById = new Map();
  const formulas = [];
  const herbMetaById = new Map();

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i].map((c) => c.trim());
    if (!cols.length) continue;

    if (cols[0] && !rawTeaById.has(cols[0])) {
      rawTeaById.set(cols[0], {
        id: cols[0],
        name: cols[1] || cols[0],
        teaImg: resolveAssetUrl(cols[2], URLS.teaRoot, URLS.defaultTea),
      });
    }

    if (cols[7]) {
      formulas.push({
        teaId: cols[7],
        fallbackHerbName: cols[9] || "",
        herbId: cols[10] || "",
        rawVal: cols[11] || "",
      });
    }

    if (cols[14]) {
      herbMetaById.set(cols[14], {
        herbImg: resolveAssetUrl(cols[16], URLS.herbRoot, URLS.defaultHerb),
        nature: normalizeNature(cols[17]),
        flavors: sanitizeFlavors(splitCommaList(cols[19]), false),
        englat: cols[20] || "",
      });
    }
  }

  const herbMap = new Map();
  const teaMap = new Map();

  for (const fml of formulas) {
    const teaInfo = rawTeaById.get(fml.teaId);
    if (!teaInfo?.name) continue;

    if (!teaMap.has(teaInfo.name)) {
      teaMap.set(teaInfo.name, { ...teaInfo, herbItems: new Map() });
    }
    const teaEntry = teaMap.get(teaInfo.name);

    const meta = herbMetaById.get(fml.herbId);
    const englat = String(meta?.englat || fml.fallbackHerbName || "").trim();
    if (!englat) continue;

    const explicitFlavors = meta?.flavors || [];
    const herbImg = meta?.herbImg || URLS.defaultHerb;
    const nature = meta?.nature || "neutral";

    if (!herbMap.has(englat)) {
      herbMap.set(englat, {
        englat,
        nature,
        herbImg,
        flavors: explicitFlavors.length ? explicitFlavors : ["sweet"],
        hasExplicitFlavors: explicitFlavors.length > 0,
        teaNames: new Set(),
      });
    }

    const herbEntry = herbMap.get(englat);
    if (herbEntry.herbImg === URLS.defaultHerb && herbImg !== URLS.defaultHerb) {
      herbEntry.herbImg = herbImg;
    }
    if (!herbEntry.hasExplicitFlavors && explicitFlavors.length) {
      herbEntry.flavors = explicitFlavors;
      herbEntry.hasExplicitFlavors = true;
    }
    herbEntry.teaNames.add(teaEntry.name);

    const parsed = parseFormulaValue(fml.rawVal);
    const existing = teaEntry.herbItems.get(englat);

    if (!existing) {
      teaEntry.herbItems.set(englat, {
        englat,
        isDefault: parsed.isDefault,
        num: parsed.isDefault ? 0 : parsed.num,
        rawLabel: parsed.raw,
      });
    } else if (!parsed.isDefault) {
      existing.num += parsed.num;
      existing.isDefault = false;
      existing.rawLabel = parsed.raw;
    }
  }

  const teas = [];
  teaMap.forEach((teaEntry) => {
    const items = Array.from(teaEntry.herbItems.values());
    if (!items.length) return;

    const totalWeight = d3.sum(items, (it) => (it.isDefault ? 0 : it.num));
    const hasMeasured = totalWeight > 0;
    const rawArcProps = items.map((it) =>
      !it.isDefault && hasMeasured ? it.num / totalWeight : hasMeasured ? 0 : 1 / items.length
    );
    const arcSum = d3.sum(rawArcProps) || 1;

    const formula = items
      .map((it, idx) => {
        const herbEntry = herbMap.get(it.englat);
        const proportion = !it.isDefault && hasMeasured ? it.num / totalWeight : null;
        return {
          englat: it.englat,
          nature: herbEntry?.nature || "neutral",
          flavors: herbEntry?.flavors || ["sweet"],
          isDefault: it.isDefault || proportion === null,
          proportion,
          arcProp: rawArcProps[idx] / arcSum,
          rawLabel: it.rawLabel,
        };
      })
      .sort((a, b) =>
        a.isDefault !== b.isDefault ? (a.isDefault ? 1 : -1) : (b.proportion || 0) - (a.proportion || 0)
      );

    teas.push({
      id: teaEntry.id,
      name: teaEntry.name,
      teaImg: teaEntry.teaImg,
      herbCount: items.length,
      formula,
    });
  });

  const herbs = Array.from(herbMap.values()).map((d) => ({
    englat: d.englat,
    nature: d.nature,
    herbImg: d.herbImg,
    flavors: sanitizeFlavors(d.flavors),
    count: d.teaNames.size,
    teas: Array.from(d.teaNames),
  }));

  return { herbs, teas };
}