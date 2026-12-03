/**
 * Wind and rain for a site, from its location.
 *
 * Wind: the Maldives B1 Approved Document calls up BS 6399-2 with a basic wind speed chart that is
 * not published as numbers, so Vb is derived from the cyclone hazard zones of "Developing a
 * Disaster Risk Profile for Maldives" (UNDP/RMSI 2006, Table 10 and Figure 19): 500-year, 1-minute
 * winds, taken to an hourly mean (÷ 1.24) and to a 50-year return with the BS 6399-2 Annex D
 * probability factor (÷ 1.122). It never drops below 24 m/s, which covers monsoon squalls
 * (NAPA 2006: 60 kn gust, 16-year return, ≈ 22 m/s hourly mean at 50 years).
 *
 * Rain: Hulhulé 3-hour, 25-year rainfall of 100 mm (NAPA 2006 p.14) taken to short durations and
 * other return periods with Bell's (1969) depth-duration-frequency relation. Return periods follow
 * MNBC E1.3.1 (10% in a year) for eaves gutters and BS EN 12056-3 Category 2 (1.5 × 50 years) where
 * overflow would enter the building. South of Malé it is scaled up by the 50-year daily rainfall
 * (RMSI Table 17: Hulhulé 187.4, Gan 218.1 mm); it is not scaled down to the north.
 */
import type { BuildingProject } from '../model/types';

export type WindZone = 1 | 2 | 3 | 4 | 5;

const ZONE_KNOTS: Record<WindZone, number> = { 1: 0, 2: 55.9, 3: 69.6, 4: 84.2, 5: 96.8 };
/** Atoll → zone (the worse one where the map splits an atoll) and mid latitude. */
const ATOLLS: { names: string[]; zone: WindZone; lat: number }[] = [
  { names: ['haa alif', 'ha. ', 'h.a'], zone: 5, lat: 6.9 },
  { names: ['haa dhaalu', 'hdh.'], zone: 5, lat: 6.6 },
  { names: ['shaviyani', 'sh.'], zone: 5, lat: 6.1 },
  { names: ['noonu'], zone: 5, lat: 5.8 },
  { names: ['raa'], zone: 5, lat: 5.6 },
  { names: ['baa'], zone: 4, lat: 5.1 },
  { names: ['lhaviyani', 'lh.'], zone: 4, lat: 5.3 },
  { names: ['alif alif', 'aa.'], zone: 3, lat: 4.1 },
  { names: ['alif dhaalu', 'adh.'], zone: 3, lat: 3.7 },
  { names: ['vaavu'], zone: 3, lat: 3.5 },
  { names: ['meemu'], zone: 3, lat: 3.0 },
  { names: ['faafu'], zone: 3, lat: 3.2 },
  { names: ['dhaalu'], zone: 2, lat: 2.8 },
  { names: ['thaa'], zone: 2, lat: 2.4 },
  { names: ['laamu'], zone: 2, lat: 1.9 },
  { names: ['gaafu alif', 'ga. '], zone: 1, lat: 0.7 },
  { names: ['gaafu dhaalu', 'gdh.'], zone: 1, lat: 0.3 },
  { names: ['gnaviyani', 'fuvahmulah', 'gn.'], zone: 1, lat: -0.3 },
  { names: ['addu', 'seenu', 'hithadhoo', 'maradhoo', 'feydhoo'], zone: 1, lat: -0.65 },
];
/** Kaafu and Alif Alif islands on the stronger side of the line on the map. */
const ZONE4_ISLANDS = ['kaashidhoo', 'gaafaru', 'dhiffushi', 'thulusdhoo', 'huraa', 'himmafushi', 'thoddoo', 'rasdhoo', 'ukulhas'];

export interface SiteClimate {
  place: string;
  /** Worked out from the location text, or assumed (Malé). */
  known: boolean;
  zone: WindZone;
  /** Basic wind speed, hourly mean (m/s). */
  vb: number;
  vbSource: string;
  lat: number;
  rainEaves: number;
  rainInternal: number;
  rainSource: string;
}

const has = (text: string, n: string) => new RegExp(`(^|[^a-z])${n.replace(/\./g, '\\.').trim()}([^a-z]|$)`, 'i').test(text);

/** Bell (1969): depth (mm) for a duration (min, 5–120) and return period (years), from the 60-minute 10-year depth. */
const bell = (p60t10: number, min: number, T: number) => (0.21 * Math.log(T) + 0.52) * (0.54 * Math.pow(min, 0.25) - 0.5) * p60t10;
/** 60-minute, 10-year depth that gives 100 mm in 3 hours at 25 years. */
const P60_10 = 100 / bell(1, 180, 25);

export function siteClimate(model: BuildingProject): SiteClimate {
  const text = (model.meta.location || '').toLowerCase();
  // Longest name first, so "Gaafu Dhaalu" is not read as "Dhaalu".
  const flat = ATOLLS.flatMap((a) => a.names.map((n) => ({ n, a }))).sort((p, q) => q.n.length - p.n.length);
  const hit = flat.find(({ n }) => has(text, n))?.a;
  const north = ZONE4_ISLANDS.some((i) => has(text, i));
  const male = /mal[eé]|hulhu|villi|kaafu|maafushi|guraidhoo|gulhi/i.test(text);
  const known = !!hit || north || male;
  const zone: WindZone = north ? 4 : hit?.zone ?? 3;
  const lat = hit?.lat ?? 4.18;
  const derived = Math.max(24, Math.round(((ZONE_KNOTS[zone] * 0.5144) / 1.24 / 1.122) * 2) / 2);
  const over = model.siteConditions;
  const vb = over?.basicWindSpeed ?? derived;
  const scale = lat < 4.19 ? 1 + ((218.1 / 187.4 - 1) * (4.19 - lat)) / (4.19 + 0.69) : 1;
  const mmh = (T: number) => Math.ceil((bell(P60_10, 5, T) * 12 * scale) / 10) * 10;
  return {
    place: known ? model.meta.location : 'Malé region (location not recognised)',
    known,
    zone,
    vb,
    vbSource: over?.basicWindSpeed ? 'Entered for this site' : `Cyclone hazard zone ${zone} (UNDP/RMSI 2006), taken to a 50-year hourly mean to BS 6399-2${derived === 24 ? '; monsoon minimum' : ''}`,
    lat,
    rainEaves: over?.rainfallMmh ?? mmh(10),
    rainInternal: Math.max(over?.rainfallMmh ?? 0, mmh(75)),
    rainSource: over?.rainfallMmh ? 'Entered for this site' : 'Hulhulé 3 h / 25 yr 100 mm (NAPA 2006) to a 5-minute storm; 10-year for eaves (MNBC E1.3.1), 75-year where overflow enters the building (BS EN 12056-3 Cat. 2)',
  };
}

/* ── Wind pressure, BS 6399-2 ──────────────────────────────────────── */

/** Terrain and building factor Sb: BS 6399-2 Table 4, site in country, at the sea (0 km). */
const SB: [number, number][] = [
  [2, 1.48],
  [5, 1.65],
  [10, 1.78],
  [15, 1.85],
  [20, 1.9],
  [30, 1.96],
];
export function lerpTable(rows: [number, number][], x: number) {
  if (x <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (x <= rows[i][0]) return rows[i - 1][1] + ((x - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0])) * (rows[i][1] - rows[i - 1][1]);
  return rows[rows.length - 1][1];
}

export interface WindPressure {
  vb: number;
  /** Effective height (m). */
  h: number;
  sb: number;
  ve: number;
  /** Dynamic pressure (kN/m²). */
  q: number;
}
/** qs = 0.613 Ve², Ve = Vb · Sa · Sd · Ss · Sp · Sb with Sa = Sd = Ss = Sp = 1. */
export function windPressure(vb: number, h: number): WindPressure {
  const sb = lerpTable(SB, h);
  const ve = vb * sb;
  return { vb, h, sb, ve, q: (0.613 * ve * ve) / 1000 };
}

/** External pressure coefficients: BS EN 1991-1-4 Table 7.4 (duopitch), worst suction per zone. */
export type RoofZone = 'F' | 'G' | 'H' | 'I' | 'J';
const DUO_0: Record<RoofZone, [number, number][]> = {
  F: [[5, -1.7], [15, -0.9], [30, -0.5], [45, 0]],
  G: [[5, -1.2], [15, -0.8], [30, -0.5], [45, 0]],
  H: [[5, -0.6], [15, -0.3], [30, -0.2], [45, 0]],
  I: [[5, -0.6], [15, -0.4], [30, -0.4], [45, -0.2]],
  J: [[5, -0.6], [15, -1.0], [30, -0.5], [45, -0.3]],
};
const DUO_90: Record<Exclude<RoofZone, 'J'>, [number, number][]> = {
  F: [[5, -1.6], [15, -1.3], [30, -1.1], [45, -1.1]],
  G: [[5, -1.3], [15, -1.3], [30, -1.4], [45, -1.4]],
  H: [[5, -0.7], [15, -0.6], [30, -0.8], [45, -0.9]],
  I: [[5, -0.6], [15, -0.5], [30, -0.5], [45, -0.5]],
};
/** Monopitch (Table 7.3): worst of θ = 0, 90, 180. */
const MONO: Record<RoofZone, [number, number][]> = {
  F: [[5, -2.3], [15, -2.5], [30, -2.1], [45, -1.5]],
  G: [[5, -1.8], [15, -1.9], [30, -1.5], [45, -1.4]],
  H: [[5, -0.8], [15, -0.9], [30, -1.0], [45, -1.0]],
  I: [[5, -0.7], [15, -0.8], [30, -0.9], [45, -0.9]],
  J: [[5, -0.8], [15, -0.9], [30, -1.0], [45, -1.0]],
};
/** Flat roof with parapet hp/h ≈ 0.05 (Table 7.2). */
const FLAT: Record<RoofZone, number> = { F: -1.4, G: -0.9, H: -0.7, I: -0.2, J: -0.7 };
const DUO_POS: [number, number][] = [[5, 0], [15, 0.2], [30, 0.7], [45, 0.7]];
/** Internal pressure (BS EN 1991-1-4 7.2.9; BS 6399-2 Table 16). */
export const CPI = { up: 0.2, down: -0.3 };
/** Pressure under an eaves overhang: as the wall below. */
export const CPE_OVERHANG = 0.8;

export interface RoofCpe {
  zone: Record<RoofZone, number>;
  /** Worst downward coefficient on a windward slope. */
  positive: number;
  /** Zone J is the ridge strip (pitched roofs only). */
  ridge: boolean;
}
export function roofCpe(type: 'gable' | 'hip' | 'shed' | 'flat', pitch: number): RoofCpe {
  const z = (f: (k: RoofZone) => number) => ({ F: f('F'), G: f('G'), H: f('H'), I: f('I'), J: f('J') });
  if (type === 'flat' || pitch < 5) return { zone: z((k) => FLAT[k]), positive: 0.2, ridge: false };
  if (type === 'shed') return { zone: z((k) => lerpTable(MONO[k], pitch)), positive: lerpTable(DUO_POS, pitch), ridge: false };
  const worst = z((k) => Math.min(lerpTable(DUO_0[k], pitch), k === 'J' ? 0 : lerpTable(DUO_90[k as Exclude<RoofZone, 'J'>], pitch)));
  // Over all wind directions a corner is also an edge.
  worst.F = Math.min(worst.F, worst.G);
  return {
    zone: worst,
    positive: lerpTable(DUO_POS, pitch),
    ridge: true,
  };
}
