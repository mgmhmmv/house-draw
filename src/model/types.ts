export interface Point2D {
  x: number; // meters, East (+X) / West (-X)
  y: number; // meters, South (+Y) / North (-Y)
}

export type WallMaterial = 'brick' | 'cmu' | 'cinder_block' | 'coral_stone' | 'concrete' | 'timber' | 'drywall';
export type DoorStyle = 'single' | 'double' | 'sliding' | 'garage';
export type WindowStyle = 'casement' | 'sliding' | 'picture' | 'bay';
export type RoomCategory =
  | 'living'
  | 'kitchen'
  | 'dining'
  | 'bedroom'
  | 'bathroom'
  | 'hallway'
  | 'garage'
  | 'office'
  | 'utility'
  | 'porch'
  | 'balcony';

export type FloorFinish =
  | 'porcelain'
  | 'hardwood'
  | 'ceramic_antiskid'
  | 'concrete'
  | 'carpet'
  | 'herringbone_oak'
  | 'carrara_marble'
  | 'terrazzo';
export type RoofType = 'gable' | 'hip' | 'flat' | 'shed';
export type RoofMaterial =
  | 'standing_seam'
  | 'clay_tile'
  | 'asphalt_shingle'
  | 'concrete_slab'
  | 'natural_slate'
  | 'cedar_shake'
  | 'green_roof'
  | 'corrugated_metal'
  | 'marine_metal'
  | 'thatch_palm';

export type GutterProfile =
  | 'half_round_pvc'
  | 'k_style_alu'
  | 'box_concealed'
  | 'copper_half_round';

export type WaterCollectionMode =
  | 'harvesting_tank'
  | 'underground_cistern'
  | 'municipal_storm'
  | 'soakaway_pit'
  | 'garden_redirect';

export interface RoofDrainageConfig {
  gutterEnabled: boolean;
  gutterProfile: GutterProfile;
  downpipeCount: number;
  waterCollectionMode: WaterCollectionMode;
  harvestingTankLiters: number;
  firstFlushDiverter: boolean;
}

export const GUTTER_PROFILE_META: Record<
  GutterProfile,
  { label: string; shortLabel: string; spec: string; colorHex: string; ratePerM: number }
> = {
  half_round_pvc: {
    label: '150mm uPVC Half-Round Gutter',
    shortLabel: 'uPVC Half-Round',
    spec: 'Ø150mm UV-Stabilized uPVC + Ø100mm RWP',
    colorHex: '#e2e8f0',
    ratePerM: 22,
  },
  k_style_alu: {
    label: '150mm Powder-Coated K-Style Aluminum',
    shortLabel: 'K-Style Aluminum',
    spec: '150mm Marine-Grade Al K-Style + Rectangular RWP',
    colorHex: '#334155',
    ratePerM: 34,
  },
  box_concealed: {
    label: '200mm Concealed Box Parapet Gutter',
    shortLabel: 'Box Concealed',
    spec: '200×120mm Anodized Box Channel + Twin RWP',
    colorHex: '#475569',
    ratePerM: 46,
  },
  copper_half_round: {
    label: '150mm Architectural Marine Copper',
    shortLabel: 'Marine Copper',
    spec: '150mm Half-Round Patina Copper + Ø100mm Cu RWP',
    colorHex: '#b45309',
    ratePerM: 78,
  },
};

export const WATER_COLLECTION_META: Record<
  WaterCollectionMode,
  { label: string; shortLabel: string; desc: string; unitCost: number; badgeColor: string }
> = {
  harvesting_tank: {
    label: 'Rainwater Harvesting Tank (Above-Ground HDPE)',
    shortLabel: 'Harvesting Tank',
    desc: 'Collects roof runoff via first-flush diverter & leaf screen into UV-stabilized potable/utility HDPE storage tank.',
    unitCost: 1450,
    badgeColor: '#0284c7',
  },
  underground_cistern: {
    label: 'Underground RC Rainwater Cistern & Pump',
    shortLabel: 'Underground Cistern',
    desc: 'Redirects all downpipes into a buried reinforced concrete cistern with submersible filtration & booster pump.',
    unitCost: 2600,
    badgeColor: '#2563eb',
  },
  soakaway_pit: {
    label: 'Coral / Gravel Infiltration Soakaway Pit',
    shortLabel: 'Soakaway Pit',
    desc: 'Redirects stormwater into an excavated crushed-coral infiltration soakaway chamber for aquifer recharge.',
    unitCost: 680,
    badgeColor: '#0d9488',
  },
  municipal_storm: {
    label: 'Municipal Storm Drain Redirect (Silt Trap)',
    shortLabel: 'Storm Drain Redirect',
    desc: 'Routes roof downpipes through a 600×600mm silt-trap catch basin directly to the street storm sewer main.',
    unitCost: 540,
    badgeColor: '#475569',
  },
  garden_redirect: {
    label: 'Rainwater direct to garden, splash block at each downpipe',
    shortLabel: 'Garden direct',
    desc: 'Downpipes discharge over concrete splash blocks onto the garden, falling away from the walls. No tank.',
    unitCost: 120,
    badgeColor: '#16a34a',
  },
};

export type ExteriorFacadeMaterial =
  | 'white_render'
  | 'exposed_brick'
  | 'charcoal_cladding'
  | 'stone_veneer'
  | 'timber_slats'
  | 'travertine_stone'
  | 'cement_plaster'
  | 'coral_render'
  | 'tropical_louvres';

export type InteriorWallMaterial =
  | 'matte_white'
  | 'warm_beige'
  | 'sage_green'
  | 'venetian_plaster'
  | 'exposed_concrete'
  | 'oak_paneling'
  | 'smooth_cement_plaster'
  | 'teak_paneling';

export type WindowFrameFinish = 'anthracite' | 'bronze' | 'silver_anodized' | 'timber_oak' | 'matte_black';
export type DoorFinishMaterial = 'walnut' | 'oak' | 'matte_black' | 'frosted_glass' | 'white_lacquer';

export type ClimateZone = 'maldives_tropical' | 'temperate' | 'arid_desert' | 'mediterranean';
export type HVACSystemType = 'inverter_split' | 'vrf_multi_split' | 'ducted_central';
export type CondenserProtection = 'marine_blue_fin' | 'epoxy_gold_fin' | 'standard';

export interface HVACConfig {
  enabled: boolean;
  climateZone: ClimateZone;
  systemType: HVACSystemType;
  refrigerant: 'R32' | 'R410A';
  condenserProtection: CondenserProtection;
  designOutdoorTempC: number;
  designIndoorTempC: number;
  designHumidityPct: number;
  ceilingFansEnabled: boolean;
  freshAirERV: boolean;
}

export type SolarRoofFace = 'south' | 'north' | 'east' | 'west' | 'flat_center';

export type WiringRouteMode =
  | 'auto'
  | 'north_wall'
  | 'south_wall'
  | 'west_wall'
  | 'east_wall'
  | 'corridor';

export type SelectableElementKind =
  | 'wall'
  | 'opening'
  | 'room'
  | 'column'
  | 'furniture'
  | 'mep_node'
  | 'solar_array'
  | 'solar_panel'
  | 'boundary'
  | 'gate'
  /** A section cut's marks on the plan (id: the section's id). */
  | 'section'
  /** An elevation mark on the plan (id: N, S, E or W). */
  | 'elevation_mark';

/** A PV module's datasheet figures (sizes in metres). Figures the datasheet doesn't give stay unset. */
export interface PVModuleSpec {
  maker?: string;
  model: string;
  length: number;
  width: number;
  thickness?: number;
  weightKg?: number;
  vocV: number;
  iscA: number;
  vmpV: number;
  impA: number;
  tempCoeffVocPct?: number;
  tempCoeffPmaxPct?: number;
  tempCoeffIscPct?: number;
  maxSystemV?: number;
  maxSeriesFuseA?: number;
}

export interface SolarPVConfig {
  enabled: boolean;
  panelCount: number; // e.g. 12 panels
  panelWattage: number; // e.g. 590 Wp (Luxen LNVU-590ND)
  inverterKW: number; // e.g. 6.0 kW hybrid
  batteryKWh: number; // e.g. 10.0 kWh LiFePO4 (0 = no battery)
  offsetX?: number; // East (+) / West (-) offset in meters from default slope anchor
  offsetY?: number; // South (+) / North (-) offset in meters from default slope anchor
  rotationDeg?: number; // 0 | 90 | 180 | 270
  roofFace?: SolarRoofFace; // default 'south'
  columns?: number; // 0 or undefined = auto-fit to roof slope
  /** Strings wired to the inverter, and panels in each: the array is laid out one string per row. */
  strings?: number;
  panelsPerString?: number;
  /** Panels in each string, in panel order, when they differ (e.g. strings on two roofs). Ignored unless it adds up to the panel count. */
  stringSizes?: number[];
  /** This project's own module, when it isn't the default (see pvModule.ts). */
  module?: PVModuleSpec;
  /** Inverter phases when known from the actual inverter; otherwise follows the building's supply. */
  inverterPhase?: 1 | 3;
  /** Cable routes in plan, when they follow a given wiring layout (single string). */
  routes?: { positive?: Point2D[]; negative?: Point2D[]; ac?: Point2D[] };
  /** Open service gap between blocks of this many columns (0 = none), for cleaning and maintenance. */
  serviceGapEvery?: number;
  /** Width of each service gap, metres (default 0.6). */
  serviceGapWidth?: number;
  /** Offsets are from the layout fitted to the slopes, not from the plain grid. */
  offsetsOn?: 'fit';
  panelOffsets?: Record<number, Point2D>; // per-panel manual (x, y) offset in meters
  dcRouteMode?: WiringRouteMode; // PV array -> Inverter conduit route preset
  acRouteMode?: WiringRouteMode; // Inverter -> MDB feeder conduit route preset
  dcWaypoints?: Point2D[]; // manual 2D/3D adjustment waypoints along PV -> Inverter route
  acWaypoints?: Point2D[]; // manual 2D/3D adjustment waypoints along Inverter -> MDB route
  conduitElevationOffset?: number; // vertical trim offset (meters, -0.5 to +0.2) for trunking
}

export interface MaterialDesignConfig {
  exteriorFacade: ExteriorFacadeMaterial;
  interiorWalls: InteriorWallMaterial;
  windowFrame: WindowFrameFinish;
  doorMaterial: DoorFinishMaterial;
}

export interface Wall {
  id: string;
  start: Point2D;
  end: Point2D;
  thickness: number; // meters (e.g. 0.23m exterior, 0.12m partition)
  height: number; // meters (e.g. 3.0m)
  isExterior: boolean;
  isLoadBearing: boolean;
  material: WallMaterial;
  /** Paint / render colour, #rrggbb; the project's facade or interior finish otherwise. */
  color?: string;
}

export interface Opening {
  id: string;
  wallId: string;
  kind: 'door' | 'window';
  style: DoorStyle | WindowStyle;
  offset: number; // normalized 0..1 along wall centerline
  width: number; // meters
  height: number; // meters
  sillHeight: number; // meters from floor (0 for doors, ~0.9 for windows)
  swingDirection: 1 | -1; // which face of the wall a door leaf opens to: +1 = the wall's normal side
  /** Which jamb a single leaf hangs on (along the wall from its start). Start when absent. */
  hinge?: 'start' | 'end';
  /** Handing chosen by the user: the standards engine checks it but never changes it. */
  swingLocked?: boolean;
  label?: string; // e.g., D1, W1
  /** Frame (or door leaf) colour, #rrggbb; the project's window-frame / door finish otherwise. */
  frameColor?: string;
  /** Finish name for the leaf or frame, e.g. 'oak', 'white', 'anodised'. */
  finish?: string;
  /** Door with a glass leaf in a slim frame (and a glass transom above when the opening runs to the ceiling). */
  glazed?: boolean;
  /** A plain open void in the wall (no glass, no frame), e.g. a ventilation opening to a stair. */
  open?: boolean;
}

export interface Room {
  id: string;
  name: string;
  category: RoomCategory;
  polygon: Point2D[];
  /** A bathroom: the bedroom (room id) it is attached to. Its only door is from there. */
  attachedTo?: string;
  finish: FloorFinish;
  ceilingHeight: number; // meters
  color?: string;
  /** Floor finish as specified, e.g. "600×600 light grey porcelain tiles". */
  floorSpec?: string;
  /** Floor colour for the model (tiles, screed). */
  floorColor?: string;
}

export interface StructuralColumn {
  id: string;
  position: Point2D;
  width: number; // meters (X)
  depth: number; // meters (Y)
  label: string; // e.g. C1
  footingSize: number; // meters square pad footing
  rebarSpec: string; // e.g., "4Ø16 + Ø8@150"
}

export interface Staircase {
  id: string;
  origin: Point2D; // bottom-left corner in plan
  width: number;
  length: number;
  direction: 'N' | 'S' | 'E' | 'W';
  shape: 'straight' | 'l_shape' | 'u_shape';
  risers: number;
}

export interface FurnitureItem {
  id: string;
  /** Library asset id (see app/drawing/assets/catalog.ts); older projects use the first few. */
  type:
    | 'bed_double'
    | 'bed_single'
    | 'sofa'
    | 'dining_table'
    | 'kitchen_counter'
    | 'desk'
    | 'wc'
    | 'sink'
    | 'shower'
    | 'car'
    | (string & {});
  position: Point2D;
  rotation: number; // degrees
  width: number;
  depth: number;
  /** Overall height; the library default when absent. */
  height?: number;
  /** Underside above the floor, for wall-mounted items; the library default when absent. */
  elevation?: number;
  /** Colour of the item's main material (upholstery, timber, paint), #rrggbb. */
  color?: string;
}

export type MEPNodeKind =
  | 'mdb' // Main Distribution Board
  | 'sub_db' // Room Sub-Distribution Board (Room RCBO Enclosure)
  | 'utility_meter' // Utility Bi-Directional kWh Smart Meter & Service Cutout
  | 'light_ceiling'
  | 'switch_1g'
  | 'outlet_duplex'
  | 'ac_split'
  | 'ac_condenser'
  | 'ceiling_fan'
  | 'water_main'
  | 'water_heater'
  | 'plumb_wc'
  | 'plumb_basin'
  | 'plumb_sink'
  | 'plumb_shower'
  | 'floor_trap'
  | 'solar_pv'
  | 'solar_inv'
  | 'solar_bess';

export interface MEPNode {
  id: string;
  kind: MEPNodeKind;
  system: 'electrical' | 'plumbing';
  position: Point2D;
  circuitId?: string;
  wattage?: number; // for electrical
  dfu?: number; // drainage fixture units for plumbing
  label?: string;
  roomId?: string;
  wallSide?: 'north' | 'south' | 'west' | 'east';
  /** Library model for the fixture (e.g. 'pendant' for a light point); a default per kind otherwise. */
  model?: string;
  /** Plan rotation in degrees, for wall units. */
  rotation?: number;
  /** Size override for the fixture's model (e.g. bracket depth = unit + gap to the wall). */
  size?: { w: number; d: number; h: number };
  /** Underside above the floor for wall-mounted fixtures; the model's default otherwise. */
  elevation?: number;
}

export interface MEPCircuit {
  id: string;
  name: string;
  system:
    | 'electrical_grid'
    | 'electrical_submain'
    | 'electrical_light'
    | 'electrical_power'
    | 'electrical_hvac'
    | 'electrical_pv'
    | 'hvac_refrigerant'
    | 'hvac_condensate'
    | 'plumbing_cold'
    | 'plumbing_hot'
    | 'plumbing_drain';
  points: Point2D[];
  spec: string; // e.g., "2x2.5mm² + E PVC", "Ø25mm PPR"
}

export interface FloorLevel {
  id: string;
  index: number; // 0 = Ground, 1 = First, etc.
  name: string;
  elevation: number; // meters above ground datum (e.g. 0.45, 3.65)
  floorToFloorHeight: number; // e.g. 3.20m
  slabThickness: number; // e.g. 0.15m
  /** Context / decorative floor shown in 3D & elevations only; excluded from GFA, BOQ, electrical load & schedules. */
  decorative?: boolean;
  walls: Wall[];
  openings: Opening[];
  rooms: Room[];
  columns: StructuralColumn[];
  stairs: Staircase[];
  furniture: FurnitureItem[];
  mepNodes: MEPNode[];
  mepCircuits: MEPCircuit[];
  /**
   * The drawing sheet this floor was built from, kept as its reference: the sheet as an image,
   * placed in plan metres (top-left corner and size) so it lies exactly under the model.
   */
  reference?: { src: string; x: number; y: number; w: number; h: number; page?: number; name?: string };
}

export interface StructuralGrid {
  xAxes: { label: string; coord: number }[]; // e.g. A, B, C...
  yAxes: { label: string; coord: number }[]; // e.g. 1, 2, 3...
}

export interface RoofSection {
  type: 'hip' | 'gable' | 'shed' | 'plane';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  eaveZ: number;
  pitchDeg: number;
  overhang?: number;
  /** Sides that differ from `overhang`, e.g. none where the wall stands on the plot boundary. */
  overhangSides?: Partial<Record<'N' | 'S' | 'E' | 'W', number>>;
  /** For shed roofs: low-eave side ('S' slopes down to south, 'N' north, 'E' east, 'W' west). */
  slopeTo?: 'N' | 'S' | 'E' | 'W';
  /** For 'plane' roofs: explicit 3D polygon vertices of a single sloped roof plane. */
  pts?: { x: number; y: number; z: number }[];
  /** For 'plane' roofs: vertex-index pairs [i, j] whose edge drops a vertical gable/clerestory wall down to eaveZ. */
  gableEdges?: [number, number][];
  material?: RoofMaterial;
}

export interface RoofConfig {
  type: RoofType;
  pitchDeg: number; // e.g., 24°
  overhang: number; // meters (e.g., 0.6m)
  material: RoofMaterial;
  parapetHeight: number; // meters if flat roof
  /** Flat roof used as a deck: glass balustrade round the edge, and a stair from the top floor comes up through it. */
  deck?: boolean;
  /** Optional multi-wing / multi-level pitched roof sections (e.g. L-shaped hip + lower-level shed roof). */
  sections?: RoofSection[];
  gutterEnabled?: boolean;
  gutterProfile?: GutterProfile;
  downpipeCount?: number;
  waterCollectionMode?: WaterCollectionMode;
  harvestingTankLiters?: number;
  firstFlushDiverter?: boolean;
  /** What carries the covering: trusses or rafters, timber or steel, with their spacings. */
  structure?: Partial<RoofStructureConfig>;
}

/* ── Roof structure ────────────────────────────────────────────────── */

export type RoofStructureSystem = 'timber_truss' | 'steel_truss' | 'timber_rafter' | 'steel_rafter';

export interface RoofStructureConfig {
  system: RoofStructureSystem;
  /** Trusses or rafters, centre to centre (m). */
  spacing: number;
  /** Purlins or battens across them, centre to centre along the slope (m). */
  purlinSpacing: number;
}

/** A framing member's section: width × depth (m), and weight per metre for steel. */
export interface MemberSection {
  name: string;
  w: number;
  d: number;
  kgPerM?: number;
}

export interface RoofStructureMeta {
  label: string;
  material: 'timber' | 'steel';
  kind: 'truss' | 'rafter';
  spacing: number;
  purlinSpacing: number;
  chord: MemberSection;
  web: MemberSection;
  purlin: MemberSection;
  plate: MemberSection;
  ridge: MemberSection;
  joist: MemberSection;
  /** One line for drawings and the BOQ. */
  spec: string;
}

export const ROOF_STRUCTURE_META: Record<RoofStructureSystem, RoofStructureMeta> = {
  timber_truss: {
    label: 'Timber trusses',
    material: 'timber',
    kind: 'truss',
    spacing: 0.9,
    purlinSpacing: 0.9,
    chord: { name: '38×114 treated pine', w: 0.038, d: 0.114 },
    web: { name: '38×89 treated pine', w: 0.038, d: 0.089 },
    purlin: { name: '50×75 treated timber purlin', w: 0.05, d: 0.075 },
    plate: { name: '100×75 treated wall plate', w: 0.1, d: 0.075 },
    ridge: { name: '38×114 treated pine', w: 0.038, d: 0.114 },
    joist: { name: '38×114 bottom chord', w: 0.038, d: 0.114 },
    spec: 'Prefabricated treated timber trusses, nail-plated, on 100×75 wall plate with hurricane straps',
  },
  steel_truss: {
    label: 'Light-gauge steel trusses',
    material: 'steel',
    kind: 'truss',
    spacing: 1.2,
    purlinSpacing: 0.9,
    chord: { name: 'C89 LGS, 0.95 mm', w: 0.041, d: 0.089, kgPerM: 1.25 },
    web: { name: 'C89 LGS, 0.75 mm', w: 0.041, d: 0.089, kgPerM: 1.0 },
    purlin: { name: 'Top-hat batten 40 mm, 0.75 mm', w: 0.06, d: 0.04, kgPerM: 0.6 },
    plate: { name: 'C89 LGS track', w: 0.089, d: 0.041, kgPerM: 1.1 },
    ridge: { name: 'C89 LGS', w: 0.041, d: 0.089, kgPerM: 1.25 },
    joist: { name: 'C89 bottom chord', w: 0.041, d: 0.089, kgPerM: 1.25 },
    spec: 'Galvanised light-gauge steel (G550 AZ150) trusses, screw-fixed, on track plate with cyclone brackets',
  },
  timber_rafter: {
    label: 'Timber rafters & purlins',
    material: 'timber',
    kind: 'rafter',
    spacing: 0.6,
    purlinSpacing: 0.9,
    chord: { name: '50×150 treated rafter', w: 0.05, d: 0.15 },
    web: { name: '50×100 collar tie', w: 0.05, d: 0.1 },
    purlin: { name: '50×75 treated purlin', w: 0.05, d: 0.075 },
    plate: { name: '100×75 treated wall plate', w: 0.1, d: 0.075 },
    ridge: { name: '32×200 ridge board', w: 0.032, d: 0.2 },
    joist: { name: '50×100 ceiling joist', w: 0.05, d: 0.1 },
    spec: 'Cut timber roof: treated rafters birdsmouthed on wall plate, ridge board, ceiling joists, purlins',
  },
  steel_rafter: {
    label: 'Steel rafters & Z-purlins',
    material: 'steel',
    kind: 'rafter',
    spacing: 1.5,
    purlinSpacing: 1.0,
    chord: { name: 'C150 rafter, 2.0 mm', w: 0.065, d: 0.15, kgPerM: 4.5 },
    web: { name: 'C100 tie, 1.5 mm', w: 0.05, d: 0.1, kgPerM: 2.4 },
    purlin: { name: 'Z100 purlin, 1.5 mm', w: 0.05, d: 0.1, kgPerM: 2.5 },
    plate: { name: '75×75×6 angle plate', w: 0.075, d: 0.075, kgPerM: 6.8 },
    ridge: { name: 'C150 ridge, 2.0 mm', w: 0.065, d: 0.15, kgPerM: 4.5 },
    joist: { name: 'C90 ceiling batten', w: 0.04, d: 0.09, kgPerM: 1.0 },
    spec: 'Galvanised cold-formed steel rafters and Z-purlins, bolted to cast-in plates, primed and painted',
  },
};

export function getRoofStructure(roof: RoofConfig): RoofStructureConfig {
  const system = roof.structure?.system ?? 'steel_truss';
  const meta = ROOF_STRUCTURE_META[system];
  return { system, spacing: roof.structure?.spacing ?? meta.spacing, purlinSpacing: roof.structure?.purlinSpacing ?? meta.purlinSpacing };
}

export function getRoofDrainageConfig(roof: RoofConfig): RoofDrainageConfig {
  // Rainwater runs to the garden unless a tank, cistern, soakaway or drain is chosen.
  const mode = roof.waterCollectionMode ?? 'garden_redirect';
  return {
    gutterEnabled: roof.gutterEnabled ?? true,
    gutterProfile: roof.gutterProfile ?? 'half_round_pvc',
    downpipeCount: roof.downpipeCount ?? 4,
    waterCollectionMode: mode,
    harvestingTankLiters: roof.harvestingTankLiters ?? 3500,
    firstFlushDiverter: roof.firstFlushDiverter ?? (mode === 'harvesting_tank' || mode === 'underground_cistern'),
  };
}

export interface SectionLine {
  id: string;
  label: string; // e.g. "A-A"
  start: Point2D;
  end: Point2D;
}

export interface ProjectMeta {
  title: string;
  projectCode: string;
  client: string;
  /** Client's contact number, from IslePOS or entered with the project. */
  clientPhone?: string;
  architect: string;
  location: string;
  revision: string;
  date: string;
  scale: string;
  plotWidth: number;
  plotDepth: number;
  currency: string;
  /** Title block: who drew and who checked this project's drawings. */
  drawnBy?: string;
  checkedBy?: string;
  /** Electrical sheets: the responsible engineer and their licence number. */
  electricalEngineer?: string;
  electricalLicence?: string;
  /** Date the engineer signed, yyyy-mm-dd. */
  electricalSigned?: string;
}

export interface BOQRateConfig {
  siteClearingPerM2: number;
  excavationPerM3: number;
  pccBlindingPerM3: number;
  footingConcretePerM3: number;
  superConcretePerM3: number;
  rebarPerKg: number;
  formworkPerM2: number;
  brickWallPerM3: number;
  partitionWallPerM2: number;
  plasterPerM2: number;
  paintPerM2: number;
  tileFloorPerM2: number;
  hardwoodFloorPerM2: number;
  roofStructurePerM2: number;
  /** Roof framing (measured): treated timber supplied and fixed (per m³), cold-formed steel (per kg), erection per truss/rafter, each connector. */
  roofTimberPerM3?: number;
  roofSteelPerKg?: number;
  roofErectPerNr?: number;
  roofConnectorPerNr?: number;
  roofCladdingPerM2: number;
  doorUnit: number;
  windowPerM2: number;
  electricalPoint: number;
  plumbingPoint: number;
}

export interface BuildingProject {
  id: string;
  meta: ProjectMeta;
  grid: StructuralGrid;
  levels: FloorLevel[];
  roof: RoofConfig;
  sections: SectionLine[];
  /** Where the elevation marks sit on the plan, when moved from their default place. */
  elevationMarks?: Partial<Record<'N' | 'S' | 'E' | 'W', Point2D>>;
  /** Plan dimension strings dragged by hand: distance (m) from the building's face to each side's chain and overall line. */
  dimOffsets?: Partial<Record<'top' | 'bottom' | 'left' | 'right', { chain?: number; overall?: number }>>;
  /** Boundary lengths dragged by hand, per side of the plot outline (by corner index): distance (m) out from the property line. */
  boundaryDimOffsets?: Record<number, number>;
  rates: BOQRateConfig;
  /** Contract BOQ: rates changed for this project (MVR, material and labour), and GST %. */
  contractRates?: Record<string, { material: number; labour: number }>;
  contractGst?: number;
  solar?: SolarPVConfig;
  /** How water reaches the fittings: mains pressure, or a ground tank with a pressure pump (no overhead tanks). */
  waterSupply?: Partial<WaterSupplyConfig>;
  /** Wind, rain and ground the building is designed for; from the location when absent. */
  siteConditions?: SiteConditions;
  /** The plot: its outline, boundary wall, gates and the meter on the wall. */
  site?: Partial<SiteConfig>;
  design?: MaterialDesignConfig;
  hvac?: HVACConfig;
  /**
   * The electrical equipment actually in the building (from nameplates, spec sheets and quotes).
   * When it has items, the load calculation is worked out from them instead of from room areas.
   */
  loadSchedule?: LoadSchedule;
  /**
   * Objects made for this project (AI-made library items), stored with it so the project
   * always opens with them, even if they are removed from the library.
   */
  customAssets?: Record<string, { id: string; name: string; w: number; d: number; h: number; parts: unknown[]; [k: string]: unknown }>;
}

export type LoadItemGroup =
  | 'Lighting'
  | 'Fans'
  | 'HVAC'
  | 'Kitchen'
  | 'Refrigeration'
  | 'Appliances'
  | 'Electronics'
  | 'Sockets'
  | 'Water Heater'
  | 'Pumps'
  | 'Common';

/** One line of the equipment schedule: what it is, how many, its rating and how it is used. */
export interface LoadScheduleItem {
  id: string;
  item: string;
  /** Make and model, as on the nameplate or quote. */
  model?: string;
  group: LoadItemGroup;
  /** Floor (level id) it is on; the zone or room name within it. */
  levelId?: string;
  zone?: string;
  qty: number;
  /** Input power per unit (W). */
  unitWatts: number;
  /** Where the rating comes from. */
  source: 'nameplate' | 'spec sheet' | 'quotation' | 'typical';
  /** Share of the connected load running at the same time at peak (0..1). */
  diversity: number;
  hoursPerDay: number;
  /** Share of those hours the unit draws its rated power (thermostats, compressors cycling). */
  duty: number;
  powerFactor?: number;
  note?: string;
}

export interface LoadSchedule {
  /** What the building is used as; sets the wording and defaults for new lines. */
  occupancy?: 'residential' | 'restaurant' | 'shop' | 'office';
  /** Opening hours per day, for the daily energy estimate. */
  openHours?: number;
  items: LoadScheduleItem[];
}

/** Site values that override what the engine works out from the location (from a survey or site investigation). */
export interface SiteConditions {
  /** Basic wind speed Vb, hourly mean at 10 m, 50-year (m/s). */
  basicWindSpeed?: number;
  /** Presumed or tested allowable bearing pressure (kN/m²). */
  bearingKPa?: number;
  /** Underside of pad foundations below natural ground (m). */
  foundationDepth?: number;
  /** Pads or a raft, when the engineer has decided; otherwise by rule. */
  foundation?: 'pad' | 'raft';
  /** Design rainfall intensity for eaves gutters (mm/h). */
  rainfallMmh?: number;
  /** Groundwater below natural ground (m), from trial pits. */
  waterTable?: number;
}

export const DEFAULT_SOLAR_CONFIG: SolarPVConfig = {
  enabled: true,
  // Luxen LNVU-590ND (see pvModule.ts): 10 × 590 Wp = 5.9 kWp on the 6 kW inverter.
  panelCount: 10,
  panelWattage: 590,
  inverterKW: 6.0,
  batteryKWh: 10.0,
  offsetX: 0,
  offsetY: 0,
  rotationDeg: 0,
  roofFace: 'south',
  columns: 0,
  panelOffsets: {},
};

export const DEFAULT_DESIGN_CONFIG: MaterialDesignConfig = {
  exteriorFacade: 'white_render',
  interiorWalls: 'matte_white',
  windowFrame: 'anthracite',
  doorMaterial: 'walnut',
};

export const DEFAULT_HVAC_CONFIG: HVACConfig = {
  enabled: true,
  climateZone: 'temperate',
  systemType: 'inverter_split',
  refrigerant: 'R32',
  condenserProtection: 'epoxy_gold_fin',
  designOutdoorTempC: 29,
  designIndoorTempC: 24,
  designHumidityPct: 50,
  ceilingFansEnabled: false,
  freshAirERV: false,
};

export const MALDIVES_HVAC_CONFIG: HVACConfig = {
  enabled: true,
  climateZone: 'maldives_tropical',
  systemType: 'inverter_split',
  refrigerant: 'R32',
  condenserProtection: 'marine_blue_fin',
  designOutdoorTempC: 33,
  designIndoorTempC: 24,
  designHumidityPct: 82,
  ceilingFansEnabled: true,
  freshAirERV: true,
};

/* ── Site: plot, boundary wall, gates ──────────────────────────────── */

export type PlotSide = 'N' | 'S' | 'E' | 'W';
export type GateKind = 'sliding' | 'swing_double' | 'timber' | 'pedestrian';

export interface SiteGate {
  id: string;
  side: PlotSide;
  /** Centre of the whole entrance, metres along the side from its west (N/S) or north (E/W) corner. */
  at: number;
  /** Vehicle (or main) gate clear width, m. */
  width: number;
  kind: GateKind;
  /** A small roof over the entrance: two-slope (gable), flat, or none. */
  canopy: 'gable' | 'flat' | 'none';
  /** A pedestrian door beside the main gate (clear width, m); 0 for none. */
  pedestrianWidth: number;
  /** Gate colour (bars, frame or slats). */
  color?: string;
}

export type BoundaryFinish = 'painted_render' | 'fair_face_block' | 'coral_stone' | 'stone_cladding' | 'exposed_brick' | 'timber_slats';

export const BOUNDARY_FINISHES: Record<BoundaryFinish, { label: string; color: string; spec: string }> = {
  painted_render: { label: 'Painted render', color: '#EEEAE2', spec: 'cement render, primed and painted' },
  fair_face_block: { label: 'Fair-face blockwork', color: '#B9B6AF', spec: 'fair-face cement blocks, struck joints, sealed' },
  coral_stone: { label: 'Coral stone', color: '#DCCFB2', spec: 'coral stone facing, lime pointed' },
  stone_cladding: { label: 'Stone cladding', color: '#9E9385', spec: 'natural stone cladding on render' },
  exposed_brick: { label: 'Exposed brick', color: '#A65A3E', spec: 'facing brick, raked joints' },
  timber_slats: { label: 'Timber slat screen', color: '#8A5A36', spec: 'hardwood slat screen on steel frame over a low wall' },
};

export interface SiteConfig {
  /** Plot outline in plan metres (same axes as the building); with a shaped outline, its bounding box. */
  plot: { x: number; y: number; w: number; d: number };
  /** A shaped plot outline drawn on the plan (corners in plan metres), when the site is not on the map. On the map, the outline lives in geo.plot. */
  outline?: Point2D[];
  boundary: boolean;
  boundaryHeight: number;
  boundaryThickness: number;
  gates: SiteGate[];
  /** One plot corner rounded on the registry plan (e.g. at a road junction), with its radius in metres. */
  roundedCorner?: { corner: 'NW' | 'NE' | 'SE' | 'SW'; radius: number };
  /** Utility electricity meter built into the boundary wall at a gate pier. */
  meterAtGate: boolean;
  boundaryFinish: BoundaryFinish;
  /** Wall colour (paint or a tint over the finish). */
  boundaryColor?: string;
  /** Roads along the plot (for the site and location plans); unknown widths are assumed. `basis` says where a width came from. */
  roads?: { side: PlotSide; width: number; name?: string; assumed?: boolean; basis?: 'map' | 'tagged' | 'drawn' }[];
  /** Buildings on the neighbouring plots; unknown heights are assumed. Storeys 0 = no building mapped there. */
  neighbours?: { side: PlotSide; storeys: number; height: number; assumed?: boolean; basis?: 'map' }[];
  /** True north as the drawing's own north arrow shows it, clockwise from plan up (degrees). Kept when the plot is placed on the map. */
  drawnNorthDeg?: number;
  /** Where the plot is on the map, and what is around it (from the map picker). */
  geo?: SiteGeo;
  /** Registry plot number, when known. */
  plotNumber?: string;
  /** Garbage storage area in the plot (plan metres); placed automatically when not set. */
  garbage?: { x: number; y: number; w: number; d: number };
}

export interface LatLng {
  lat: number;
  lng: number;
}
/** The plot on the map: picked point, surveyed or drawn corners, and the roads and buildings around it. */
export interface SiteGeo {
  center: LatLng;
  zoom?: number;
  /** Plot corners, in order (drawn on the satellite view or found on OpenStreetMap). */
  plot?: LatLng[];
  /** Where the outline came from: OpenStreetMap, drawn by hand, estimated from roads and neighbouring buildings, or typed in as a width and depth. */
  plotSource?: 'osm' | 'drawn' | 'auto' | 'typed';
  /** Road centrelines; width in metres when tagged or entered. */
  roads: { id: string; pts: LatLng[]; width?: number; name?: string; kind?: string; source: 'osm' | 'drawn' }[];
  /** Building outlines nearby (OpenStreetMap). */
  buildings: { pts: LatLng[]; levels?: number; height?: number; src?: 'osm' | 'google' | 'microsoft' | 'other' }[];
  /** The island's shoreline (OpenStreetMap coastline), as lines or closed rings. */
  coast?: LatLng[][];
  /** The island's name, when known. */
  island?: string;
  /** Whether roads and buildings were looked up on OpenStreetMap (so a missing building means none is mapped). */
  osm?: boolean;
  /** Clockwise angle from plan up to true north, degrees. */
  northDeg: number;
  /** Quarter turns applied to fit the surveyed plot to the drawn one (0–3). */
  turn?: number;
}

/** The site with defaults; a project made before sites existed gets a plot round the building. */
export function getSite(project: BuildingProject): SiteConfig {
  const s = project.site ?? {};
  const hasValidPlot =
    s.plot &&
    typeof s.plot.w === 'number' &&
    Number.isFinite(s.plot.w) &&
    s.plot.w > 0 &&
    typeof s.plot.d === 'number' &&
    Number.isFinite(s.plot.d) &&
    s.plot.d > 0 &&
    typeof s.plot.x === 'number' &&
    Number.isFinite(s.plot.x) &&
    typeof s.plot.y === 'number' &&
    Number.isFinite(s.plot.y);
  let plot = hasValidPlot ? s.plot! : undefined;
  if (!plot) {
    const lvl = project.levels[0];
    const xs = lvl?.walls.flatMap((w) => [w.start.x, w.end.x]) ?? [0];
    const ys = lvl?.walls.flatMap((w) => [w.start.y, w.end.y]) ?? [0];
    const bw = Math.max(...xs) - Math.min(...xs);
    const bd = Math.max(...ys) - Math.min(...ys);
    const w = Math.max(project.meta.plotWidth || 0, bw + 2);
    const d = Math.max(project.meta.plotDepth || 0, bd + 4);
    // Centred side to side, with more room at the front (south).
    plot = { x: Math.min(...xs) - (w - bw) / 2, y: Math.min(...ys) - (d - bd) * 0.4, w, d };
  }
  return {
    plot,
    boundary: s.boundary ?? false,
    boundaryHeight: s.boundaryHeight ?? 1.8,
    boundaryThickness: s.boundaryThickness ?? 0.15,
    gates: s.gates ?? [],
    roundedCorner: s.roundedCorner,
    meterAtGate: s.meterAtGate ?? false,
    boundaryFinish: s.boundaryFinish ?? 'painted_render',
    boundaryColor: s.boundaryColor,
    roads: s.roads,
    neighbours: s.neighbours,
    plotNumber: s.plotNumber,
    garbage: s.garbage,
    geo: s.geo,
    outline: s.outline,
  };
}

/* ── Water supply ──────────────────────────────────────────────────── */

export type WaterSupplyMode = 'city_pressure' | 'ground_tank_pump';

export interface WaterSupplyConfig {
  mode: WaterSupplyMode;
  /** Ground tank capacity (L); 0 = sized from daily demand. Ground-pump mode only. */
  storageLiters: number;
}

export const WATER_SUPPLY_META: Record<WaterSupplyMode, { label: string; note: string }> = {
  city_pressure: { label: 'Pressurised city water', note: 'Utility main at mains pressure (MWSC / FENAKA) through the meter, direct to the fittings; no storage or pump.' },
  ground_tank_pump: { label: 'Ground tank + pressure pump', note: 'Ground-mounted storage tank filled from the utility (and rainwater), a pressure pump set with pressure vessel and switch feeding the fittings.' },
};

export function getWaterSupply(project: BuildingProject): WaterSupplyConfig {
  return { mode: project.waterSupply?.mode ?? 'ground_tank_pump', storageLiters: project.waterSupply?.storageLiters ?? 0 };
}

/** Returns the in-scope (non-decorative) floor levels for GFA, BOQ, electrical load, and engineering schedules. */
export function scopeLevels(project: BuildingProject): FloorLevel[] {
  const active = project.levels.filter((l) => !l.decorative);
  return active.length ? active : project.levels;
}

export function getSolarConfig(project: BuildingProject): SolarPVConfig {
  return { ...DEFAULT_SOLAR_CONFIG, ...(project.solar ?? {}) };
}

export function getDesignConfig(project: BuildingProject): MaterialDesignConfig {
  return { ...DEFAULT_DESIGN_CONFIG, ...(project.design ?? {}) };
}

export function getHVACConfig(project: BuildingProject): HVACConfig {
  return { ...DEFAULT_HVAC_CONFIG, ...(project.hvac ?? {}) };
}

export type ActiveSheetId =
  | 'A-100' // Location and site plans
  | 'A-101' // Floor Plan + Sketch
  | '3D-VIEW' // Interactive 3D Render / Clay / X-Ray
  | 'A-201' // 4 Elevations (N, S, E, W)
  | 'A-301' // Architectural & Structural Cross-Section
  | 'A-401' // Door and window schedule, staircases, typical details
  | 'S-101' // Structural Foundation & Framing Plan
  | 'S-201' // Structural drawings: footings, framing, roof loads, schedules, details
  | 'G-101' // Standards and checks
  | 'R-101' // Roof plan
  | 'M-101' // Water & electrical plan
  | 'D-101' // Sewage plan
  | 'H-101' // HVAC & Cooling Load Schedule
  | 'E-101' // Electrical Single-Line Diagram & Load Schedule
  | 'P-101' // Plumbing Riser Schematic
  | 'Q-101'; // Bill of Quantities & Material Take-Off

export type CADTool =
  | 'select'
  | 'wall'
  | 'door'
  | 'window'
  | 'column'
  | 'room_rect'
  | 'measure'
  | 'sketch_wall'
  | 'sketch_door'
  | 'sketch_window';

export type Render3DMode = 'pbr' | 'clay' | 'xray' | 'blueprint';

export interface SketchStroke {
  id: string;
  kind: 'wall' | 'door' | 'window';
  points: Point2D[];
}
