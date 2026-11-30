// Real-data ingestion, tier 1: NASA GIBS (Global Imagery Browse Services).
// NO API KEY, NO REGISTRATION — free WMTS tiles, works today.
//
// Fetches true-color tiles for a bbox + date (default: Bangladesh monsoon
// floods, July 2024 — a well-documented event) and writes them to
// public/real/ with a manifest. These tiles are the *scene* source for
// manual/crowd QC tasks; deterministic water masks for real scenes come
// from the SAR adapter (tier 2, scripts/fetch-sar-flood.mjs).
//
// Usage: node scripts/fetch-real-data.mjs [zoom] [date]
//   e.g. node scripts/fetch-real-data.mjs 7 2024-07-08

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'real');

// bbox: [lonMin, latMin, lonMax, latMax] — Bangladesh + NE India, July 2024 floods
const BBOX = [86.0, 20.5, 94.0, 27.0];
const LAYER = 'MODIS_Terra_CorrectedReflectance_TrueColor';
const ZOOM = parseInt(process.argv[2] ?? '7', 10);
const DATE = process.argv[3] ?? '2024-07-08';

// slippy-map tile math
const lon2tile = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2tile = (lat, z) =>
  Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

const x0 = lon2tile(BBOX[0], ZOOM), x1 = lon2tile(BBOX[2], ZOOM);
const y0 = lat2tile(BBOX[3], ZOOM), y1 = lat2tile(BBOX[1], ZOOM);
mkdirSync(OUT, { recursive: true });

// GIBS returns 200 OK with a black placeholder tile for swath gaps / monsoon
// overcast, so we scan a window of dates and keep the day with the most real
// content (heuristic: JPEG tile bytes).
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function fetchDay(date) {
  const tiles = [];
  let empty = 0;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${LAYER}/default/${date}/GoogleMapsCompatible_Level9/${ZOOM}/${x}/${y}.jpg`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 3000) { empty++; continue; } // black/off-swath placeholder
      tiles.push({ tile: [ZOOM, x, y], bytes: buf.length, buf });
    }
  }
  return { date, tiles, empty };
}

let best = null;
for (let i = 0; i < 14; i++) {
  const d = addDays(DATE, i);
  const day = await fetchDay(d);
  const score = day.tiles.reduce((a, t) => a + t.bytes, 0);
  console.log(`${d}: ${day.tiles.length} content tiles (${(score / 1024).toFixed(0)} KB), ${day.empty} empty`);
  if (day.tiles.length >= 4 && (!best || score > best.score)) best = { ...day, score };
  if (best && best.tiles.length >= (x1 - x0 + 1) * (y1 - y0 + 1)) break; // full coverage
  if (i === 13 && !best) { console.error('no covered day found in 14-day window'); process.exit(1); }
}

const tiles = [];
for (const t of best.tiles) {
  const name = `${LAYER}_${best.date}_${ZOOM}_${t.tile[1]}_${t.tile[2]}.jpg`;
  writeFileSync(join(OUT, name), t.buf);
  tiles.push({ tile: t.tile, name, bytes: t.bytes });
}

const manifest = {
  source: 'NASA GIBS WMTS (no key, free)',
  layer: LAYER,
  requested_date: DATE,
  selected_date: best.date,
  zoom: ZOOM,
  bbox: BBOX,
  tiles,
  note: 'True-color scene tiles. For verifiable tasks, pair with SAR water masks (tier 2).',
};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`selected ${best.date}: wrote ${tiles.length} real tiles -> public/real/`);
