/** One stair geometry for the 3D model, the plan symbol and the checks. Stair coordinates: t up the run from the foot, u across. */
import type { Staircase } from '../model/types';

export function stairGeometry(s: Staircase) {
  const along = s.direction === 'N' || s.direction === 'S';
  const x0 = s.origin.x;
  const y0 = s.origin.y;
  const x1 = x0 + (along ? s.width : s.length);
  const y1 = y0 + (along ? s.length : s.width);
  const U = s.width;
  const T = s.length;
  const n = Math.max(2, s.risers);
  const u = s.shape === 'u_shape';
  const landing = u ? Math.min(Math.max(1.0, U / 2), T * 0.4) : 0;
  const run = T - landing;
  const n1 = u ? Math.ceil(n / 2) : n;
  const toPlan = (a: number, t: number) => (s.direction === 'N' ? { x: x0 + a, y: y1 - t } : s.direction === 'S' ? { x: x0 + a, y: y0 + t } : s.direction === 'E' ? { x: x0 + t, y: y0 + a } : { x: x1 - t, y: y0 + a });
  return { along, x0, y0, x1, y1, U, T, n, u, landing, run, n1, n2: n - n1, going: run / n1, flight: u ? U / 2 : U, toPlan };
}
