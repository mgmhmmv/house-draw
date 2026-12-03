/**
 * The design standards the engine works to, with the clause each limit comes from. Shared by the
 * app and the Worker, so the layout the AI proposes is checked against the same numbers the
 * drawings are.
 *
 * Basis: British Standards as called up by the Maldives Approved Document for B1/B2 (BS 6399,
 * BS 8110, BS 8004, BS 5268, BS 5628), and the Approved Documents that apply them to dwellings.
 * Millimetres and degrees unless named otherwise.
 */
export const STD = {
  door: {
    /** AD M vol 1, Table 1.1: clear opening to habitable rooms and the entrance-storey WC. */
    clearHabitable: 775,
    clearMin: 750,
    /** A standard 826 leaf in a 900 opening gives 775 clear (AD M Table 1.1 note). */
    openingHabitable: 900,
    /** Frame, stops, leaf thickness: structural opening less clear width. */
    clearDeduction: 125,
    /** AD M vol 1, M4(2): nib beside the leading edge (good practice in all dwellings). */
    nib: 300,
    /** AD K para 1.24, Diagram 1.8: clear at the bottom of a flight beyond a door's swing. */
    stairClear: 400,
    ref: { swing: 'BS 8300-2 / good practice', wc: 'AD M 1.17d', width: 'AD M Table 1.1', stair: 'AD K 1.24 Diagram 1.8', top: 'AD K 1.20-1.21' },
  },
  /** AD K Table 1.1, private stair; BS 5395-1. */
  stair: { riseMin: 150, riseMax: 220, goingMin: 220, goingMax: 300, pitchMax: 42, twoRGmin: 550, twoRGmax: 700, headroom: 2000, widthMin: 900, ref: 'AD K Table 1.1 / BS 5395-1' },
  /** AD K Diagram 3.1 (BS 6180), single family dwelling. */
  guard: { stairs: 900, balcony: 1100, window: 800, ref: 'AD K Diagram 3.1 / BS 6180' },
  /** AD M Table 1.1: hall widths by door width. */
  hall: { min: 900, at775: 1050, ref: 'AD M Table 1.1' },
  /** Nationally described space standard (2015). */
  room: { singleArea: 7.5, singleWidth: 2.15, doubleArea: 11.5, doubleWidth: 2.75, ceiling: 2.3, ref: 'Nationally described space standard' },
  /** Maldivian approvals ask for openable area of 10% of the floor (more than AD F's 1/20). */
  vent: { openRatio: 1 / 10, ref: '10% ventilation (Maldives approval schedule); AD F' },
  /** AD B vol 1: escape windows from upper-storey habitable rooms. */
  escape: { area: 0.33, min: 450, sillMax: 1100, ref: 'AD B vol 1, 2.10' },
  daylight: { ratio: 0.1, ref: 'BS 8206-2 (glazing ≥ 10% of floor, guide)' },
  dpc: { min: 150, ref: 'BS 8215' },
} as const;

/** Clear opening width a door's structural opening gives (mm). */
export const clearWidth = (openingM: number, style: string) => (style === 'sliding' ? openingM * 500 - 40 : openingM * 1000 - STD.door.clearDeduction);

export interface LayoutRoom {
  name: string;
  category: string;
  x: number;
  y: number;
  w: number;
  d: number;
  /** A bathroom: the bedroom it belongs to. Its only door is from there. */
  attached_to?: string;
}

/** Wall two rooms share (m); 0 when they do not touch along an edge. */
export function sharedEdge(a: LayoutRoom, b: LayoutRoom): number {
  const e = 0.03;
  if (Math.abs(a.x + a.w - b.x) < e || Math.abs(b.x + b.w - a.x) < e) return Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y));
  if (Math.abs(a.y + a.d - b.y) < e || Math.abs(b.y + b.d - a.y) < e) return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  return 0;
}
/** Wall an attached bath needs to its bedroom: an 800 door with room each side. */
export const ATTACHED_EDGE = 1.0;
const COMMON_BATH = /common|guest (wc|toilet|bath)|visitor|powder|shared|public|\bwc\b|toilet/i;

/** Does the brief ask for a bath attached to every bedroom? */
export function wantsAttachedBaths(text: string): boolean {
  const t = text.replace(/\s+/g, ' ');
  if (/\b(no|not|without|don'?t want)\b[^.]{0,20}\b(attached|en-?suite)/i.test(t)) return false;
  const bath = '(?:attach\\w*|en-?suites?|own|private)';
  const all = '(?:every|each|all|both)';
  const room = '(?:bed ?)?rooms?';
  return (
    new RegExp(`${bath}[^.]{0,40}\\b${all}\\b[^.]{0,20}\\b${room}\\b`, 'i').test(t) ||
    new RegExp(`\\b${all}\\b[^.]{0,20}\\b${room}\\b[^.]{0,40}\\b${bath}\\b`, 'i').test(t) ||
    /\b(all|every|each)\b[^.]{0,12}\b(attached|en-?suite)/i.test(t) ||
    /bed ?rooms?,? (all )?with (attached|en-?suite)/i.test(t)
  );
}

/**
 * Which bathroom belongs to which bedroom on a floor (index to index). As named; then, when every
 * bedroom is to have one (or there are at least as many bathrooms as bedrooms, two or more), by the
 * wall they share, each bedroom getting one.
 */
export function attachedBaths(rooms: LayoutRoom[], all = false): Map<number, number> {
  const out = new Map<number, number>();
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const beds = rooms.flatMap((r, i) => (r.category === 'bedroom' ? [i] : []));
  const baths = rooms.flatMap((r, i) => (r.category === 'bathroom' ? [i] : []));
  for (const b of baths) {
    const to = rooms[b].attached_to?.trim();
    if (!to) continue;
    const k = beds.find((i) => same(rooms[i].name, to));
    if (k !== undefined && sharedEdge(rooms[b], rooms[k]) >= 0.85) out.set(b, k);
  }
  for (const b of baths) {
    if (out.has(b) || rooms[b].attached_to === '' || !/attach|en-?suite|master (bath|toilet)/i.test(rooms[b].name)) continue;
    const k = beds.filter((i) => ![...out.values()].includes(i) && sharedEdge(rooms[b], rooms[i]) >= 0.85).sort((p, q) => sharedEdge(rooms[b], rooms[q]) - sharedEdge(rooms[b], rooms[p]))[0];
    if (k !== undefined) out.set(b, k);
  }
  const common = (b: number) => rooms[b].attached_to === '' || (!all && COMMON_BATH.test(rooms[b].name));
  const free = baths.filter((b) => !out.has(b) && !common(b));
  const open = beds.filter((i) => ![...out.values()].includes(i));
  const told = rooms.some((r) => r.attached_to !== undefined);
  if (all || (!told && beds.length >= 2 && baths.filter((b) => !common(b)).length >= beds.length)) {
    // Maximum matching over the walls they share (few rooms: plain augmenting paths).
    const of = new Map<number, number>(); // bedroom → bath
    const tryBath = (b: number, seen: Set<number>): boolean => {
      for (const k of open.filter((i) => sharedEdge(rooms[b], rooms[i]) >= 0.85).sort((p, q) => sharedEdge(rooms[b], rooms[q]) - sharedEdge(rooms[b], rooms[p]))) {
        if (seen.has(k)) continue;
        seen.add(k);
        if (!of.has(k) || tryBath(of.get(k)!, seen)) {
          of.set(k, b);
          return true;
        }
      }
      return false;
    };
    // A bath named as common is used only when a bedroom would go without.
    for (const b of [...free].sort((p, q) => Number(COMMON_BATH.test(rooms[p].name)) - Number(COMMON_BATH.test(rooms[q].name)))) tryBath(b, new Set());
    for (const [k, b] of of) out.set(b, k);
  }
  return out;
}

/** Bedrooms left without a bath of their own, when every one must have it. */
export function attachedProblems(floors: { name: string; rooms: LayoutRoom[] }[]): string[] {
  return floors.flatMap((f) => {
    const m = attachedBaths(f.rooms, true);
    const has = new Set([...m].filter(([b, k]) => sharedEdge(f.rooms[b], f.rooms[k]) >= ATTACHED_EDGE - 0.02).map(([, k]) => k));
    return f.rooms.flatMap((r, i) => (r.category === 'bedroom' && !has.has(i) ? [`${f.name}: "${r.name}" has no attached bathroom. The user wants one for every bedroom: give it its own bathroom sharing at least ${ATTACHED_EDGE.toFixed(1)} m of wall with it, with attached_to "${r.name}".`] : []));
  });
}

/** Room sizes and widths that would fail once built: caught while the layout is still rectangles. */
export function layoutProblems(floors: { name: string; rooms: LayoutRoom[] }[]): string[] {
  const out: string[] = [];
  const f2 = (n: number) => n.toFixed(2);
  const e = 0.02;
  const edge = (a: LayoutRoom, b: LayoutRoom) =>
    Math.abs(a.x + a.w - b.x) < e || Math.abs(b.x + b.w - a.x) < e ? Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) : Math.abs(a.y + a.d - b.y) < e || Math.abs(b.y + b.d - a.y) < e ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) : 0;
  const isStair = (r: LayoutRoom) => /stair/i.test(r.name);
  floors.forEach((f, fi) => {
    const rooms = (f.rooms ?? []).filter((r) => r.w > 0 && r.d > 0);
    // A habitable room is entered from circulation: not through a bathroom, nor off the side of the stair.
    for (const r of rooms) {
      if (!['bedroom', 'office', 'kitchen', 'bathroom', 'utility'].includes(r.category)) continue;
      const from = rooms.filter((o) => o !== r && edge(r, o) >= 1.0 && (o.category === 'hallway' ? !isStair(o) : ['living', 'dining', 'kitchen'].includes(o.category) || (r.category === 'bathroom' && o.category === 'bedroom') || (['kitchen', 'utility'].includes(r.category) && o.category === 'porch') || (r.category === 'utility' && o.category === 'hallway')));
      if (!from.length && rooms.length > 1) out.push(`${f.name}: "${r.name}" has no way in: it needs at least 1.0 m of wall to a hall, living, dining${r.category === 'bathroom' ? ' or its bedroom' : ''} (not only to a stair or a bathroom).`);
    }
    for (const r of rooms) {
      const short = Math.min(r.w, r.d);
      const area = r.w * r.d;
      // Clear sizes: centreline sizes less about half a wall each side.
      const clear = short - 0.17;
      if (r.category === 'bedroom' && (area < STD.room.singleArea + 0.6 || clear < STD.room.singleWidth)) out.push(`${f.name}: "${r.name}" is ${f2(r.w)} × ${f2(r.d)} m; a bedroom needs at least ${STD.room.singleArea} m² and ${STD.room.singleWidth} m clear width (${STD.room.ref}).`);
      if (r.category === 'hallway' && !/stair/i.test(r.name) && clear < STD.hall.min / 1000) out.push(`${f.name}: "${r.name}" is ${f2(short)} m wide; halls need 1.05 m clear (0.90 m minimum), so make it at least 1.2 m (${STD.hall.ref}).`);
      if (r.category === 'bathroom' && clear < 1.35) out.push(`${f.name}: "${r.name}" is ${f2(short)} m wide; a bathroom needs about 1.5 m for the WC access zone (AD M Diagram 1.3).`);
      if (/stair/i.test(r.name) && fi < floors.length - 1) {
        const need = Math.max(r.w, r.d);
        const u = short >= 2.0;
        // Rise 3.2 m in 17+ risers at a 220 going: straight 16 goings + landing, U 8 goings + half landing.
        if (u ? need < 3.0 : need < 4.6 || short < 1.1) out.push(`${f.name}: "${r.name}" ${f2(r.w)} × ${f2(r.d)} m is too small for a compliant stair: at least 2.2 × 3.8 m (U-shape) or 1.1 × 4.8 m (straight) (${STD.stair.ref}).`);
      }
    }
  });
  return out;
}
