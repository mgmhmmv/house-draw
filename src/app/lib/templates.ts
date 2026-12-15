import type { BuildingProject } from '../../model/types';
import { computeTotalFloorArea } from '../../engine/geometry';
import type { ProjectSummary } from './api';
import { buildFromDesign, type AiDesign } from './buildFromDesign';
import { TEMPLATE_DESIGNS } from './templateDesigns';

export interface Template {
  id: string;
  name: string;
  blurb: string;
  size: string;
  /** The layout the template is built from; the Templates page draws it. */
  design: AiDesign;
  create: () => BuildingProject;
}

/**
 * Maldivian house templates: 2000 and 3000 sq ft plots, one and two storeys, every bedroom with
 * its own bathroom. Each layout was designed by the AI architect, reviewed by the engineer against
 * the BS 8110 frame and checked against the planning rules, then fixed here so it opens the same
 * every time. Building one runs the full engine: walls, doors, windows, structure, services.
 */
export const TEMPLATES: Template[] = TEMPLATE_DESIGNS.map((t) => ({
  ...t,
  create: () => buildFromDesign(t.design, { title: t.name, client: '', location: '' }),
}));

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];

/** The handful of numbers a project card shows. Kept in D1 so the dashboard never loads models. */
export function summarize(model: BuildingProject): ProjectSummary {
  const rooms = model.levels.flatMap((l) => l.rooms);
  const pts = model.levels.flatMap((l) => l.walls.flatMap((w) => [w.start, w.end]));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    area: Math.round(computeTotalFloorArea(model) * 10) / 10,
    levels: model.levels.length,
    rooms: rooms.length,
    bedrooms: rooms.filter((r) => r.category === 'bedroom').length,
    width: pts.length ? Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10 : 0,
    depth: pts.length ? Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10 : 0,
    roof: model.roof?.type ?? '',
  };
}
