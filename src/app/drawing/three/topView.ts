/**
 * The 3D model seen from straight above (no perspective, north up), as a picture for a paper sheet.
 * The picture covers exactly the plan box asked for, so it can lie on a grid at true scale.
 */
import * as THREE from 'three';
import type { BuildingProject } from '../../../model/types';
import { buildFrame } from '../model3d/faces';
import { buildScene } from './buildScene';

export interface PlanWindow {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const cache = new WeakMap<BuildingProject, { key: string; url: string | null }>();

/** JPEG data URL, or null where there is no WebGL (the sheet then keeps its drawn plan). */
export function renderTopView(model: BuildingProject, win: PlanWindow): string | null {
  const key = [win.x0, win.x1, win.y0, win.y1].map((v) => v.toFixed(3)).join();
  const had = cache.get(model);
  if (had?.key === key) return had.url;
  const url = render(model, win);
  cache.set(model, { key, url });
  return url;
}

function render(model: BuildingProject, win: PlanWindow): string | null {
  const w = win.x1 - win.x0;
  const d = win.y1 - win.y0;
  if (!(w > 0 && d > 0)) return null;
  // About 300 dots an inch on A3, within what any graphics card draws.
  const px = 2000 / Math.max(w, d);
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(Math.round(w * px), Math.round(d * px), false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ECE8DF');
  const parts = buildScene(model, false);
  scene.add(...parts.levels, parts.roof, parts.roofFrame, parts.boundary, parts.site);
  // From this far up a line is a hair: make the outlines and module joints read in print.
  for (const e of parts.edges) (e.material as THREE.LineBasicMaterial).opacity = 0.5;

  // Each module's aluminium frame, so they count one by one.
  const alu = new THREE.MeshBasicMaterial({ color: '#E3E8EC' });
  for (const f of buildFrame(model).faces) {
    if (f.kind !== 'solar') continue;
    const at = f.pts.map((q) => new THREE.Vector3(q.x, q.z + 0.02, q.y));
    at.forEach((a, i) => {
      const b = at[(i + 1) % at.length];
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.03, a.distanceTo(b)), alu);
      bar.position.copy(a).add(b).multiplyScalar(0.5);
      bar.lookAt(b);
      scene.add(bar);
    });
  }

  const center = new THREE.Vector3((win.x0 + win.x1) / 2, 0, (win.y0 + win.y1) / 2);
  const span = Math.max(w, d);
  const top = Math.max(parts.box.max.y, 3) + 5;
  scene.add(new THREE.HemisphereLight('#FFFFFF', '#D9D2C3', 1.5));
  // Light from the upper left of the sheet, as drawings are shaded.
  const sun = new THREE.DirectionalLight('#FFF4E2', 2.3);
  sun.position.copy(center).add(new THREE.Vector3(-0.45, 1, -0.4).normalize().multiplyScalar(span * 2 + top));
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -span;
  sc.right = sc.top = span;
  sc.far = (span * 2 + top) * 2;
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 6, span * 6), new THREE.MeshStandardMaterial({ color: '#ECE8DF', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, -0.002, center.z);
  ground.receiveShadow = true;
  scene.add(ground);

  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 0.1, top + 10);
  cam.up.set(0, 0, -1); // north up the sheet
  cam.position.set(center.x, top, center.z);
  cam.lookAt(center);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL('image/jpeg', 0.92);

  scene.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
  });
  parts.materials.forEach((m) => m.dispose());
  alu.dispose();
  (ground.material as THREE.Material).dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  return url.length > 100 ? url : null;
}
