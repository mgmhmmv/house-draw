/**
 * Roof drainage to BS EN 12056-3 (checked against HR Wallingford SR 620): effective catchment with
 * wind-driven rain, eaves gutter capacity, and how many rainwater outlets each gutter needs.
 */
import { getRoofDrainageConfig, GUTTER_PROFILE_META, type BuildingProject, type GutterProfile } from '../model/types';
import { levelBoundingBox } from './geometry';
import { siteClimate } from './climate';

/** Cross-section at overspill (mm²), depth (mm) and whether the shape is half round. */
const GUTTER: Record<GutterProfile, { area: number; depth: number; round: boolean }> = {
  half_round_pvc: { area: (Math.PI * 75 * 75) / 2, depth: 75, round: true },
  copper_half_round: { area: (Math.PI * 75 * 75) / 2, depth: 75, round: true },
  k_style_alu: { area: 150 * 100 * 0.8, depth: 100, round: false },
  box_concealed: { area: 200 * 150, depth: 150, round: false },
};

/** Design capacity (l/s) of one gutter length draining to one outlet: Qc = 0.9 · FL · QN (eq. 6.3, 6.4, 6.7, 6.8). */
export function gutterCapacity(profile: GutterProfile, lengthM: number) {
  const g = GUTTER[profile];
  const qn = (g.round ? 2.78e-5 : 3.48e-5 * Math.pow(g.depth / 150, 0.25)) * Math.pow(g.area, 1.25);
  const ratio = (lengthM * 1000) / g.depth;
  const fl = ratio <= 50 ? 1 : Math.max(0.6, 1 - (0.2 * (Math.min(ratio, 350) - 50)) / 150);
  return 0.9 * fl * qn;
}
/** Vertical pipe at filling degree 0.33: Q = 5.0e-5 · d^2.667 (eq. 10.2). */
export const pipeCapacity = (dMm: number) => 5e-5 * Math.pow(dMm, 2.667);

export interface RainwaterDesign {
  intensity: number;
  internal: boolean;
  slopes: { name: string; plan: number; elevation: number; effective: number; flow: number; gutterLength: number; outlets: number }[];
  totalFlow: number;
  outlets: number;
  provided: number;
  gutterOk: boolean;
  pipeMm: number;
  pipeCap: number;
  gutterCap: number;
  ref: string;
}

export function rainwaterDesign(model: BuildingProject): RainwaterDesign {
  const clim = siteClimate(model);
  const cfg = getRoofDrainageConfig(model.roof);
  const top = model.levels[model.levels.length - 1];
  const bb = levelBoundingBox(top);
  const oh = model.roof.overhang;
  const W = bb.width + 2 * oh;
  const D = bb.depth + 2 * oh;
  const flat = model.roof.type === 'flat';
  const mmh = flat ? clim.rainInternal : clim.rainEaves;
  const r = mmh / 3600; // l/s per m²
  const tan = Math.tan((model.roof.pitchDeg * Math.PI) / 180);
  const slope = (name: string, plan: number, width: number, run: number) => {
    // A = AH + AV/2: the slope's height in elevation catches driving rain (eq. 4.1).
    const elevation = flat ? 0 : width * run * tan;
    const effective = plan + elevation / 2;
    return { name, plan, elevation, effective, flow: effective * r, gutterLength: width, outlets: 0 };
  };
  let slopes: RainwaterDesign['slopes'];
  if (flat) slopes = [slope('Flat roof', W * D, Math.max(W, D), 0)];
  else if (model.roof.type === 'shed') slopes = [slope('Slope', W * D, W, D)];
  else {
    const alongX = W >= D;
    const long = alongX ? W : D;
    const short = alongX ? D : W;
    const half = short / 2;
    const names = alongX ? ['North', 'South', 'West', 'East'] : ['West', 'East', 'North', 'South'];
    if (model.roof.type === 'hip') {
      const main = (long * half) - half * half;
      slopes = [slope(`${names[0]} slope`, main, long, half * (main / (long * half))), slope(`${names[1]} slope`, main, long, half * (main / (long * half))), slope(`${names[2]} hip`, half * half, short, half / 2), slope(`${names[3]} hip`, half * half, short, half / 2)];
    } else slopes = [slope(`${names[0]} slope`, long * half, long, half), slope(`${names[1]} slope`, long * half, long, half)];
  }
  const pipeMm = 100;
  const pipeCap = pipeCapacity(pipeMm);
  for (const s of slopes) {
    if (flat) {
      // Roof outlets: 100 mm outlet under 35 mm head carries about 4 l/s; at least two, plus overflows.
      s.outlets = Math.max(2, Math.ceil(s.flow / 4));
      continue;
    }
    // Pipes at both corners and evenly between: each bay of gutter drains both ways from its middle.
    for (let n = 2; n <= 8; n++) {
      const half = s.gutterLength / (n - 1) / 2;
      s.outlets = n;
      if (2 * (n - 1) * Math.min(gutterCapacity(cfg.gutterProfile, half), pipeCap / 2) >= s.flow) break;
    }
  }
  // A hip roof's gutters meet at the corners and share the pipes there.
  const outlets = model.roof.type === 'hip' ? slopes.reduce((a, s) => a + s.outlets - 1, 0) : slopes.reduce((a, s) => a + s.outlets, 0);
  return {
    intensity: mmh,
    internal: flat,
    slopes,
    totalFlow: slopes.reduce((a, s) => a + s.flow, 0),
    outlets,
    provided: cfg.gutterEnabled || flat ? cfg.downpipeCount : 0,
    gutterOk: !cfg.gutterEnabled || cfg.downpipeCount >= outlets,
    pipeMm,
    pipeCap,
    gutterCap: gutterCapacity(cfg.gutterProfile, 4),
    ref: `BS EN 12056-3; ${GUTTER_PROFILE_META[cfg.gutterProfile].shortLabel}`,
  };
}
