/**
 * Locate the plot on Google Maps (satellite): drop the pin, look up the roads and buildings
 * round it on OpenStreetMap, take the plot outline from there or click its corners, and draw
 * any road the map is missing. Applying sets the plot size, true north and the roads and
 * neighbours the site and location plans state.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, MapPin, Route, Search, Square, Trash2, Wand2 } from 'lucide-react';
import type { LatLng, SiteConfig, SiteGeo } from '../../model/types';
import { applyGeo, enu, polygonArea } from '../../model/siteGeo';
import { Button, Dialog, Input, Segmented, Spinner, cx } from '../ui';
import { fetchOsm } from './osm';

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

export function MapPicker({ open, onClose, site, location, onApply }: { open: boolean; onClose: () => void; site: SiteConfig; location: string; onApply: (s: SiteConfig) => void }) {
  const [geo, setGeo] = useState<SiteGeo>(() => site.geo ?? { center: MALE, zoom: 18, roads: [], buildings: [], northDeg: 0 });
  const [mode, setMode] = useState<Mode>('pin');
  const [draft, setDraft] = useState<LatLng[]>([]);
  const [roadWidth, setRoadWidth] = useState(6);
  const [roadName, setRoadName] = useState('');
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
        // Maps turns two quick clicks into a double-click and drops the
        // second click, so the double-click also adds a corner (not twice
        // on the same spot).
        const addPoint = (e: any) => {
          const p = ll(e.latLng);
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
    for (const b of geo.buildings) o.push(new gm.Polygon({ map: m, paths: b.pts, strokeColor: '#ffffff', strokeOpacity: 0.7, strokeWeight: 1, fillOpacity: 0.06, fillColor: '#ffffff', clickable: false }));
    for (const r of geo.roads)
      o.push(
        new gm.Polyline({ map: m, path: r.pts, strokeColor: r.source === 'drawn' ? '#22d3ee' : '#facc15', strokeOpacity: 0.9, strokeWeight: 4, clickable: false }),
      );
    if (geo.plot && geo.plot.length >= 3) {
      const poly = new gm.Polygon({ map: m, paths: geo.plot, strokeColor: '#ef4444', strokeWeight: 2.5, fillColor: '#ef4444', fillOpacity: 0.15, editable: mode === 'plot', clickable: false });
      const sync = () => setGeo((g) => ({ ...g, plot: poly.getPath().getArray().map(ll), plotSource: 'drawn' }));
      ['set_at', 'insert_at', 'remove_at'].forEach((ev) => gm.event.addListener(poly.getPath(), ev, sync));
      o.push(poly);
    }
    if (draft.length)
      o.push(
        mode === 'plot'
          ? new gm.Polygon({ map: m, paths: draft, strokeColor: '#f97316', strokeWeight: 2, fillColor: '#f97316', fillOpacity: 0.12, clickable: false })
          : new gm.Polyline({ map: m, path: draft, strokeColor: '#22d3ee', strokeWeight: 3, clickable: false }),
      );
    for (const p of draft) o.push(new gm.Marker({ map: m, position: p, clickable: false, icon: { path: gm.SymbolPath.CIRCLE, scale: 4, fillColor: '#fff', fillOpacity: 1, strokeColor: '#111', strokeWeight: 1 } }));
    const pin = new gm.Marker({ map: m, position: geo.center, draggable: mode === 'pin', clickable: mode === 'pin', title: 'Site' });
    pin.addListener('dragend', (e: any) => setGeo((g) => ({ ...g, center: ll(e.latLng) })));
    o.push(pin);
    overlays.current = o;
  }, [geo.buildings, geo.roads, geo.plot, geo.center, draft, mode]);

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
      const r = await fetchOsm(geo.center);
      setGeo((g) => {
        const keepPlot = g.plot && g.plotSource === 'drawn';
        return { ...g, roads: [...g.roads.filter((x) => x.source === 'drawn'), ...r.roads], buildings: r.buildings, osm: true, ...(keepPlot ? {} : r.plot ? { plot: r.plot, plotSource: 'osm' as const } : {}) };
      });
      const named = [...new Set(r.roads.map((x) => x.name).filter(Boolean))];
      setMsg(
        `OpenStreetMap: ${r.roads.length} road${r.roads.length === 1 ? '' : 's'}${named.length ? ` (${named.slice(0, 3).join(', ')}${named.length > 3 ? '…' : ''})` : ''}, ${r.buildings.length} buildings. ` +
          (r.plot ? 'Plot outline found; check it against the registry plan.' : 'No plot outline is mapped here: choose Plot and click its corners.'),
      );
      if (!r.plot && !geo.plot) setMode('plot');
      const m = map.current;
      if (m) {
        m.panTo(geo.center);
        if ((m.getZoom() ?? 0) < 19) m.setZoom(19);
      }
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
  const finishRoad = () => {
    if (draft.length < 2) return;
    setGeo((g) => ({ ...g, roads: [...g.roads, { id: `road${Date.now()}`, pts: draft, width: roadWidth, name: roadName.trim() || undefined, source: 'drawn' }] }));
    setDraft([]);
    setRoadName('');
  };
  const switchMode = (m: Mode) => {
    setMode(m);
    setDraft([]);
  };

  const result = useMemo(() => {
    try {
      return applyGeo(site, geo);
    } catch {
      return null;
    }
  }, [site, geo]);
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
      description="Satellite from Google Maps; roads and buildings from OpenStreetMap. Draw what the map does not have."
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
          {mode === 'plot' && (
            <>
              {draft.length > 0 ? (
                <Button size="sm" variant="ghost" icon={<Square className="h-3.5 w-3.5" />} onClick={finishPlot} disabled={draft.length < 3}>
                  Close plot ({draft.length})
                </Button>
              ) : (
                <span className="text-2xs text-ink-3">{geo.plot ? 'Drag the corners to adjust, or click to start again.' : 'Click each corner of the plot in turn.'}</span>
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
                Finish road
              </Button>
            </>
          )}
          {mode === 'pin' && <span className="text-2xs text-ink-3">Click the plot, or drag the pin.</span>}
        </div>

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
