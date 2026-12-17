/**
 * Locate the plot on Google Maps (satellite): drop the pin, look up the roads and buildings
 * round it on OpenStreetMap, take the plot outline from there or click its corners, and draw
 * any road the map is missing. Applying sets the plot size, true north and the roads and
 * neighbours the site and location plans state.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Crosshair, LayoutGrid, MapPin, Route, Search, Square, Trash2, Undo2, Wand2 } from 'lucide-react';
import type { LatLng, SiteConfig, SiteGeo } from '../../model/types';
import { applyGeo, enu, estimatePlot, KIND_WIDTH, placeDrawnPlot, polygonArea } from '../../model/siteGeo';
import { Button, Dialog, Input, Segmented, Spinner, cx } from '../ui';
import { fetchIsland, fetchOsm } from './osm';

declare global {
  interface Window {
    google?: any;
    __archMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

let loading: Promise<any> | null = null;
async function loadMaps(): Promise<any> {
  if (window.google?.maps?.Map) return window.google.maps;
  loading ??= (async () => {
    const r = await fetch('/api/maps/config');
    const j = (await r.json().catch(() => ({}))) as { key?: string | null };
    if (!j.key) throw new Error('No Google Maps key is set on the server (GOOGLE_MAPS_KEY).');
    return new Promise<any>((res, rej) => {
      window.__archMapsReady = () => res(window.google.maps);
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(j.key!)}&v=weekly&callback=__archMapsReady&loading=async`;
      s.async = true;
      s.onerror = () => rej(new Error('Google Maps did not load.'));
      document.head.appendChild(s);
    });
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Malé, when nothing better is known. */
const MALE: LatLng = { lat: 4.1755, lng: 73.5093 };
type Mode = 'pin' | 'plot' | 'road';
const ll = (p: any): LatLng => ({ lat: p.lat(), lng: p.lng() });
/** Metres between two nearby points. */
const metres = (a: LatLng, b: LatLng) => {
  const e = enu(a, b);
  return Math.hypot(e.x, e.y);
};
/** Feet and inches, to the nearest inch: 65'-7". */
function ftIn(m: number): string {
  const inches = Math.round(m / 0.0254);
  return `${Math.floor(inches / 12)}'-${inches % 12}"`;
}
/** A length label on the middle of an edge, turned along it (kept upright). */
function edgeLabel(gm: any, map: any, a: LatLng, b: LatLng, text: string): any {
  const Base = gm.OverlayView as any;
  class Label extends Base {
    div: HTMLDivElement | null = null;
    onAdd() {
      const d = document.createElement('div');
      d.textContent = text;
      d.style.cssText =
        'position:absolute;white-space:nowrap;pointer-events:none;font:600 11px/1.2 ui-sans-serif,system-ui,sans-serif;color:#fff;background:rgba(17,17,17,.8);padding:2px 5px;border-radius:4px;box-shadow:0 0 0 1px rgba(239,68,68,.7)';
      this.div = d;
      this.getPanes().floatPane.appendChild(d);
    }
    draw() {
      const pr = this.getProjection();
      const d = this.div;
      if (!pr || !d) return;
      const pa = pr.fromLatLngToDivPixel(new gm.LatLng(a));
      const pb = pr.fromLatLngToDivPixel(new gm.LatLng(b));
      let ang = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
      if (ang > 90) ang -= 180;
      if (ang < -90) ang += 180;
      d.style.display = Math.hypot(pb.x - pa.x, pb.y - pa.y) < 36 ? 'none' : 'block';
      d.style.left = `${(pa.x + pb.x) / 2}px`;
      d.style.top = `${(pa.y + pb.y) / 2}px`;
      d.style.transform = `translate(-50%,-50%) rotate(${ang}deg)`;
    }
    onRemove() {
      this.div?.remove();
      this.div = null;
    }
  }
  const l = new Label();
  l.setMap(map);
  return l;
}
/** Labels for each edge of a ring (closed) or line. */
function edgeLabels(gm: any, map: any, pts: LatLng[], closed: boolean): any[] {
  const out: any[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push(edgeLabel(gm, map, a, b, ftIn(metres(a, b))));
  }
  return out;
}
/** Metres per screen pixel at a zoom level (web Mercator). */
const mPerPx = (lat: number, zoom: number) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
/** The geo with the shape being drawn kept: a plot of 3+ corners, a road of 2+ points. */
function withDraft(g: SiteGeo, mode: Mode, draft: LatLng[], name: string, width: number): SiteGeo {
  if (mode === 'plot' && draft.length >= 3) return { ...g, plot: draft, plotSource: 'drawn' };
  if (mode === 'road' && draft.length >= 2)
    return { ...g, roads: [...g.roads, { id: `road${Date.now()}`, pts: draft, width, name: name.trim() || undefined, source: 'drawn' }] };
  return g;
}

export function MapPicker({ open, onClose, site, location, onApply }: { open: boolean; onClose: () => void; site: SiteConfig; location: string; onApply: (s: SiteConfig) => void }) {
  const [geo, setGeo] = useState<SiteGeo>(() => site.geo ?? { center: MALE, zoom: 18, roads: [], buildings: [], northDeg: 0 });
  const [mode, setMode] = useState<Mode>('pin');
  const [draft, setDraft] = useState<LatLng[]>([]);
  const [roadWidth, setRoadWidth] = useState(6);
  const [roadName, setRoadName] = useState('');
  /** The road being edited (its id), after clicking it. */
  const [sel, setSel] = useState<string | null>(null);
  /** Set once the map exists, so the overlays are drawn on it. */
  const [ready, setReady] = useState(false);
  const selRef = useRef(sel);
  selRef.current = sel;
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Reset the draft whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    setGeo(site.geo ?? { center: MALE, zoom: 18, roads: [], buildings: [], northDeg: 0 });
    setDraft([]);
    setSel(null);
    setMode(site.geo ? 'plot' : 'pin');
    setMsg(site.geo ? null : 'Search for the island or click the plot to drop the pin, then press Detect.');
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Make the map once the dialog is on screen.
  useEffect(() => {
    if (!open) return;
    let dead = false;
    window.gm_authFailure = () => setErr('Google Maps refused the key. Check that billing is on for the Google Cloud project and the key allows this address.');
    loadMaps()
      .then((gm) => {
        if (dead || !el.current) return;
        const g0 = site.geo;
        const m = new gm.Map(el.current, {
          center: g0?.center ?? MALE,
          zoom: g0?.zoom ?? (g0 ? 19 : 15),
          mapTypeId: 'hybrid',
          tilt: 0,
          rotateControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          mapTypeControl: true,
          clickableIcons: false,
          disableDoubleClickZoom: true,
          draggableCursor: 'crosshair',
        });
        map.current = m;
        setReady(true);
        // Maps turns two quick clicks into a double-click and drops the
        // second click, so the double-click also adds a corner (not twice
        // on the same spot).
        const addPoint = (e: any) => {
          const p = ll(e.latLng);
          if (selRef.current) return setSel(null);
          if (modeRef.current === 'pin') return setGeo((g) => ({ ...g, center: p }));
          setDraft((d) => {
            const last = d[d.length - 1];
            return last && Math.abs(last.lat - p.lat) < 3e-6 && Math.abs(last.lng - p.lng) < 3e-6 ? d : [...d, p];
          });
        };
        m.addListener('click', addPoint);
        m.addListener('dblclick', addPoint);
        m.addListener('idle', () => setGeo((g) => (g.zoom === m.getZoom() ? g : { ...g, zoom: m.getZoom() })));
        // A new project: go to its island.
        if (!g0 && location.trim()) {
          new gm.Geocoder().geocode({ address: `${location}, Maldives` }, (res: any[], status: string) => {
            if (status === 'OK' && res[0]) {
              m.fitBounds(res[0].geometry.viewport);
              setGeo((g) => ({ ...g, center: ll(res[0].geometry.location) }));
            }
          });
        }
      })
      .catch((e) => setErr(e.message));
    return () => {
      dead = true;
      overlays.current.forEach((o) => o.setMap(null));
      overlays.current = [];
      map.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Draw the pin, plot, roads, buildings and the shape being drawn.
  useEffect(() => {
    const m = map.current;
    const gm = window.google?.maps;
    if (!m || !gm) return;
    overlays.current.forEach((o) => o.setMap(null));
    const o: any[] = [];
    for (const c of geo.coast ?? []) o.push(new gm.Polyline({ map: m, path: c, strokeColor: '#7dd3fc', strokeOpacity: 0.9, strokeWeight: 2, clickable: false }));
    for (const b of geo.buildings) o.push(new gm.Polygon({ map: m, paths: b.pts, strokeColor: '#ffffff', strokeOpacity: 0.7, strokeWeight: 1, fillOpacity: 0.06, fillColor: '#ffffff', clickable: false }));
    const idle = draft.length === 0;
    for (const r of geo.roads) {
      const on = r.id === sel;
      const line = new gm.Polyline({
        map: m,
        path: r.pts,
        strokeColor: on ? '#f472b6' : r.source === 'drawn' ? '#22d3ee' : '#facc15',
        strokeOpacity: on ? 0.7 : r.source === 'drawn' ? 0.45 : 0.9,
        // A drawn road shows at its width, so it can be checked against the image.
        strokeWeight: (on || r.source === 'drawn') && r.width ? Math.max(4, r.width / mPerPx(geo.center.lat, geo.zoom ?? 19)) : on ? 6 : 4,
        // Click a road to edit it (not while drawing a shape).
        clickable: idle,
        editable: on,
        zIndex: on ? 5 : 1,
      });
      line.addListener('click', () => setSel(r.id));
      if (on) {
        // Editing a mapped road makes it the architect's: its width and name are then as entered.
        const sync = () =>
          setGeo((g) => ({ ...g, roads: g.roads.map((x) => (x.id === r.id ? { ...x, pts: line.getPath().getArray().map(ll), source: 'drawn', width: x.width ?? KIND_WIDTH[x.kind ?? ''] ?? 6 } : x)) }));
        ['set_at', 'insert_at', 'remove_at'].forEach((ev) => gm.event.addListener(line.getPath(), ev, sync));
        line.addListener('contextmenu', (e: any) => {
          if (e.vertex != null && line.getPath().getLength() > 2) line.getPath().removeAt(e.vertex);
        });
      }
      o.push(line);
    }
    if (geo.plot && geo.plot.length >= 3) {
      const poly = new gm.Polygon({ map: m, paths: geo.plot, strokeColor: '#ef4444', strokeWeight: 2.5, fillColor: '#ef4444', fillOpacity: 0.15, editable: mode === 'plot' && !sel, clickable: idle, zIndex: 2 });
      // Click the plot to edit its corners.
      poly.addListener('click', () => {
        setSel(null);
        setMode('plot');
      });
      poly.addListener('contextmenu', (e: any) => {
        if (e.vertex != null && poly.getPath().getLength() > 3) poly.getPath().removeAt(e.vertex);
      });
      // Lengths follow the corners as they move; the plot is saved when a corner is let go.
      let labels = edgeLabels(gm, m, geo.plot, true);
      const relabel = () => {
        labels.forEach((l) => l.setMap(null));
        labels = edgeLabels(gm, m, poly.getPath().getArray().map(ll), true);
      };
      const sync = () => {
        relabel();
        setGeo((g) => ({ ...g, plot: poly.getPath().getArray().map(ll), plotSource: 'drawn' }));
      };
      ['set_at', 'insert_at', 'remove_at'].forEach((ev) => gm.event.addListener(poly.getPath(), ev, sync));
      o.push(poly, { setMap: (x: null) => x === null && labels.forEach((l) => l.setMap(null)) });
    }
    if (draft.length)
      o.push(
        mode === 'plot'
          ? new gm.Polygon({ map: m, paths: draft, strokeColor: '#f97316', strokeWeight: 2, fillColor: '#f97316', fillOpacity: 0.12, clickable: false })
          : new gm.Polyline({ map: m, path: draft, strokeColor: '#22d3ee', strokeOpacity: 0.45, strokeWeight: Math.max(3, roadWidth / mPerPx(geo.center.lat, geo.zoom ?? 19)), clickable: false }),
      );
    if (mode === 'plot' && draft.length >= 2) o.push(...edgeLabels(gm, m, draft, draft.length >= 3));
    for (const p of draft) o.push(new gm.Marker({ map: m, position: p, clickable: false, icon: { path: gm.SymbolPath.CIRCLE, scale: 4, fillColor: '#fff', fillOpacity: 1, strokeColor: '#111', strokeWeight: 1 } }));
    const pin = new gm.Marker({ map: m, position: geo.center, draggable: mode === 'pin', clickable: mode === 'pin', title: 'Site' });
    pin.addListener('dragend', (e: any) => setGeo((g) => ({ ...g, center: ll(e.latLng) })));
    o.push(pin);
    overlays.current = o;
  }, [ready, geo.buildings, geo.roads, geo.coast, geo.plot, geo.center, geo.zoom, draft, mode, roadWidth, sel]);

  const search = () => {
    const gm = window.google?.maps;
    if (!gm || !query.trim()) return;
    setBusy('search');
    setMsg(null);
    new gm.Geocoder().geocode({ address: /maldives/i.test(query) ? query : `${query}, Maldives` }, (res: any[], status: string) => {
      setBusy(null);
      if (status !== 'OK' || !res[0]) return setMsg(`Nothing found for “${query}”.`);
      map.current?.fitBounds(res[0].geometry.viewport);
      setGeo((g) => ({ ...g, center: ll(res[0].geometry.location) }));
    });
  };

  const detect = async () => {
    setBusy('detect');
    setErr(null);
    try {
      // The island pack (whole island, with machine-detected buildings) first; else OpenStreetMap round the pin.
      const isl = await fetchIsland(geo.center).catch(() => null);
      const r = isl ?? (await fetchOsm(geo.center));
      const roads = [...geo.roads.filter((x) => x.source === 'drawn'), ...r.roads];
      const next: SiteGeo = { ...geo, roads, buildings: r.buildings, coast: r.coast.length ? r.coast : geo.coast, island: isl?.island ?? geo.island, osm: true };
      // A plot: kept if drawn, else the mapped one, else one of the drawing's size placed against the nearest road.
      let placed: string | null = null;
      if (!(geo.plot && (geo.plotSource === 'drawn' || geo.plotSource === 'typed'))) {
        if (site.drawnNorthDeg != null) {
          // The drawing's own plot, turned to its north arrow, against the road its site plan names.
          const a = placeDrawnPlot(site, next);
          Object.assign(next, a.geo);
          placed = a.note;
        } else if (r.plot) Object.assign(next, { plot: r.plot, plotSource: 'osm' as const });
        else {
          const a = estimatePlot(next, site.plot.w, site.plot.d);
          Object.assign(next, { plot: a.plot, plotSource: a.auto ? ('auto' as const) : ('drawn' as const) });
          placed = a.note;
        }
      }
      setGeo(next);
      const named = [...new Set(r.roads.map((x) => x.name).filter(Boolean))];
      const ml = isl ? isl.allBuildings.filter((b) => b.src === 'google' || b.src === 'microsoft').length : 0;
      setMsg(
        `${isl ? `${isl.island ?? 'Island'}: ${r.roads.length} road pieces, ${isl.allBuildings.length} buildings on the island (${ml} detected from imagery by Google or Microsoft)` : `OpenStreetMap: ${r.roads.length} roads, ${r.buildings.length} buildings`}${named.length ? `; ${named.slice(0, 3).join(', ')}${named.length > 3 ? '…' : ''}` : ''}${r.coast.length ? ', the shoreline' : ''}. ` +
          (r.plot ? 'Plot outline found; check it against the registry plan.' : placed ? `${placed} Drag its corners onto the land.` : ''),
      );
      // The plot in view.
      const m = map.current;
      const gm = window.google?.maps;
      if (m && gm) {
        const pts = next.plot ?? [next.center];
        m.panTo({ lat: pts.reduce((t, p) => t + p.lat, 0) / pts.length, lng: pts.reduce((t, p) => t + p.lng, 0) / pts.length });
        if ((m.getZoom() ?? 0) < 19) m.setZoom(19);
      }
      setMode('plot');

    } catch (e) {
      setErr(e instanceof Error ? e.message : 'OpenStreetMap lookup failed.');
    } finally {
      setBusy(null);
    }
  };

  const finishPlot = () => {
    if (draft.length < 3) return;
    setGeo((g) => ({ ...g, plot: draft, plotSource: 'drawn' }));
    setDraft([]);
  };
  // Clicking the first corner again closes the plot.
  useEffect(() => {
    if (mode !== 'plot' || draft.length < 4) return;
    const z = map.current?.getZoom() ?? 19;
    if (metres(draft[0], draft[draft.length - 1]) < Math.max(0.6, 10 * mPerPx(draft[0].lat, z))) {
      const corners = draft.slice(0, -1);
      setGeo((g) => ({ ...g, plot: corners, plotSource: 'drawn' }));
      setDraft([]);
    }
  }, [draft, mode]);
  const finishRoad = () => {
    if (draft.length < 2) return;
    setGeo((g) => ({ ...g, roads: [...g.roads, { id: `road${Date.now()}`, pts: draft, width: roadWidth, name: roadName.trim() || undefined, source: 'drawn' }] }));
    setDraft([]);
    setRoadName('');
  };
  const selRoad = sel ? geo.roads.find((r) => r.id === sel) : undefined;
  /** Change the road being edited; a mapped road becomes the architect's (entered). */
  const editRoad = (patch: Partial<SiteGeo['roads'][number]>) =>
    setGeo((g) => ({ ...g, roads: g.roads.map((x) => (x.id === sel ? { ...x, width: x.width ?? KIND_WIDTH[x.kind ?? ''] ?? 6, ...patch, source: 'drawn' } : x)) }));
  const switchMode = (m: Mode) => {
    // Keep what was being drawn rather than lose it.
    setGeo((g) => withDraft(g, mode, draft, roadName, roadWidth));
    if (mode === 'road' && draft.length >= 2) setRoadName('');
    setMode(m);
    setDraft([]);
    setSel(null);
  };

  const result = useMemo(() => {
    try {
      return applyGeo(site, withDraft(geo, mode, draft, roadName, roadWidth));
    } catch {
      return null;
    }
  }, [site, geo, mode, draft, roadName, roadWidth]);
  const plotArea = geo.plot && geo.plot.length >= 3 ? polygonArea(geo.plot.map((p) => enu(geo.center, p))) : null;
  const drawnRoads = geo.roads.filter((r) => r.source === 'drawn');
  const apply = useCallback(() => {
    if (result) onApply(result);
    onClose();
  }, [result, onApply, onClose]);

  const SIDE: Record<string, string> = { N: 'North', E: 'East', S: 'South', W: 'West' };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Locate the plot on the map"
      description="Satellite from Google Maps; roads, shoreline and buildings from OpenStreetMap, with Google and Microsoft building outlines (Overture Maps). Draw what the map does not have."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={apply} disabled={!result}>
            Apply to site
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex min-w-[220px] flex-1 items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <Input inputSize="sm" placeholder="Island, street or place" value={query} onChange={(e) => setQuery(e.target.value)} />
            <Button size="sm" variant="ghost" type="submit" icon={busy === 'search' ? <Spinner className="h-3.5 w-3.5" /> : <Search className="h-3.5 w-3.5" />}>
              Find
            </Button>
          </form>
          <Button size="sm" onClick={detect} disabled={!!busy} icon={busy === 'detect' ? <Spinner className="h-3.5 w-3.5" /> : <Wand2 className="h-3.5 w-3.5" />}>
            Detect roads & plot
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={mode}
            onChange={(v) => switchMode(v as Mode)}
            options={[
              { value: 'pin', label: 'Pin' },
              { value: 'plot', label: 'Plot corners' },
              { value: 'road', label: 'Draw road' },
            ]}
          />
          {mode !== 'pin' && draft.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Undo2 className="h-3.5 w-3.5" />} onClick={() => setDraft((d) => d.slice(0, -1))}>
              Undo point
            </Button>
          )}
          {mode === 'plot' && (
            <>
              {draft.length > 0 ? (
                <Button size="sm" variant="ghost" icon={<Square className="h-3.5 w-3.5" />} onClick={finishPlot} disabled={draft.length < 3}>
                  Close plot ({draft.length})
                </Button>
              ) : (
                <span className="text-2xs text-ink-3">{geo.plot ? 'Drag the corners to adjust, or click to start a new outline.' : 'Click each corner of the plot in turn; click the first corner to close.'}</span>
              )}
              {draft.length === 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<LayoutGrid className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const a = estimatePlot(geo, site.plot.w, site.plot.d);
                    setGeo((g) => ({ ...g, plot: a.plot, plotSource: a.auto ? 'auto' : 'drawn' }));
                    setMsg(`${a.note} Drag its corners onto the land.`);
                  }}
                >
                  Place plot
                </Button>
              )}
              {geo.plot && (
                <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setGeo((g) => ({ ...g, plot: undefined, plotSource: undefined }))}>
                  Clear plot
                </Button>
              )}
            </>
          )}
          {mode === 'road' && (
            <>
              <Input inputSize="sm" className="w-36" placeholder="Road name" value={roadName} onChange={(e) => setRoadName(e.target.value)} />
              <label className="flex items-center gap-1 text-2xs text-ink-2">
                Width
                <Input inputSize="sm" className="w-16" type="number" min={1} max={40} step={0.5} value={roadWidth} onChange={(e) => setRoadWidth(Math.max(1, Number(e.target.value) || 6))} />m
              </label>
              <Button size="sm" variant="ghost" icon={<Route className="h-3.5 w-3.5" />} onClick={finishRoad} disabled={draft.length < 2}>
                Finish road{draft.length ? ` (${draft.length})` : ''}
              </Button>
              {draft.length === 0 && <span className="text-2xs text-ink-3">Click along the middle of the road, then Finish road.</span>}
            </>
          )}
          {mode === 'pin' && <span className="text-2xs text-ink-3">Click the plot, or drag the pin. Click a road or the plot to edit it.</span>}
        </div>
        {selRoad && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-pink-500/10 px-2 py-1.5">
            <span className="text-2xs font-medium text-pink-600">Editing road</span>
            <Input inputSize="sm" className="w-40" placeholder="Road name" value={selRoad.name ?? ''} onChange={(e) => editRoad({ name: e.target.value || undefined })} />
            <label className="flex items-center gap-1 whitespace-nowrap text-2xs text-ink-2">
              Width
              <Input
                inputSize="sm"
                className="w-16"
                type="number"
                min={1}
                max={40}
                step={0.5}
                value={selRoad.width ?? KIND_WIDTH[selRoad.kind ?? ''] ?? 6}
                onChange={(e) => editRoad({ width: Math.max(1, Number(e.target.value) || 6) })}
              />
              m · {ftIn(selRoad.width ?? KIND_WIDTH[selRoad.kind ?? ''] ?? 6)}
            </label>
            <span className="text-2xs text-ink-3">Drag its points; right-click a point to remove it.</span>
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => {
                setGeo((g) => ({ ...g, roads: g.roads.filter((x) => x.id !== selRoad.id) }));
                setSel(null);
              }}
            >
              Delete
            </Button>
            <Button size="sm" variant="ghost" icon={<Check className="h-3.5 w-3.5" />} onClick={() => setSel(null)}>
              Done
            </Button>
          </div>
        )}

        <div className="relative overflow-hidden rounded-xl border border-line">
          <div ref={el} className="h-[46dvh] min-h-[300px] w-full bg-sunken" />
          {err && <div className="absolute inset-x-3 top-3 rounded-lg bg-red-600/95 px-3 py-2 text-xs text-white">{err}</div>}
          {!map.current && !err && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Spinner className="h-5 w-5 text-ink-3" />
            </div>
          )}
        </div>
        {msg && <p className="text-xs text-ink-2">{msg}</p>}
        {result?.geo?.plot && (result.plot.w < site.plot.w - 0.3 || result.plot.d < site.plot.d - 0.3) && (
          <p className="text-xs text-amber-700">
            The plot on the map is {result.plot.w.toFixed(2)} × {result.plot.d.toFixed(2)} m, smaller than the {site.plot.w.toFixed(2)} × {site.plot.d.toFixed(2)} m drawn: check the building still fits after applying.
          </p>
        )}

        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <div className="rounded-lg bg-sunken px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5 font-medium">
              <MapPin className="h-3.5 w-3.5" /> Plot
            </div>
            <div className="text-ink-2">
              {geo.center.lat.toFixed(6)}, {geo.center.lng.toFixed(6)}
            </div>
            {result?.geo?.plot ? (
              <div className="text-ink-2">
                {result.plot.w.toFixed(2)} × {result.plot.d.toFixed(2)} m{plotArea ? ` · ${plotArea.toFixed(1)} m²` : ''} · true north {Math.abs(result.geo.northDeg).toFixed(1)}° {result.geo.northDeg >= 0 ? 'clockwise' : 'anticlockwise'} of plan up
                {geo.plotSource === 'osm' ? ' · outline from OpenStreetMap' : ''}
              </div>
            ) : (
              <div className="text-ink-3">No outline yet: plot size stays as drawn.</div>
            )}
          </div>
          <div className="rounded-lg bg-sunken px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5 font-medium">
              <Crosshair className="h-3.5 w-3.5" /> Along the plot
            </div>
            {result?.roads?.length ? (
              result.roads.map((r) => (
                <div key={r.side} className="text-ink-2">
                  {SIDE[r.side]}: {r.name ?? 'road'}, {r.width.toFixed(1)} m {r.basis === 'map' ? '(from the map, verify)' : r.basis === 'tagged' ? '(OpenStreetMap)' : '(entered)'}
                </div>
              ))
            ) : (
              <div className="text-ink-3">No road found along a side yet{geo.plot ? '' : ' (needs the plot outline)'}.</div>
            )}
            {result?.neighbours?.map((n) => (
              <div key={n.side} className="text-ink-3">
                {SIDE[n.side]}: {n.storeys ? `building, ${n.storeys} storey${n.storeys > 1 ? 's' : ''}${n.assumed ? ' (levels not mapped)' : ''}` : 'no building mapped'}
              </div>
            ))}
          </div>
        </div>
        {drawnRoads.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {drawnRoads.map((r) => (
              <span key={r.id} className={cx('inline-flex items-center gap-1 rounded-full bg-cyan-500/10 px-2 py-0.5 text-2xs text-cyan-700')}>
                {r.name ?? 'Drawn road'} · {r.width} m
                <button type="button" aria-label="Remove road" onClick={() => setGeo((g) => ({ ...g, roads: g.roads.filter((x) => x.id !== r.id) }))}>
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
