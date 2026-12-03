/**
 * Reinforced-concrete sections to BS 8110:1997/2005, with the materials Maldivian engineers design
 * to: fcu 25 (30 in foundations), fy 460, mild-steel R6/R8 links (fyv 250). Concrete is specified
 * stronger than designed, for sea air (BS 8500 XS1).
 */
export const MAT = {
  fcu: 25,
  fcuFound: 30,
  fy: 460,
  gs: 1.15,
  gc: 1.5,
  concrete: 'C32/40 for durability, max w/c 0.40 below ground and 0.45 above, waterproofing admixture below ground; exposure XS1',
  steel: 'deformed high-yield bars, fy 460 (BS 4449); R = plain mild-steel links, fyv 250',
  cover: { footing: 50, column: 40, beam: 35, slab: 30 },
  gamma: 24,
};
const fyd = MAT.fy / MAT.gs;
export const barArea = (d: number) => (Math.PI * d * d) / 4;

/* ── Bending and shear ─────────────────────────────────────────────── */

/** Tension steel for a moment (kNm) on b × d (mm); K for the singly-reinforced check (≤ 0.156). */
export function asFor(M: number, b: number, d: number, fcu = MAT.fcu) {
  const K = (Math.max(0, M) * 1e6) / (fcu * b * d * d);
  const z = Math.min(0.95 * d, d * (0.5 + Math.sqrt(Math.max(0, 0.25 - K / 0.9))));
  return { K, As: (Math.max(0, M) * 1e6) / (fyd * z) };
}
/** Design concrete shear stress, BS 8110 Table 3.8. */
export const vc = (As: number, b: number, d: number, fcu = MAT.fcu) => (((0.79 * Math.cbrt(Math.min(3, (100 * As) / (b * d))) * Math.pow(Math.max(1, 400 / d), 0.25)) / 1.25) * Math.cbrt(Math.min(40, Math.max(25, fcu)) / 25));

const LINKS: { t: string; d: number; fyv: number }[] = [
  { t: 'R6', d: 6, fyv: 250 },
  { t: 'R8', d: 8, fyv: 250 },
  { t: 'T10', d: 10, fyv: 460 },
  { t: 'T12', d: 12, fyv: 460 },
];
/** Links for a shear force (kN): the smallest that work at 100 mm or wider, 0.75 d at most. */
export function links(V: number, b: number, d: number, As: number, fcu = MAT.fcu, legs = 2): { text: string; ok: boolean; d: number; s: number } {
  const v = (V * 1e3) / (b * d);
  const ok = v <= Math.min(5, 0.8 * Math.sqrt(fcu));
  const stress = Math.max(0.4, v - vc(As, b, d, fcu));
  for (const l of LINKS) {
    const s = Math.min(0.75 * d, 300, (legs * barArea(l.d) * l.fyv) / MAT.gs / (b * stress));
    const r = Math.floor(s / 25) * 25;
    if (r >= 100) return { text: `${legs > 2 ? `${legs / 2}` : ''}${l.t}@${Math.min(r, 200)}`, ok, d: l.d, s: Math.min(r, 200) };
  }
  return { text: `${legs > 2 ? `${legs / 2}` : '2'}T12@100`, ok: false, d: 12, s: 100 };
}

/** Span/depth modification factor for tension steel (Table 3.10). */
export const modFactor = (M: number, b: number, d: number, req: number, prov: number) => Math.min(2, 0.55 + (477 - (2 / 3) * MAT.fy * Math.min(1, req / Math.max(1, prov))) / (120 * (0.9 + (M * 1e6) / (b * d * d))));

/* ── Columns ───────────────────────────────────────────────────────── */

export interface ColumnSection {
  /** Plan sizes, mm: h is the side along x when dirX. */
  bx: number;
  by: number;
  /** Bars: n of diameter dia, spread in two rows along the long faces. */
  n: number;
  dia: number;
}
export interface ColumnCase {
  name: string;
  N: number;
  /** First-order moments bending the column in the x and in the y direction (kNm). */
  Mx: number;
  My: number;
}
export interface ColumnResult {
  ok: boolean;
  As: number;
  pct: number;
  /** The governing case. */
  govern: { name: string; N: number; M: number; cap: number; axis: 'x' | 'y'; K: number; MaddX: number; MaddY: number; slenderX: number; slenderY: number };
  use: number;
}

/** Layers of steel measured across the bending depth: [distance from the compression face, area]. */
function layers(s: ColumnSection, axis: 'x' | 'y'): { b: number; h: number; rows: [number, number][] } {
  const h = axis === 'x' ? s.bx : s.by;
  const b = axis === 'x' ? s.by : s.bx;
  const c = MAT.cover.column + 8 + s.dia / 2;
  const long = Math.max(s.bx, s.by);
  const per = s.n / 2; // bars along each long face
  const a = barArea(s.dia);
  if (h >= long - 0.5 && h > b - 0.5) {
    // Bending along the long side: the pairs are spread through the depth.
    const rows: [number, number][] = [];
    for (let i = 0; i < per; i++) rows.push([per === 1 ? h / 2 : c + ((h - 2 * c) * i) / (per - 1), 2 * a]);
    return { b, h, rows };
  }
  return { b, h, rows: [[c, per * a], [h - c, per * a]] };
}

/** Moment capacity (kNm) with an axial load (kN), by strain compatibility (3.4.4.1). */
export function momentCapacity(s: ColumnSection, axis: 'x' | 'y', N: number, fcu = MAT.fcu): number {
  const { b, h, rows } = layers(s, axis);
  const fc = (0.67 * fcu) / MAT.gc;
  const at = (x: number) => {
    const depth = Math.min(h, 0.9 * x);
    let F = fc * b * depth;
    let M = F * (h / 2 - depth / 2);
    for (const [d, A] of rows) {
      const strain = (0.0035 * (x - d)) / x;
      const st = Math.max(-fyd, Math.min(fyd, strain * 200000));
      const net = st - (d < depth ? fc : 0);
      F += A * net;
      M += A * net * (h / 2 - d);
    }
    return { F: F / 1e3, M: M / 1e6 };
  };
  let lo = 1;
  let hi = 20 * h;
  if (at(hi).F < N) return 0;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (at(m).F < N) lo = m;
    else hi = m;
  }
  return Math.max(0, at(hi).M);
}

const BETA_BIAX: [number, number][] = [[0, 1], [0.1, 0.88], [0.2, 0.77], [0.3, 0.65], [0.4, 0.53], [0.5, 0.42], [0.6, 0.3]];
function biax(r: number) {
  for (let i = 1; i < BETA_BIAX.length; i++) if (r <= BETA_BIAX[i][0]) return BETA_BIAX[i - 1][1] + ((r - BETA_BIAX[i - 1][0]) / 0.1) * (BETA_BIAX[i][1] - BETA_BIAX[i - 1][1]);
  return 0.3;
}

/**
 * Check an unbraced rectangular column (3.8): effective height 1.2 lo, added moments for
 * slenderness in both directions, nominal eccentricity, biaxial bending (3.8.4.5).
 */
export function checkColumn(s: ColumnSection, lo: number, cases: ColumnCase[], fcu = MAT.fcu, beta = 1.2): ColumnResult {
  const As = s.n * barArea(s.dia);
  const Ac = s.bx * s.by;
  const Nuz = ((0.67 * fcu) / MAT.gc * (Ac - As) + fyd * As) / 1e3;
  const le = beta * lo * 1000;
  let worst: ColumnResult['govern'] | null = null;
  let use = -1;
  for (const c of cases) {
    const N = Math.max(1, c.N);
    // K (eq. 33) from the larger balanced load of the two axes: the safer value.
    const cg = MAT.cover.column + 8 + s.dia / 2;
    const Nbal = (0.25 * fcu * Math.max(s.by * (s.bx - cg), s.bx * (s.by - cg))) / 1e3;
    const K = Math.max(0, Math.min(1, (Nuz - N) / Math.max(1, Nuz - Nbal)));
    // Added moment: au = (le/h)²/2000 · K · h, each direction on its own depth.
    const add = (h: number) => ({ K, M: ((Math.pow(le / h, 2) / 2000) * K * h * N) / 1e3 });
    const ax = add(s.bx);
    const ay = add(s.by);
    const emin = (h: number) => (Math.min(20, 0.05 * h) * N) / 1e3;
    const Mx = Math.max(Math.abs(c.Mx) + ax.M, emin(s.bx));
    const My = Math.max(Math.abs(c.My) + ay.M, emin(s.by));
    const c0 = MAT.cover.column + 8 + s.dia / 2;
    const hx = s.bx - c0;
    const hy = s.by - c0;
    const bt = biax((N * 1e3) / (Ac * fcu));
    // Eccentricity is taken about one axis at a time, so the minor moment is the first-order one plus Madd.
    const mx = Math.abs(c.Mx) + ax.M;
    const my = Math.abs(c.My) + ay.M;
    const tries: { axis: 'x' | 'y'; M: number; K: number }[] =
      mx / hx >= my / hy ? [{ axis: 'x', M: Math.max(Mx, mx + bt * (hx / hy) * my), K: ax.K }, { axis: 'y', M: My, K: ay.K }] : [{ axis: 'y', M: Math.max(My, my + bt * (hy / hx) * mx), K: ay.K }, { axis: 'x', M: Mx, K: ax.K }];
    for (const t of tries) {
      const cap = momentCapacity(s, t.axis, N, fcu);
      const u = cap > 0 ? t.M / cap : 99;
      const un = N / Nuz;
      const w = Math.max(u, un);
      if (w > use) {
        use = w;
        worst = { name: c.name, N, M: t.M, cap, axis: t.axis, K: t.K, MaddX: ax.M, MaddY: ay.M, slenderX: le / s.bx, slenderY: le / s.by };
      }
    }
  }
  return { ok: use <= 1 && le / Math.min(s.bx, s.by) <= 60, As, pct: (100 * As) / Ac, govern: worst!, use };
}

/** Bar arrangements tried for a section, lightest first: at least T16, 0.4–4%, 300 mm apart at most. */
export function barOptions(b: number, h: number): { n: number; dia: number }[] {
  const out: { n: number; dia: number; a: number }[] = [];
  const long = Math.max(b, h);
  const min = Math.max(2, Math.ceil((long - 2 * 56) / 250) + 1);
  for (const dia of [16, 20, 25])
    for (let per = min; per <= 8; per++) {
      const clear = (long - 2 * (MAT.cover.column + 8) - per * dia) / Math.max(1, per - 1);
      if (clear < Math.max(40, dia)) break;
      const a = 2 * per * barArea(dia);
      if (a < 0.004 * b * h || a > 0.04 * b * h) continue;
      out.push({ n: 2 * per, dia, a });
    }
  return out.sort((p, q) => p.a - q.a);
}
export const columnLinks = (dia: number) => `${dia >= 25 ? 'R8' : 'R6'}@${Math.min(150, Math.floor((12 * dia) / 25) * 25)}`;
