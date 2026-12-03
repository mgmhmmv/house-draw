/** The structure on its own in 3D: foundations, columns, beams, slabs and stairs as designed. */
import * as THREE from 'three';
import type { BuildingProject } from '../../../model/types';
import { structureSolids, type BoxSolid, type StructurePart } from '../../../engine/structureSolids';
import { stairFaces } from '../model3d/faces';

const COLOR: Record<StructurePart, string> = { foundations: '#A79F92', columns: '#7F858C', beams: '#9FA6AD', slabs: '#D3D1CB', stairs: '#C0A98F', roof: '#B9BFC6' };

export interface StructureModel {
  group: THREE.Group;
  materials: THREE.Material[];
  /** Parts this building has. */
  parts: StructurePart[];
}

const boxGeo = (b: BoxSolid) => {
  const g = new THREE.BoxGeometry(Math.max(0.01, b.x1 - b.x0), Math.max(0.01, b.z1 - b.z0), Math.max(0.01, b.y1 - b.y0));
  g.translate((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, (b.y0 + b.y1) / 2);
  return g;
};

/** `only`: just these parts (sections need the beams and columns beyond the cut). */
export function buildStructure(model: BuildingProject, only?: StructurePart[], aboveGround = false): StructureModel {
  const group = new THREE.Group();
  const { boxes, slabs } = structureSolids(model);
  const mats = new Map<StructurePart, THREE.MeshStandardMaterial>();
  const mat = (p: StructurePart) => {
    if (!mats.has(p)) mats.set(p, new THREE.MeshStandardMaterial({ color: COLOR[p], roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    return mats.get(p)!;
  };
  const edge = new THREE.LineBasicMaterial({ color: '#3A3833', transparent: true, opacity: 0.45 });
  const put = (part: StructurePart, level: number, label: string, geo: THREE.BufferGeometry) => {
    if ((only && !only.includes(part)) || (aboveGround && level < 0)) return geo.dispose();
    const g = new THREE.Group();
    g.userData = { part, level, label };
    const mesh = new THREE.Mesh(geo, mat(part));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'structure';
    g.add(mesh, new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), edge));
    group.add(g);
  };
  for (const b of boxes) put(b.part, b.level, b.label, boxGeo(b));
  for (const s of slabs) {
    const [outer, ...holes] = s.rings;
    const shape = new THREE.Shape(outer.map((p) => new THREE.Vector2(p.x, -p.y)));
    for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, -p.y))));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: s.z1 - s.z0, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, s.z0, 0);
    put('slabs', s.level, s.label, geo);
  }
  model.levels.forEach((l, i) =>
    l.stairs.forEach((st) => {
      // Concrete flights and landings only, without the balustrade.
      const pos: number[] = [];
      for (const f of stairFaces(st, l.elevation, l.floorToFloorHeight, COLOR.stairs)) {
        if (f.kind !== 'slab' || f.pts.length < 3) continue;
        for (let k = 1; k + 1 < f.pts.length; k++) for (const p of [f.pts[0], f.pts[k], f.pts[k + 1]]) pos.push(p.x, p.z, p.y);
      }
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      put('stairs', i, 'Stair', geo);
    })
  );
  const parts = (['foundations', 'columns', 'beams', 'slabs', 'stairs'] as StructurePart[]).filter((p) => group.children.some((c) => c.userData.part === p));
  if (model.roof.type !== 'flat') parts.push('roof');
  return { group, materials: [...mats.values(), edge], parts };
}

export function disposeStructure(s: StructureModel) {
  s.group.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) && o.geometry.dispose());
  s.materials.forEach((m) => m.dispose());
}
