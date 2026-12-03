import { BuildingProject, Opening } from '../model/types';
import { calculateBOQ } from './boqCalculator';
import { checkProject } from './compliance';
import { polygonArea, polygonPerimeter } from './geometry';
import { structuralDesign } from './structure';
import { computeElectricalSLD, computePlumbingRiser } from './mepEngine';

export interface DoorScheduleRow {
  mark: string;
  style: string;
  widthMm: number;
  heightMm: number;
  leafSpec: string;
  frameSpec: string;
  fireRating: string;
  count: number;
}

export interface WindowScheduleRow {
  mark: string;
  style: string;
  widthMm: number;
  heightMm: number;
  sillMm: number;
  glazingSpec: string;
  uValue: number;
  count: number;
}

export interface RoomScheduleRow {
  code: string;
  levelName: string;
  name: string;
  areaM2: number;
  perimeterM: number;
  floorFinish: string;
  wallFinish: string;
  ceilingFinish: string;
  clearHeightM: number;
  minLightAreaM2: number;
  compliance: 'PASS' | 'REVIEW';
}

export interface BeamScheduleRow {
  mark: string;
  location: string;
  sizeMm: string;
  concreteGrade: string;
  topSteel: string;
  bottomSteel: string;
  stirrups: string;
  maxSpanM: number;
  spanDepthRatio: number;
  status: 'PASS' | 'CHECK';
}

export interface ColumnFootingScheduleRow {
  levelName: string;
  colMark: string;
  colSizeMm: string;
  axialLoadKN: number;
  mainBars: string;
  footingMark: string;
  footingSizeMm: string;
  pccBlindingMm: string;
  bottomMesh: string;
}

export interface BarBendingRow {
  barMark: string;
  diameterMm: number;
  shapeCode: '00' | '21' | '51';
  member: string;
  totalBars: number;
  cutLengthM: number;
  totalWeightKg: number;
}

export interface ComplianceCheckItem {
  code: string;
  discipline: string;
  requirement: string;
  actual: string;
  status: 'PASS' | 'REVIEW';
}

export interface EngineeringSchedulesReport {
  doors: DoorScheduleRow[];
  windows: WindowScheduleRow[];
  rooms: RoomScheduleRow[];
  beams: BeamScheduleRow[];
  columns: ColumnFootingScheduleRow[];
  bbs: BarBendingRow[];
  complianceChecks: ComplianceCheckItem[];
  totalWindowGlazingM2: number;
  glazingToFloorPct: number;
}

function assignOpeningMarks(project: BuildingProject): Map<string, string> {
  const map = new Map<string, string>();
  const doorGroups = new Map<string, string>();
  const winGroups = new Map<string, string>();
  const usedDoorMarks = new Set<string>();
  const usedWinMarks = new Set<string>();

  const allOps: Opening[] = project.levels.flatMap((l) => l.openings);
  // Deterministic ordering: largest width first
  const sorted = [...allOps].sort((a, b) => b.width - a.width || a.style.localeCompare(b.style));

  // Pass 1: preserve first unique occurrence of any preset/user opening mark
  const pendingDoorKeys: string[] = [];
  const pendingWinKeys: string[] = [];
  for (const op of sorted) {
    const key = `${op.kind}|${op.style}|${Math.round(op.width * 1000)}|${Math.round(op.height * 1000)}`;
    if (op.kind === 'door') {
      if (!doorGroups.has(key) && !pendingDoorKeys.includes(key)) {
        if (op.label && !usedDoorMarks.has(op.label)) {
          doorGroups.set(key, op.label);
          usedDoorMarks.add(op.label);
        } else {
          pendingDoorKeys.push(key);
        }
      }
    } else {
      if (!winGroups.has(key) && !pendingWinKeys.includes(key)) {
        if (op.label && !usedWinMarks.has(op.label)) {
          winGroups.set(key, op.label);
          usedWinMarks.add(op.label);
        } else {
          pendingWinKeys.push(key);
        }
      }
    }
  }

  // Pass 2: assign sequential unique marks for colliding or unlabeled opening types
  let dCounter = 1;
  for (const key of pendingDoorKeys) {
    while (usedDoorMarks.has(`D${dCounter}`)) dCounter++;
    const mark = `D${dCounter++}`;
    doorGroups.set(key, mark);
    usedDoorMarks.add(mark);
  }
  let wCounter = 1;
  for (const key of pendingWinKeys) {
    while (usedWinMarks.has(`W${wCounter}`)) wCounter++;
    const mark = `W${wCounter++}`;
    winGroups.set(key, mark);
    usedWinMarks.add(mark);
  }

  for (const op of sorted) {
    const key = `${op.kind}|${op.style}|${Math.round(op.width * 1000)}|${Math.round(op.height * 1000)}`;
    map.set(op.id, op.kind === 'door' ? doorGroups.get(key)! : winGroups.get(key)!);
  }
  return map;
}

export function getOpeningMarkMap(project: BuildingProject): Map<string, string> {
  return assignOpeningMarks(project);
}

export function computeEngineeringSchedules(project: BuildingProject): EngineeringSchedulesReport {
  const markMap = assignOpeningMarks(project);
  const doorBuckets = new Map<string, DoorScheduleRow>();
  const winBuckets = new Map<string, WindowScheduleRow>();
  const rooms: RoomScheduleRow[] = [];

  let totalFloorAreaM2 = 0;
  let totalWindowGlazingM2 = 0;
  let minCeilingH = Infinity;

  for (const lvl of project.levels) {
    for (const op of lvl.openings) {
      const mark = markMap.get(op.id) ?? (op.kind === 'door' ? 'D1' : 'W1');
      const widthMm = Math.round(op.width * 1000);
      const heightMm = Math.round(op.height * 1000);
      const sillMm = Math.round(op.sillHeight * 1000);

      if (op.kind === 'door') {
        const key = `${mark}|${widthMm}|${heightMm}|${op.style}`;
        const existing = doorBuckets.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          doorBuckets.set(key, {
            mark,
            style: op.style.charAt(0).toUpperCase() + op.style.slice(1),
            widthMm,
            heightMm,
            leafSpec:
              op.style === 'garage'
                ? 'Insulated Sectional Steel 40mm'
                : op.style === 'sliding'
                ? 'Thermally Broken Al + Laminated Glass'
                : '45mm Solid Core Timber / Veneer',
            frameSpec: op.style === 'garage' ? 'Galv. Steel Track' : '150×50mm Hardwood / Al',
            fireRating: widthMm >= 1000 || op.style === 'garage' ? 'FD30 (EN 1634)' : 'Standard',
            count: 1,
          });
        }
      } else {
        totalWindowGlazingM2 += op.width * op.height;
        const key = `${mark}|${widthMm}|${heightMm}|${op.style}`;
        const existing = winBuckets.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          winBuckets.set(key, {
            mark,
            style: op.style.charAt(0).toUpperCase() + op.style.slice(1),
            widthMm,
            heightMm,
            sillMm,
            glazingSpec: '6+12A+6mm Low-E Double Glazed',
            uValue: 1.6,
            count: 1,
          });
        }
      }
    }

    lvl.rooms.forEach((rm, idx) => {
      const areaM2 = Number(polygonArea(rm.polygon).toFixed(2));
      const perimeterM = Number(polygonPerimeter(rm.polygon).toFixed(2));
      totalFloorAreaM2 += areaM2;
      minCeilingH = Math.min(minCeilingH, rm.ceilingHeight);

      const isWet = rm.category === 'bathroom' || rm.category === 'kitchen' || rm.category === 'utility';
      const isHabitable = rm.category === 'living' || rm.category === 'bedroom' || rm.category === 'office';
      const minAreaReq = isHabitable ? 6.5 : 1.5;

      rooms.push({
        code: `RM-${lvl.index + 1}${String(idx + 1).padStart(2, '0')}`,
        levelName: `L${lvl.index + 1}`,
        name: rm.name,
        areaM2,
        perimeterM,
        floorFinish: rm.finish.replace('_', ' '),
        wallFinish: rm.category === 'bathroom' ? 'Glazed Ceramic Tile (2.4m H)' : 'Emulsion on 15mm Cement Plaster',
        ceilingFinish: isWet ? 'MR Gypsum + Acrylic Paint' : '12mm Skim Coat + White Emulsion',
        clearHeightM: Number(rm.ceilingHeight.toFixed(2)),
        minLightAreaM2: Number((isHabitable ? areaM2 * 0.08 : areaM2 * 0.04).toFixed(2)),
        compliance: areaM2 >= minAreaReq && rm.ceilingHeight >= 2.3 ? 'PASS' : 'REVIEW',
      });
    });
  }

  // Beams, columns and footings from the structural design (BS 8110, BS 8004).
  const st = structuralDesign(project);
  const types = new Map<string, BeamScheduleRow>();
  for (const b of [...(st.raft ? st.raft.beams : st.groundBeams), ...st.beams.flat()]) {
    const r = types.get(b.type);
    const ratio = Number((b.span / Math.max(0.1, b.depth - 0.06)).toFixed(1));
    if (r) {
      if (b.span > r.maxSpanM) Object.assign(r, { maxSpanM: b.span, spanDepthRatio: ratio });
      if (!b.ok) r.status = 'CHECK';
      continue;
    }
    types.set(b.type, {
      mark: b.type,
      location: b.type.startsWith('FB') ? 'Foundation beam' : b.type.startsWith('GB') ? 'Ground beam' : b.type.startsWith('RB') ? 'Roof ring / roof beam' : 'Floor beam',
      sizeMm: `${Math.round(b.width * 1000)} × ${Math.round(b.depth * 1000)}`,
      concreteGrade: 'C32/40',
      topSteel: b.top,
      bottomSteel: b.bottom,
      stirrups: b.links,
      maxSpanM: b.span,
      spanDepthRatio: ratio,
      status: b.ok ? 'PASS' : 'CHECK',
    });
  }
  const beams: BeamScheduleRow[] = [...types.values()];
  const maxSpanM = Math.max(0, ...beams.map((b) => b.maxSpanM));
  const ground = project.levels[0];
  const columns: ColumnFootingScheduleRow[] = st.columns.map((c) => {
    const f = st.footings.find((x) => x.columns.includes(c.label));
    return {
      levelName: `L${c.level + 1}`,
      colMark: c.label,
      colSizeMm: `${Math.round(Math.max(c.width, c.modelWidth) * 1000)} × ${Math.round(Math.max(c.depth, c.modelDepth) * 1000)}`,
      axialLoadKN: Math.round(c.N),
      mainBars: `${c.bars} + ${c.links}`,
      footingMark: st.raft ? 'Raft' : f?.type ?? '',
      footingSizeMm: st.raft ? `${Math.round(st.raft.thickness * 1000)} thick` : f ? `${Math.round(f.w * 1000)} × ${Math.round(f.d * 1000)} × ${Math.round(f.t * 1000)}` : '',
      pccBlindingMm: '75 mm C16/20',
      bottomMesh: st.raft ? `${st.raft.bottom} B/W` : f ? `${f.mesh} B/W` : '',
    };
  });

  // Bar Bending Schedule (BS 8666) scaled from BOQ steel demand
  const boq = calculateBOQ(project);
  const totalSteel = Math.max(600, boq.rawMaterials.rebarSteelKg);
  const bbs: BarBendingRow[] = [
    {
      barMark: '01',
      diameterMm: 16,
      shapeCode: '00',
      member: 'RC Columns & Main Beams (Longitudinal)',
      totalBars: Math.max(24, project.levels.reduce((s, l) => s + l.columns.length * 4, 0)),
      cutLengthM: Number((project.levels.length * 3.4 + 0.6).toFixed(2)),
      totalWeightKg: Math.round(totalSteel * 0.34),
    },
    {
      barMark: '02',
      diameterMm: 12,
      shapeCode: '21',
      member: 'Pad Footing B/W Mesh & Plinth Tie Beams',
      totalBars: Math.max(48, (ground?.columns.length ?? 6) * 14),
      cutLengthM: 1.55,
      totalWeightKg: Math.round(totalSteel * 0.28),
    },
    {
      barMark: '03',
      diameterMm: 10,
      shapeCode: '00',
      member: '2-Way RC Slabs (Ø10@150 B1/B2 & T1/T2)',
      totalBars: Math.max(60, Math.round(totalFloorAreaM2 * 1.15)),
      cutLengthM: Number(maxSpanM.toFixed(2)),
      totalWeightKg: Math.round(totalSteel * 0.24),
    },
    {
      barMark: '04',
      diameterMm: 8,
      shapeCode: '51',
      member: 'Shear Links & Column Helical/Closed Stirrups',
      totalBars: Math.max(120, Math.round(totalFloorAreaM2 * 2.2)),
      cutLengthM: 1.05,
      totalWeightKg: Math.round(totalSteel * 0.14),
    },
  ];

  const glazingToFloorPct =
    totalFloorAreaM2 > 0 ? Number(((totalWindowGlazingM2 / totalFloorAreaM2) * 100).toFixed(1)) : 12.0;

  const sld = computeElectricalSLD(project);
  const plumb = computePlumbingRiser(project);
  // The same checks as the Standards sheet, one line per group.
  const all = checkProject(project);
  const line = (group: string, discipline: string, code: string, requirement: string): ComplianceCheckItem => {
    const g = all.filter((c) => c.group === group);
    const bad = g.filter((c) => c.status !== 'pass');
    return { code, discipline, requirement, actual: bad.length ? `${g.length - bad.length}/${g.length} met; ${bad.slice(0, 2).map((c) => `${c.item}: ${c.actual}`).join('; ')}` : `${g.length} checks met`, status: bad.length ? 'REVIEW' : 'PASS' };
  };
  const complianceChecks: ComplianceCheckItem[] = [
    line('Doors', 'Architectural', 'AD K / AD M', 'Door handing, stair landings, clear widths'),
    ...(all.some((c) => c.group === 'Stairs') ? [line('Stairs', 'Architectural', 'BS 5395-1 / AD K', 'Rise, going, pitch, width')] : []),
    line('Rooms', 'Architectural', 'NDSS / AD M', 'Room sizes, halls, access'),
    line('Light & air', 'Architectural', 'BS 8206-2 / AD F', 'Glazing and openable area'),
    line('Safety', 'Architectural', 'BS 6180 / AD B / AD K', 'Guarding, escape, safety glazing, alarms'),
    line('Wind & rain', 'Structural & Storm', 'BS 6399-2 / BS EN 12056-3', 'Site wind and rain, drainage, exposure'),
    line('Structure', 'Structural', 'BS 8110 / BS 8004', 'Frame and foundations'),
    { code: 'BS 7671', discipline: 'Electrical', requirement: 'Voltage drop <= 3% (light) / <= 5% (power) & 30mA RCD', actual: `Max ΔV = ${sld.maxVoltageDropPct}% · 30mA RCCB + ${sld.spdSpec}`, status: sld.maxVoltageDropPct <= 4.5 ? 'PASS' : 'REVIEW' },
    { code: 'BS EN 806 / BS EN 12056-2', discipline: 'Plumbing', requirement: 'Pipe velocity <= 2.4 m/s, 1:60 drain slope', actual: `v = ${plumb.designVelocityMps} m/s`, status: plumb.designVelocityMps <= 2.4 ? 'PASS' : 'REVIEW' },
  ];

  return {
    doors: Array.from(doorBuckets.values()),
    windows: Array.from(winBuckets.values()),
    rooms,
    beams,
    columns,
    bbs,
    complianceChecks,
    totalWindowGlazingM2: Number(totalWindowGlazingM2.toFixed(2)),
    glazingToFloorPct,
  };
}
