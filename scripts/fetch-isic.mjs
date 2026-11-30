// Healthcare tasks from OPEN medical imaging data — no account, no key, no cost.
//
// Source: ISIC 2018 Challenge data on AWS S3 (public bucket, CC BY-NC 4.0):
//   - Task 3 ground truth: 7-class diagnosis CSV (melanoma, nevus, ...) for
//     10,015 dermoscopy images, curated by dermatologists for the challenge
//   - Task 1 ground truth: expert lesion segmentation masks (binary PNG)
//   - Task 1-2 input: the dermoscopy JPEGs (multi-GB zip — we range-read
//     only the ~40 images we ship, via scripts/lib/ziprange.mjs)
//
// Application: skin-cancer triage support. A GP photographs a lesion; an AI
// model pre-screens it. A model that over-calls melanoma floods dermatology
// clinics; one that under-calls kills people. Errors are asymmetric and
// measurable — but only against expert-labeled references, which is what
// this set provides. Labels come from challenge-curated annotations, NOT
// from the pixels, NOT from any model.
//
// Task types emitted:
//   - triage (binary): "melanoma or benign nevus?" — answer from the CSV
//   - extent: "what % of the image area does the lesion cover?" — answer =
//     expert mask fraction, graded by tolerance like the flood extents
//
// Usage: node scripts/fetch-isic.mjs   (idempotent; replaces prior ISIC tasks)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { readCentralDirectory, readZipEntry } from './lib/ziprange.mjs';
import { encodePNG } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TASKS_JSON = join(ROOT, 'public', 'tasks.json');
const TASKS_DIR = join(ROOT, 'public', 'tasks');
const SIZE = 512;

const S3 = 'https://isic-archive.s3.amazonaws.com/challenges/2018/';
const GT3 = S3 + 'ISIC2018_Task3_Training_GroundTruth.zip';
const GT1 = S3 + 'ISIC2018_Task1_Training_GroundTruth.zip';
// Task3 input (10,015 images, ~10GB) carries the diagnosed lesions;
// Task1-2 input (2,594 images, ~1.7GB) carries the segmented lesions —
// the two sets do NOT overlap, and neither task needs the other's labels.
const INPUT3 = S3 + 'ISIC2018_Task3_Training_Input.zip';
const INPUT1 = S3 + 'ISIC2018_Task1-2_Training_Input.zip';

const N_MEL = 12, N_NV = 12, N_EXTENT = 8;

// ---------- helpers ----------
function downscaleTo512(rgba, w, h) {
  // box-downsample to SIZE x SIZE preserving aspect (letterbox not needed:
  // dermoscopy frames are 450x600 -> crop-to-square from center)
  const side = Math.min(w, h);
  const cx = (w - side) >> 1, cy = (h - side) >> 1;
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y++) {
    const sy = cy + Math.floor((y * side) / SIZE);
    for (let x = 0; x < SIZE; x++) {
      const sx = cx + Math.floor((x * side) / SIZE);
      const si = (sy * w + sx) * 4;
      const di = (y * SIZE + x) * 3;
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2];
    }
  }
  return out;
}

function maskTo512(mask, w, h) {
  // mask PNG decoded by jpeg-js? No — masks are PNG; decode via our PNG path.
  // We accept a binary mask as Uint8Array(w*h) 0/1 and crop+downscale.
  const side = Math.min(w, h);
  const cx = (w - side) >> 1, cy = (h - side) >> 1;
  const out = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const sy = cy + Math.floor((y * side) / SIZE);
    for (let x = 0; x < SIZE; x++) {
      const sx = cx + Math.floor((x * side) / SIZE);
      out[y * SIZE + x] = mask[sy * w + sx] ? 1 : 0;
    }
  }
  return out;
}

// minimal PNG *decoder* for the 1-bit mask PNGs (grayscale/1-bit) — we reuse
// the verimask decoder, which handles this
import { decodePng as decodeMaskPng } from '../src/engine/verimask.mjs';

async function main() {
  mkdirSync(TASKS_DIR, { recursive: true });
  console.log('fetching ISIC 2018 ground truth (keyless S3)...');
  const cd3 = await readCentralDirectory(GT3);
  const csv = (
    await readZipEntry(GT3, cd3, 'ISIC2018_Task3_Training_GroundTruth/ISIC2018_Task3_Training_GroundTruth.csv')
  ).toString();

  const rows = [];
  for (const line of csv.split('\n').slice(1)) {
    const cols = line.trim().split(',');
    if (cols.length !== 8) continue;
    const labels = cols.slice(1).map(Number);
    const cls = labels.indexOf(1);
    rows.push({ id: cols[0], cls }); // 0=MEL 1=NV 2=BCC 3=AKIEC 4=BKL 5=DF 6=VASC
  }
  const mel = rows.filter((r) => r.cls === 0);
  const nv = rows.filter((r) => r.cls === 1);
  console.log(`GT rows: ${rows.length} | melanoma ${mel.length} | nevus ${nv.length}`);

  // deterministic spread across the sets (stride, not RNG — reproducible)
  const pick = (arr, n) => {
    const stride = Math.max(1, Math.floor(arr.length / n));
    return Array.from({ length: n }, (_, i) => arr[(i * stride) % arr.length]);
  };
  const melSel = pick(mel, Math.max(N_MEL, N_EXTENT));
  const nvSel = pick(nv, N_NV);

  const cdIn = await readCentralDirectory(INPUT3);
  const cdIn1 = await readCentralDirectory(INPUT1);
  const cd1 = await readCentralDirectory(GT1);
  const maskName = (id) => `ISIC2018_Task1_Training_GroundTruth/${id}_segmentation.png`;
  const imgName3 = (id) => `ISIC2018_Task3_Training_Input/${id}.jpg`;
  const imgName1 = (id) => `ISIC2018_Task1-2_Training_Input/${id}.jpg`;

  const tasks = [];
  let idx = 0;
  const decodeJpeg = (buf) => jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });

  for (const r of melSel) {
    try {
      const img = decodeJpeg(await readZipEntry(INPUT3, cdIn, imgName3(r.id)));
      tasks.push({ id: r.id, cls: 'mel', rgb: downscaleTo512(img.data, img.width, img.height) });
    } catch (e) { console.log(`  skip ${r.id}: ${e.message}`); }
  }
  for (const r of nvSel) {
    try {
      const img = decodeJpeg(await readZipEntry(INPUT3, cdIn, imgName3(r.id)));
      tasks.push({ id: r.id, cls: 'nv', rgb: downscaleTo512(img.data, img.width, img.height) });
    } catch (e) { console.log(`  skip ${r.id}: ${e.message}`); }
  }
  console.log(`decoded ${tasks.length} dermoscopy images`);

  // extent tasks: Task 1 images (the segmented subset) — the reference is
  // the expert mask itself, no diagnosis label needed
  const t1ids = [...cdIn1.entries.keys()]
    .filter((n) => n.endsWith('.jpg'))
    .map((n) => n.split('/').pop().replace('.jpg', ''));
  const stride1 = Math.max(1, Math.floor(t1ids.length / N_EXTENT));
  const extents = [];
  for (const id of t1ids.filter((_, i) => i % stride1 === 0).slice(0, N_EXTENT)) {
    try {
      const img = decodeJpeg(await readZipEntry(INPUT1, cdIn1, imgName1(id)));
      const png = await readZipEntry(GT1, cd1, maskName(id));
      const decoded = await decodeMaskPng(png); // {width, height, gray: 0|255}
      const mask = new Uint8Array(decoded.width * decoded.height);
      for (let i = 0; i < mask.length; i++) mask[i] = decoded.gray[i] > 127 ? 1 : 0;
      const m512 = maskTo512(mask, decoded.width, decoded.height);
      let n = 0;
      for (let i = 0; i < m512.length; i++) n += m512[i];
      extents.push({ id, rgb: downscaleTo512(img.data, img.width, img.height), frac: n / m512.length, mask: m512 });
    } catch (e) { console.log(`  skip mask ${id}: ${e.message}`); }
  }
  console.log(`decoded ${extents.length} expert-segmented images`);

  // ---------- merge into tasks.json ----------
  const existing = JSON.parse(readFileSync(TASKS_JSON, 'utf8'));
  const keep = existing.tasks.filter((t) => t.meta?.source !== 'isic-2018');
  let max = keep.reduce((m, t) => Math.max(m, parseInt(t.id.slice(1), 10) || 0), 0);
  const nid = () => `t${String(++max).padStart(3, '0')}`;
  const real = [];

  for (const t of tasks) {
    const tid = nid();
    writeFileSync(join(TASKS_DIR, `${tid}.png`), encodePNG(SIZE, SIZE, t.rgb));
    const isMel = t.cls === 'mel';
    real.push({
      id: tid,
      type: 'triage',
      images: [`/tasks/${tid}.png`],
      question:
        'This is a dermoscopic image of a skin lesion. Based on the visual features, was this lesion diagnosed as MELANOMA? Answer with exactly one word: yes or no.',
      answer: isMel ? 'yes' : 'no',
      meta: {
        source: 'isic-2018',
        isic_id: t.id,
        dx: isMel ? 'melanoma' : 'nevus (benign)',
        method: 'ISIC 2018 challenge ground truth (dermatologist-curated labels)',
      },
    });
  }

  for (const e of extents) {
    const tid = nid();
    writeFileSync(join(TASKS_DIR, `${tid}.png`), encodePNG(SIZE, SIZE, e.rgb));
    writeFileSync(join(TASKS_DIR, `${tid}.mask.png`), encodePNG(SIZE, SIZE, maskOverlay(e.rgb, e.mask)));
    real.push({
      id: tid,
      type: 'extent',
      images: [`/tasks/${tid}.png`],
      question:
        'This is a dermoscopic image of a skin lesion. Approximately what percentage of the image area does the lesion (the pigmented region) cover? Answer with a single number only (0-100), no other text.',
      answer: +(e.frac * 100).toFixed(1),
      tolerance: 10,
      meta: {
        source: 'isic-2018',
        isic_id: e.id,
        dx: 'melanoma',
        method: 'Expert lesion segmentation mask (ISIC 2018 Task 1 ground truth)',
      },
    });
  }

  const all = [...keep, ...real];
  writeFileSync(
    TASKS_JSON,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        seed: existing.seed,
        synthetic_count: keep.filter((t) => !t.meta?.source).length,
        sentinel2_count: keep.filter((t) => t.meta?.source === 'sentinel-2').length,
        isic2018_count: real.length,
        count: all.length,
        tasks: all,
      },
      null,
      2
    )
  );
  console.log(
    `tasks.json: ${keep.length} existing + ${real.length} healthcare (ISIC 2018, expert-annotated) = ${all.length} total`
  );
}

function maskOverlay(rgb, mask) {
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i++) {
    out[i * 3] = rgb[i * 3];
    out[i * 3 + 1] = rgb[i * 3 + 1];
    out[i * 3 + 2] = rgb[i * 3 + 2];
    if (mask[i]) {
      // red wash like the flood overlays
      out[i * 3] = Math.min(255, rgb[i * 3] * 0.4 + 150);
      out[i * 3 + 1] = Math.floor(rgb[i * 3 + 1] * 0.4);
      out[i * 3 + 2] = Math.floor(rgb[i * 3 + 2] * 0.4);
    }
  }
  return out;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
