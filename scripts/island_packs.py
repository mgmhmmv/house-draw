"""
Island packs for the site map picker: every Maldivian island's shoreline, roads and buildings.

Source: Overture Maps (https://overturemaps.org), which brings together OpenStreetMap and the
building outlines Google (Open Buildings) and Microsoft (ML Building Footprints) detected from
satellite imagery. Licences: ODbL (OpenStreetMap, Microsoft), CC BY 4.0 (Google); the drawings
credit them.

Output: one file of JSON packs end to end, and an index of each island's bounding box and byte
range, uploaded to R2 (islands/index.json, islands/packs-<release>.bin). The Worker serves the
pack of the island at a point (GET /api/islands/at).

Run (needs uv; DuckDB is fetched into a throwaway environment):
    uv run --with duckdb python scripts/island_packs.py            # build and upload
    uv run --with duckdb python scripts/island_packs.py --no-upload
Takes a few minutes, most of it reading Overture's files for the Maldives.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import duckdb

RELEASE = '2026-11-18.0'
BBOX = (72.55, -0.75, 73.85, 7.2)  # the Maldives: lng0, lat0, lng1, lat1
THEMES = {
    'land': 'theme=base/type=land',
    'buildings': 'theme=buildings/type=building',
    'segments': 'theme=transportation/type=segment',
}
LATIN = re.compile(r'[A-Za-z]')


def log(*a):
    print(*a, flush=True, file=sys.stderr)


def extract(c: duckdb.DuckDBPyConnection, work: Path, release: str) -> None:
    """Copy the Maldives out of Overture's global files (once per release)."""
    c.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    x0, y0, x1, y1 = BBOX
    where = f'bbox.xmin > {x0} AND bbox.xmax < {x1} AND bbox.ymin > {y0} AND bbox.ymax < {y1}'
    for name, path in THEMES.items():
        out = work / f'{name}.parquet'
        if out.exists():
            continue
        t = time.time()
        src = f's3://overturemaps-us-west-2/release/{release}/{path}/*'
        c.execute(f"COPY (SELECT * FROM read_parquet('{src}', hive_partitioning=1) WHERE {where}) TO '{out}.part' (FORMAT parquet)")
        os.replace(f'{out}.part', out)
        log(f'  {name}: {round(time.time() - t)} s')


def rnd(coords):
    """Round nested coordinates to 6 decimals (about 0.1 m)."""
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 6), round(coords[1], 6)]
    return [rnd(x) for x in coords]


def build(c: duckdb.DuckDBPyConnection, work: Path) -> list[dict]:
    land, bld, seg = (f"'{work / n}.parquet'" for n in ('land', 'buildings', 'segments'))
    # Islands: the coastline-derived land outlines; named island/islet shapes give the names
    # and stand in where no coastline is mapped.
    c.execute(f"""
      CREATE TEMP TABLE named AS
        SELECT coalesce(names.common['en'], CASE WHEN regexp_matches(names.primary, '[A-Za-z]') THEN names.primary END) AS name,
               geometry AS g
        FROM {land} WHERE subtype = 'land' AND class IN ('island', 'islet') AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON');
      CREATE TEMP TABLE coastal AS
        SELECT row_number() OVER () AS id, geometry AS g FROM {land} WHERE subtype = 'land' AND class = 'land' AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON');
      CREATE TEMP TABLE islands AS
        SELECT id, g, (SELECT first(n.name ORDER BY ST_Area(ST_Intersection(n.g, c.g)) DESC) FROM named n WHERE ST_Intersects(n.g, c.g) AND n.name IS NOT NULL) AS name
        FROM coastal c
        UNION ALL
        SELECT 100000 + row_number() OVER (), n.g, n.name FROM named n
        WHERE NOT EXISTS (SELECT 1 FROM coastal c WHERE ST_Intersects(c.g, n.g));
      CREATE TEMP TABLE zones AS SELECT id, name, g, ST_Buffer(g, 0.0006) AS z, ST_Envelope(ST_Buffer(g, 0.0006)) AS e FROM islands;
    """)
    log('  islands:', c.execute('SELECT count(*) FROM islands').fetchall()[0][0])
    # Buildings and roads go to the island they stand on (or within ~65 m of: reclaimed edges, jetties).
    c.execute(f"""
      CREATE TEMP TABLE b AS
        SELECT z.id AS island, ST_AsGeoJSON(x.geometry) AS gj, x.height AS h, x.num_floors AS f, x.sources[1].dataset AS s
        FROM {bld} x JOIN zones z ON ST_Intersects(z.z, ST_Centroid(x.geometry));
      CREATE TEMP TABLE r AS
        SELECT z.id AS island, ST_AsGeoJSON(x.geometry) AS gj, x.class AS k,
               coalesce(x.names.common['en'], x.names.primary) AS n
        FROM {seg} x JOIN zones z ON ST_Intersects(z.z, x.geometry)
        WHERE x.subtype = 'road' AND x.class NOT IN ('footway', 'path', 'steps', 'cycleway', 'bridleway', 'pedestrian') ;
    """)
    log('  buildings:', c.execute('SELECT count(*) FROM b').fetchall()[0][0], ' roads:', c.execute('SELECT count(*) FROM r').fetchall()[0][0])
    src = {'OpenStreetMap': 'osm', 'Google Open Buildings': 'google', 'Microsoft ML Buildings': 'microsoft'}
    packs: dict[int, dict] = {}
    for iid, name, gj, x0, y0, x1, y1 in c.execute(
        'SELECT id, name, ST_AsGeoJSON(g), ST_XMin(g), ST_YMin(g), ST_XMax(g), ST_YMax(g) FROM islands'
    ).fetchall():
        geom = json.loads(gj)
        rings = [p[0] for p in geom['coordinates']] if geom['type'] == 'MultiPolygon' else [geom['coordinates'][0]]
        packs[iid] = {'name': name, 'b': [round(x0, 6), round(y0, 6), round(x1, 6), round(y1, 6)], 'coast': [rnd(r) for r in rings], 'roads': [], 'buildings': []}
    for iid, gj, h, f, s in c.execute('SELECT island, gj, h, f, s FROM b').fetchall():
        geom = json.loads(gj)
        ring = geom['coordinates'][0] if geom['type'] == 'Polygon' else geom['coordinates'][0][0]
        e = {'c': rnd(ring), 's': src.get(s, 'other')}
        if h:
            e['h'] = round(h, 1)
        if f:
            e['f'] = int(f)
        packs[iid]['buildings'].append(e)
    for iid, gj, k, n in c.execute('SELECT island, gj, k, n FROM r').fetchall():
        geom = json.loads(gj)
        if geom['type'] != 'LineString':
            continue
        e = {'c': rnd(geom['coordinates']), 'k': k}
        if n and LATIN.search(n):
            e['n'] = n
        packs[iid]['roads'].append(e)
    # Islands with nothing on them still give the shoreline for the key plan; tiny rocks do not.
    return [p for p in packs.values() if p['roads'] or p['buildings'] or (p['b'][2] - p['b'][0]) * (p['b'][3] - p['b'][1]) > 2e-6]


def write(packs: list[dict], out: Path, release: str) -> tuple[Path, Path]:
    blob = bytearray()
    islands = []
    for p in packs:
        data = json.dumps({k: v for k, v in p.items() if k != 'b'} | {'release': release}, separators=(',', ':')).encode()
        islands.append({'name': p['name'], 'b': p['b'], 'o': len(blob), 'n': len(data)})
        blob += data
    name = f'packs-{release}.bin'
    (out / name).write_bytes(blob)
    (out / 'index.json').write_text(json.dumps({'release': release, 'packs': f'islands/{name}', 'islands': islands}, separators=(',', ':')))
    log(f'  {len(islands)} islands, {len(blob) / 1e6:.1f} MB')
    return out / name, out / 'index.json'


def upload(path: Path, key: str) -> None:
    subprocess.run(['npx', 'wrangler', 'r2', 'object', 'put', f'archstudio-files/{key}', '--file', str(path), '--remote', '--content-type', 'application/json'], check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--release', default=RELEASE)
    ap.add_argument('--work', default='.cache/overture')
    ap.add_argument('--no-upload', action='store_true')
    a = ap.parse_args()
    work = Path(a.work) / a.release
    work.mkdir(parents=True, exist_ok=True)
    c = duckdb.connect()
    c.execute('INSTALL spatial; LOAD spatial;')
    log('Reading Overture', a.release)
    extract(c, work, a.release)
    log('Building packs')
    packs = build(c, work)
    bin_path, index_path = write(packs, work, a.release)
    if a.no_upload:
        log('Not uploaded:', bin_path, index_path)
        return
    log('Uploading to R2')
    upload(bin_path, f'islands/{bin_path.name}')
    upload(index_path, 'islands/index.json')  # last, so the index never points at a missing file
    log('Done')


if __name__ == '__main__':
    main()
