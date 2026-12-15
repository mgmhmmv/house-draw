import { Map as MapIcon, Box, Building, Calculator, Receipt, Droplets, Fan, Grid3x3, Home, LayoutDashboard, Layers, PlugZap, Scissors, ShieldCheck, TableProperties, Columns3, Waves, type LucideIcon } from 'lucide-react';
import type { ActiveSheetId } from '../../model/types';

/** Drawing sheets come from the model; Billing is the one sheet that is not a drawing. */
export type SheetId = ActiveSheetId | 'BILL';

export interface SheetDef {
  id: SheetId;
  /** URL segment. */
  slug: string;
  name: string;
  short: string;
  code: string;
  icon: LucideIcon;
  /** Sheets drawn on the plan canvas take tools and a level. */
  plan?: boolean;
  /** Drawn on the plan canvas but not edited there (roof, sewage): no tools. */
  paperOnly?: boolean;
  /** Has one drawing per level (a level picker, but no tools). */
  levels?: boolean;
}

export const SHEET_GROUPS: { label: string; sheets: SheetDef[] }[] = [
  {
    label: 'Design',
    sheets: [
      { id: 'A-100', slug: 'site', name: 'Location & site plan', short: 'Site', code: 'A-100', icon: MapIcon },
      { id: 'A-101', slug: 'plan', name: 'Floor plan', short: 'Plan', code: 'A-101', icon: LayoutDashboard, plan: true },
      { id: 'R-101', slug: 'roof', name: 'Roof plan', short: 'Roof', code: 'A-102', icon: Home, paperOnly: true },
      { id: '3D-VIEW', slug: '3d', name: '3D model', short: '3D', code: '3D', icon: Box },
      { id: 'A-201', slug: 'elevations', name: 'Elevations', short: 'Elevations', code: 'A-201', icon: Building },
      { id: 'A-301', slug: 'sections', name: 'Sections', short: 'Sections', code: 'A-301', icon: Scissors },
      { id: 'A-401', slug: 'schedules', name: 'Schedules & details', short: 'Schedules', code: 'A-401', icon: TableProperties },
    ],
  },
  {
    label: 'Engineering',
    sheets: [
      { id: 'S-101', slug: 'structure', name: 'Structure plan', short: 'Structure', code: 'S-101', icon: Grid3x3, plan: true },
      { id: 'S-201', slug: 'structural', name: 'Structural drawings', short: 'Footings', code: 'S-201', icon: Columns3 },
      { id: 'M-101', slug: 'mep', name: 'Water & electrical', short: 'Services', code: 'M-101', icon: Layers, plan: true },
      { id: 'D-101', slug: 'sewage', name: 'Sewage plan', short: 'Sewage', code: 'D-101', icon: Waves, levels: true, paperOnly: true },
      { id: 'H-101', slug: 'hvac', name: 'HVAC & cooling', short: 'HVAC', code: 'H-101', icon: Fan },
      { id: 'E-101', slug: 'electrical', name: 'Electrical', short: 'Electrical', code: 'E-101', icon: PlugZap },
      { id: 'P-101', slug: 'plumbing', name: 'Plumbing', short: 'Plumbing', code: 'P-101', icon: Droplets },
    ],
  },
  {
    label: 'Checks',
    sheets: [{ id: 'G-101', slug: 'standards', name: 'Standards & checks', short: 'Standards', code: 'BS', icon: ShieldCheck }],
  },
  {
    label: 'Cost & billing',
    sheets: [
      { id: 'Q-101', slug: 'boq', name: 'Bill of quantities', short: 'BOQ', code: 'Q-101', icon: Calculator },
      { id: 'BILL', slug: 'billing', name: 'Billing', short: 'Billing', code: 'MVR', icon: Receipt },
    ],
  },
];

export const SHEETS = SHEET_GROUPS.flatMap((g) => g.sheets);
export const sheetBySlug = (slug?: string) => SHEETS.find((s) => s.slug === slug) ?? SHEETS[0];
export const sheetById = (id: SheetId) => SHEETS.find((s) => s.id === id) ?? SHEETS[0];
