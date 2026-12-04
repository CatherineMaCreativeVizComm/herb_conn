import * as d3 from "d3";
import { URLS, SEASON_MAP, GROUP_MAP } from "./constants.js";
import { splitCommaList, normalizeFlavor, resolveAssetUrl, parseFormulaValue } from "./utils.js";

export async function loadGraphDataset(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

    const csvText = await response.text();
    const { teas, formulas, herbById } = parseMultiTableCSV(csvText);
    const nestedJSON = buildNestedDataset(teas, formulas, herbById);
    return extractGraphData(nestedJSON);
  } catch (error) {
    console.error("[data_fetch] Error loading or processing CSV:", error);
    return null;
  }
}

function parseNormalizedFlavors(rawFlavorStr) {
  const rawItems = splitCommaList(rawFlavorStr);
  const unique = [];
  for (const item of rawItems) {
    const norm = normalizeFlavor(item);
    if (norm && !unique.includes(norm)) {
      unique.push(norm);
    }
  }
  return unique;
}

function parseMultiTableCSV(csvText) {
  const rows = d3.csvParseRows(csvText.trim());
  const teas = [];
  const formulas = [];
  const herbById = new Map();

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i].map((c) => c.trim());
    if (!cols.length) continue;

    if (cols[0]) {
      teas.push({
        id_tea: cols[0],
        name: cols[1] || "",
        tea_img: cols[2] || "",
        season: splitCommaList(cols[3], SEASON_MAP),
        groups: splitCommaList(cols[4], GROUP_MAP),
      });
    }

    if (cols[7]) {
      formulas.push({
        id_tea_fml: cols[7],
        name_fml: cols[8] || "",
        elm: cols[9] || "",
        id_herb_fml: cols[10] || "",
        value: cols[11] || "",
      });
    }

    if (cols[14]) {
      herbById.set(cols[14], {
        id_herb: cols[14],
        title_sim: cols[15] || "",
        herb_img: cols[16] || "",
        nature: cols[17] || "",
        meridian_affinity: splitCommaList(cols[18]),
        flavor: parseNormalizedFlavors(cols[19]),
        englat: cols[20] || "",
      });
    }
  }

  return { teas, formulas, herbById };
}

function buildNestedDataset(teas, formulas, herbById) {
  const nestedData = {};

  for (const tea of teas) {
    if (!nestedData[tea.id_tea]) {
      nestedData[tea.id_tea] = {
        name: tea.name,
        tea_img: tea.tea_img,
        season: tea.season,
        groups: tea.groups,
        herbs: [],
      };
    }
  }

  for (const fml of formulas) {
    const targetTea = nestedData[fml.id_tea_fml];
    if (!targetTea) continue;

    const herbMeta = herbById.get(fml.id_herb_fml);
    targetTea.herbs.push({
      id_herb: fml.id_herb_fml,
      herb_name: fml.elm,
      herb_value: fml.value,
      herb_img: herbMeta?.herb_img || "",
      nature: herbMeta?.nature || "",
      meridian_affinity: herbMeta?.meridian_affinity || [],
      flavor: herbMeta?.flavor || [],
      englat: herbMeta?.englat || "",
    });
  }

  return nestedData;
}

function extractGraphData(nestedJSON) {
  const herbMap = new Map();
  const teaMap = new Map();

  Object.entries(nestedJSON || {}).forEach(([teaKey, tea]) => {
    if (!tea || !Array.isArray(tea.herbs)) return;
    const teaName = String(tea.name || teaKey || "").trim();
    if (!teaName) return;

    const rawTeaImg = tea.tea_img || tea.herbs[0]?.tea_img || "";
    const resolvedTeaImg = resolveAssetUrl(rawTeaImg, URLS.teaRoot, URLS.defaultTea);

    if (!teaMap.has(teaName)) {
      teaMap.set(teaName, { name: teaName, teaImg: resolvedTeaImg, herbItems: new Map() });
    }
    const teaEntry = teaMap.get(teaName);
    if (teaEntry.teaImg === URLS.defaultTea && String(rawTeaImg).trim()) {
      teaEntry.teaImg = resolvedTeaImg;
    }

    tea.herbs.forEach((h) => {
      const englat = String(h.englat || h.herb_name || "").trim();
      if (!englat) return;

      const resolvedHerbImg = resolveAssetUrl(h.herb_img, URLS.herbRoot, URLS.defaultHerb);

      const flavors = [];
      if (Array.isArray(h.flavor)) {
        for (const f of h.flavor) {
          const norm = normalizeFlavor(f);
          if (norm && !flavors.includes(norm)) flavors.push(norm);
        }
      }

      const nature = String(h.nature || "neutral").trim().toLowerCase();

      if (!herbMap.has(englat)) {
        herbMap.set(englat, {
          englat,
          nature,
          herbImg: resolvedHerbImg,
          flavors,
          teaNames: new Set(),
        });
      }

      const herbEntry = herbMap.get(englat);
      if (herbEntry.herbImg === URLS.defaultHerb && String(h.herb_img || "").trim()) {
        herbEntry.herbImg = resolvedHerbImg;
      }
      if (!herbEntry.flavors.length && flavors.length) {
        herbEntry.flavors = flavors;
      }
      herbEntry.teaNames.add(teaName);

      const parsed = parseFormulaValue(h.herb_value ?? h.value ?? h.dosage ?? h.amount ?? "");
      const existing = teaEntry.herbItems.get(englat);

      if (!existing) {
        teaEntry.herbItems.set(englat, {
          englat,
          nature: herbEntry.nature,
          isDefault: parsed.isDefault,
          num: parsed.isDefault ? 0 : parsed.num,
          rawLabel: parsed.raw,
        });
      } else if (!parsed.isDefault) {
        existing.num += parsed.num;
        existing.isDefault = false;
        existing.rawLabel = parsed.raw;
      }
    });
  });

  const teas = [];
  const links = [];

  teaMap.forEach((teaEntry) => {
    const items = Array.from(teaEntry.herbItems.values());
    if (!items.length) return;

    const totalWeight = d3.sum(items, (it) => (it.isDefault ? 0 : it.num));
    const hasMeasured = totalWeight > 0;

    const rawArcProps = items.map((it) => {
      if (!it.isDefault && hasMeasured) return it.num / totalWeight;
      return hasMeasured ? 0 : 1 / items.length;
    });
    const arcSum = d3.sum(rawArcProps) || 1;

    let angleCursor = 0;
    const formula = items.map((it, idx) => {
      const proportion = !it.isDefault && hasMeasured ? it.num / totalWeight : null;
      const arcProp = rawArcProps[idx] / arcSum;
      const startAngle = angleCursor * Math.PI * 2;
      const endAngle = (angleCursor + arcProp) * Math.PI * 2;
      angleCursor += arcProp;

      const herbEntry = herbMap.get(it.englat);
      const nature = herbEntry?.nature || it.nature;
      const isDefault = it.isDefault || proportion === null;

      links.push({
        teaName: teaEntry.name,
        englat: it.englat,
        nature,
        isDefault,
        proportion: proportion ?? 0,
        arcProp,
        rawLabel: it.rawLabel,
      });

      return {
        englat: it.englat,
        nature,
        isDefault,
        proportion,
        arcProp,
        startAngle,
        endAngle,
        rawLabel: it.rawLabel,
      };
    });

    formula.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? 1 : -1;
      return (b.proportion || 0) - (a.proportion || 0);
    });

    teas.push({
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
    flavors: d.flavors,
    count: d.teaNames.size,
    teas: Array.from(d.teaNames),
  }));

  return { herbs, teas, links };
}