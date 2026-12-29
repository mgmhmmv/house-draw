/**
 * Standard Electrical Load Calculation Engine (IEC 60364 / BS 7671 / MNBC / STELCO & FENAKA).
 * Computes level-by-level and category-by-category connected load, diversity factors,
 * maximum demand (kW & kVA), design current, main switchgear & incoming feeder sizing,
 * estimated daily energy consumption, and solar PV offset for any BuildingProject.
 */
import { inverterSpec } from '../model/pvModule';
import { getRoofDrainageConfig, getSolarConfig, scopeLevels, type BuildingProject, type FloorLevel, type LoadItemGroup, type LoadScheduleItem, type Room } from '../model/types';

export interface LoadCategoryRow {
  id: string;
  category: string;
  basis: string;
  connectedKW: number;
  diversityFactor: number;
  demandKW: number;
  powerFactor: number;
  apparentKVA: number;
  designAmps: number;
  dailyKWh: number;
}

export interface LoadLevelRow {
  levelId: string;
  levelName: string;
  areaM2: number;
  source: 'Measured' | 'Estimated';
  lightingKW: number;
  powerKW: number;
  hvacKW: number;
  waterKitchenKW: number;
  connectedKW: number;
  demandKW: number;
  dailyKWh: number;
}

export interface LoadApplianceRow {
  id: string;
  item: string;
  category: LoadItemGroup;
  qty: number;
  /** From the project's equipment schedule: make/model, where it is and where its rating comes from. */
  model?: string;
  levelName?: string;
  zone?: string;
  source?: LoadScheduleItem['source'];
  duty?: number;
  unitWatts: number;
  connectedKW: number;
  diversityFactor: number;
  demandKW: number;
  hoursPerDay: number;
  dailyKWh: number;
}

export interface LoadCalculationReport {
  levels: LoadLevelRow[];
  categories: LoadCategoryRow[];
  appliances: LoadApplianceRow[];
  totalAreaM2: number;
  totalConnectedKW: number;
  totalDemandKW: number;
  overallDiversity: number;
  powerFactor: number;
  totalApparentKVA: number;
  supplySystem: string;
  isThreePhase: boolean;
  nominalVoltageV: number;
  designCurrentA: number;
  recommendedBreakerA: number;
  mainBreakerSpec: string;
  incomingCableSpec: string;
  earthingSpec: string;
  spdSpec: string;
  totalDailyKWh: number;
  estMonthlyKWh: number;
  solar: {
    enabled: boolean;
    panelCount: number;
    panelWattage: number;
    arrayKwp: number;
    inverterKW: number;
    batteryKWh: number;
    estDailyKWh: number;
    estAnnualKWh: number;
    offsetPct: number;
    recommendedInverterKW: number;
    recommendedBatteryKWh: number;
  };
  methodologyNote: string;
  /** True when the figures come from the project's equipment schedule rather than room areas. */
  fromSchedule?: boolean;
}

const STANDARD_BREAKERS = [32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630];

function nextBreaker(amps: number): number {
  const target = amps * 1.25;
  return STANDARD_BREAKERS.find((b) => b >= target) ?? Math.ceil(target / 100) * 100;
}

/** Main breaker for the demand, and never smaller than the solar inverter's own breaker: its full output can flow out through the main. */
function supplyBreaker(model: BuildingProject, amps: number, threePhase: boolean): number {
  const pv = getSolarConfig(model);
  return Math.max(nextBreaker(amps), pv.enabled ? inverterSpec(pv.inverterKW, pv.batteryKWh, threePhase).breakerA : 0);
}

export function feederCableSpec(breakerA: number, threePhase: boolean): string {
  const cores = threePhase ? '4C' : '2C';
  if (breakerA <= 40) return `${cores} × 10 mm² Cu XLPE/SWA + 10 mm² PE`;
  if (breakerA <= 63) return `${cores} × 16 mm² Cu XLPE/SWA + 16 mm² PE`;
  if (breakerA <= 80) return `${cores} × 25 mm² Cu XLPE/SWA + 16 mm² PE`;
  if (breakerA <= 100) return `${cores} × 35 mm² Cu XLPE/SWA + 16 mm² PE`;
  if (breakerA <= 125) return `${cores} × 50 mm² Cu XLPE/SWA + 25 mm² PE`;
  if (breakerA <= 160) return `${cores} × 70 mm² Cu XLPE/SWA + 35 mm² PE`;
  if (breakerA <= 200) return `${cores} × 95 mm² Cu XLPE/SWA + 50 mm² PE`;
  if (breakerA <= 250) return `${cores} × 120 mm² Cu XLPE/SWA + 70 mm² PE`;
  if (breakerA <= 315) return `${cores} × 150 mm² Cu XLPE/SWA + 70 mm² PE`;
  return `${cores} × 185 mm² Cu XLPE/SWA + 95 mm² PE`;
}

function roomArea(r: Room): number {
  const poly = r.polygon;
  if (!poly || poly.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function roomKind(r: Room): string {
  const c = (r.category as string | undefined) || '';
  if (c) return c.toLowerCase();
  const n = (r.name || '').toLowerCase();
  if (/terrace|balcony|verandah|porch|deck/.test(n)) return 'balcony';
  if (/bath|toilet|wc|restroom|ensuite/.test(n)) return 'bathroom';
  if (/kitchen|pantry/.test(n)) return 'kitchen';
  if (/bed|suite|kids|master/.test(n)) return 'bedroom';
  if (/living|lounge|cafe|shop|retail/.test(n)) return 'living';
  if (/dining/.test(n)) return 'dining';
  if (/office|study/.test(n)) return 'office';
  return 'hallway';
}

function isOutdoorRoom(r: Room): boolean {
  const t = roomKind(r);
  return t === 'terrace' || t === 'balcony' || t === 'porch' || t === 'garage' || t === 'outdoor';
}

function isConditionedRoom(r: Room): boolean {
  const t = roomKind(r);
  return t === 'bedroom' || t === 'living' || t === 'dining' || t === 'office' || t === 'study';
}

function estimateRoomAcKW(r: Room): number {
  if (!isConditionedRoom(r)) return 0;
  const a = roomArea(r);
  if (a < 5) return 0;
  if (a <= 15) return 1.1; // 12,000 BTU inverter split
  if (a <= 26) return 1.6; // 18,000 BTU inverter split
  if (a <= 45) return 2.2; // 24,000 BTU inverter split
  return 3.0; // 36,000 BTU / twin split
}

function computeLevelLoad(lvl: FloorLevel): LoadLevelRow {
  const enclosedRooms = lvl.rooms.filter((r) => !isOutdoorRoom(r));
  const areaM2 = Number(lvl.rooms.reduce((s, r) => s + roomArea(r), 0).toFixed(1));
  const enclosedArea = enclosedRooms.reduce((s, r) => s + roomArea(r), 0);

  // Check if the level has placed MEP fixture nodes (beyond DB/meter/solar)
  const fixtureNodes = lvl.mepNodes.filter(
    (n) =>
      n.kind === 'light_ceiling' ||
      n.kind === 'ceiling_fan' ||
      n.kind === 'outlet_duplex' ||
      n.kind === 'ac_split' ||
      n.kind === 'water_heater'
  );
  const measured = fixtureNodes.length >= 3;

  let lightingKW = 0;
  let powerKW = 0;
  let hvacKW = 0;
  let waterKitchenKW = 0;

  if (measured) {
    for (const n of fixtureNodes) {
      if (n.kind === 'light_ceiling') lightingKW += (n.wattage ?? 18) / 1000;
      else if (n.kind === 'ceiling_fan') lightingKW += (n.wattage ?? 60) / 1000;
      else if (n.kind === 'outlet_duplex') powerKW += (n.wattage ?? 350) / 1000;
      else if (n.kind === 'ac_split') {
        if (n.label === 'EF') lightingKW += (n.wattage ?? 40) / 1000;
        else hvacKW += (n.wattage ?? 1500) / 1000;
      } else if (n.kind === 'water_heater') waterKitchenKW += (n.wattage ?? 1800) / 1000;
    }
    const kitchens = enclosedRooms.filter((r) => roomKind(r) === 'kitchen').length;
    waterKitchenKW += kitchens * 3.5;
  } else {
    // Standard MNBC / IEC 60364 room-based electrical allowance
    const fanRooms = enclosedRooms.filter((r) => isConditionedRoom(r) || roomKind(r) === 'kitchen').length;
    lightingKW = (areaM2 * 9) / 1000 + fanRooms * 0.06;
    powerKW = Math.max(1.0, (enclosedArea * 18) / 1000);
    hvacKW = enclosedRooms.reduce((s, r) => s + estimateRoomAcKW(r), 0);
    const baths = enclosedRooms.filter((r) => roomKind(r) === 'bathroom').length;
    const kitchens = enclosedRooms.filter((r) => roomKind(r) === 'kitchen').length;
    waterKitchenKW = baths * 1.5 + kitchens * 3.5;
  }

  const connectedKW = lightingKW + powerKW + hvacKW + waterKitchenKW;
  // Diversified demand per level using standard IEC 60364 / Maldives tropical factors
  const demandKW = lightingKW * 0.66 + powerKW * 0.45 + hvacKW * 0.70 + waterKitchenKW * 0.50;
  // Daily kWh estimate (inverter AC avg ~38% of peak over 9 hrs, lighting 5 hrs, sockets 4 hrs, WH/kitchen 1.8 hrs)
  const dailyKWh = lightingKW * 0.66 * 5.0 + powerKW * 0.35 * 4.0 + hvacKW * 0.38 * 9.0 + waterKitchenKW * 0.45 * 1.8;

  return {
    levelId: lvl.id,
    levelName: lvl.name.replace(/\s*\(.*\)/, ''),
    areaM2,
    source: measured ? 'Measured' : 'Estimated',
    lightingKW: Number(lightingKW.toFixed(2)),
    powerKW: Number(powerKW.toFixed(2)),
    hvacKW: Number(hvacKW.toFixed(2)),
    waterKitchenKW: Number(waterKitchenKW.toFixed(2)),
    connectedKW: Number(connectedKW.toFixed(2)),
    demandKW: Number(demandKW.toFixed(2)),
    dailyKWh: Number(dailyKWh.toFixed(1)),
  };
}

export function computeLoadCalculation(model: BuildingProject): LoadCalculationReport {
  if (model.loadSchedule?.items?.length) return computeFromSchedule(model);
  const activeLevels = scopeLevels(model);
  const decorativeCount = model.levels.length - activeLevels.length;
  const levels = activeLevels.map(computeLevelLoad);
  const totalAreaM2 = Number(levels.reduce((s, l) => s + l.areaM2, 0).toFixed(1));

  // Common building mechanical loads (only when Ground/whole building is in scope, not upper-floor-only renovations)
  const isPartialRenovation = decorativeCount > 0;
  const hasPump = !isPartialRenovation && (model.waterSupply?.mode as string | undefined) !== 'mains';
  const hasLift = !isPartialRenovation && activeLevels.length >= 5;
  const commonConnectedKW = (hasPump ? 0.75 : 0) + (hasLift ? 4.5 : 0);
  const commonDemandKW = (hasPump ? 0.75 * 0.8 : 0) + (hasLift ? 4.5 * 0.5 : 0);
  const commonDailyKWh = (hasPump ? 1.5 : 0) + (hasLift ? 8.5 : 0);

  if (commonConnectedKW > 0) {
    levels.push({
      levelId: 'common_mep',
      levelName: hasLift ? 'Common (Lift & Pump)' : 'Common (Pump)',
      areaM2: 0,
      source: 'Estimated',
      lightingKW: 0,
      powerKW: Number(commonConnectedKW.toFixed(2)),
      hvacKW: 0,
      waterKitchenKW: 0,
      connectedKW: Number(commonConnectedKW.toFixed(2)),
      demandKW: Number(commonDemandKW.toFixed(2)),
      dailyKWh: Number(commonDailyKWh.toFixed(1)),
    });
  }

  const sumLight = levels.reduce((s, l) => s + l.lightingKW, 0);
  const sumPower = levels.filter((l) => l.levelId !== 'common_mep').reduce((s, l) => s + l.powerKW, 0);
  const sumHvac = levels.reduce((s, l) => s + l.hvacKW, 0);
  const sumWHK = levels.reduce((s, l) => s + l.waterKitchenKW, 0);

  // Inter-floor diversity scales slightly down for multi-storey buildings (BS 7671 / IEC 60364 coincidence)
  const multiFloorFactor = activeLevels.length >= 6 ? 0.82 : activeLevels.length >= 3 ? 0.90 : 1.0;

  const rawCats: {
    id: string;
    category: string;
    basis: string;
    connectedKW: number;
    df: number;
    pf: number;
    dailyKWh: number;
  }[] = [
    {
      id: 'L',
      category: 'Lighting & Ceiling Fans',
      basis: 'LED 9–10 W/m² + 60 W fans (IEC 60364)',
      connectedKW: sumLight,
      df: Number((0.66 * multiFloorFactor).toFixed(2)),
      pf: 0.92,
      dailyKWh: sumLight * 0.66 * 5.0 * multiFloorFactor,
    },
    {
      id: 'P',
      category: 'General Power & Sockets',
      basis: '13A twin outlets / 18 W/m² allowance',
      connectedKW: sumPower,
      df: Number((0.45 * multiFloorFactor).toFixed(2)),
      pf: 0.90,
      dailyKWh: sumPower * 0.35 * 4.0 * multiFloorFactor,
    },
    {
      id: 'AC',
      category: 'Air Conditioning (Inverter)',
      basis: 'Tropical split units (12k–24k BTU)',
      connectedKW: sumHvac,
      df: Number((0.70 * multiFloorFactor).toFixed(2)),
      pf: 0.85,
      dailyKWh: sumHvac * 0.38 * 9.0 * multiFloorFactor,
    },
    {
      id: 'WH',
      category: 'Water Heaters & Kitchens',
      basis: '1.5 kW/bath + 3.5 kW/kitchen',
      connectedKW: sumWHK,
      df: Number((0.50 * multiFloorFactor).toFixed(2)),
      pf: 0.95,
      dailyKWh: sumWHK * 0.45 * 1.8 * multiFloorFactor,
    },
  ];

  if (commonConnectedKW > 0) {
    rawCats.push({
      id: 'CM',
      category: hasLift ? 'Lift & Booster Pump' : 'Water Pressure Pump',
      basis: hasLift ? '4.5 kW traction lift + 0.75 kW pump' : '0.75 kW pressure booster pump',
      connectedKW: commonConnectedKW,
      df: Number((commonDemandKW / commonConnectedKW).toFixed(2)),
      pf: 0.85,
      dailyKWh: commonDailyKWh,
    });
  }

  const prelimDemand = rawCats.reduce((s, c) => s + c.connectedKW * c.df, 0);
  const isThreePhase = prelimDemand > 10 || activeLevels.length >= 2;
  const nominalVoltageV = isThreePhase ? 400 : 230;
  const denom = isThreePhase ? Math.sqrt(3) * 400 : 230;

  const categories: LoadCategoryRow[] = rawCats
    .filter((c) => c.connectedKW > 0.01)
    .map((c) => {
      const demandKW = c.connectedKW * c.df;
      const apparentKVA = demandKW / c.pf;
      const designAmps = (apparentKVA * 1000) / denom;
      return {
        id: c.id,
        category: c.category,
        basis: c.basis,
        connectedKW: Number(c.connectedKW.toFixed(2)),
        diversityFactor: c.df,
        demandKW: Number(demandKW.toFixed(2)),
        powerFactor: c.pf,
        apparentKVA: Number(apparentKVA.toFixed(2)),
        designAmps: Number(designAmps.toFixed(1)),
        dailyKWh: Number(c.dailyKWh.toFixed(1)),
      };
    });

  const totalConnectedKW = Number(categories.reduce((s, c) => s + c.connectedKW, 0).toFixed(2));
  const totalDemandKW = Number(categories.reduce((s, c) => s + c.demandKW, 0).toFixed(2));
  const totalApparentKVA = Number(categories.reduce((s, c) => s + c.apparentKVA, 0).toFixed(2));
  const overallDiversity = totalConnectedKW > 0 ? Number((totalDemandKW / totalConnectedKW).toFixed(2)) : 0;
  const powerFactor = totalApparentKVA > 0 ? Number((totalDemandKW / totalApparentKVA).toFixed(2)) : 0.88;
  const designCurrentA = Number(((totalApparentKVA * 1000) / denom).toFixed(1));
  const recommendedBreakerA = supplyBreaker(model, designCurrentA, isThreePhase);
  const totalDailyKWh = Number(categories.reduce((s, c) => s + c.dailyKWh, 0).toFixed(1));
  const estMonthlyKWh = Math.round(totalDailyKWh * 30);

  // Itemized equipment & appliance schedule derived from in-scope rooms, furniture & MEP nodes
  const inScopeRooms = activeLevels.flatMap((l) => l.rooms);
  const enclosedAll = inScopeRooms.filter((r) => !isOutdoorRoom(r));
  const inScopeFurn = activeLevels.flatMap((l) => l.furniture);
  const inScopeNodes = activeLevels.flatMap((l) => l.mepNodes);

  const ac12 = enclosedAll.filter((r) => estimateRoomAcKW(r) === 1.1).length;
  const ac18 = enclosedAll.filter((r) => estimateRoomAcKW(r) === 1.6).length;
  const ac24 = enclosedAll.filter((r) => estimateRoomAcKW(r) >= 2.2).length;
  const fanQty = Math.max(
    inScopeNodes.filter((n) => n.kind === 'ceiling_fan').length,
    enclosedAll.filter((r) => isConditionedRoom(r) || roomKind(r) === 'kitchen').length
  );
  const bathQty = enclosedAll.filter((r) => roomKind(r) === 'bathroom').length;
  const kitchenQty = enclosedAll.filter((r) => roomKind(r) === 'kitchen').length;
  const tvQty = Math.max(
    inScopeFurn.filter((f) => /tv/i.test(f.type)).length,
    enclosedAll.filter((r) => roomKind(r) === 'living' || roomKind(r) === 'bedroom').length > 0 ? Math.min(3, Math.max(1, Math.ceil(enclosedAll.filter((r) => roomKind(r) === 'bedroom' || roomKind(r) === 'living').length / 2))) : 0
  );
  const pcQty = Math.max(1, inScopeFurn.filter((f) => /desk/i.test(f.type)).length);
  const ledQty = Math.max(
    inScopeNodes.filter((n) => n.kind === 'light_ceiling').length,
    Math.max(4, Math.round((totalAreaM2 * 9) / 18))
  );
  const fridgeQty = Math.max(inScopeFurn.filter((f) => /fridge/i.test(f.type)).length, kitchenQty > 0 ? kitchenQty : 1);
  const washerQty = Math.max(1, Math.floor(activeLevels.length / 2));

  const appliances: LoadApplianceRow[] = [];
  const pushApp = (
    id: string,
    item: string,
    category: LoadApplianceRow['category'],
    qty: number,
    unitWatts: number,
    df: number,
    hoursPerDay: number,
    dutyFactor = 1.0
  ) => {
    if (qty <= 0) return;
    const connectedKW = (qty * unitWatts) / 1000;
    const demandKW = connectedKW * df * multiFloorFactor;
    const dailyKWh = connectedKW * dutyFactor * hoursPerDay * multiFloorFactor;
    appliances.push({
      id,
      item,
      category,
      qty,
      unitWatts,
      connectedKW: Number(connectedKW.toFixed(2)),
      diversityFactor: Number((df * multiFloorFactor).toFixed(2)),
      demandKW: Number(demandKW.toFixed(2)),
      hoursPerDay,
      dailyKWh: Number(dailyKWh.toFixed(1)),
    });
  };

  pushApp('A01', 'LED Downlights & General Luminaires', 'Lighting', ledQty, 18, 0.70, 5.0, 0.65);
  pushApp('A02', 'Ceiling Fans (DC / Standard)', 'Fans', fanQty, 60, 0.70, 8.0, 0.70);
  pushApp('A03', 'Bathroom Exhaust Fans', 'Fans', bathQty, 40, 0.50, 3.0, 0.50);
  pushApp('A04', '12,000 BTU Inverter Split AC (1.0 TR)', 'HVAC', ac12, 1100, 0.70, 9.0, 0.38);
  pushApp('A05', '18,000 BTU Inverter Split AC (1.5 TR)', 'HVAC', ac18, 1600, 0.70, 9.0, 0.38);
  pushApp('A06', '24,000 BTU Inverter Split AC (2.0 TR)', 'HVAC', ac24, 2200, 0.70, 7.0, 0.40);
  pushApp('A07', 'Storage Water Heaters (Bathrooms)', 'Water Heater', bathQty, 1500, 0.50, 1.5, 0.50);
  pushApp('A08', 'Smart TVs & Media Entertainment', 'Electronics', tvQty, 140, 0.70, 5.0, 0.70);
  pushApp('A09', 'Study Workstations, Wi-Fi & Chargers', 'Electronics', pcQty, 180, 0.65, 6.0, 0.65);
  pushApp('A10', 'Refrigerator / Mini-Bar (24h Cycling)', 'Appliances', fridgeQty, 220, 0.80, 24.0, 0.35);
  pushApp('A11', 'Kitchen Kettle / Microwave / Small Appl.', 'Appliances', Math.max(1, kitchenQty), 1800, 0.40, 0.8, 0.45);
  pushApp('A12', 'Washing Machine / Laundry', 'Appliances', washerQty, 1200, 0.40, 1.2, 0.50);
  if (kitchenQty > 0) pushApp('A13', 'Induction Hob / Oven (Kitchen)', 'Appliances', kitchenQty, 2500, 0.50, 1.2, 0.45);
  if (hasPump) pushApp('A14', 'Water Pressure Booster Pump', 'Common', 1, 750, 0.80, 2.0, 0.65);
  if (hasLift) pushApp('A15', 'Passenger Lift (Traction Motor)', 'Common', 1, 4500, 0.50, 3.0, 0.45);

  const supplySystem = isThreePhase ? '3-Phase 400/230 V, 50 Hz (TN-S)' : '1-Phase 230 V, 50 Hz (TN-S)';
  const poles = isThreePhase ? '4P' : '2P';
  const ka = recommendedBreakerA >= 160 ? '25 kA' : recommendedBreakerA >= 100 ? '18 kA' : '10 kA';
  const mainBreakerSpec = `${recommendedBreakerA}A ${poles} MCCB (${ka}) + 100 mA Type-S RCCB`;
  const incomingCableSpec = feederCableSpec(recommendedBreakerA, isThreePhase);

  const sol = getSolarConfig(model);
  const arrayKwp = Number(((sol.panelCount * sol.panelWattage) / 1000).toFixed(2));
  // Maldives effective specific yield ~4.9 kWh/kWp/day (1,788 kWh/kWp/yr)
  const estDailyKWh = sol.enabled ? Number((arrayKwp * 4.9).toFixed(1)) : 0;
  const estAnnualKWh = Math.round(estDailyKWh * 365);
  const offsetPct = totalDailyKWh > 0 ? Math.round((estDailyKWh / totalDailyKWh) * 100) : 0;
  const recommendedInverterKW = Math.max(5, Math.ceil(Math.min(totalDemandKW, Math.max(arrayKwp, 6)) / 2) * 2);
  const recommendedBatteryKWh = Math.max(10, Math.ceil((totalDailyKWh * 0.45) / 5) * 5);

  const measuredCount = levels.filter((l) => l.levelId !== 'common_mep' && l.source === 'Measured').length;
  const floorCount = activeLevels.length;
  const exclSuffix = decorativeCount > 0 ? ` Excludes ${decorativeCount} decorative/context floor(s) outside project scope.` : '';
  const methodologyNote =
    (measuredCount === floorCount
      ? 'Loads computed directly from placed electrical & HVAC fixtures across all in-scope floors, diversified to IEC 60364 / BS 7671.'
      : measuredCount > 0
        ? `Hybrid calculation: ${measuredCount}/${floorCount} floor(s) from placed MEP fixtures; remaining floors estimated from room areas to MNBC / IEC 60364 tropical allowances.`
        : 'Room-area load assessment to MNBC / IEC 60364 Maldives tropical allowances (inverter split ACs, LED lighting, 13A sockets, storage water heaters).') + exclSuffix;

  // Touch drainage config to keep import cleanly used if needed in future
  void getRoofDrainageConfig;

  return {
    levels,
    categories,
    appliances,
    totalAreaM2,
    totalConnectedKW,
    totalDemandKW,
    overallDiversity,
    powerFactor,
    totalApparentKVA,
    supplySystem,
    isThreePhase,
    nominalVoltageV,
    designCurrentA,
    recommendedBreakerA,
    mainBreakerSpec,
    incomingCableSpec,
    earthingSpec: 'Copper earth rod (16 mm × 2.4 m), Ra ≤ 10 Ω, 16 mm² Cu earth lead',
    spdSpec: isThreePhase ? 'Type 1+2 SPD (4P, 40 kA, Up ≤ 1.5 kV)' : 'Type 1+2 SPD (2P, 40 kA, Up ≤ 1.5 kV)',
    totalDailyKWh,
    estMonthlyKWh,
    solar: {
      enabled: sol.enabled,
      panelCount: sol.panelCount,
      panelWattage: sol.panelWattage,
      arrayKwp,
      inverterKW: sol.inverterKW,
      batteryKWh: sol.batteryKWh,
      estDailyKWh,
      estAnnualKWh,
      offsetPct,
      recommendedInverterKW,
      recommendedBatteryKWh,
    },
    methodologyNote,
  };
}

/** Power factor by group when a line gives none: resistive kitchen loads near 1, motors and compressors lower. */
const GROUP_PF: Record<LoadItemGroup, number> = {
  Lighting: 0.92,
  Fans: 0.85,
  HVAC: 0.9,
  Kitchen: 0.98,
  Refrigeration: 0.8,
  Appliances: 0.95,
  Electronics: 0.9,
  Sockets: 0.9,
  'Water Heater': 0.99,
  Pumps: 0.8,
  Common: 0.85,
};

const GROUP_ORDER: LoadItemGroup[] = ['Lighting', 'Fans', 'HVAC', 'Kitchen', 'Refrigeration', 'Water Heater', 'Appliances', 'Electronics', 'Sockets', 'Pumps', 'Common'];

const GROUP_BASIS: Record<LoadItemGroup, string> = {
  Lighting: 'LED luminaires, strips & pendants',
  Fans: 'Ceiling & exhaust fans',
  HVAC: 'Split ACs at cooling power input',
  Kitchen: 'Cooking, warming & beverage equipment',
  Refrigeration: 'Display chillers & freezers (24 h, cycling)',
  'Water Heater': 'Storage water heaters',
  Appliances: 'Small appliances',
  Electronics: 'POS, network, CCTV & media',
  Sockets: 'General 13 A outlets',
  Pumps: 'Water pressure pump',
  Common: 'Common services',
};

const LEVEL_COLUMN: Record<LoadItemGroup, 'lightingKW' | 'powerKW' | 'hvacKW' | 'waterKitchenKW'> = {
  Lighting: 'lightingKW',
  Fans: 'lightingKW',
  HVAC: 'hvacKW',
  Kitchen: 'waterKitchenKW',
  Refrigeration: 'waterKitchenKW',
  'Water Heater': 'waterKitchenKW',
  Appliances: 'powerKW',
  Electronics: 'powerKW',
  Sockets: 'powerKW',
  Pumps: 'powerKW',
  Common: 'powerKW',
};

const r2 = (v: number) => Number(v.toFixed(2));
const r1 = (v: number) => Number(v.toFixed(1));
const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** The load calculation from the project's equipment schedule: each line's rating, diversity and hours of use. */
function computeFromSchedule(model: BuildingProject): LoadCalculationReport {
  const sched = model.loadSchedule!;
  const items = sched.items.filter((it) => it.qty > 0 && it.unitWatts > 0);
  const activeLevels = scopeLevels(model);
  const levelName = (id?: string) => {
    const l = model.levels.find((x) => x.id === id);
    return l ? l.name.replace(/\s*\(.*\)/, '') : 'Unassigned';
  };

  const lines = items.map((it) => {
    const connectedKW = (it.qty * it.unitWatts) / 1000;
    const df = clamp01(it.diversity);
    const demandKW = connectedKW * df;
    const pf = it.powerFactor && it.powerFactor > 0 ? Math.min(1, it.powerFactor) : GROUP_PF[it.group] ?? 0.9;
    const dailyKWh = connectedKW * clamp01(it.duty) * Math.max(0, Math.min(24, it.hoursPerDay));
    return { it, connectedKW, df, demandKW, pf, kva: demandKW / pf, dailyKWh };
  });

  const totalDemandKW = lines.reduce((s, l) => s + l.demandKW, 0);
  const totalKVA = lines.reduce((s, l) => s + l.kva, 0);
  // A single-phase service in the islands stops at about 63 A (14.5 kVA); go three-phase well before it.
  const isThreePhase = totalKVA > 11.5;
  const nominalVoltageV = isThreePhase ? 400 : 230;
  const denom = isThreePhase ? Math.sqrt(3) * 400 : 230;

  const categories: LoadCategoryRow[] = GROUP_ORDER.map((g): LoadCategoryRow | null => {
    const ls = lines.filter((l) => l.it.group === g);
    if (!ls.length) return null;
    const conn = ls.reduce((s, l) => s + l.connectedKW, 0);
    const dem = ls.reduce((s, l) => s + l.demandKW, 0);
    const kva = ls.reduce((s, l) => s + l.kva, 0);
    return {
      id: g.slice(0, 3).toUpperCase(),
      category: g,
      basis: GROUP_BASIS[g],
      connectedKW: r2(conn),
      diversityFactor: conn > 0 ? r2(dem / conn) : 0,
      demandKW: r2(dem),
      powerFactor: kva > 0 ? r2(dem / kva) : GROUP_PF[g],
      apparentKVA: r2(kva),
      designAmps: r1((kva * 1000) / denom),
      dailyKWh: r1(ls.reduce((s, l) => s + l.dailyKWh, 0)),
    };
  }).filter((c): c is LoadCategoryRow => !!c);

  const levelIds = [...activeLevels.map((l) => l.id), ...new Set(lines.map((l) => l.it.levelId ?? '').filter((id) => !activeLevels.some((a) => a.id === id)))];
  const levels: LoadLevelRow[] = levelIds
    .map((id) => {
      const ls = lines.filter((l) => (l.it.levelId ?? '') === id);
      if (!ls.length) return null;
      const lvl = model.levels.find((x) => x.id === id);
      const row: LoadLevelRow = {
        levelId: id || 'unassigned',
        levelName: levelName(id),
        areaM2: lvl ? Number(lvl.rooms.reduce((s, r) => s + roomArea(r), 0).toFixed(1)) : 0,
        source: 'Measured',
        lightingKW: 0,
        powerKW: 0,
        hvacKW: 0,
        waterKitchenKW: 0,
        connectedKW: 0,
        demandKW: 0,
        dailyKWh: 0,
      };
      for (const l of ls) {
        row[LEVEL_COLUMN[l.it.group]] += l.connectedKW;
        row.connectedKW += l.connectedKW;
        row.demandKW += l.demandKW;
        row.dailyKWh += l.dailyKWh;
      }
      row.lightingKW = r2(row.lightingKW);
      row.powerKW = r2(row.powerKW);
      row.hvacKW = r2(row.hvacKW);
      row.waterKitchenKW = r2(row.waterKitchenKW);
      row.connectedKW = r2(row.connectedKW);
      row.demandKW = r2(row.demandKW);
      row.dailyKWh = r1(row.dailyKWh);
      return row;
    })
    .filter((r): r is LoadLevelRow => !!r);

  const appliances: LoadApplianceRow[] = lines.map((l, i) => ({
    id: `E${String(i + 1).padStart(2, '0')}`,
    item: l.it.item,
    category: l.it.group,
    qty: l.it.qty,
    unitWatts: l.it.unitWatts,
    connectedKW: r2(l.connectedKW),
    diversityFactor: r2(l.df),
    demandKW: r2(l.demandKW),
    hoursPerDay: l.it.hoursPerDay,
    dailyKWh: r1(l.dailyKWh),
    model: l.it.model,
    levelName: levelName(l.it.levelId),
    zone: l.it.zone,
    source: l.it.source,
    duty: l.it.duty,
  }));

  const totalConnectedKW = r2(lines.reduce((s, l) => s + l.connectedKW, 0));
  const totalApparentKVA = r2(totalKVA);
  const designCurrentA = r1((totalKVA * 1000) / denom);
  const recommendedBreakerA = supplyBreaker(model, designCurrentA, isThreePhase);
  const totalDailyKWh = r1(lines.reduce((s, l) => s + l.dailyKWh, 0));
  const poles = isThreePhase ? '4P' : '2P';
  const ka = recommendedBreakerA >= 160 ? '25 kA' : recommendedBreakerA >= 100 ? '18 kA' : '10 kA';
  const device = recommendedBreakerA <= 63 ? 'MCB/isolator' : 'MCCB';

  const sol = getSolarConfig(model);
  const arrayKwp = Number(((sol.panelCount * sol.panelWattage) / 1000).toFixed(2));
  const estDailyKWh = sol.enabled ? Number((arrayKwp * 4.9).toFixed(1)) : 0;
  const counts = { nameplate: 0, 'spec sheet': 0, quotation: 0, typical: 0 } as Record<LoadScheduleItem['source'], number>;
  for (const l of lines) counts[l.it.source] = (counts[l.it.source] ?? 0) + 1;
  const use = sched.occupancy ?? 'building';

  return {
    levels,
    categories,
    appliances,
    totalAreaM2: Number(activeLevels.reduce((s, l) => s + l.rooms.reduce((a, r) => a + roomArea(r), 0), 0).toFixed(1)),
    totalConnectedKW,
    totalDemandKW: r2(totalDemandKW),
    overallDiversity: totalConnectedKW > 0 ? r2(totalDemandKW / totalConnectedKW) : 0,
    powerFactor: totalKVA > 0 ? r2(totalDemandKW / totalKVA) : 0.9,
    totalApparentKVA,
    supplySystem: isThreePhase ? '3-Phase 400/230 V, 50 Hz (TN-S)' : '1-Phase 230 V, 50 Hz (TN-S)',
    isThreePhase,
    nominalVoltageV,
    designCurrentA,
    recommendedBreakerA,
    mainBreakerSpec: `${recommendedBreakerA}A ${poles} ${device} (${ka}) + 30 mA RCD on socket and kitchen circuits`,
    incomingCableSpec: feederCableSpec(recommendedBreakerA, isThreePhase),
    earthingSpec: 'Copper earth rod (16 mm × 2.4 m), Ra ≤ 10 Ω, 16 mm² Cu earth lead',
    spdSpec: isThreePhase ? 'Type 1+2 SPD (4P, 40 kA, Up ≤ 1.5 kV)' : 'Type 1+2 SPD (2P, 40 kA, Up ≤ 1.5 kV)',
    totalDailyKWh,
    estMonthlyKWh: Math.round(totalDailyKWh * 30),
    solar: {
      enabled: sol.enabled,
      panelCount: sol.panelCount,
      panelWattage: sol.panelWattage,
      arrayKwp,
      inverterKW: sol.inverterKW,
      batteryKWh: sol.batteryKWh,
      estDailyKWh,
      estAnnualKWh: Math.round(estDailyKWh * 365),
      offsetPct: totalDailyKWh > 0 ? Math.round((estDailyKWh / totalDailyKWh) * 100) : 0,
      recommendedInverterKW: Math.max(5, Math.ceil(Math.min(totalDemandKW, Math.max(arrayKwp, 6)) / 2) * 2),
      recommendedBatteryKWh: Math.max(10, Math.ceil((totalDailyKWh * 0.45) / 5) * 5),
    },
    methodologyNote:
      `Load from the ${use} equipment schedule: ${lines.length} lines (${counts.nameplate} nameplate, ${counts['spec sheet']} spec sheet, ` +
      `${counts.quotation} quotation, ${counts.typical} typical rating). Maximum demand = Σ qty × input W × diversity per line; ` +
      `energy = Σ qty × input W × hours × duty. Supply sized to IEC 60364 / BS 7671.`,
    fromSchedule: true,
  };
}
