import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { LayoutGrid, Maximize2, Minus, Plus } from 'lucide-react';
import type {
  ActiveSheetId,
  BuildingProject,
  CADTool,
  FloorLevel,
  FurnitureItem,
  MEPNode,
  PlotSide,
  Point2D,
  SelectableElementKind,
  SketchStroke,
} from '../../../model/types';
import { uid } from '../../../engine/geometry';
import { arrangePanels, badPanels, movePanels, snapPanel } from '../../../engine/solarMove';
import { getSite, getSolarConfig } from '../../../model/types';
import { setOutline } from '../../../model/siteGeo';
import { cx, toast } from '../../ui';
import { ACCENT, INK, INK_2, INK_3, LINE, MEP_COLOR, PAPER, ROOM_TINT, TEXT, WEIGHT } from '../style';
import { useViewport } from '../useViewport';
import { usePrintMode } from '../printMode';
import { composeSheet, placeDrawing, PAPER as SHEET, type SheetInfo } from '../../../export/sheet';
import { RoofPlan, roofPlanBounds, SewagePlan, sewerLayout, SitePlan, siteBounds } from './sheetPlans';
import { assetFor, type AssetDef } from '../assets/catalog';
import { assetPlan, isOverhead, mepAsset, mepSize, WALL_SIDE_ROT } from '../assets/render';
import { PlanPrims } from '../assets/PlanSymbol';
import { ServicesPlan } from './servicesPlan';
import { doorKeepClear, solveDoors } from '../../../engine/doors';
import { stairGeometry } from '../../../engine/stairs';
import { structuralDesign } from '../../../engine/structure';
import { PIERS, siteLayout } from '../model3d/site';
import { buildFrame } from '../model3d/faces';
import { defaultSections } from '../model3d/project';
import { buildPlanGeometry, dimensionChains, fmtFtIn, fmtMM, nearestWall, openingSymbol, placeRoomTag, roomTag, wallFrame, along, type Vec } from './kernel';

type Mode = 'plan' | 'structure' | 'mep' | 'roof' | 'sewage';
/** The water & electrical plan shows both, or one. */
type MepFilter = 'all' | 'electrical' | 'water';

interface Props {
  model: BuildingProject;
  sheet: ActiveSheetId;
  levelIndex: number;
  tool: CADTool;
  selectedId: string | null;
  onSelect: (id: string | null, kind?: SelectableElementKind) => void;
  onCommit: (next: BuildingProject) => void;
  sketchStrokes: SketchStroke[];
  onAddSketchStroke: (s: SketchStroke) => void;
  traceImageUrl: string | null;
  traceOpacity: number;
  showReference?: boolean;
  svgRef: RefObject<SVGSVGElement | null>;
  /** A library item being placed: the next click on the plan places it. */
  placing?: { def: AssetDef; rotation: number } | null;
  /** Called after an item is placed, with what was placed (so it can be selected). */
  onPlaced?: (id: string, kind: SelectableElementKind) => void;
  /** Title-block details: when given, the plan can be shown on paper (A3, to scale). */
  paperInfo?: SheetInfo | null;
}

const EDITABLE = ['A-101', 'S-101', 'M-101'];
const PAPER_KEY = 'as_paper';
const readPaperPrefs = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(PAPER_KEY) ?? '{}');
  } catch {
    return {};
  }
};

/**
 * A plan sheet. Drawn freely for editing, or on paper: the A3 sheet with its title block and
 * the plan at a true scale, exactly as it prints. Roof and sewage plans are drawings only.
 */
export function PlanCanvas(p: Props) {
  const [prefs, setPrefs] = useState(readPaperPrefs);
  const paperOn = prefs[p.sheet] ?? !EDITABLE.includes(p.sheet);
  const setPaperOn = (v: boolean) => {
    const next = { ...prefs, [p.sheet]: v };
    setPrefs(next);
    try {
      localStorage.setItem(PAPER_KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };
  const printing = usePrintMode();
  const paper = (paperOn || printing) && p.paperInfo ? p.paperInfo : null;
  return <PlanSurface key={paper ? `paper-${p.sheet}` : 'free'} {...p} paper={paper} canPaper={!!p.paperInfo} paperOn={paperOn} setPaperOn={setPaperOn} />;
}

const NS = 'non-scaling-stroke' as const;
const pts = (a: Vec[]) => a.map((p) => `${p.x},${p.y}`).join(' ');
const snap = (v: number, step = 0.05) => Math.round(v / step) * step;
const snapPt = (p: Vec, step = 0.05): Vec => ({ x: snap(p.x, step), y: snap(p.y, step) });
/** Rotation snapping: square angles pull hardest, then 45°, then 15° steps; Shift for free. */
const snapAngle = (deg: number, free: boolean) => {
  const a = ((deg % 360) + 360) % 360;
  if (free) return Math.round(a);
  const near = (step: number, tol: number) => {
    const t = Math.round(a / step) * step;
    return Math.abs(t - a) <= tol ? t % 360 : null;
  };
  return near(90, 8) ?? near(45, 5) ?? Math.round(a / 15) * 15 % 360;
};

/* Drag state while a pointer is down. The model is edited as a draft and committed on release. */
type Drag =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'move'; target: SelectableElementKind; id: string; start: Vec; base: BuildingProject; moved: boolean; side?: PlotSide; run?: [Vec, Vec] }
  | { kind: 'rotate'; target: 'furniture' | 'mep_node'; id: string; center: Vec; base: BuildingProject; angle: number }
  | { kind: 'panel'; target: number | 'array'; index: number; start: Vec; base: BuildingProject; next: BuildingProject | null }
  | { kind: 'gate_handle'; id: string; which: 'a' | 'b' | 'c'; base: BuildingProject; moved: boolean }
  | { kind: 'boundary_pt'; index: number; insert: boolean; base: BuildingProject; moved: boolean }
  | { kind: 'dim'; key: string; base: BuildingProject; moved: boolean }
  | { kind: 'room_rect'; start: Vec }
  | { kind: 'sketch'; points: Vec[] };

const SHEET_BOUNDS = { minX: 0, minY: 0, maxX: SHEET.w, maxY: SHEET.h };

function PlanSurface(p: Props & { paper: SheetInfo | null; canPaper: boolean; paperOn: boolean; setPaperOn: (v: boolean) => void }) {
  const mode: Mode = p.sheet === 'S-101' ? 'structure' : p.sheet === 'M-101' ? 'mep' : p.sheet === 'R-101' ? 'roof' : p.sheet === 'D-101' ? 'sewage' : 'plan';
  const paper = p.paper;
  const readOnly = !!paper || mode === 'roof' || mode === 'sewage';
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<BuildingProject | null>(null);
  const model = draft ?? p.model;
  const levelIndex = mode === 'roof' ? model.levels.length - 1 : p.levelIndex;
  const level: FloorLevel = model.levels[levelIndex] ?? model.levels[0];
  const below: FloorLevel | null = levelIndex > 0 && mode !== 'roof' && mode !== 'sewage' && !paper ? model.levels[levelIndex - 1] : null;
  const sewer = useMemo(() => (mode === 'sewage' ? sewerLayout(model, level) : null), [mode, model, level]);

  const geo = useMemo(() => buildPlanGeometry(level), [level]);
  const ghostGeo = useMemo(() => (below ? buildPlanGeometry(below) : null), [below]);
  const chains = useMemo(() => (mode === 'plan' ? dimensionChains(level, geo, model.site ? siteLayout(model).plot : null, model.dimOffsets) : []), [mode, level, geo, model]);
  const overBeams = useMemo(() => (mode === 'structure' ? (structuralDesign(model).beams[levelIndex] ?? []) : []), [mode, model, levelIndex]);
  const symbols = useMemo(
    () => level.openings.flatMap((o) => (geo.frames.get(o.wallId) ? [openingSymbol(geo.frames.get(o.wallId)!, o)] : [])),
    [level.openings, geo]
  );

  const siteKey = model.site ? JSON.stringify(model.site) : '';
  const fitBounds = useMemo(() => {
    const own = (() => {
      if (mode === 'roof') return roofPlanBounds(model);
      if (sewer) return sewer.bounds;
      const b = geo.bounds;
      const m = mode === 'plan' ? 2.6 : 1.8;
      return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
    })();
    // With a site, every plan shows the whole plot (one scale and position for the set).
    const sb = mode !== 'roof' ? siteBounds(model) : null;
    return sb ? { minX: Math.min(own.minX, sb.minX), minY: Math.min(own.minY, sb.minY), maxX: Math.max(own.maxX, sb.maxX), maxY: Math.max(own.maxY, sb.maxY) } : own;
    // Fit to the first level's footprint so switching levels keeps the view still.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.levelIndex === 0 ? geo.bounds : null, mode, mode === 'roof' ? model : null, sewer, siteKey]);

  // On paper: the plan at a true scale on the A3 sheet.
  // The sheet is filled by what is really drawn (measured), not by a guessed margin round the plan.
  const worldRef = useRef<SVGGElement>(null);
  const [drawn, setDrawn] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  useLayoutEffect(() => {
    if (!paper || !worldRef.current) return;
    const b = worldRef.current.getBBox();
    if (b.width < 0.5 || b.height < 0.5) return;
    const next = { minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height };
    setDrawn((cur) => (cur && Math.max(Math.abs(cur.minX - next.minX), Math.abs(cur.minY - next.minY), Math.abs(cur.maxX - next.maxX), Math.abs(cur.maxY - next.maxY)) < 0.02 ? cur : next));
  }, [paper, model, mode, levelIndex]);
  const layout = useMemo(() => {
    if (!paper) return null;
    const pl = placeDrawing(drawn ?? fitBounds, 40);
    const { m, x0, y0 } = pl;
    const frame = composeSheet(null, paper, { scale: pl.scale }).svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    return { m, x0, y0, frame };
  }, [paper, fitBounds, drawn]);
  const vp = useViewport(surfaceRef, layout ? SHEET_BOUNDS : fitBounds, layout ? 24 : 72, layout ? { kMin: 0.25, kMax: 80, oneFingerPan: true } : { oneFingerPan: readOnly });
  const { tx, ty } = vp.view;
  // Screen pixels per metre of the plan (on paper, through the sheet's scale).
  const k = layout ? vp.view.k * layout.m : vp.view.k;
  // Text and symbol sizes: real paper sizes when printing or on paper, kept readable on screen otherwise.
  const print = usePrintMode();
  const kText = print || layout ? 1e6 : k;
  // Boundary lengths sit just outside the property line, or past the dimension strings where those
  // run outside it on that side (they never share a line).
  const boundaryLenOff = useCallback(
    (m: Vec, n: Vec) => {
      if (Math.abs(n.x) > 0.95 || Math.abs(n.y) > 0.95) {
        const side = Math.abs(n.y) > Math.abs(n.x) ? (n.y < 0 ? 'top' : 'bottom') : n.x < 0 ? 'left' : 'right';
        const c = chains.find((x) => x.side === side);
        if (c) {
          const lineAt = side === 'top' || side === 'bottom' ? m.y : m.x;
          const sgn = side === 'top' || side === 'left' ? -1 : 1;
          const beyond = Math.max((c.at - lineAt) * sgn, (c.overallAt - lineAt) * sgn);
          if (beyond > -0.35) return beyond + 0.6;
        }
      }
      return 0.32;
    },
    [chains]
  );
  // What is already written on the plan (door and window marks, stair notes, extract fans), so
  // room names, ventilation notes and power marks are placed clear of it and of each other.
  const fixedMarks = useMemo(() => {
    const out: Box[] = [];
    for (const sym of symbols) {
      const f = geo.frames.get(sym.opening.wallId);
      if (!f || !sym.opening.label) continue;
      const at = openingTagAt(sym, f, level.rooms);
      out.push({ x0: at.x - 0.22, x1: at.x + 0.22, y0: at.y - 0.18, y1: at.y + 0.18 });
    }
    for (const st of level.stairs) out.push(stairLabel(st, level.floorToFloorHeight).box);
    for (const n of level.mepNodes.filter((x) => x.label === 'EF')) out.push({ x0: n.position.x - 0.16, x1: n.position.x + 0.16, y0: n.position.y - 0.16, y1: n.position.y + 0.16 });
    return out;
  }, [symbols, geo, level]);
  const vents = useMemo(() => (mode === 'plan' ? ventLayout(level, fixedMarks) : []), [mode, level, fixedMarks]);
  const ventMarks = useMemo(() => vents.flatMap((v) => [...v.duct, ...(v.label ? [v.label.box] : [])]), [vents]);
  // Screen text never goes below a readable size, so names are placed at the size they are drawn;
  // the zoom is rounded so placement settles rather than following every frame.
  const kq = kText >= 1e5 ? 1e6 : Math.pow(1.25, Math.round(Math.log(kText) / Math.log(1.25)));
  const tags = useMemo(() => {
    const blocks: { x0: number; y0: number; x1: number; y1: number }[] = [...fixedMarks, ...ventMarks];
    for (const f of level.furniture) {
      const q = Math.abs(Math.round((f.rotation ?? 0) / 90)) % 2 === 1;
      const w = (q ? f.depth : f.width) / 2;
      const d = (q ? f.width : f.depth) / 2;
      blocks.push({ x0: f.position.x - w, x1: f.position.x + w, y0: f.position.y - d, y1: f.position.y + d });
    }
    for (const st of [...level.stairs, ...(levelIndex > 0 ? model.levels[levelIndex - 1].stairs : [])]) {
      const g = stairGeometry(st);
      blocks.push({ x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1 });
    }
    for (const q of doorKeepClear(level)) blocks.push({ x0: q.x - 0.08, x1: q.x + 0.08, y0: q.y - 0.08, y1: q.y + 0.08 });
    return level.rooms.map((r) => {
      const t = roomTag(r);
      const sc = Math.min(1, Math.max(0.65, t.room_w / 2.6));
      const size = clearSize(r, level.walls);
      const nameSize = Math.max(TEXT.roomName * sc, 11 / kq);
      const areaSize = Math.max(TEXT.roomArea * sc, 9.5 / kq);
      const sizeText = size ? `${fmtMM(size.w)} × ${fmtMM(size.d)}` : '';
      const w = Math.max(r.name.length * nameSize * 0.62, sizeText.length * areaSize * 0.56, 0.8) + 0.08;
      // The tag's text runs from a name's cap height above `at` to the size line below it.
      const top = nameSize * 0.95;
      const bottom = areaSize * (size ? 2.75 : 1.5);
      const c = placeRoomTag({ ...t, at: { x: t.at.x, y: t.at.y + (bottom - top) / 2 } }, blocks, w, top + bottom);
      return { ...t, size, at: { x: c.x, y: c.y - (bottom - top) / 2 } };
    });
  }, [level, levelIndex, model.levels, fixedMarks, ventMarks, kq]);
  // Room names on the services plan: quiet, and where no fitting stands.
  const serviceNames = useMemo(() => {
    if (mode !== 'mep') return [];
    const busy = level.mepNodes.filter((n) => n.kind !== 'solar_pv').map((n) => n.position);
    return tags.map((t) => {
      const size = Math.min(0.24, (t.room_w * 0.9) / Math.max(4, t.room.name.length * 0.6));
      const xs = t.room.polygon.map((p) => p.x);
      const ys = t.room.polygon.map((p) => p.y);
      const cx2 = (Math.min(...xs) + Math.max(...xs)) / 2;
      const h = Math.max(...ys) - Math.min(...ys);
      const half = t.room.name.length * size * 0.3;
      const w = Math.max(...xs) - Math.min(...xs);
      const lights = level.mepNodes.filter((n) => n.kind === 'light_ceiling').map((n) => n.position);
      let best = { x: cx2, y: (Math.min(...ys) + Math.max(...ys)) / 2, s: Infinity };
      for (const f of [0.68, 0.32, 0.78, 0.22, 0.5])
        for (const g of [0, -0.12, 0.12, -0.24, 0.24]) {
          const x = cx2 + g * w;
          const y = Math.min(...ys) + h * f;
          if (x - half < Math.min(...xs) + 0.1 || x + half > Math.max(...xs) - 0.1) continue;
          const near = (b: { x: number; y: number }, m: number) => Math.abs(b.x - x) < half + m && Math.abs(b.y + 0 - (y - size * 0.3)) < size * 0.6 + m;
          const s = busy.filter((b) => near(b, 0.3)).length * 3 + lights.filter((b) => near(b, 0.25)).length * 3 + Math.abs(g) + Math.abs(f - 0.6) * 0.5;
          if (s < best.s) best = { x, y, s };
        }
      return { text: t.room.name, x: best.x, y: best.y, size };
    });
  }, [mode, level, tags]);

  const [hover, setHover] = useState<Vec | null>(null);
  const [wallStart, setWallStart] = useState<Vec | null>(null);
  const [measure, setMeasure] = useState<{ a: Vec; b: Vec | null } | null>(null);
  const [mepFilter, setMepFilter] = useState<MepFilter>('all');
  const drag = useRef<Drag | null>(null);
  // Touch: an item moves only after a press-and-hold, so panning or pinching over a wall can
  // never drag it by accident.
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const cancelHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  };
  const [, force] = useState(0);

  useEffect(() => {
    setWallStart(null);
    setMeasure(null);
  }, [p.tool, p.levelIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWallStart(null);
        setMeasure(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ── Snapping ────────────────────────────────────────────────────── */

  const snapTol = 12 / k;
  const smartSnap = useCallback(
    (raw: Vec, from?: Vec | null): Vec => {
      // Endpoints first, then orthogonal lock from the previous point, then the 50 mm grid.
      for (const w of level.walls) for (const e of [w.start, w.end]) if (Math.hypot(e.x - raw.x, e.y - raw.y) < snapTol) return { ...e };
      let q = snapPt(raw);
      if (from) {
        const dx = Math.abs(q.x - from.x);
        const dy = Math.abs(q.y - from.y);
        if (dy < dx * 0.12) q = { x: q.x, y: from.y };
        else if (dx < dy * 0.12) q = { x: from.x, y: q.y };
      }
      return q;
    },
    [level.walls, snapTol]
  );

  /* ── Editing helpers ─────────────────────────────────────────────── */

  const edit = (fn: (lvl: FloorLevel, m: BuildingProject) => void) => {
    const next = structuredClone(p.model);
    const lvl = next.levels[p.levelIndex] ?? next.levels[0];
    const had = new Set(lvl.openings.map((o) => o.id));
    fn(lvl, next);
    // A door just put in is hung by the standards (into the room, clear of furniture and other
    // doors), not left facing whichever way its wall happened to be drawn.
    const fresh = new Set(lvl.openings.filter((o) => o.kind === 'door' && !had.has(o.id)).map((o) => o.id));
    if (fresh.size) {
      const i = next.levels.indexOf(lvl);
      lvl.openings = solveDoors(lvl, i > 0 ? next.levels[i - 1] : null, { only: fresh }).openings;
    }
    p.onCommit(next);
  };
  const wallHeight = level.floorToFloorHeight - level.slabThickness;

  const addWall = (a: Vec, b: Vec) =>
    edit((lvl) =>
      lvl.walls.push({ id: uid('w'), start: a, end: b, thickness: 0.23, height: wallHeight, isExterior: true, isLoadBearing: true, material: 'cinder_block' })
    );

  const moveDraft = (d: Extract<Drag, { kind: 'move' }>, cur: Vec) => {
    const dx = snap(cur.x - d.start.x);
    const dy = snap(cur.y - d.start.y);
    const next = structuredClone(d.base);
    const lvl = next.levels[p.levelIndex] ?? next.levels[0];
    const shift = (q: Point2D) => ({ x: q.x + dx, y: q.y + dy });
    if (d.target === 'furniture') {
      const f = lvl.furniture.find((x) => x.id === d.id);
      if (f) f.position = shift(f.position);
    } else if (d.target === 'column') {
      const c = lvl.columns.find((x) => x.id === d.id);
      if (c) c.position = shift(c.position);
    } else if (d.target === 'mep_node') {
      const n = lvl.mepNodes.find((x) => x.id === d.id);
      if (n) n.position = shift(n.position);
    } else if (d.target === 'wall') {
      const w = lvl.walls.find((x) => x.id === d.id);
      if (w) {
        // Walls slide across their own axis only, and drag connected wall ends along.
        const f = wallFrame(w);
        const off = dx * f.n.x + dy * f.n.y;
        const mv = { x: snap(f.n.x * off), y: snap(f.n.y * off) };
        const s0 = { ...w.start };
        const e0 = { ...w.end };
        for (const o of lvl.walls) {
          if (o.id === w.id) continue;
          for (const end of ['start', 'end'] as const) {
            const q = o[end];
            if ((Math.abs(q.x - s0.x) < 0.02 && Math.abs(q.y - s0.y) < 0.02) || (Math.abs(q.x - e0.x) < 0.02 && Math.abs(q.y - e0.y) < 0.02))
              o[end] = { x: q.x + mv.x, y: q.y + mv.y };
          }
        }
        w.start = { x: s0.x + mv.x, y: s0.y + mv.y };
        w.end = { x: e0.x + mv.x, y: e0.y + mv.y };
      }
    } else if (d.target === 'gate') {
      // A gate slides along the boundary, and round a corner onto another side.
      const site = getSite(next);
      const P = site.plot;
      const dist: [PlotSide, number][] = [
        ['N', Math.abs(cur.y - P.y)],
        ['S', Math.abs(cur.y - (P.y + P.d))],
        ['W', Math.abs(cur.x - P.x)],
        ['E', Math.abs(cur.x - (P.x + P.w))],
      ];
      const side = dist.sort((a, b) => a[1] - b[1])[0][0];
      const ns = side === 'N' || side === 'S';
      const L = ns ? P.w : P.d;
      const g0 = site.gates.find((g) => `gate:${g.id}` === d.id);
      if (g0) {
        // By how far it was dragged on its own side; placed under the pointer once it turns a corner.
        const raw = side === g0.side ? g0.at + (ns ? dx : dy) : ns ? cur.x - P.x : cur.y - P.y;
        const half = (Math.max(0.8, g0.width) + 0.7 + (g0.pedestrianWidth > 0 ? g0.pedestrianWidth + 0.6 : 0)) / 2 + 0.2;
        const at = Math.round(Math.min(L - half, Math.max(half, raw)) * 20) / 20;
        next.site = { ...site, gates: site.gates.map((g) => (g.id === g0.id ? { ...g, side, at } : g)) };
      }
    } else if (d.target === 'boundary' && d.run) {
      // A boundary wall moves its straight run of the outline in or out, square to itself.
      const site = getSite(d.base);
      const pts = siteLayout(d.base).outline.map((q) => ({ ...q }));
      const [ra, rb] = d.run;
      const m = { x: (ra.x + rb.x) / 2, y: (ra.y + rb.y) / 2 };
      const distTo = (a: Vec, b: Vec) => {
        const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
        const t = Math.max(0, Math.min(1, ((m.x - a.x) * (b.x - a.x) + (m.y - a.y) * (b.y - a.y)) / L2));
        return Math.hypot(m.x - (a.x + (b.x - a.x) * t), m.y - (a.y + (b.y - a.y) * t));
      };
      let i = 0;
      pts.forEach((q, j) => {
        if (distTo(q, pts[(j + 1) % pts.length]) < distTo(pts[i], pts[(i + 1) % pts.length])) i = j;
      });
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
      const off = snap(dx * n.x + dy * n.y);
      for (const q of [a, b]) {
        q.x += n.x * off;
        q.y += n.y * off;
      }
      next.site = setOutline(site, pts);
    } else if (d.target === 'section') {
      // A section cut slides across itself; drawn-in defaults are kept from then on.
      if (!next.sections.some((x) => x.id === d.id)) next.sections = defaultSections(next).map((x) => ({ ...x, start: { ...x.start }, end: { ...x.end } }));
      const sec = next.sections.find((x) => x.id === d.id);
      if (sec) {
        const L = Math.hypot(sec.end.x - sec.start.x, sec.end.y - sec.start.y) || 1;
        const n = { x: -(sec.end.y - sec.start.y) / L, y: (sec.end.x - sec.start.x) / L };
        const off = snap(dx * n.x + dy * n.y);
        sec.start = { x: sec.start.x + n.x * off, y: sec.start.y + n.y * off };
        sec.end = { x: sec.end.x + n.x * off, y: sec.end.y + n.y * off };
      }
    } else if (d.target === 'opening') {
      const o = lvl.openings.find((x) => x.id === d.id);
      const w = o && lvl.walls.find((x) => x.id === o.wallId);
      if (o && w) {
        const f = wallFrame(w);
        const rel = { x: cur.x - w.start.x, y: cur.y - w.start.y };
        const s = rel.x * f.dir.x + rel.y * f.dir.y;
        const half = o.width / 2 / f.length;
        o.offset = Math.min(1 - half, Math.max(half, snap(s, 0.05) / f.length));
      }
    }
    return next;
  };

  /* ── Placing library items ───────────────────────────────────────── */

  type Placement = { kind: 'item'; pos: Vec; rot: number } | { kind: 'opening'; wall: (typeof level.walls)[number]; s: number; f: ReturnType<typeof wallFrame> };
  const placementAt = (raw: Vec): Placement | null => {
    const pl = p.placing;
    if (!pl) return null;
    const def = pl.def;
    if (def.opening) {
      const hit = nearestWall(level, raw, 0.8);
      if (!hit) return null;
      const f = wallFrame(hit.wall);
      const half = def.w / 2;
      return { kind: 'opening', wall: hit.wall, f, s: Math.min(f.length - half, Math.max(half, snap(hit.t * f.length))) };
    }
    if (def.mount === 'wall') {
      // Back against the nearest wall face, on the side the pointer is on.
      const hit = nearestWall(level, raw, 1.2);
      if (hit) {
        const f = wallFrame(hit.wall);
        const s0 = Math.min(f.length - def.w / 2, Math.max(def.w / 2, snap(hit.t * f.length)));
        const rel = { x: raw.x - hit.wall.start.x, y: raw.y - hit.wall.start.y };
        const side = rel.x * f.n.x + rel.y * f.n.y >= 0 ? 1 : -1;
        const pos = along(f, s0, side * (hit.wall.thickness / 2 + def.d / 2 + 0.005));
        const nx = f.n.x * side;
        const ny = f.n.y * side;
        return { kind: 'item', pos, rot: Math.round((Math.atan2(-nx, ny) * 180) / Math.PI + 360) % 360 };
      }
    }
    return { kind: 'item', pos: snapPt(raw), rot: pl.rotation };
  };

  const place = (raw: Vec) => {
    const pl = p.placing;
    const at = placementAt(raw);
    if (!pl || !at) return;
    const def = pl.def;
    // A user-made object travels with the project.
    const keep = (m: BuildingProject) => {
      if (def.custom) m.customAssets = { ...(m.customAssets ?? {}), [def.id]: def.custom as never };
    };
    if (at.kind === 'opening' && def.opening) {
      const o = def.opening;
      edit((lvl) =>
        lvl.openings.push({
          id: uid('op'),
          wallId: at.wall.id,
          kind: o.kind,
          style: o.style,
          offset: at.s / at.f.length,
          width: def.w,
          height: o.height,
          sillHeight: o.sill,
          swingDirection: 1,
          label: `${o.kind === 'door' ? 'D' : 'W'}${lvl.openings.filter((x) => x.kind === o.kind).length + 1}`,
        })
      );
      p.onPlaced?.('', 'opening');
    } else if (at.kind === 'item' && def.mep) {
      const m = def.mep;
      const id = uid('mep');
      edit((lvl, mm) => {
        lvl.mepNodes.push({ id, kind: m.kind, system: m.system, position: at.pos, wattage: m.wattage, model: def.id, rotation: at.rot, label: def.name });
        keep(mm);
      });
      p.onPlaced?.(id, 'mep_node');
    } else if (at.kind === 'item') {
      const id = uid('f');
      edit((lvl, mm) => {
        lvl.furniture.push({ id, type: def.id, position: at.pos, rotation: at.rot, width: def.w, depth: def.d });
        keep(mm);
      });
      p.onPlaced?.(id, 'furniture');
    }
  };

  /* ── Pointer handling ────────────────────────────────────────────── */

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const panelEl = mode === 'roof' ? ((e.target as Element).closest('[data-panel]') as SVGElement | null) : null;
    if (panelEl) {
      const index = Number(panelEl.dataset.panel);
      drag.current = { kind: 'panel', target: e.shiftKey ? 'array' : index, index, start: vp.toWorld(e.clientX, e.clientY), base: p.model, next: null };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    if (readOnly) {
      // Drawings only: a drag moves the sheet (touch panning is the viewport's own).
      if (e.pointerType === 'touch') return;
      drag.current = { kind: 'pan', x: e.clientX, y: e.clientY };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    const raw = vp.toWorld(e.clientX, e.clientY);
    const target = (e.target as Element).closest('[data-kind]') as SVGElement | null;
    const hitKind = target?.dataset.kind as SelectableElementKind | undefined;
    const hitId = target?.dataset.id;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);

    if (p.placing) {
      place(raw);
      return;
    }

    // Dimension strings and boundary lengths: drag square to the line to move it in or out.
    const dh = (e.target as Element).closest('[data-dim]') as SVGElement | null;
    if (dh && p.tool === 'select' && !readOnly) {
      drag.current = { kind: 'dim', key: dh.dataset.dim!, base: p.model, moved: false };
      return;
    }

    // Corners and mid-points of the selected boundary: drag a corner to move it (double-click
    // to remove it), drag a mid-point to bend that straight run with a new corner.
    const bp = (e.target as Element).closest('[data-boundary-pt]') as SVGElement | null;
    if (bp && p.selectedId === 'boundary') {
      const index = Number(bp.dataset.boundaryPt);
      const insert = bp.dataset.insert === '1';
      if (!insert && e.detail === 2) {
        const pts = siteLayout(p.model).outline;
        if (pts.length > 3) {
          const next = structuredClone(p.model);
          next.site = setOutline(getSite(next), pts.filter((_, i) => i !== index));
          p.onCommit(next);
        }
        return;
      }
      drag.current = { kind: 'boundary_pt', index, insert, base: p.model, moved: false };
      return;
    }

    // Size handles of the selected gate.
    const gh = (e.target as Element).closest('[data-gate-handle]') as SVGElement | null;
    if (gh && p.selectedId?.startsWith('gate:')) {
      drag.current = { kind: 'gate_handle', id: p.selectedId, which: gh.dataset.gateHandle as 'a' | 'b' | 'c', base: p.model, moved: false };
      return;
    }

    // Rotation handle of the selected item.
    const rotHandle = (e.target as Element).closest('[data-rotate]') as SVGElement | null;
    if (rotHandle && p.selectedId) {
      const f = level.furniture.find((x) => x.id === p.selectedId);
      const n = level.mepNodes.find((x) => x.id === p.selectedId);
      const it = f ?? n;
      if (it) {
        drag.current = { kind: 'rotate', target: f ? 'furniture' : 'mep_node', id: it.id, center: { ...it.position }, base: p.model, angle: (f ? f.rotation : n?.rotation) ?? 0 };
        return;
      }
    }

    switch (p.tool) {
      case 'select': {
        if (hitKind && hitId) {
          p.onSelect(hitId, hitKind);
          const movable = ['furniture', 'column', 'mep_node', 'wall', 'opening', 'gate', 'boundary', 'section'].includes(hitKind);
          const side = target?.dataset.side as PlotSide | undefined;
          const ds = target?.dataset;
          const run: [Vec, Vec] | undefined = ds?.ax ? [{ x: Number(ds.ax), y: Number(ds.ay) }, { x: Number(ds.bx), y: Number(ds.by) }] : undefined;
          if (movable && e.pointerType === 'touch') {
            drag.current = { kind: 'pan', x: e.clientX, y: e.clientY };
            cancelHold();
            const base = p.model;
            const target = hitKind;
            const id = hitId;
            hold.current = {
              x: e.clientX,
              y: e.clientY,
              timer: window.setTimeout(() => {
                hold.current = null;
                if (drag.current?.kind !== 'pan' || vp.touches() !== 1) return;
                drag.current = { kind: 'move', target, id, start: raw, base, moved: false, side, run };
                navigator.vibrate?.(12);
                force((n) => n + 1);
              }, 420),
            };
          } else drag.current = movable ? { kind: 'move', target: hitKind, id: hitId, start: raw, base: p.model, moved: false, side, run } : { kind: 'pan', x: e.clientX, y: e.clientY };
        } else {
          p.onSelect(null);
          drag.current = { kind: 'pan', x: e.clientX, y: e.clientY };
        }
        return;
      }
      case 'wall': {
        const q = smartSnap(raw, wallStart);
        if (!wallStart) setWallStart(q);
        else if (Math.hypot(q.x - wallStart.x, q.y - wallStart.y) > 0.2) {
          addWall(wallStart, q);
          setWallStart(q);
        }
        return;
      }
      case 'room_rect':
        drag.current = { kind: 'room_rect', start: smartSnap(raw) };
        return;
      case 'door':
      case 'window': {
        const hit = nearestWall(level, raw, 0.8);
        if (!hit) return;
        const isDoor = p.tool === 'door';
        const width = isDoor ? 0.9 : 1.5;
        const f = wallFrame(hit.wall);
        const half = width / 2 / f.length;
        edit((lvl) =>
          lvl.openings.push({
            id: uid('op'),
            wallId: hit.wall.id,
            kind: isDoor ? 'door' : 'window',
            style: isDoor ? 'single' : 'casement',
            offset: Math.min(1 - half, Math.max(half, snap(hit.t * f.length) / f.length)),
            width,
            height: isDoor ? 2.15 : 1.35,
            sillHeight: isDoor ? 0 : 0.9,
            swingDirection: 1,
            label: `${isDoor ? 'D' : 'W'}${lvl.openings.filter((o) => o.kind === (isDoor ? 'door' : 'window')).length + 1}`,
          })
        );
        return;
      }
      case 'column': {
        const q = smartSnap(raw);
        edit((lvl) => lvl.columns.push({ id: uid('col'), position: q, width: 0.3, depth: 0.3, label: `C${lvl.columns.length + 1}`, footingSize: 1.2, rebarSpec: '4Ø16 + Ø8@150' }));
        return;
      }
      case 'measure': {
        const q = smartSnap(raw, measure?.b === null ? measure.a : null);
        if (!measure || measure.b) setMeasure({ a: q, b: null });
        else setMeasure({ a: measure.a, b: q });
        return;
      }
      default:
        if (p.tool.startsWith('sketch')) drag.current = { kind: 'sketch', points: [raw] };
    }
  };

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const raw = vp.toWorld(e.clientX, e.clientY);
    const d = drag.current;
    if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 6) cancelHold();
    // A second finger turns any move or turn into a pinch: drop the edit, nothing changes.
    if ((d?.kind === 'move' || d?.kind === 'rotate') && vp.touches() > 1) {
      drag.current = null;
      setDraft(null);
      return;
    }
    if (d?.kind === 'pan') {
      // Two fingers down is a pinch: the viewport zooms, so this pan must not fight it.
      if (vp.touches() > 1) {
        drag.current = { ...d, x: e.clientX, y: e.clientY };
        return;
      }
      vp.panBy(e.clientX - d.x, e.clientY - d.y);
      drag.current = { ...d, x: e.clientX, y: e.clientY };
      return;
    }
    if (d?.kind === 'panel') {
      if (vp.touches() > 1) {
        drag.current = null;
        setDraft(null);
        return;
      }
      // On paper the pointer is in sheet millimetres.
      const u = layout ? layout.m : 1;
      let dx = (raw.x - d.start.x) / u;
      let dy = (raw.y - d.start.y) / u;
      if (!d.next && Math.hypot(dx, dy) * k < 4) return;
      if (d.target !== 'array' && !e.altKey) ({ dx, dy } = snapPanel(d.base, d.index, dx, dy));
      d.next = { ...d.base, solar: movePanels(d.base, d.target, dx, dy) };
      setDraft(d.next);
      return;
    }
    if (readOnly) return;
    if (d?.kind === 'rotate') {
      // 0° = handle straight up (north); clockwise like SVG rotate().
      const ang = snapAngle((Math.atan2(raw.x - d.center.x, -(raw.y - d.center.y)) * 180) / Math.PI, e.shiftKey);
      d.angle = ang;
      const next = structuredClone(d.base);
      const lvl = next.levels[p.levelIndex] ?? next.levels[0];
      if (d.target === 'furniture') {
        const f = lvl.furniture.find((x) => x.id === d.id);
        if (f) f.rotation = ang;
      } else {
        const n = lvl.mepNodes.find((x) => x.id === d.id);
        if (n) n.rotation = ang;
      }
      setDraft(next);
      return;
    }
    if (d?.kind === 'dim') {
      d.moved = true;
      setDraft(moveDim(d.base, d.key, raw, geo.bounds));
      return;
    }
    if (d?.kind === 'boundary_pt') {
      d.moved = true;
      setDraft(moveBoundaryPoint(d.base, d.index, d.insert, { x: snap(raw.x), y: snap(raw.y) }));
      return;
    }
    if (d?.kind === 'gate_handle') {
      d.moved = true;
      setDraft(resizeGate(d.base, d.id, d.which, raw));
      return;
    }
    if (d?.kind === 'move') {
      if (!d.moved && Math.hypot(raw.x - d.start.x, raw.y - d.start.y) * k < 4) return;
      d.moved = true;
      setDraft(moveDraft(d, raw));
      return;
    }
    if (d?.kind === 'sketch') {
      const last = d.points[d.points.length - 1];
      if (Math.hypot(raw.x - last.x, raw.y - last.y) * k > 3) {
        d.points.push(raw);
        force((n) => n + 1);
      }
      return;
    }
    setHover(p.tool === 'wall' ? smartSnap(raw, wallStart) : p.tool === 'measure' ? smartSnap(raw, measure && !measure.b ? measure.a : null) : p.tool === 'room_rect' || p.tool === 'column' ? smartSnap(raw) : raw);
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    cancelHold();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const raw = vp.toWorld(e.clientX, e.clientY);
    if (d.kind === 'panel') {
      setDraft(null);
      if (!d.next) return;
      const was = badPanels(d.base);
      const now = badPanels(d.next);
      const worse = d.target === 'array' ? now.size > was.size : now.has(d.index);
      if (worse) toast(now.get(d.target === 'array' ? [...now.keys()][0] : d.index) === 'overlap' ? 'Panels would overlap, so it went back' : 'A panel would cross a hip, ridge or eave, so it went back');
      else p.onCommit(d.next);
      return;
    }
    if (d.kind === 'dim') {
      if (d.moved) p.onCommit(moveDim(d.base, d.key, raw, geo.bounds));
      setDraft(null);
      return;
    }
    if (d.kind === 'boundary_pt') {
      if (d.moved) p.onCommit(moveBoundaryPoint(d.base, d.index, d.insert, { x: snap(raw.x), y: snap(raw.y) }));
      setDraft(null);
      return;
    }
    if (d.kind === 'gate_handle') {
      if (d.moved) p.onCommit(resizeGate(d.base, d.id, d.which, raw));
      setDraft(null);
      return;
    }
    if (d.kind === 'rotate') {
      if (draft) p.onCommit(draft);
      setDraft(null);
    } else if (d.kind === 'move' && d.moved) {
      p.onCommit(moveDraft(d, raw));
      setDraft(null);
    } else if (d.kind === 'room_rect') {
      const b = smartSnap(raw);
      const [x1, x2] = [Math.min(d.start.x, b.x), Math.max(d.start.x, b.x)];
      const [y1, y2] = [Math.min(d.start.y, b.y), Math.max(d.start.y, b.y)];
      if (x2 - x1 >= 0.8 && y2 - y1 >= 0.8) {
        const c = [
          { x: x1, y: y1 },
          { x: x2, y: y1 },
          { x: x2, y: y2 },
          { x: x1, y: y2 },
        ];
        edit((lvl) => {
          // Only add walls where none already run along that edge.
          for (let i = 0; i < 4; i++) {
            const a = c[i];
            const bb = c[(i + 1) % 4];
            const exists = lvl.walls.some((w) => {
              const on = (q: Vec) => nearestWall({ ...lvl, walls: [w] }, q, 0.05);
              return on(a) && on(bb) && on({ x: (a.x + bb.x) / 2, y: (a.y + bb.y) / 2 });
            });
            if (!exists)
              lvl.walls.push({ id: uid('w'), start: a, end: bb, thickness: 0.15, height: wallHeight, isExterior: false, isLoadBearing: false, material: 'cinder_block' });
          }
          lvl.rooms.push({ id: uid('rm'), name: `Room ${lvl.rooms.length + 1}`, category: 'living', polygon: c, finish: 'porcelain', ceilingHeight: 3 });
        });
      }
    } else if (d.kind === 'sketch' && d.points.length > 1) {
      const kind = p.tool === 'sketch_door' ? 'door' : p.tool === 'sketch_window' ? 'window' : 'wall';
      p.onAddSketchStroke({ id: uid('sk'), kind, points: d.points });
    }
    force((n) => n + 1);
  };

  const onDoubleClick = () => setWallStart(null);

  /* ── Derived drawing bits ────────────────────────────────────────── */

  const sel = p.selectedId;
  const showText = (size: number) => !!(print || layout) || size * k >= 7;
  const roomDrag = drag.current?.kind === 'room_rect' ? drag.current : null;
  const sketchDrag = drag.current?.kind === 'sketch' ? drag.current : null;
  const openingPreview =
    hover && (p.tool === 'door' || p.tool === 'window')
      ? (() => {
          const hit = nearestWall(level, hover, 0.8);
          if (!hit) return null;
          const f = wallFrame(hit.wall);
          const width = p.tool === 'door' ? 0.9 : 1.5;
          const half = width / 2 / f.length;
          return openingSymbol(f, {
            id: 'preview',
            wallId: hit.wall.id,
            kind: p.tool,
            style: p.tool === 'door' ? 'single' : 'casement',
            offset: Math.min(1 - half, Math.max(half, snap(hit.t * f.length) / f.length)),
            width,
            height: 2,
            sillHeight: 0,
            swingDirection: 1,
          });
        })()
      : null;

  const wallsFaded = mode === 'mep' || mode === 'sewage' ? 0.35 : 1;
  const cursor = readOnly ? 'grab' : p.placing ? 'copy' : p.tool === 'select' ? (drag.current?.kind === 'pan' ? 'grabbing' : 'default') : 'crosshair';
  const ghost = p.placing && hover ? placementAt(hover) : null;

  const roofBounds = useMemo(() => (mode === 'roof' ? buildFrame(model).bounds : geo.bounds), [mode, model, geo.bounds]);
  const world = mode === 'roof' ? (
    <>
      <RoofPlan model={model} k={kText} movable={!print} active={drag.current?.kind === 'panel' && drag.current.next ? drag.current.target : null} bad={drag.current?.kind === 'panel' && draft ? badPanels(draft) : undefined} />
      {/* Grid lines, lettered above and left of the roof (dimensions and notes take the other sides). */}
      <Grid model={model} bounds={roofBounds} k={print || layout ? 1e6 : k} ext={0.9} ends="start" />
    </>
  ) : (
    <>
          {/* The sheet this floor was built from, lying exactly under it. */}
          {p.showReference && !layout && model.levels[levelIndex]?.reference && (
            <image
              href={model.levels[levelIndex].reference!.src}
              x={model.levels[levelIndex].reference!.x}
              y={model.levels[levelIndex].reference!.y}
              width={model.levels[levelIndex].reference!.w}
              height={model.levels[levelIndex].reference!.h}
              preserveAspectRatio="none"
              opacity={p.traceOpacity}
              style={{ pointerEvents: 'none', mixBlendMode: 'multiply' }}
            />
          )}
          {p.traceImageUrl && !layout && (
            <image
              href={p.traceImageUrl}
              x={geo.bounds.minX}
              y={geo.bounds.minY}
              width={Math.max(8, geo.bounds.maxX - geo.bounds.minX)}
              height={Math.max(6, geo.bounds.maxY - geo.bounds.minY)}
              preserveAspectRatio="xMidYMid meet"
              opacity={p.traceOpacity}
            />
          )}

          {/* Level below, as a faint reference */}
          {ghostGeo && <path d={ghostGeo.pochePath} fill="none" stroke={INK_3} strokeWidth={WEIGHT.hair} strokeDasharray="4 3" vectorEffect={NS} opacity={0.5} />}

          {/* Site: plot, boundary wall, gates (ground floor) */}
          {levelIndex === 0 && !(mode === 'structure' && layout) && <SitePlan model={model} k={kText} meter={mode !== 'mep'} lenOff={boundaryLenOff} />}

          {/* Rooms */}
          <g opacity={wallsFaded}>
            {level.rooms.map((r) => (
              <polygon
                key={r.id}
                data-kind="room"
                data-id={r.id}
                points={pts(r.polygon)}
                fill={mode === 'plan' ? ROOM_TINT[r.category] ?? '#F2F1ED' : '#F6F5F1'}
                stroke="none"
              />
            ))}
          </g>

          {/* Structural grid */}
          {(mode === 'structure' || mode === 'plan') && <Grid model={model} bounds={geo.bounds} k={print || layout ? 1e6 : k} ext={mode === 'plan' ? 2.6 : 1.6} />}

          {/* Furniture & fixtures */}
          {mode === 'plan' && (
            <g>
              {level.furniture.map((f) => (
                <Furniture key={f.id} f={f} selected={sel === f.id} />
              ))}
              {/* Overhead equipment (AC units, fans, chosen light fittings), dashed as seen from below. */}
              {level.mepNodes.map((n) => (n.model || n.kind === 'ac_split' || n.kind === 'ceiling_fan' ? <Fixture key={n.id} n={n} selected={sel === n.id} /> : null))}
            </g>
          )}
          {levelIndex === 0 && !readOnly && p.tool === 'select' && !p.placing && sel?.startsWith('gate:') && <GateHandles model={model} id={sel} k={k} />}
          {levelIndex === 0 && !readOnly && p.tool === 'select' && !p.placing && sel === 'boundary' && model.site && <BoundaryHandles model={model} k={k} />}
          {mode === 'plan' && !readOnly && p.tool === 'select' && !p.placing && sel && <RotateHandle level={level} id={sel} k={k} rotating={drag.current?.kind === 'rotate' ? (drag.current as { angle: number }).angle : null} />}

          {/* Stairs */}
          <g opacity={wallsFaded}>
            {level.stairs.map((s) => (
              <Stair key={s.id} s={s} rise={level.floorToFloorHeight} />
            ))}
            {/* The stair from the floor below, where it arrives. */}
            {levelIndex > 0 && mode !== 'sewage' && !level.stairs.some((s) => model.levels[levelIndex - 1].stairs.some((q) => Math.hypot(q.origin.x - s.origin.x, q.origin.y - s.origin.y) < 0.3)) && model.levels[levelIndex - 1].stairs.map((s) => <Stair key={s.id} s={s} rise={model.levels[levelIndex - 1].floorToFloorHeight} down />)}
          </g>

          {/* Walls: one unioned poché */}
          <g opacity={wallsFaded}>
            {mode === 'structure' ? (
              <path d={geo.pochePath} fill="#E4E1DA" stroke={INK_2} strokeWidth={WEIGHT.medium} vectorEffect={NS} fillRule="nonzero" />
            ) : (
              <path d={geo.pochePath} fill={INK} stroke={INK} strokeWidth={WEIGHT.cut} vectorEffect={NS} strokeLinejoin="miter" fillRule="nonzero" />
            )}
            {/* Invisible hit areas so each wall can still be picked */}
            {[...geo.frames.values()].map((f) => {
              const t = Math.max(f.wall.thickness / 2, 6 / kText);
              const q = [along(f, 0, -t), along(f, f.length, -t), along(f, f.length, t), along(f, 0, t)];
              return <polygon key={f.wall.id} data-kind="wall" data-id={f.wall.id} points={pts(q)} fill="transparent" />;
            })}
          </g>

          {/* Openings */}
          <g opacity={wallsFaded}>
            {symbols.map((s) => (
              <g key={s.opening.id}>
                <polygon data-kind="opening" data-id={s.opening.id} points={pts(s.hit)} fill="transparent" />
                <g pointerEvents="none" vectorEffect={NS}>
                  {s.lines.map(([a, b], i) => (
                    <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={INK} strokeWidth={WEIGHT.light} vectorEffect={NS} />
                  ))}
                  {s.leaves.map(([a, b], i) => (
                    <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={INK} strokeWidth={WEIGHT.heavy} vectorEffect={NS} strokeLinecap="round" />
                  ))}
                  {s.arcs.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke={INK_2} strokeWidth={WEIGHT.light} vectorEffect={NS} />
                  ))}
                </g>
                {mode === 'plan' && s.opening.label && showText(TEXT.tag) && (
                  <OpeningTag s={s} frame={geo.frames.get(s.opening.wallId)!} rooms={level.rooms} />
                )}
              </g>
            ))}
          </g>

          {/* Columns */}
          <g>
            {level.columns.map((c) => (
              <g key={c.id}>
                {mode === 'structure' && levelIndex === 0 && (
                  <rect
                    x={c.position.x - c.footingSize / 2}
                    y={c.position.y - c.footingSize / 2}
                    width={c.footingSize}
                    height={c.footingSize}
                    fill="none"
                    stroke={INK_3}
                    strokeWidth={WEIGHT.hair}
                    strokeDasharray="4 3"
                    vectorEffect={NS}
                  />
                )}
                <rect
                  data-kind="column"
                  data-id={c.id}
                  x={c.position.x - c.width / 2}
                  y={c.position.y - c.depth / 2}
                  width={c.width}
                  height={c.depth}
                  fill={INK}
                  stroke={INK}
                  strokeWidth={WEIGHT.cut}
                  vectorEffect={NS}
                  opacity={mode === 'plan' ? 0.85 : 1}
                />
                {mode === 'structure' && showText(TEXT.tag) && (
                  <text x={c.position.x + c.width / 2 + 0.12} y={c.position.y - c.depth / 2 - 0.08} fontSize={TEXT.tag} fill={INK_2} fontWeight={500}>
                    {c.label}
                  </text>
                )}
              </g>
            ))}
          </g>

          {/* Beams over this floor, dashed, with their marks and sizes */}
          {mode === 'structure' &&
            overBeams.map((b, i) => {
              const x0 = Math.min(b.a.x, b.b.x);
              const y0 = Math.min(b.a.y, b.b.y);
              const cx2 = (b.a.x + b.b.x) / 2;
              const cy2 = (b.a.y + b.b.y) / 2;
              const label = b.span > 2.2 ? `${b.type} ${Math.round(b.width * 1000)}×${Math.round(b.depth * 1000)}` : b.type;
              const size = Math.max(TEXT.tag * 0.85, 8.5 / kText);
              const off = b.width / 2 + size * 0.35;
              return (
                <g key={`bm${i}`} pointerEvents="none">
                  <rect x={b.h ? x0 : x0 - b.width / 2} y={b.h ? y0 - b.width / 2 : y0} width={b.h ? b.span : b.width} height={b.h ? b.width : b.span} fill="none" stroke={INK} strokeWidth={WEIGHT.light} strokeDasharray="7 3" vectorEffect={NS} />
                  {showText(TEXT.tag) && label.length * size * 0.6 < b.span && (
                    <text x={b.h ? cx2 : cx2 - off} y={b.h ? cy2 - off : cy2} transform={b.h ? undefined : `rotate(-90 ${cx2 - off} ${cy2})`} textAnchor="middle" fontSize={size} fontWeight={600} fill={INK} stroke={PAPER} strokeWidth={size * 0.28} style={{ paintOrder: 'stroke' }}>
                      {label}
                    </text>
                  )}
                </g>
              );
            })}

          {/* MEP */}
          {mode === 'mep' && (
            <g pointerEvents="none">
              {serviceNames.map((n) => (
                <text key={n.text + n.x} x={n.x} y={n.y} textAnchor="middle" fontSize={n.size} fontWeight={500} fill={INK_3}>
                  {n.text}
                </text>
              ))}
            </g>
          )}
          {mode === 'mep' && <ServicesPlan level={level} filter={mepFilter} selectedId={sel} k={kText} names={serviceNames} />}

          {/* Room tags: paper size when zoomed in, never smaller than readable on screen */}
          {mode !== 'mep' &&
            tags.map((t) => {
              const scale = Math.min(1, Math.max(0.65, t.room_w / 2.6));
              const nameSize = Math.max(TEXT.roomName * scale, 11 / kText);
              const areaSize = Math.max(TEXT.roomArea * scale, 9.5 / kText);
              const nameW = t.room.name.length * nameSize * 0.62;
              if (nameW > t.room_w * 0.92) {
                // Too small for a name: show the area only if that fits.
                const areaW = 7 * areaSize * 0.55;
                if (areaW > t.room_w) return null;
                return (
                  <text key={t.room.id} x={t.at.x} y={t.at.y + areaSize * 0.35} textAnchor="middle" fontSize={areaSize} fill={INK_3} pointerEvents="none" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {t.area.toFixed(1)} m²
                  </text>
                );
              }
              return (
                <g key={t.room.id} pointerEvents="none" textAnchor="middle" stroke={ROOM_TINT[t.room.category] ?? PAPER} strokeWidth={3} strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
                  <text x={t.at.x} y={t.at.y - nameSize * 0.1} fontSize={nameSize} fontWeight={600} fill={INK}>
                    {t.room.name}
                  </text>
                  <text x={t.at.x} y={t.at.y + areaSize * 1.25} fontSize={areaSize} fill={INK_3} style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {t.area.toFixed(1)} m²
                  </text>
                  {/* Clear size between wall faces, where it fits. */}
                  {t.size && `${fmtMM(t.size.w)} × ${fmtMM(t.size.d)}`.length * areaSize * 0.56 < t.room_w * 1.05 && (
                    <text x={t.at.x} y={t.at.y + areaSize * 2.5} fontSize={areaSize * 0.92} fill={INK_2} style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMM(t.size.w)} × {fmtMM(t.size.d)}
                    </text>
                  )}
                </g>
              );
            })}

          {/* Dimensions */}
          {chains.map((c) => (
            <DimChainView key={c.side} c={c} k={kText} />
          ))}

          {/* Section markers */}
          {mode === 'plan' && <PowerMarks level={level} tags={tags} kText={kText} marks={[...fixedMarks, ...ventMarks]} />}
          {mode === 'plan' &&
            defaultSections(model).map((s) => {
              // Marks out past the dimension strings, clear of the plan.
              const L = Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) || 1;
              const u = { x: (s.end.x - s.start.x) / L, y: (s.end.y - s.start.y) / L };
              const e = { ...s, start: { x: s.start.x - u.x * 3.2, y: s.start.y - u.y * 3.2 }, end: { x: s.end.x + u.x * 3.2, y: s.end.y + u.y * 3.2 } };
              return <SectionMark key={s.id} s={e} k={print || layout ? 1e6 : k} />;
            })}
          {mode === 'plan' && <MechVent vents={vents} />}

          {/* Selection */}
          {!readOnly && <Selection model={model} level={level} geoFrames={geo.frames} selectedId={sel} k={k} />}

          {/* Library item following the pointer */}
          {p.placing && ghost && ghost.kind === 'item' && (
            <g transform={`translate(${ghost.pos.x} ${ghost.pos.y}) rotate(${ghost.rot})`} opacity={0.85} style={{ pointerEvents: 'none' }}>
              <PlanPrims prims={assetPlan(p.placing.def, p.placing.def.w, p.placing.def.d)} ink={ACCENT} fill="rgba(47,85,212,0.08)" width={1.2} />
            </g>
          )}
          {p.placing && ghost && ghost.kind === 'opening' && (
            <line
              {...(() => {
                const a = along(ghost.f, ghost.s - p.placing!.def.w / 2);
                const b = along(ghost.f, ghost.s + p.placing!.def.w / 2);
                return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
              })()}
              stroke={ACCENT}
              strokeWidth={ghost.wall.thickness}
              strokeOpacity={0.45}
              style={{ pointerEvents: 'none' }}
            />
          )}

          {/* Sketch strokes */}
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            {[...(layout ? [] : p.sketchStrokes), ...(sketchDrag ? [{ id: 'live', kind: 'wall' as const, points: sketchDrag.points }] : [])].map((s) => (
              <polyline key={s.id} points={pts(s.points)} stroke={s.kind === 'door' ? MEP_COLOR.power : s.kind === 'window' ? MEP_COLOR.hvac : ACCENT} strokeWidth={2.2} vectorEffect={NS} opacity={0.85} />
            ))}
          </g>

          {/* Tool previews */}
          {p.tool === 'wall' && wallStart && hover && (
            <g pointerEvents="none">
              <line x1={wallStart.x} y1={wallStart.y} x2={hover.x} y2={hover.y} stroke={ACCENT} strokeWidth={0.23 * k} strokeOpacity={0.25} />
              <line x1={wallStart.x} y1={wallStart.y} x2={hover.x} y2={hover.y} stroke={ACCENT} strokeWidth={1.5} vectorEffect={NS} />
              <LengthLabel a={wallStart} b={hover} k={k} />
            </g>
          )}
          {roomDrag && hover && (
            <g pointerEvents="none">
              <rect
                x={Math.min(roomDrag.start.x, hover.x)}
                y={Math.min(roomDrag.start.y, hover.y)}
                width={Math.abs(hover.x - roomDrag.start.x)}
                height={Math.abs(hover.y - roomDrag.start.y)}
                fill="rgba(47,85,212,0.08)"
                stroke={ACCENT}
                strokeWidth={1.5}
                vectorEffect={NS}
              />
              <LengthLabel a={roomDrag.start} b={{ x: hover.x, y: roomDrag.start.y }} k={k} />
              <LengthLabel a={{ x: hover.x, y: roomDrag.start.y }} b={hover} k={k} />
            </g>
          )}
          {openingPreview && (
            <g pointerEvents="none" opacity={0.9}>
              <polygon points={pts(openingPreview.hit)} fill="rgba(47,85,212,0.08)" />
              {[...openingPreview.lines, ...openingPreview.leaves].map(([a, b], i) => (
                <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={ACCENT} strokeWidth={1.2} vectorEffect={NS} />
              ))}
              {openingPreview.arcs.map((d, i) => (
                <path key={i} d={d} fill="none" stroke={ACCENT} strokeWidth={0.8} vectorEffect={NS} />
              ))}
            </g>
          )}
          {p.tool === 'column' && hover && (
            <rect x={hover.x - 0.15} y={hover.y - 0.15} width={0.3} height={0.3} fill={ACCENT} opacity={0.5} pointerEvents="none" />
          )}
          {measure && (measure.b || hover) && (
            <g pointerEvents="none">
              <line x1={measure.a.x} y1={measure.a.y} x2={(measure.b ?? hover)!.x} y2={(measure.b ?? hover)!.y} stroke={ACCENT} strokeWidth={1.5} strokeDasharray="5 3" vectorEffect={NS} />
              <circle cx={measure.a.x} cy={measure.a.y} r={3 / k} fill={ACCENT} />
              <circle cx={(measure.b ?? hover)!.x} cy={(measure.b ?? hover)!.y} r={3 / k} fill={ACCENT} />
              <LengthLabel a={measure.a} b={(measure.b ?? hover)!} k={k} strong />
            </g>
          )}
          {(p.tool === 'wall' || p.tool === 'measure' || p.tool === 'room_rect') && hover && (
            <circle cx={hover.x} cy={hover.y} r={3.5 / k} fill="none" stroke={ACCENT} strokeWidth={1.5} vectorEffect={NS} pointerEvents="none" />
          )}
      {sewer && <SewagePlan layout={sewer} k={kText} site={levelIndex === 0 ? siteBounds(model) : null} />}
    </>
  );

  return (
    <div ref={surfaceRef} className="relative h-full w-full select-none overflow-hidden" style={{ background: PAPER, touchAction: 'none' }}>
      <svg
        ref={p.svgRef as RefObject<SVGSVGElement>}
        className="as-plan absolute inset-0 h-full w-full"
        data-paper={layout && paper ? paper.drawingNumber : undefined}
        style={{ cursor, fontFamily: 'Inter, system-ui, sans-serif', background: layout ? '#E9E8E4' : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={onDoubleClick}
      >
        <defs>
          <pattern id="as-dots" width={k} height={k} patternUnits="userSpaceOnUse" patternTransform={`translate(${tx} ${ty})`}>
            <circle cx={0.5} cy={0.5} r={0.7} fill={LINE} />
          </pattern>
          <pattern id="as-hatch" width={0.12} height={0.12} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1={0} y1={0} x2={0} y2={0.12} stroke={INK_3} strokeWidth={0.012} />
          </pattern>
        </defs>
        {k >= 18 && !layout && <rect width="100%" height="100%" fill="url(#as-dots)" opacity={0.7} />}

        {layout ? (
          <g transform={`translate(${tx} ${ty}) scale(${vp.view.k})`}>
            <rect x={2} y={3} width={SHEET.w} height={SHEET.h} fill="rgba(0,0,0,0.08)" className="as-scale" />
            {/* One printed sheet: title block and the plan at true scale. */}
            <g data-paper-page="">
              <g className="as-scale" fontFamily="Inter, Helvetica, Arial, sans-serif" dangerouslySetInnerHTML={{ __html: layout.frame }} />
              <g ref={worldRef} className="as-w" transform={`translate(${layout.x0} ${layout.y0}) scale(${layout.m})`}>
                {world}
              </g>
            </g>
          </g>
        ) : (
          <g transform={`translate(${tx} ${ty}) scale(${k})`}>{world}</g>
        )}
      </svg>

      {/* Overlays */}
      {p.canPaper && (
        <div className="absolute right-3 top-3 z-10 flex gap-1 rounded-[12px] border border-line bg-surface/95 p-1 shadow-float backdrop-blur">
          {[
            { on: true, label: 'Paper' },
            { on: false, label: 'Drawing' },
          ].map((b) => (
            <button key={b.label} onClick={() => p.setPaperOn(b.on)} className={cx('h-7 rounded-[8px] px-3 text-[13px] font-medium', p.paperOn === b.on ? 'bg-ink text-page' : 'text-ink-2 hover:bg-sunken')}>
              {b.label}
            </button>
          ))}
        </div>
      )}
      {mode === 'roof' && getSolarConfig(p.model).enabled && (
        <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
          <button
            onClick={() => {
              const r = arrangePanels(p.model);
              if (!r.placed) return toast('No panel fits this roof');
              p.onCommit(r.next);
              toast(r.placed < r.wanted ? `${r.placed} of ${r.wanted} panels fit this roof` : `${r.placed} panels arranged · ⌘Z to undo`);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-line bg-surface/95 px-3 text-[13px] font-medium text-ink shadow-float backdrop-blur hover:bg-sunken"
          >
            <LayoutGrid className="h-4 w-4" /> Re-arrange panels
          </button>
          <span className="pointer-events-none hidden rounded-full bg-ink/80 px-3 py-1.5 text-2xs text-page lg:block">Drag a panel to move it · Shift moves them all</span>
        </div>
      )}
      {mode === 'mep' && (
        <div className="absolute left-3 top-3 flex gap-1 rounded-[12px] border border-line bg-surface/95 p-1 shadow-float backdrop-blur">
          {(['all', 'electrical', 'water'] as MepFilter[]).map((f) => (
            <button
              key={f}
              onClick={() => setMepFilter(f)}
              className={cx('h-7 rounded-[8px] px-3 text-[13px] font-medium capitalize', mepFilter === f ? 'bg-ink text-page' : 'text-ink-2 hover:bg-sunken')}
            >
              {f === 'all' ? 'Water & electrical' : f}
            </button>
          ))}
        </div>
      )}
      {readOnly ? null : p.placing ? (
        <div className="pointer-events-none absolute left-1/2 top-3 hidden -translate-x-1/2 whitespace-nowrap rounded-full bg-ink/85 px-3.5 py-1.5 text-2xs font-medium text-page backdrop-blur lg:block">
          Placing {p.placing.def.name} · click to place · R to turn · Esc to cancel
        </div>
      ) : (
        <ToolHint tool={p.tool} wallStarted={!!wallStart} />
      )}
      <div className="absolute bottom-[146px] right-3 flex flex-col overflow-hidden rounded-[12px] border border-line bg-surface/95 shadow-float backdrop-blur lg:bottom-4">
        <ZoomBtn label="Zoom in" onClick={() => vp.zoomAt(1.25)}>
          <Plus className="h-4 w-4" />
        </ZoomBtn>
        <ZoomBtn label="Zoom out" onClick={() => vp.zoomAt(0.8)}>
          <Minus className="h-4 w-4" />
        </ZoomBtn>
        <ZoomBtn label="Fit drawing" onClick={vp.fit}>
          <Maximize2 className="h-4 w-4" />
        </ZoomBtn>
      </div>
      {!layout && <ScaleAndNorth k={k} northDeg={model.site ? (getSite(model).geo?.northDeg ?? 0) : 0} />}
    </div>
  );
}

/* ── Pieces ────────────────────────────────────────────────────────── */

function ZoomBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="flex h-9 w-9 items-center justify-center text-ink-2 hover:bg-sunken hover:text-ink">
      {children}
    </button>
  );
}

const HINTS: Partial<Record<CADTool, [string, string]>> = {
  wall: ['Click to start a wall', 'Click to place the next corner · double-click or Esc to finish'],
  room_rect: ['Drag to draw a room', 'Drag to draw a room'],
  door: ['Click a wall to place a door', ''],
  window: ['Click a wall to place a window', ''],
  column: ['Click to place a column', ''],
  measure: ['Click two points to measure', ''],
  sketch_wall: ['Sketch walls freehand, then Make walls', ''],
};

function ToolHint({ tool, wallStarted }: { tool: CADTool; wallStarted: boolean }) {
  const h = HINTS[tool];
  if (!h) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-3 hidden -translate-x-1/2 rounded-full bg-ink/85 px-3.5 py-1.5 text-2xs font-medium text-page backdrop-blur lg:block">
      {wallStarted && h[1] ? h[1] : h[0]}
    </div>
  );
}

/** Scale bar and the one north point: turned to true north when the site is on the map. */
function ScaleAndNorth({ k, northDeg = 0 }: { k: number; northDeg?: number }) {
  const steps = [0.5, 1, 2, 5, 10, 20, 50];
  const L = steps.find((s) => s * k >= 70) ?? 50;
  const px = L * k;
  return (
    <div className="pointer-events-none absolute bottom-[146px] left-3 flex items-end gap-4 lg:bottom-4">
      <svg width={40} height={40} viewBox="0 0 40 40" aria-label={`North, ${Math.round(northDeg)}° from up`}>
        <circle cx={20} cy={20} r={13} fill="#fff" stroke={INK} strokeWidth={1} />
        <path d="M20 9 L25 27 L20 24 L15 27 Z" fill={INK} transform={northDeg ? `rotate(${northDeg} 20 20)` : undefined} />
        <text
          x={20 + 17 * Math.sin((northDeg * Math.PI) / 180)}
          y={20 - 17 * Math.cos((northDeg * Math.PI) / 180) + 3}
          textAnchor="middle"
          fontSize={8}
          fontWeight={700}
          fill={INK}
        >
          N
        </text>
      </svg>
      <div>
        <svg width={px + 2} height={8}>
          <rect x={1} y={1} width={px / 2} height={5} fill={INK} />
          <rect x={1 + px / 2} y={1} width={px / 2} height={5} fill="none" stroke={INK} strokeWidth={1} />
        </svg>
        <div className="mt-0.5 text-[10px] font-medium tabular-nums text-ink-2" style={{ width: px }}>
          {L} m
        </div>
      </div>
    </div>
  );
}

function LengthLabel({ a, b, k, strong }: { a: Vec; b: Vec; k: number; strong?: boolean }) {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d < 0.05) return null;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const s = 1 / k;
  const label = `${d.toFixed(2)} m`;
  const w = (label.length * 6.4 + 12) * s;
  return (
    <g transform={`translate(${mx} ${my - 14 * s})`}>
      <rect x={-w / 2} y={-9 * s} width={w} height={18 * s} rx={9 * s} fill={strong ? ACCENT : INK} />
      <text y={4 * s} textAnchor="middle" fontSize={11 * s} fontWeight={600} fill="#fff" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {label}
      </text>
    </g>
  );
}

function DimChainView({ c, k }: { c: ReturnType<typeof dimensionChains>[number]; k: number }) {
  const horizontal = c.side === 'top' || c.side === 'bottom';
  const P = (s: number, at: number): Vec => (horizontal ? { x: s, y: at } : { x: at, y: s });
  const tick = 0.09;
  const size = Math.max(TEXT.dim, 9.5 / k);
  const line = (a: Vec, b: Vec, key: string) => <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
  const ticks = (at: number, prefix: string) =>
    c.stops.map((s, i) => {
      const q = P(s, at);
      return <line key={`${prefix}${i}`} x1={q.x - tick} y1={q.y + tick} x2={q.x + tick} y2={q.y - tick} strokeWidth={WEIGHT.medium} />;
    });
  const label = (s0: number, s1: number, at: number, key: string) => {
    const m = P((s0 + s1) / 2, at);
    const len = s1 - s0;
    // Short spaces: smaller figures, and a step out when even those do not fit.
    const need = fmtMM(len).length * size * 0.58;
    const fit = len >= need + 8 / k ? 1 : len >= need * 0.72 ? 0.72 : 0.72;
    if (fit < 1) {
      if (len < 0.15) return null;
      const step = len >= need * 0.72 ? 0 : size * 0.95;
      const q = P((s0 + s1) / 2, at + (c.side === 'top' || c.side === 'left' ? -1 : 1) * (size * 0.45 + step));
      return (
        <text key={key} x={q.x} y={q.y} transform={horizontal ? undefined : `rotate(-90 ${q.x} ${q.y})`} textAnchor="middle" dominantBaseline="middle" fontSize={size * 0.72} fill={INK_2} stroke="none">
          {fmtMM(len)}
        </text>
      );
    }
    // Millimetres on one side of the line, feet and inches on the other (AutoCAD alternate units).
    const near = c.side === 'top' || c.side === 'left';
    const mmOff = near ? -size * 0.55 : size * 0.85;
    const ftOff = near ? size * 1.0 : -size * 0.4;
    const ftFits = len >= fmtFtIn(len).length * size * 0.5 + 4 / k;
    const txt = (off: number, s: string, sz: number, fill: string, kk: string) =>
      horizontal ? (
        <text key={kk} x={m.x} y={m.y + off} textAnchor="middle" fontSize={sz} fill={fill} stroke="none">
          {s}
        </text>
      ) : (
        <text key={kk} x={m.x} y={m.y} transform={`rotate(-90 ${m.x} ${m.y}) translate(0 ${off})`} textAnchor="middle" fontSize={sz} fill={fill} stroke="none">
          {s}
        </text>
      );
    return (
      <g key={key}>
        {txt(mmOff, fmtMM(len), size, INK_2, 'm')}
        {ftFits && txt(ftOff, fmtFtIn(len), size * 0.82, INK_3, 'f')}
      </g>
    );
  };
  const first = c.stops[0];
  const last = c.stops[c.stops.length - 1];
  return (
    <g stroke={INK_2} strokeWidth={WEIGHT.hair} vectorEffect={NS} pointerEvents="none" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {c.stops.length > 2 && (
        <>
          {line(P(first, c.at), P(last, c.at), 'chain')}
          {ticks(c.at, 'c')}
          {c.stops.slice(1).map((s, i) => label(c.stops[i], s, c.at, `l${i}`))}
        </>
      )}
      {line(P(first, c.overallAt), P(last, c.overallAt), 'overall')}
      {/* Grab lines: drag a string in or out. */}
      {(c.stops.length > 2 ? (['chain', 'overall'] as const) : (['overall'] as const)).map((w) => {
        const at = w === 'chain' ? c.at : c.overallAt;
        const a = P(first, at);
        const b = P(last, at);
        return <line key={`h${w}`} data-dim={`${c.side}:${w}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={12} vectorEffect={NS} pointerEvents="stroke" style={{ cursor: horizontal ? 'ns-resize' : 'ew-resize' }} />;
      })}
      {[first, last].map((s, i) => {
        const q = P(s, c.overallAt);
        return <line key={`o${i}`} x1={q.x - tick} y1={q.y + tick} x2={q.x + tick} y2={q.y - tick} strokeWidth={WEIGHT.medium} />;
      })}
      {label(first, last, c.overallAt, 'ol')}
    </g>
  );
}

function Grid({ model, bounds, k, ext = 1.6, ends = 'both' }: { model: BuildingProject; bounds: { minX: number; minY: number; maxX: number; maxY: number }; k: number; ext?: number; ends?: 'both' | 'start' }) {
  const r = 0.28;
  const showText = TEXT.bubble * k >= 6;
  return (
    <g pointerEvents="none">
      {model.grid.xAxes.map((a) => (
        <g key={`x${a.label}`}>
          <line x1={a.coord} y1={bounds.minY - ext} x2={a.coord} y2={ends === 'both' ? bounds.maxY + ext : bounds.maxY} stroke={INK_3} strokeWidth={WEIGHT.hair} strokeDasharray="10 3 2 3" vectorEffect={NS} />
          {(ends === 'both' ? [bounds.minY - ext - r, bounds.maxY + ext + r] : [bounds.minY - ext - r]).map((y, i) => (
            <g key={i}>
              <circle cx={a.coord} cy={y} r={r} fill="#fff" stroke={INK_2} strokeWidth={WEIGHT.light} vectorEffect={NS} />
              {showText && (
                <text x={a.coord} y={y + TEXT.bubble * 0.36} textAnchor="middle" fontSize={TEXT.bubble} fontWeight={600} fill={INK}>
                  {a.label}
                </text>
              )}
            </g>
          ))}
        </g>
      ))}
      {model.grid.yAxes.map((a) => (
        <g key={`y${a.label}`}>
          <line x1={bounds.minX - ext} y1={a.coord} x2={ends === 'both' ? bounds.maxX + ext : bounds.maxX} y2={a.coord} stroke={INK_3} strokeWidth={WEIGHT.hair} strokeDasharray="10 3 2 3" vectorEffect={NS} />
          {(ends === 'both' ? [bounds.minX - ext - r, bounds.maxX + ext + r] : [bounds.minX - ext - r]).map((x, i) => (
            <g key={i}>
              <circle cx={x} cy={a.coord} r={r} fill="#fff" stroke={INK_2} strokeWidth={WEIGHT.light} vectorEffect={NS} />
              {showText && (
                <text x={x} y={a.coord + TEXT.bubble * 0.36} textAnchor="middle" fontSize={TEXT.bubble} fontWeight={600} fill={INK}>
                  {a.label}
                </text>
              )}
            </g>
          ))}
        </g>
      ))}
    </g>
  );
}

/** Is the point inside any of the rooms? */
const inAnyRoom = (rooms: FloorLevel['rooms'], x: number, y: number) =>
  rooms.some((r) => {
    let inside = false;
    const q = r.polygon;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > y !== q[j].y > y && x < ((q[j].x - q[i].x) * (y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
    return inside;
  });

const roomAt = (rooms: FloorLevel['rooms'], x: number, y: number) =>
  rooms.find((r) => {
    let inside = false;
    const q = r.polygon;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > y !== q[j].y > y && x < ((q[j].x - q[i].x) * (y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
    return inside;
  }) ?? null;

type Box = { x0: number; x1: number; y0: number; y1: number };
const hits = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** Where an opening's mark sits: a window's outside the building, a door's on its swing side. */
function openingTagAt(s: ReturnType<typeof openingSymbol>, frame: ReturnType<typeof wallFrame>, rooms: FloorLevel['rooms']): Vec {
  const o = s.opening;
  const reach = frame.wall.thickness / 2 + 0.28;
  const outward = [1, -1].find((k) => !inAnyRoom(rooms, s.center.x + frame.n.x * k * reach, s.center.y + frame.n.y * k * reach));
  const side = o.kind === 'door' ? -(o.swingDirection >= 0 ? 1 : -1) : outward ?? 1;
  return { x: s.center.x + frame.n.x * side * reach, y: s.center.y + frame.n.y * side * reach };
}

function OpeningTag({ s, frame, rooms }: { s: ReturnType<typeof openingSymbol>; frame: ReturnType<typeof wallFrame>; rooms: FloorLevel['rooms'] }) {
  const o = s.opening;
  const at = openingTagAt(s, frame, rooms);
  const isDoor = o.kind === 'door';
  return (
    <g pointerEvents="none">
      {isDoor ? (
        <circle cx={at.x} cy={at.y} r={0.17} fill="#fff" stroke={INK_2} strokeWidth={WEIGHT.hair} vectorEffect={NS} />
      ) : (
        <rect x={at.x - 0.2} y={at.y - 0.13} width={0.4} height={0.26} rx={0.04} fill="#fff" stroke={INK_2} strokeWidth={WEIGHT.hair} vectorEffect={NS} />
      )}
      <text x={at.x} y={at.y + 0.055} textAnchor="middle" fontSize={0.14} fontWeight={600} fill={INK_2}>
        {o.label}
      </text>
    </g>
  );
}

const POWER_MARK = '#B42318';

/** Where the power comes in: the electricity meter, the main board and the inverter, named on the plan. */
function PowerMarks({ level, tags, kText, marks }: { level: FloorLevel; tags: ReturnType<typeof roomTag>[]; kText: number; marks: Box[] }) {
  const NAMES: Record<string, string> = { utility_meter: 'METER', mdb: 'D-BOARD', solar_inv: 'INVERTER' };
  const nodes = level.mepNodes.filter((n) => NAMES[n.kind] && (n.kind !== 'mdb' || level.index === 0 || !n.label || /^MDB(-1)?$/i.test(n.label.trim())));
  const H = 0.3;
  // Room names and areas, door and window marks, stair notes and ventilation notes are never covered.
  const taken: Box[] = [...marks, ...tags.map((t) => {
    const scale = Math.min(1, Math.max(0.65, t.room_w / 2.6));
    const nameSize = Math.max(TEXT.roomName * scale, 11 / kText);
    const areaSize = Math.max(TEXT.roomArea * scale, 9.5 / kText);
    const w = Math.max(t.room.name.length * nameSize * 0.62, 7 * areaSize * 0.55) + 0.1;
    return { x0: t.at.x - w / 2, x1: t.at.x + w / 2, y0: t.at.y - nameSize * 1.1, y1: t.at.y + areaSize * 2.9 };
  })];
  // A tag stays on its own side of the walls: in the point's room, or outside the building.
  const roomOf = (x: number, y: number) =>
    level.rooms.find((r) => {
      let inside = false;
      const q = r.polygon;
      for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > y !== q[j].y > y && x < ((q[j].x - q[i].x) * (y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
      return inside;
    }) ?? null;
  const sameSide = (b: Box, room: FloorLevel['rooms'][number] | null) => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].every(([x, y]) => roomOf(x, y)?.id === room?.id);
  return (
    <g pointerEvents="none">
      {nodes.map((n) => {
        const text = NAMES[n.kind];
        const w = text.length * 0.125 + 0.16;
        const { x, y } = n.position;
        const room = roomOf(x, y);
        const at = (cx: number, cy: number): Box => ({ x0: cx - w / 2, x1: cx + w / 2, y0: cy - H / 2, y1: cy + H / 2 });
        // Above its point, else beside it, else below, else further up on a longer leader.
        const side = w / 2 + 0.2;
        const away = n.kind === 'utility_meter' ? ([[x, y - 0.55], [x + side + 0.2, y + 0.5], [x + side + 0.2, y - 0.5]] as [number, number][]) : [];
        const tries: [number, number][] = [...away, [x, y - 0.42], [x - side, y], [x + side, y], [x, y + 0.42], [x - side, y - 0.42], [x + side, y - 0.42], [x, y - 0.78], [x, y - 1.14]];
        const free = (b: Box) => !taken.some((q) => hits(b, q));
        const [cx, cy] = tries.find(([a, c]) => free(at(a, c)) && sameSide(at(a, c), room)) ?? tries.find(([a, c]) => free(at(a, c))) ?? tries[0];
        taken.push(at(cx, cy), { x0: x - 0.1, x1: x + 0.1, y0: y - 0.1, y1: y + 0.1 });
        return (
          <g key={n.id}>
            <line x1={x} y1={y} x2={cx} y2={cy} stroke={POWER_MARK} strokeWidth={WEIGHT.light} vectorEffect={NS} />
            <circle cx={x} cy={y} r={0.09} fill={POWER_MARK} stroke="#fff" strokeWidth={WEIGHT.hair} vectorEffect={NS} />
            <rect x={cx - w / 2} y={cy - H / 2} width={w} height={H} rx={0.05} fill={POWER_MARK} />
            <text x={cx} y={cy + 0.06} textAnchor="middle" fontSize={0.17} fontWeight={700} fill="#fff">
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** Clear size of a rectangular room between wall faces (null for other shapes). */
function clearSize(r: FloorLevel['rooms'][number], walls: FloorLevel['walls']) {
  const q = r.polygon;
  if (q.length !== 4) return null;
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  if (!q.every((p) => (Math.abs(p.x - x0) < 0.01 || Math.abs(p.x - x1) < 0.01) && (Math.abs(p.y - y0) < 0.01 || Math.abs(p.y - y1) < 0.01))) return null;
  // Half the thickness of the wall on each side (none where the room is open).
  const half = (vertical: boolean, c: number, a: number, b: number) => {
    const w = walls.find((w) => {
      const along = vertical ? Math.abs(w.start.x - c) < 0.02 && Math.abs(w.end.x - c) < 0.02 : Math.abs(w.start.y - c) < 0.02 && Math.abs(w.end.y - c) < 0.02;
      if (!along) return false;
      const lo = Math.min(vertical ? w.start.y : w.start.x, vertical ? w.end.y : w.end.x);
      const hi = Math.max(vertical ? w.start.y : w.start.x, vertical ? w.end.y : w.end.x);
      return Math.min(hi, b) - Math.max(lo, a) > (b - a) * 0.5;
    });
    return w ? w.thickness / 2 : 0;
  };
  return {
    w: x1 - x0 - half(true, x0, y0, y1) - half(true, x1, y0, y1),
    d: y1 - y0 - half(false, y0, x0, x1) - half(false, y1, x0, x1),
  };
}

const VENT_TEXT = 0.12;

/**
 * Mechanical ventilation, laid out: from each extract fan a duct to the nearest outside wall and
 * out. The words go inside the room along that wall, beside the duct, where nothing else is
 * written (outside, the setback is full of window marks and dimension strings).
 */
export function ventLayout(level: FloorLevel, avoid: Box[] = []) {
  const fans = level.mepNodes.filter((n) => n.label === 'EF');
  const ext = level.walls.filter((w) => w.isExterior);
  if (!fans.length || !ext.length) return [];
  const taken = [...avoid];
  return fans.flatMap((f) => {
    let best: { p: Vec; n: Vec; d: number; t: number } | null = null;
    for (const w of ext) {
      const dx = w.end.x - w.start.x;
      const dy = w.end.y - w.start.y;
      const L = Math.hypot(dx, dy) || 1;
      const u = Math.max(0, Math.min(1, ((f.position.x - w.start.x) * dx + (f.position.y - w.start.y) * dy) / (L * L)));
      const p = { x: w.start.x + dx * u, y: w.start.y + dy * u };
      const d = Math.hypot(f.position.x - p.x, f.position.y - p.y);
      // Outward normal: away from the fan.
      let n = { x: -dy / L, y: dx / L };
      if ((f.position.x - p.x) * n.x + (f.position.y - p.y) * n.y > 0) n = { x: -n.x, y: -n.y };
      if (!best || d < best.d) best = { p, n, d, t: w.thickness };
    }
    if (!best) return [];
    const { p, n, t } = best;
    const out = { x: p.x + n.x * (t / 2 + 0.45), y: p.y + n.y * (t / 2 + 0.45) };
    const vertical = Math.abs(n.x) > Math.abs(n.y);
    const a = { x: -n.y, y: n.x };
    const room = roomAt(level.rooms, f.position.x, f.position.y);
    const h = VENT_TEXT * 1.3;
    // Just inside the wall face, beside the duct on either side; the short form where the long one will not fit.
    let label = null as { x: number; y: number; text: string; box: Box; along?: boolean } | null;
    for (const text of ['MECHANICAL VENTILATION', 'MECH. VENT.'])
      for (const sgn of [1, -1]) {
        if (label) break;
        const w = text.length * VENT_TEXT * 0.68;
        const inset = t / 2 + 0.06 + h / 2;
        const c = { x: p.x - n.x * inset + a.x * sgn * (w / 2 + 0.1), y: p.y - n.y * inset + a.y * sgn * (w / 2 + 0.1) };
        const box: Box = vertical ? { x0: c.x - h / 2, x1: c.x + h / 2, y0: c.y - w / 2, y1: c.y + w / 2 } : { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - h / 2, y1: c.y + h / 2 };
        const corners = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]];
        if (!corners.every(([x, y]) => roomAt(level.rooms, x, y)?.id === room?.id)) continue;
        if (taken.some((q) => hits(q, box))) continue;
        label = { ...c, text, box };
      }
    // Else along the duct itself, beside it, reading up the page or left to right.
    const dl = Math.hypot(f.position.x - p.x, f.position.y - p.y);
    if (!label && dl > 0.5)
      for (const text of ['MECH. VENT.', 'MV'])
        for (const sgn of [1, -1]) {
          if (label) break;
          const w = text.length * VENT_TEXT * 0.68;
          if (w > dl - 0.2) continue;
          const m = { x: (f.position.x + p.x) / 2, y: (f.position.y + p.y) / 2 };
          const c = { x: m.x + a.x * sgn * (h / 2 + 0.05), y: m.y + a.y * sgn * (h / 2 + 0.05) };
          const box: Box = !vertical ? { x0: c.x - h / 2, x1: c.x + h / 2, y0: c.y - w / 2, y1: c.y + w / 2 } : { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - h / 2, y1: c.y + h / 2 };
          if (taken.some((q) => hits(q, box))) continue;
          label = { ...c, text, box, along: true };
        }
    if (label) taken.push(label.box);
    // The duct, as thin boxes, so names and marks keep off it.
    const seg = (a1: Vec, b1: Vec): Box => ({ x0: Math.min(a1.x, b1.x) - 0.06, x1: Math.max(a1.x, b1.x) + 0.06, y0: Math.min(a1.y, b1.y) - 0.06, y1: Math.max(a1.y, b1.y) + 0.06 });
    const duct = [seg(f.position, p), seg(p, { x: out.x + n.x * 0.16, y: out.y + n.y * 0.16 })];
    return [{ id: f.id, fan: f.position, p, n, out, vertical: label?.along ? !vertical : vertical, label, duct }];
  });
}

/** Mechanical ventilation: from each extract fan, a dashed duct to the nearest outside wall and out. */
function MechVent({ vents }: { vents: ReturnType<typeof ventLayout> }) {
  if (!vents.length) return null;
  return (
    <g pointerEvents="none">
      {vents.map(({ id, fan, p, n, out, vertical, label }) => (
        <g key={id}>
          <rect x={fan.x - 0.14} y={fan.y - 0.14} width={0.28} height={0.28} fill="#fff" stroke={MEP_COLOR.hvac} strokeWidth={WEIGHT.light} vectorEffect={NS} />
          <line x1={fan.x - 0.1} y1={fan.y - 0.1} x2={fan.x + 0.1} y2={fan.y + 0.1} stroke={MEP_COLOR.hvac} strokeWidth={WEIGHT.hair} vectorEffect={NS} />
          <line x1={fan.x + 0.1} y1={fan.y - 0.1} x2={fan.x - 0.1} y2={fan.y + 0.1} stroke={MEP_COLOR.hvac} strokeWidth={WEIGHT.hair} vectorEffect={NS} />
          <polyline points={`${fan.x},${fan.y} ${p.x},${p.y} ${out.x},${out.y}`} fill="none" stroke={MEP_COLOR.hvac} strokeWidth={WEIGHT.medium} strokeDasharray="4 2.5" vectorEffect={NS} />
          <path d={`M${out.x + n.x * 0.16} ${out.y + n.y * 0.16}L${out.x - n.y * 0.09} ${out.y + n.x * 0.09}L${out.x + n.y * 0.09} ${out.y - n.x * 0.09}Z`} fill={MEP_COLOR.hvac} />
          {label && (
            <text
              x={label.x}
              y={label.y + VENT_TEXT * 0.36}
              transform={vertical ? `rotate(-90 ${label.x} ${label.y})` : undefined}
              textAnchor="middle"
              fontSize={VENT_TEXT}
              fontWeight={700}
              fill={MEP_COLOR.hvac}
              stroke="#fff"
              strokeWidth={2.5}
              strokeLinejoin="round"
              style={{ paintOrder: 'stroke' }}
            >
              {label.text}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}

function SectionMark({ s, k }: { s: BuildingProject['sections'][number]; k: number }) {
  const dx = s.end.x - s.start.x;
  const dy = s.end.y - s.start.y;
  const L = Math.hypot(dx, dy) || 1;
  const n = { x: -dy / L, y: dx / L };
  const letter = s.label.split(/[-–]/)[0] || s.label;
  const r = 0.3;
  return (
    <g pointerEvents="none">
      <line x1={s.start.x} y1={s.start.y} x2={s.end.x} y2={s.end.y} stroke={INK_2} strokeWidth={WEIGHT.light} strokeDasharray="14 4 3 4" vectorEffect={NS} />
      {[s.start, s.end].map((q, i) => (
        <g key={i}>
          {/* Split bubble: the section letter over the sheet it is drawn on, arrow to the view. */}
          <path d={`M${q.x + n.x * r * 0.6} ${q.y + n.y * r * 0.6} L${q.x + n.x * r * 1.9} ${q.y + n.y * r * 1.9}`} stroke={INK} strokeWidth={WEIGHT.cut} vectorEffect={NS} />
          <circle cx={q.x} cy={q.y} r={r} fill="#fff" stroke={INK} strokeWidth={WEIGHT.medium} vectorEffect={NS} />
          <line x1={q.x - r} y1={q.y} x2={q.x + r} y2={q.y} stroke={INK} strokeWidth={WEIGHT.hair} vectorEffect={NS} />
          {/* Grab target: drag either bubble to slide the cut across. */}
          <circle data-kind="section" data-id={s.id} pointerEvents="all" cx={q.x + n.x * r * 0.8} cy={q.y + n.y * r * 0.8} r={r * 1.7} fill="transparent" style={{ cursor: 'move' }} />
          {TEXT.bubble * k >= 6 && (
            <>
              <text x={q.x} y={q.y - 0.06} textAnchor="middle" fontSize={0.19} fontWeight={700} fill={INK}>
                {letter}
              </text>
              <text x={q.x} y={q.y + 0.2} textAnchor="middle" fontSize={0.11} fill={INK_2}>
                A-301
              </text>
            </>
          )}
        </g>
      ))}
    </g>
  );
}

/**
 * The stair's UP/DN and its riser and going note, on the first treads by the walking line:
 * two short lines sized to the flight's width, so they stay inside the stair.
 */
function stairLabel(s: FloorLevel['stairs'][number], rise: number, down?: boolean) {
  const g = stairGeometry(s);
  const P = g.toPlan;
  const half = g.U / 2;
  const mid = g.u ? (g.run + g.T) / 2 : 0;
  const path = g.u ? [P(half / 2, 0.08), P(half / 2, mid), P(half * 1.5, mid), P(half * 1.5, 0.12)] : [P(half, 0.08), P(half, g.T - 0.12)];
  const line = down ? [...path].reverse() : path;
  const st = line[0];
  const n0 = line[1];
  const L0 = Math.hypot(n0.x - st.x, n0.y - st.y) || 1;
  const lab = { x: st.x + ((n0.x - st.x) / L0) * 0.62, y: st.y + ((n0.y - st.y) / L0) * 0.62 };
  const text = down ? 'DN' : 'UP';
  // As Maldivian sets letter it: risers × rise, goings × going, in metres.
  const lines = [`${g.n}R x ${(rise / g.n).toFixed(3)}`, `${g.n - (g.u ? 2 : 1)}G x ${g.going.toFixed(3)}`];
  const room = (g.u ? half : g.U) - 0.12;
  const longest = Math.max(...lines.map((l) => l.length));
  const size = Math.max(0.08, Math.min(0.13, room / (longest * 0.58)));
  const w = Math.max(0.5, longest * size * 0.58);
  const box: Box = { x0: lab.x - w / 2, x1: lab.x + w / 2, y0: lab.y - 0.16, y1: lab.y + 0.1 + lines.length * size * 1.25 };
  return { lab, text, lines, size, box };
}

/** A stair as it is built: treads, half landing, direction of travel; cut on the floor it leaves, whole on the floor it reaches. */
function Stair({ s, rise, down }: { s: FloorLevel['stairs'][number]; rise: number; down?: boolean }) {
  const g = stairGeometry(s);
  const P = g.toPlan;
  const seg = (a: Vec, b: Vec, key: string, o: { w?: number; dash?: string } = {}) => <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={o.w ?? WEIGHT.light} strokeDasharray={o.dash} vectorEffect={NS} />;
  const out: React.ReactNode[] = [];
  const half = g.U / 2;
  if (g.u) {
    const g2 = g.run / Math.max(1, g.n2);
    for (let k = 0; k <= g.n1; k++) out.push(seg(P(0, k * g.going), P(half - 0.04, k * g.going), `a${k}`));
    for (let k = 0; k <= g.n2; k++) out.push(seg(P(half + 0.04, k * g2), P(g.U, k * g2), `b${k}`));
    out.push(seg(P(half - 0.04, 0), P(half - 0.04, g.run), 'w1', { w: WEIGHT.medium }), seg(P(half + 0.04, 0), P(half + 0.04, g.run), 'w2', { w: WEIGHT.medium }), seg(P(half - 0.04, g.run), P(half + 0.04, g.run), 'w3', { w: WEIGHT.medium }));
  } else for (let k = 0; k <= g.n; k++) out.push(seg(P(0, k * g.going), P(g.U, k * g.going), `a${k}`));
  // Walking line: from the foot up (or from the head down).
  const mid = g.u ? (g.run + g.T) / 2 : 0;
  const path = g.u ? [P(half / 2, 0.08), P(half / 2, mid), P(half * 1.5, mid), P(half * 1.5, 0.12)] : [P(half, 0.08), P(half, g.T - 0.12)];
  const line = down ? [...path].reverse() : path;
  const e = line[line.length - 1];
  const d0 = line[line.length - 2];
  const L = Math.hypot(e.x - d0.x, e.y - d0.y) || 1;
  const ux = (e.x - d0.x) / L;
  const uy = (e.y - d0.y) / L;
  const st = line[0];
  const { lab, text, lines, size } = stairLabel(s, rise, down);
  return (
    <g pointerEvents="none" stroke={INK_2} fill="none">
      <rect x={g.x0} y={g.y0} width={g.x1 - g.x0} height={g.y1 - g.y0} fill="#fff" strokeWidth={WEIGHT.medium} vectorEffect={NS} />
      {out}
      <polyline points={pts(line)} strokeWidth={WEIGHT.light} vectorEffect={NS} />
      <circle cx={st.x} cy={st.y} r={0.045} fill={INK_2} stroke="none" />
      <path d={`M${e.x} ${e.y}L${e.x - ux * 0.2 - uy * 0.08} ${e.y - uy * 0.2 + ux * 0.08}L${e.x - ux * 0.2 + uy * 0.08} ${e.y - uy * 0.2 - ux * 0.08}Z`} fill={INK_2} stroke="none" />
      <g fill={INK} stroke="#fff" strokeWidth={3} strokeLinejoin="round" style={{ paintOrder: 'stroke' }} textAnchor="middle">
        <text x={lab.x} y={lab.y + 0.06} fontSize={0.2} fontWeight={700}>
          {text}
        </text>
        {lines.map((l, i) => (
          <text key={i} x={lab.x} y={lab.y + 0.06 + (i + 1) * size * 1.25} fontSize={size}>
            {l}
          </text>
        ))}
      </g>
    </g>
  );
}

function Furniture({ f, selected }: { f: FurnitureItem; selected: boolean }) {
  const def = assetFor(f.type);
  const w = f.width;
  const d = f.depth;
  // Library items draw their own top view; anything unknown is a plain outline.
  const prims = useMemo(
    () => (def ? assetPlan(def, w, d, f.height ?? def.h, isOverhead(def, f.elevation ?? def.elevation)) : [{ k: 'rect' as const, x: -w / 2, y: -d / 2, w, h: d, rx: 0.04, style: 'fill' as const }]),
    [def, w, d, f.height, f.elevation]
  );
  return (
    <g data-kind="furniture" data-id={f.id} transform={`translate(${f.position.x} ${f.position.y}) rotate(${f.rotation})`}>
      <rect x={-w / 2} y={-d / 2} width={w} height={d} fill="transparent" stroke="none" />
      <PlanPrims prims={prims} ink={selected ? ACCENT : INK_2} fill={selected ? '#F3F6FE' : '#FFFFFF'} width={WEIGHT.light + 0.15} />
    </g>
  );
}

/**
 * Resize a gate from one of its handles: the start of the main gate (its far end stays put),
 * the joint between gate and door (the main gate's width, the door moving along), or the end
 * of the door (the door's width). Widths are clear openings, to 50 mm.
 */
export function resizeGate(base: BuildingProject, id: string, which: 'a' | 'b' | 'c', cur: Vec): BuildingProject {
  const next = structuredClone(base);
  const site = getSite(next);
  const g = site.gates.find((x) => `gate:${x.id}` === id);
  const drawn = siteLayout(base).gates.find((x) => `gate:${x.gate.id}` === id);
  if (!g || !drawn) return next;
  // Measured along the gate's own edge, from where it starts as drawn: edges of a shaped or
  // surveyed outline can run either way along the plan axes.
  const { a, b } = drawn.span;
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const sAt = (cur.x - a.x) * u.x + (cur.y - a.y) * u.y;
  const pier = PIERS[g.kind];
  const mainW = Math.max(0.8, g.width) + pier;
  const r = (n: number) => Math.round(n * 20) / 20;
  let width = g.width;
  let ped = g.pedestrianWidth;
  let start = 0;
  if (which === 'a') {
    // The start moves; the gate's far end stays put.
    width = r(Math.min(8, Math.max(0.8, mainW - sAt - pier)));
    start = mainW - (width + pier);
  } else if (which === 'b') width = r(Math.min(8, Math.max(0.8, sAt - pier)));
  else ped = r(Math.min(2, Math.max(0.7, sAt - mainW - PIERS.pedestrian)));
  const total = width + pier + (ped > 0 ? ped + PIERS.pedestrian : 0);
  const c = { x: a.x + u.x * (start + total / 2), y: a.y + u.y * (start + total / 2) };
  const P = site.plot;
  const ns = g.side === 'N' || g.side === 'S';
  next.site = { ...site, gates: site.gates.map((x) => (x.id === g.id ? { ...x, width, pedestrianWidth: ped, at: Math.round((ns ? c.x - P.x : c.y - P.y) * 100) / 100 } : x)) };
  return next;
}

/**
 * Move a measurement line to the pointer, square to itself: a side's dimension string ('top:chain',
 * 'left:overall'…) by its distance from the building's face, or the boundary lengths ('boundary:i',
 * the i-th side of the plot) by their distance out from the property line. To 50 mm.
 */
export function moveDim(base: BuildingProject, key: string, cur: Vec, b: { minX: number; minY: number; maxX: number; maxY: number }): BuildingProject {
  const next = structuredClone(base);
  const [side, which] = key.split(':');
  const r = (n: number) => Math.round(n * 20) / 20;
  if (side === 'boundary') {
    const pts = siteLayout(base).outline;
    const i = Number(which);
    const a = pts[i];
    const c = pts[(i + 1) % pts.length];
    if (!a || !c) return next;
    const cx = pts.reduce((t, q) => t + q.x, 0) / pts.length;
    const cy = pts.reduce((t, q) => t + q.y, 0) / pts.length;
    const L = Math.hypot(c.x - a.x, c.y - a.y) || 1;
    let n = { x: -(c.y - a.y) / L, y: (c.x - a.x) / L };
    const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
    if ((m.x - cx) * n.x + (m.y - cy) * n.y < 0) n = { x: -n.x, y: -n.y };
    next.boundaryDimOffsets = { ...(next.boundaryDimOffsets ?? {}), [i]: Math.max(0.15, r((cur.x - m.x) * n.x + (cur.y - m.y) * n.y)) };
    return next;
  }
  const s = side as 'top' | 'bottom' | 'left' | 'right';
  const dist = s === 'top' ? b.minY - cur.y : s === 'bottom' ? cur.y - b.maxY : s === 'left' ? b.minX - cur.x : cur.x - b.maxX;
  next.dimOffsets = { ...(next.dimOffsets ?? {}), [s]: { ...(next.dimOffsets?.[s] ?? {}), [which]: Math.max(0.3, r(dist)) } };
  return next;
}

/** Move a corner of the plot outline, or add one in the middle of a straight run (index: the run's first corner). */
export function moveBoundaryPoint(base: BuildingProject, index: number, insert: boolean, cur: Vec): BuildingProject {
  const next = structuredClone(base);
  const pts = siteLayout(base).outline.map((q) => ({ ...q }));
  if (insert) pts.splice(index + 1, 0, cur);
  else if (pts[index]) pts[index] = cur;
  // Sides are numbered from their first corner: a new corner shifts the later ones' dragged lengths along.
  if (insert && next.boundaryDimOffsets) {
    const o: Record<number, number> = {};
    for (const [k, v] of Object.entries(next.boundaryDimOffsets)) o[Number(k) > index ? Number(k) + 1 : Number(k)] = v;
    next.boundaryDimOffsets = o;
  }
  next.site = setOutline(getSite(next), pts);
  return next;
}

/** Corner and mid-point handles on the selected boundary, with each straight run's length. */
function BoundaryHandles({ model, k }: { model: BuildingProject; k: number }) {
  const pts = siteLayout(model).outline;
  if (pts.length < 3) return null;
  const r = 6 / k;
  const fs = 10 / k;
  const cx = pts.reduce((t, q) => t + q.x, 0) / pts.length;
  const cy = pts.reduce((t, q) => t + q.y, 0) / pts.length;
  return (
    <g>
      <polygon points={pts.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={ACCENT} strokeWidth={1.6} vectorEffect={NS} pointerEvents="none" />
      {pts.map((a, i) => {
        const b = pts[(i + 1) % pts.length];
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        let n = { x: -(b.y - a.y) / (L || 1), y: (b.x - a.x) / (L || 1) };
        if ((m.x - cx) * n.x + (m.y - cy) * n.y < 0) n = { x: -n.x, y: -n.y };
        const text = fmtMM(L);
        const q = { x: m.x + n.x * (r + 14 / k), y: m.y + n.y * (r + 14 / k) };
        return (
          <g key={`e${i}`}>
            {L * k > 70 && (
              <g pointerEvents="none">
                <rect x={q.x - (text.length * fs * 0.3 + 4 / k)} y={q.y - fs * 0.72} width={text.length * fs * 0.6 + 8 / k} height={fs * 1.45} rx={fs * 0.4} fill="#1A1917" />
                <text x={q.x} y={q.y + fs * 0.35} fontSize={fs} fill="#fff" textAnchor="middle" style={{ fontFeatureSettings: '"tnum"' }}>
                  {text}
                </text>
              </g>
            )}
            {L * k > 28 && <circle data-boundary-pt={i} data-insert="1" cx={m.x} cy={m.y} r={r * 0.8} fill={ACCENT} fillOpacity={0.15} stroke={ACCENT} strokeWidth={1.4} vectorEffect={NS} style={{ cursor: 'copy' }} />}
          </g>
        );
      })}
      {pts.map((q, i) => (
        <rect key={`c${i}`} data-boundary-pt={i} x={q.x - r} y={q.y - r} width={r * 2} height={r * 2} rx={r * 0.3} fill="#fff" stroke={ACCENT} strokeWidth={1.6} vectorEffect={NS} style={{ cursor: 'move' }} />
      ))}
    </g>
  );
}

/** Size handles on the selected gate: its start, the joint with the door, and the door's end, with the clear widths. */
function GateHandles({ model, id, k }: { model: BuildingProject; id: string; k: number }) {
  const g = siteLayout(model).gates.find((x) => `gate:${x.gate.id}` === id);
  if (!g) return null;
  const { a, b } = g.span;
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const joint = { x: a.x + u.x * g.main.width, y: a.y + u.y * g.main.width };
  const r = 6 / k;
  const fs = 11 / k;
  const handles: ['a' | 'b' | 'c', Vec][] = g.ped ? [['a', a], ['b', joint], ['c', b]] : [['a', a], ['b', b]];
  // Width labels on the street side of the gate.
  const lab = (c: Vec, text: string, key: string) => {
    const q = { x: c.x + g.out.x * (0.55 + 14 / k), y: c.y + g.out.y * (0.55 + 14 / k) };
    return (
      <g key={key} pointerEvents="none">
        <rect x={q.x - (text.length * fs * 0.32 + 5 / k)} y={q.y - fs * 0.75} width={text.length * fs * 0.64 + 10 / k} height={fs * 1.5} rx={fs * 0.4} fill="#1A1917" />
        <text x={q.x} y={q.y + fs * 0.35} fontSize={fs} fill="#fff" textAnchor="middle" style={{ fontFeatureSettings: '"tnum"' }}>
          {text}
        </text>
      </g>
    );
  };
  return (
    <g>
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={ACCENT} strokeWidth={2} vectorEffect={NS} pointerEvents="none" />
      {lab(g.main.center, `Gate ${fmtMM(g.gate.width)}`, 'lm')}
      {g.ped && lab(g.ped.center, `Door ${fmtMM(g.gate.pedestrianWidth)}`, 'lp')}
      {handles.map(([which, q]) => (
        <rect
          key={which}
          data-gate-handle={which}
          x={q.x - r}
          y={q.y - r}
          width={r * 2}
          height={r * 2}
          rx={r * 0.3}
          fill="#fff"
          stroke={ACCENT}
          strokeWidth={1.6}
          vectorEffect={NS}
          style={{ cursor: Math.abs(u.x) > Math.abs(u.y) ? 'ew-resize' : 'ns-resize' }}
        />
      ))}
    </g>
  );
}

/** A grab handle off the back of the selected item; drag it round to turn the item. */
function RotateHandle({ level, id, k, rotating }: { level: FloorLevel; id: string; k: number; rotating: number | null }) {
  const f = level.furniture.find((x) => x.id === id);
  const n = !f ? level.mepNodes.find((x) => x.id === id && (x.model || x.kind === 'ac_split' || x.kind === 'ceiling_fan')) : undefined;
  if (!f && !n) return null;
  const def = f ? assetFor(f.type) : mepAsset(n!);
  const pos = (f ?? n)!.position;
  const rot = (f ? f.rotation : n!.rotation ?? (n!.wallSide ? WALL_SIDE_ROT[n!.wallSide] : 0)) ?? 0;
  const d = f ? f.depth : n?.size?.d ?? def?.d ?? 0.4;
  const w = f ? f.width : n?.size?.w ?? def?.w ?? 0.4;
  const reach = Math.max(d, w * 0.3) / 2 + 26 / k;
  const r = 7 / k;
  return (
    <g transform={`translate(${pos.x} ${pos.y}) rotate(${rot})`}>
      <line x1={0} y1={-d / 2} x2={0} y2={-reach + r} stroke={ACCENT} strokeWidth={1.2} vectorEffect={NS} />
      <circle data-rotate="1" cx={0} cy={-reach} r={r} fill="#FFFFFF" stroke={ACCENT} strokeWidth={1.6} vectorEffect={NS} style={{ cursor: 'grab' }} />
      <path d={`M ${-r * 0.45} ${-reach - r * 0.1} A ${r * 0.45} ${r * 0.45} 0 1 1 ${r * 0.1} ${-reach + r * 0.42}`} fill="none" stroke={ACCENT} strokeWidth={1.1} vectorEffect={NS} style={{ pointerEvents: 'none' }} />
      {rotating !== null && (
        <g transform={`rotate(${-rot} 0 ${-reach - 20 / k})`}>
          <rect x={-22 / k} y={-reach - 30 / k} width={44 / k} height={18 / k} rx={9 / k} fill="#1A1917" />
          <text x={0} y={-reach - 21 / k} fontSize={11 / k} fill="#FFFFFF" textAnchor="middle" dominantBaseline="central" style={{ fontFeatureSettings: '"tnum"' }}>
            {Math.round(rotating)}°
          </text>
        </g>
      )}
    </g>
  );
}

function Fixture({ n, selected }: { n: MEPNode; selected: boolean }) {
  const def = mepAsset(n);
  const sz = def ? mepSize(n, def) : null;
  const prims = useMemo(() => (def && sz ? assetPlan(def, sz.w, sz.d, sz.h, isOverhead(def, n.elevation ?? def.elevation)) : []), [def, sz?.w, sz?.d, sz?.h, n.elevation]);
  if (!def) return null;
  const rot = n.rotation ?? (n.wallSide ? WALL_SIDE_ROT[n.wallSide] : 0);
  return (
    <g data-kind="mep_node" data-id={n.id} transform={`translate(${n.position.x} ${n.position.y}) rotate(${rot})`}>
      {/* Overhead: only its own lines are clickable, so the furniture underneath stays easy to pick. */}
      <g style={{ pointerEvents: 'visibleStroke' }}>
        <PlanPrims prims={prims} ink={selected ? ACCENT : INK_3} width={WEIGHT.light} />
      </g>
    </g>
  );
}

function Selection({
  level,
  geoFrames,
  selectedId,
  k,
}: {
  model: BuildingProject;
  level: FloorLevel;
  geoFrames: Map<string, ReturnType<typeof wallFrame>>;
  selectedId: string | null;
  k: number;
}) {
  if (!selectedId) return null;
  const S = { fill: 'none', stroke: ACCENT, strokeWidth: 2, vectorEffect: NS, pointerEvents: 'none' as const };
  const handle = (q: Vec, key: string) => <rect key={key} x={q.x - 4 / k} y={q.y - 4 / k} width={8 / k} height={8 / k} fill="#fff" stroke={ACCENT} strokeWidth={1.5} vectorEffect={NS} pointerEvents="none" />;

  const wf = geoFrames.get(selectedId);
  if (wf) {
    const t = wf.wall.thickness / 2;
    const q = [along(wf, -t, -t), along(wf, wf.length + t, -t), along(wf, wf.length + t, t), along(wf, -t, t)];
    return (
      <g>
        <polygon points={pts(q)} {...S} />
        {handle(wf.wall.start, 'a')}
        {handle(wf.wall.end, 'b')}
        <LengthLabel a={wf.wall.start} b={wf.wall.end} k={k} strong />
      </g>
    );
  }
  const room = level.rooms.find((r) => r.id === selectedId);
  if (room) return <polygon points={pts(room.polygon)} {...S} fill="rgba(47,85,212,0.07)" />;
  const op = level.openings.find((o) => o.id === selectedId);
  if (op) {
    const f = geoFrames.get(op.wallId);
    if (f) return <polygon points={pts(openingSymbol(f, op).hit)} {...S} />;
  }
  const col = level.columns.find((c) => c.id === selectedId);
  if (col) return <rect x={col.position.x - col.width / 2 - 0.06} y={col.position.y - col.depth / 2 - 0.06} width={col.width + 0.12} height={col.depth + 0.12} {...S} />;
  const fur = level.furniture.find((f) => f.id === selectedId);
  if (fur)
    return (
      <g transform={`translate(${fur.position.x} ${fur.position.y}) rotate(${fur.rotation})`}>
        <rect x={-fur.width / 2 - 0.05} y={-fur.depth / 2 - 0.05} width={fur.width + 0.1} height={fur.depth + 0.1} rx={0.04} {...S} strokeDasharray="5 3" />
      </g>
    );
  return null;
}
