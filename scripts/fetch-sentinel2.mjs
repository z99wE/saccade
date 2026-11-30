// Real-data tasks from OPEN satellite data — no account, no key, no cost.
//
// Source: Sentinel-2 L2A on AWS Open Data (Element 84 Earth Search STAC +
// public `sentinel-cogs` bucket). We read only the tiles we need via HTTP
// range requests (~2-4MB per band crop, not the 200MB scene).
//
// Ground truth, independent of any model:
//   Reference mask = ESA's own scene classification (SCL band, water = class 6)
//   — an independently produced ML product, not derived from the pixels we ship.
//   Quality gate   = MNDWI = (Green - SWIR) / (Green + SWIR) > 0.15 vs the same
//   SCL water. Turbid delta water defeats NDWI (NIR rises with sediment); SWIR
//   stays dark for any water. Two different water definitions never agree
//   exactly at 20m (boundary mixed pixels), so the gate is IoU >= 0.45 and the
//   achieved IoU is recorded per task.
// Same "answer by construction / independent re-derivation" discipline as the
// synthetic set — except now the pixels are real Earth.
//
// Usage: node scripts/fetch-sentinel2.mjs   (then this appends to tasks.json)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCogWindow } from './lib/cog.mjs';
import { encodePNG } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TASKS_JSON = join(ROOT, 'public', 'tasks.json');
const TASKS_DIR = join(ROOT, 'public', 'tasks');
const SIZE = 512; // task image size (downscaled 2x from the 1024 crop)

const BBOX = [88.6, 22.3, 89.4, 22.8]; // Ganges delta, Bangladesh/India border
const WINDOW_FROM = '2023-11-01T00:00:00Z';
const WINDOW_TO = '2024-03-01T00:00:00Z';
const MAX_CLOUD = 10;

// ---------- STAC search (Earth Search v1, keyless) ----------
async function stacSearch() {
  const res = await fetch('https://earth-search.aws.element84.com/v1/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      collections: ['sentinel-2-l2a'],
      bbox: BBOX,
      datetime: `${WINDOW_FROM}/${WINDOW_TO}`,
      query: { 'eo:cloud_cover': { lt: MAX_CLOUD } },
      limit: 20,
    }),
  });
  const j = await res.json();
  return (j.features ?? [])
    .map((f) => ({
      id: f.id,
      datetime: f.properties.datetime,
      cloud: f.properties['eo:cloud_cover'],
      assets: {
        b02: f.assets.blue.href, b03: f.assets.green.href,
        b04: f.assets.red.href, b11: f.assets.swir16.href, scl: f.assets.scl.href,
      },
    }))
    .sort((a, b) => a.datetime.localeCompare(b.datetime));
}

// ---------- SCL: full tile at 20m (5490x5490), 6x6 tiles ----------
const SCL_DIM = 5490, SCL_TILE = 1024;
async function readSclFull(href) {
  // cache the slow full read (144 tile fetches) per scene in /tmp
  const cache = `/tmp/scl-${href.split('/').slice(-2, -1)[0]}.bin`;
  if (existsSync(cache)) return new Uint8Array(readFileSync(cache));
  const scl = new Uint8Array(SCL_DIM * SCL_DIM);
  const nT = Math.ceil(SCL_DIM / SCL_TILE);
  for (let ty = 0; ty < nT; ty++) {
    for (let tx = 0; tx < nT; tx++) {
      const w = await readCogWindow(href, tx * SCL_TILE, ty * SCL_TILE, SCL_TILE, SCL_TILE);
      for (let y = 0; y < SCL_TILE; y++) {
        const gy = ty * SCL_TILE + y;
        if (gy >= SCL_DIM) break;
        for (let x = 0; x < SCL_TILE; x++) {
          const gx = tx * SCL_TILE + x;
          if (gx >= SCL_DIM) break;
          scl[gy * SCL_DIM + gx] = w.data[y * SCL_TILE + x];
        }
      }
    }
  }
  writeFileSync(cache, scl);
  return scl;
}

// find 512x512 SCL blocks (=1024x1024 @10m) with usable water/cloud stats
function findBlocks(scl) {
  const CLOUD = new Set([0, 1, 3, 8, 9, 10]); // nodata, saturated, shadow, clouds, cirrus
  const blocks = [];
  for (let by = 0; by < 10; by++) {
    for (let bx = 0; bx < 10; bx++) {
      let water = 0, cloud = 0, n = 0;
      for (let y = by * 512; y < (by + 1) * 512; y++) {
        for (let x = bx * 512; x < (bx + 1) * 512; x++) {
          const c = scl[y * SCL_DIM + x];
          if (c === 6) water++;
          if (CLOUD.has(c)) cloud++;
          n++;
        }
      }
      blocks.push({ bx, by, water: water / n, cloud: cloud / n });
    }
  }
  return blocks;
}

// ---------- masks ----------
// ---------- rendering ----------
function downscale2(band, w) { // 1024 -> 512, 2x2 mean
  const out = new Uint16Array((w / 2) * (w / 2));
  for (let y = 0; y < w / 2; y++)
    for (let x = 0; x < w / 2; x++) {
      const i = (2 * y) * w + 2 * x;
      out[y * (w / 2) + x] = (band[i] + band[i + 1] + band[i + w] + band[i + w + 1]) >> 2;
    }
  return out;
}

function maskDownscale2(mask, w) { // majority
  const out = new Uint8Array((w / 2) * (w / 2));
  for (let y = 0; y < w / 2; y++)
    for (let x = 0; x < w / 2; x++) {
      const i = (2 * y) * w + 2 * x;
      const s = mask[i] + mask[i + 1] + mask[i + w] + mask[i + w + 1];
      out[y * (w / 2) + x] = s >= 2 ? 1 : 0;
    }
  return out;
}

function renderTrueColor(b02, b03, b04, size) {
  const rgb = new Uint8Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    // reflectance DN/10000; gain + gamma for display
    const scale = (v) => Math.max(0, Math.min(255, Math.round(255 * Math.pow(Math.min(1, v / 2700), 0.8))));
    rgb[i * 3] = scale(b04[i]);
    rgb[i * 3 + 1] = scale(b03[i]);
    rgb[i * 3 + 2] = scale(b02[i]);
  }
  return rgb;
}

function overlay(rgb, mask, size) {
  const out = new Uint8Array(rgb);
  for (let i = 0; i < size * size; i++) {
    if (mask[i]) {
      out[i * 3] = Math.round(out[i * 3] * 0.3 + 255 * 0.7);
      out[i * 3 + 1] = Math.round(out[i * 3 + 1] * 0.3);
      out[i * 3 + 2] = Math.round(out[i * 3 + 2] * 0.3);
    }
  }
  return out;
}

function nextTaskId(tasks) {
  let max = tasks.reduce((m, t) => Math.max(m, parseInt(t.id.slice(1), 10) || 0), 0);
  return () => `t${String(++max).padStart(3, '0')}`;
}

// ---------- process one scene: SCL -> pick block -> bands -> masks -> task ----------
async function processScene(scene) {
  const scl = await readSclFull(scene.assets.scl);
  const blocks = findBlocks(scl)
    .filter((b) => b.cloud < 0.15 && b.water > 0.08 && b.water < 0.55)
    .sort((a, b) => Math.abs(a.water - 0.25) - Math.abs(b.water - 0.25));
  if (!blocks.length) return null;
  const block = blocks[0];

  const wx = block.bx * 1024, wy = block.by * 1024; // 10m grid coords
  const W = 1024;
  const [b02, b03, b04, b11] = await Promise.all([
    readCogWindow(scene.assets.b02, wx, wy, W, W),
    readCogWindow(scene.assets.b03, wx, wy, W, W),
    readCogWindow(scene.assets.b04, wx, wy, W, W),
    readCogWindow(scene.assets.b11, wx >> 1, wy >> 1, W >> 1, W >> 1), // SWIR at 20m
  ]);

  // Reference ground truth: ESA SCL water (class 6), upsampled to the 10m grid.
  const sclWater = new Uint8Array(W * W);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++)
      sclWater[y * W + x] = scl[(block.by * 512 + (y >> 1)) * SCL_DIM + (block.bx * 512 + (x >> 1))] === 6 ? 1 : 0;

  // Quality gate: MNDWI at 20m (green averaged 2x2) vs the same SCL water.
  let inter = 0, uni = 0, mndwiCount = 0;
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const g4 = y * 2 * W + x * 2;
      const g = (b03.data[g4] + b03.data[g4 + 1] + b03.data[g4 + W] + b03.data[g4 + W + 1]) / 4;
      const m = (g - b11.data[y * 512 + x]) / (g + b11.data[y * 512 + x]) > 0.15 ? 1 : 0;
      if (m) mndwiCount++;
      const r = sclWater[y * 2 * W + x * 2];
      if (m && r) inter++;
      if (m || r) uni++;
    }
  }
  const agreement = uni === 0 ? 1 : inter / uni;
  if (agreement < 0.45 || mndwiCount === 0) {
    console.log(`  ${scene.id} block ${block.bx},${block.by}: MNDWI x SCL IoU ${agreement.toFixed(3)} < 0.45 — rejected`);
    return { rejected: true, agreement };
  }

  // downscale to task size; the reference mask and fraction come from SCL
  const rgb = renderTrueColor(downscale2(b02.data, W), downscale2(b03.data, W), downscale2(b04.data, W), SIZE);
  const mask512 = maskDownscale2(sclWater, W);
  let fracCount = 0;
  for (let i = 0; i < mask512.length; i++) fracCount += mask512[i];
  const fraction = fracCount / mask512.length;

  return { scene, block, agreement, rgb, mask512, fraction, sclWater512: maskDownscale2(sclWater, W) };
}

function writeTaskImage(rgba, name) {
  writeFileSync(join(TASKS_DIR, name), encodePNG(SIZE, SIZE, rgba));
}

// ---------- main ----------
mkdirSync(TASKS_DIR, { recursive: true });
console.log('searching Earth Search STAC (keyless)...');
const scenes = await stacSearch();
console.log(`found ${scenes.length} low-cloud scenes between ${WINDOW_FROM.slice(0, 10)} and ${WINDOW_TO.slice(0, 10)}`);
if (scenes.length < 2) {
  console.error('need at least 2 usable scenes');
  process.exit(1);
}

// existing tasks.json: keep synthetic, replace previous real tasks
const existing = JSON.parse(readFileSync(TASKS_JSON, 'utf8'));
const synthetic = existing.tasks.filter((t) => t.meta?.source !== 'sentinel-2');
const idGen = nextTaskId(synthetic);
const real = [];

// process up to 4 scenes (SCL full read is the slow part)
const processed = [];
for (const scene of scenes.slice(0, 4)) {
  console.log(`processing ${scene.id} (cloud ${scene.cloud.toFixed(1)}%)...`);
  try {
    const r = await processScene(scene);
    if (r && !r.rejected) processed.push(r);
  } catch (e) {
    console.log(`  ${scene.id}: ${e.message}`);
  }
}
console.log(`${processed.length}/${Math.min(4, scenes.length)} scenes passed the MNDWI x SCL gate`);
if (processed.length < 2) {
  console.error('fewer than 2 scenes passed cross-check; no real tasks emitted');
  process.exit(1);
}

// extent + detection-yes tasks from processed scenes
for (const p of processed.slice(0, 2)) {
  const tid = idGen();
  const name = `${tid}.png`;
  writeTaskImage(p.rgb, name);
  writeTaskImage(overlay(p.rgb, p.mask512, SIZE), `${tid}.mask.png`);
  real.push({
    id: tid,
    type: 'extent',
    images: [`/tasks/${name}`],
    question:
      'This is a real Sentinel-2 satellite image of the Ganges delta. Approximately what percentage of the image area is covered by water? Answer with a single number only (0-100), no other text.',
    answer: +(p.fraction * 100).toFixed(1),
    tolerance: 8,
    meta: {
      source: 'sentinel-2',
      tile: p.scene.id,
      date: p.scene.datetime.slice(0, 10),
      cloud_pct: +p.scene.cloud.toFixed(2),
      mask_iou: +p.agreement.toFixed(3),
      method: 'ref = ESA SCL water class (cross-checked vs MNDWI Green-SWIR)',
    },
  });
  const detectionId = idGen();
  real.push({
    id: detectionId,
    type: 'detection',
    images: [`/tasks/${name}`],
    question:
      'This is a satellite image of a region. Does it contain any standing water (a river, lake, or flooded area)? Answer with exactly one word: yes or no.',
    answer: 'yes',
    meta: {
      source: 'sentinel-2',
      tile: p.scene.id,
      date: p.scene.datetime.slice(0, 10),
      mask_iou: +p.agreement.toFixed(3),
      method: 'ref = ESA SCL water class (cross-checked vs MNDWI Green-SWIR)',
    },
  });
}

// detection-no task: a dry block from a processed scene
{
  const p = processed[0];
  const scl = await readSclFull(p.scene.assets.scl);
  const dry = findBlocks(scl).filter((b) => b.cloud < 0.1 && b.water < 0.005);
  if (dry.length) {
    const block = dry[Math.floor(dry.length / 2)];
    const W = 1024;
    const [b02, b03, b04] = await Promise.all([
      readCogWindow(p.scene.assets.b02, block.bx * 1024, block.by * 1024, W, W),
      readCogWindow(p.scene.assets.b03, block.bx * 1024, block.by * 1024, W, W),
      readCogWindow(p.scene.assets.b04, block.bx * 1024, block.by * 1024, W, W),
    ]);
    const rgb = renderTrueColor(downscale2(b02.data, W), downscale2(b03.data, W), downscale2(b04.data, W), SIZE);
    const tid = idGen();
    writeTaskImage(rgb, `${tid}.png`);
    real.push({
      id: tid,
      type: 'detection',
      images: [`/tasks/${tid}.png`],
      question:
        'This is a satellite image of a region. Does it contain any standing water (a river, lake, or flooded area)? Answer with exactly one word: yes or no.',
      answer: 'no',
      meta: {
        source: 'sentinel-2',
        tile: p.scene.id,
        date: p.scene.datetime.slice(0, 10),
        method: 'ESA SCL block with water fraction < 0.5%',
      },
    });
  }
}

// change task: same tile, two dates, delta >= 3 points
for (let i = 0; i < processed.length; i++) {
  for (let j = processed.length - 1; j > i; j--) {
    if (processed[i].scene.id.slice(0, 8) !== processed[j].scene.id.slice(0, 8)) continue; // same MGRS tile
    if (processed[i].block.bx !== processed[j].block.bx || processed[i].block.by !== processed[j].block.by) continue;
    const delta = (processed[j].fraction - processed[i].fraction) * 100;
    const answer = delta > 3 ? 'increase' : delta < -3 ? 'decrease' : null;
    if (!answer) continue;
    const a = processed[i], b = processed[j];
    const idA = idGen(), idB = idGen();
    writeTaskImage(a.rgb, `${idA}.png`);
    writeTaskImage(b.rgb, `${idB}.png`);
    writeTaskImage(overlay(a.rgb, a.mask512, SIZE), `${idA}.mask.png`);
    writeTaskImage(overlay(b.rgb, b.mask512, SIZE), `${idB}.mask.png`);
    real.push({
      id: idA,
      type: 'change',
      images: [`/tasks/${idA}.png`, `/tasks/${idB}.png`],
      question:
        'Image 1 and Image 2 show the same area on two dates. Did the water extent INCREASE, DECREASE, or stay roughly the SAME? Answer with exactly one word: increase, decrease, or same.',
      answer,
      meta: {
        source: 'sentinel-2',
        tile: a.scene.id,
        dates: [a.scene.datetime.slice(0, 10), b.scene.datetime.slice(0, 10)],
        fraction_a: +a.fraction.toFixed(4),
        fraction_b: +b.fraction.toFixed(4),
        delta_pts: +delta.toFixed(2),
        mask_iou: +Math.min(a.agreement, b.agreement).toFixed(3),
        method: 'ref = ESA SCL water class (cross-checked vs MNDWI Green-SWIR)',
      },
    });
    i = processed.length; // exit outer loop after first change task
    break;
  }
}

// write merged tasks.json
const tasks = [...synthetic, ...real];
writeFileSync(
  TASKS_JSON,
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      seed: existing.seed,
      synthetic_count: synthetic.length,
      real_count: real.length,
      count: tasks.length,
      tasks,
    },
    null,
    2
  )
);
console.log(`tasks.json: ${synthetic.length} synthetic + ${real.length} real (Sentinel-2, cross-checked) = ${tasks.length} total`);
