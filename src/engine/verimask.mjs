// VeriMask — deterministic water-mapping engine.
//
// The deep-tech core of imagInativ: a dependency-free, weight-free classical
// CV pipeline (PNG decode → Otsu global threshold → water fraction) that runs
// on Workers CPU in single-digit milliseconds. No model, no GPU, no network.
// This is the same algorithm family (global thresholding) used operationally
// for SAR water detection — here it serves as an *independent referee*:
// any flood claim from any model can be checked against it, for free.
//
// Runs in: Cloudflare Workers (DecompressionStream), Node 18+ (tests).

// ---------- minimal PNG decoder (8-bit, color type 0 or 2, filters 0-4) ----------
async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new Error('not a PNG');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off + 8 <= u8.length) {
    const len = (u8[off] << 24) | (u8[off + 1] << 16) | (u8[off + 2] << 8) | u8[off + 3];
    const type = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
    const data = u8.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = (data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3];
      height = (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7];
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    }
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
  if (colorType !== 0 && colorType !== 2) throw new Error(`unsupported color type ${colorType}`);
  const channels = colorType === 0 ? 1 : 3;

  const raw = await inflateRaw(concat(idat));
  const stride = width * channels;
  if (raw.length < height * (1 + stride)) throw new Error('truncated PNG data');

  // unfilter (PNG spec filters 0-4)
  const px = new Uint8Array(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const f = raw[y * (1 + stride)];
    const rowIn = y * (1 + stride) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? px[rowOut + x - channels] : 0;
      const up = y > 0 ? px[rowOut - stride + x] : 0;
      const ul = y > 0 && x >= channels ? px[rowOut - stride + x - channels] : 0;
      let v = raw[rowIn + x];
      if (f === 1) v = (v + left) & 0xff;
      else if (f === 2) v = (v + up) & 0xff;
      else if (f === 3) v = (v + ((left + up) >> 1)) & 0xff;
      else if (f === 4) v = (v + paeth(left, up, ul)) & 0xff;
      px[rowOut + x] = v;
    }
  }

  // grayscale extraction
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    gray[i] = colorType === 0 ? px[i] : (px[i * 3] * 2 + px[i * 3 + 1] * 5 + px[i * 3 + 2]) >> 3;
  }
  return { width, height, gray };
}

function concat(chunks) {
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// ---------- Otsu global threshold ----------
export function otsuThreshold(gray) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; best = t; }
  }
  return best;
}

// ---------- water mapping ----------
// Water = darker-than-threshold class (SAR backscatter convention: smooth
// water is dark, textured land is bright). Returns fraction + threshold + a
// pixel mask for spatial checks. A unimodal (single-class) image has no
// separable water/land split; Otsu is undefined there, so the engine reports
// fraction 0 with unimodal:true rather than inventing a threshold.
export function mapWater(gray, width, height) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  let nonzeroBins = 0;
  for (let i = 0; i < 256; i++) if (hist[i] > 0) nonzeroBins++;
  if (nonzeroBins < 2) {
    return { threshold: 0, water_fraction: 0, mask: new Uint8Array(width * height), unimodal: true };
  }
  const threshold = otsuThreshold(gray);
  let water = 0;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] <= threshold) { mask[i] = 1; water++; }
  }
  return {
    threshold,
    water_fraction: +(water / (width * height)).toFixed(4),
    mask,
    unimodal: false,
  };
}

export async function verifyPng(buf) {
  const t0 = Date.now();
  const { width, height, gray } = await decodePng(buf);
  const { threshold, water_fraction, mask, unimodal } = mapWater(gray, width, height);
  return {
    width,
    height,
    threshold,
    water_fraction,
    mask,
    unimodal,
    duration_ms: Date.now() - t0,
  };
}
