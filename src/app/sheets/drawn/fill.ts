/**
 * Filling the sheet: a page is laid out on a smaller imaginary drawing area and enlarged to the
 * real one, as far as its contents still fit. Lettering and symbols grow with it.
 */
import { DRAWING_AREA } from '../../../export/sheet';

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The drawing area as a page laid out for an enlargement of k sees it (same top-left corner). */
export const areaAt = (k: number): Area => ({ x: DRAWING_AREA.x, y: DRAWING_AREA.y, w: DRAWING_AREA.w / k, h: DRAWING_AREA.h / k });

/** Enlarge a laid-out page about the top-left corner of the drawing area. */
export function enlarge(body: string, k: number): string {
  if (Math.abs(k - 1) < 1e-6) return body;
  return `<g transform="translate(${(DRAWING_AREA.x * (1 - k)).toFixed(3)} ${(DRAWING_AREA.y * (1 - k)).toFixed(3)}) scale(${k})">${body}</g>`;
}

/** Steps from the most enlarged to 1. */
export const steps = (max: number, min = 1, by = 0.02): number[] => {
  const out: number[] = [];
  for (let k = max; k > min + 1e-9; k -= by) out.push(Math.round(k * 1000) / 1000);
  return [...out, min];
};

/** The first (largest) step whose layout fits; the last one if none does. */
export function largest<T, K>(ks: K[], build: (k: K) => T, fits: (t: T, k: K) => boolean): T {
  let t!: T;
  for (const k of ks) {
    t = build(k);
    if (fits(t, k)) return t;
  }
  return t;
}
