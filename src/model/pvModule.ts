import type { PVModuleSpec } from './types';
/**
 * The PV module the app draws and wires: Luxen LuxPower Series 5, LNVU-590ND
 * (570–590 W mono bifacial, 144 half-cell N-type M10, glass/glass), from the maker's datasheet.
 * Sizes are in metres, electrical values at STC (1000 W/m², 25 °C cell, AM1.5G).
 */
export const PV_MODULE = {
  maker: 'Luxen Solar',
  series: 'LuxPower Series 5',
  model: 'LNVU-590ND',
  wattage: 590,
  /** Long side × short side × frame depth. */
  length: 2.278,
  width: 1.134,
  thickness: 0.03,
  weightKg: 31.5,
  cells: '144 half-cell N-type mono (6×24), bifacial',
  efficiencyPct: 22.84,
  vocV: 51.94,
  iscA: 14.43,
  vmpV: 43.0,
  impA: 13.72,
  /** Per °C. */
  tempCoeffVocPct: -0.25,
  tempCoeffPmaxPct: -0.29,
  tempCoeffIscPct: 0.045,
  maxSystemV: 1500,
  maxSeriesFuseA: 30,
  /** Gap between modules in a row (mid clamps). */
  clampGap: 0.02,
} as const;

/** Coolest cell temperature the string voltage is checked at (tropical sites, early morning). */
const T_MIN_C = 20;

/** String figures for `n` modules in series, for the project's module (the default otherwise). */
export function pvString(n: number, module?: PVModuleSpec) {
  const m = module ?? PV_MODULE;
  const coldFactor = 1 + ((m.tempCoeffVocPct ?? PV_MODULE.tempCoeffVocPct) / 100) * (T_MIN_C - 25);
  return {
    vocV: Number((n * m.vocV).toFixed(1)),
    vocColdV: Number((n * m.vocV * coldFactor).toFixed(1)),
    vmpV: Number((n * m.vmpV).toFixed(1)),
    iscA: m.iscA,
    impA: m.impA,
    /** String fuse / DC breaker at 1.56 × Isc (IEC 62548), rounded up to a standard size. */
    fuseA: [15, 20, 25, 30, 32].find((a) => a >= m.iscA * 1.56) ?? 32,
  };
}

export const PV_MODULE_LABEL = `${PV_MODULE.maker} ${PV_MODULE.model}`;

/** Panels in each string, in panel order: as set, or else shared out evenly with the last string taking the rest. */
export function stringSizes(solar: { panelCount: number; strings?: number; panelsPerString?: number; stringSizes?: number[] }): number[] {
  const own = solar.stringSizes;
  if (own?.length && own.every((n) => n > 0) && own.reduce((a, b) => a + b, 0) === solar.panelCount) return own;
  const strings = solar.strings && solar.strings > 0 ? solar.strings : solar.panelCount >= 8 ? 2 : 1;
  const per = solar.panelsPerString && solar.panelsPerString > 0 ? solar.panelsPerString : Math.max(1, Math.ceil(solar.panelCount / strings));
  if (solar.panelsPerString) return Array.from({ length: strings }, () => per);
  return Array.from({ length: strings }, (_, i) => (i < strings - 1 ? Math.min(per, Math.max(0, solar.panelCount - i * per)) : Math.max(0, solar.panelCount - i * per)));
}

/** The string a panel belongs to. */
export function stringAt(sizes: number[], index: number): number {
  let end = 0;
  for (let s = 0; s < sizes.length; s++) if (index < (end += sizes[s])) return s;
  return Math.max(0, sizes.length - 1);
}

/** Strings in words: "2 × 9 panels" when they are equal, "7 + 6 panels" when they are not. */
export function stringsText(sizes: number[]) {
  return sizes.every((n) => n === sizes[0]) ? `${sizes.length} × ${sizes[0]}` : sizes.join(' + ');
}

/** The project's module and its label. */
export const moduleOf = (solar: { module?: PVModuleSpec }): PVModuleSpec => solar.module ?? PV_MODULE;
export const moduleLabel = (solar: { module?: PVModuleSpec }) => (solar.module ? [solar.module.maker, solar.module.model].filter(Boolean).join(' ') : PV_MODULE_LABEL);

/**
 * The inverter in words and its AC protection, for every drawing, schedule and bill: hybrid only
 * with a battery, and a breaker at 1.25 × its output current, 4-pole on a 3-phase supply.
 */
/** Copper XLPE multicore, three-phase: size (mm²) and current rating (A). */
const AC_CABLE: [number, number][] = [[6, 44], [10, 60], [16, 80], [25, 105], [35, 128], [50, 154], [70, 194], [95, 233], [120, 268]];

export function inverterSpec(inverterKW: number, batteryKWh: number, threePhase: boolean) {
  const amps = (inverterKW * 1000) / (threePhase ? Math.sqrt(3) * 400 : 230);
  const breakerA = [16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250].find((a) => a >= amps * 1.25) ?? 250;
  return {
    mode: batteryKWh > 0 ? ('hybrid' as const) : ('on-grid' as const),
    breakerA,
    // RCBOs stop at 63 A: a larger inverter gets a moulded-case breaker with a separate RCD.
    acSpec: breakerA <= 63 ? `RCBO B${breakerA} ${threePhase ? '4P' : '2P'} 30 mA Type A` : `MCCB ${breakerA}A ${threePhase ? '4P' : '2P'} + RCD 300 mA Type A`,
    /** Copper conductor for the AC feed, mm²: carries the breaker rating (BS 7671 Table 4E2A, method B). */
    acCableMm: AC_CABLE.find(([, a]) => a >= breakerA)?.[0] ?? 120,
  };
}
