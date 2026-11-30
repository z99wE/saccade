// COG (Cloud-Optimized GeoTIFF) window reader — pure JS, HTTP range requests.
// Downloads only the tiles covering the requested window (~2-4MB for a
// 1024x1024 crop of a Sentinel-2 band), never the whole ~200MB scene.
// Supports: classic TIFF, little/big-endian, deflate, predictor 2, tiled.
// Node 18+ / any fetch with range support.

import zlib from 'node:zlib';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function makeReader(buf) {
  const le = buf.readUInt16LE(0) === 0x4949;
  return {
    u16: (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o)),
    u32: (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o)),
    le,
  };
}

function parseIFD(head) {
  const r = makeReader(head);
  if (r.u16(2) !== 42) throw new Error('not a classic TIFF');
  const ifd = r.u32(4);
  const n = r.u16(ifd);
  const tags = new Map();
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const tag = r.u16(e);
    const type = r.u16(e + 2);
    const count = r.u32(e + 4);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    const valOff = size <= 4 ? e + 8 : r.u32(e + 8);
    tags.set(tag, { type, count, valOff, inline: size <= 4 });
  }
  return { r, tags, ifd, entriesEnd: ifd + 2 + n * 12 };
}

// read N uint32 values starting at an offset (may need bytes beyond `head`)
async function readU32s(head, off, count, href, fetchRange) {
  const need = off + count * 4;
  let buf = head;
  if (buf.length < need) buf = await fetchRange(href, 0, Math.min(need + 1024, 2_000_000));
  const r = makeReader(buf);
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = r.u32(off + i * 4);
  return out;
}

async function readU16s(head, off, count, href, fetchRange) {
  const need = off + count * 2;
  let buf = head;
  if (buf.length < need) buf = await fetchRange(href, 0, Math.min(need + 1024, 2_000_000));
  const r = makeReader(buf);
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = r.u16(off + i * 2);
  return out;
}

export function makeRangeFetcher(href) {
  return async (start, end) => {
    const res = await fetch(href, { headers: { range: `bytes=${start}-${end}` } });
    if (!res.ok && res.status !== 206) throw new Error(`range ${start}-${end} -> HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
}

// read a window (wx, wy, ww, wh in pixels) from a tiled GeoTIFF at href
export async function readCogWindow(href, wx, wy, ww, wh) {
  const fetchRange = makeRangeFetcher(href);
  const head = await fetchRange(0, 16383);
  const { r, tags } = parseIFD(head);

  const val = (t) => (tags.get(t).inline ? r.u16(tags.get(t).valOff) : r.u32(tags.get(t).valOff));
  const width = val(256), height = val(257), bits = val(258), compression = val(259);
  const samples = val(277), predictor = tags.get(317) ? val(317) : 1;
  const tileW = val(322), tileH = val(323);

  if (compression !== 8) throw new Error(`unsupported compression ${compression} (want deflate)`);
  if (bits !== 8 && bits !== 16) throw new Error(`unsupported bits ${bits}`);
  if (samples !== 1) throw new Error(`unsupported samples ${samples}`);

  const bytesPerSample = bits / 8;
  // clip the window to the image — overhanging windows would index past the
  // tile grid and S3 would silently return the whole file for a bad range
  ww = Math.min(ww, width - wx);
  wh = Math.min(wh, height - wy);
  if (ww <= 0 || wh <= 0) throw new Error(`window outside image (x=${wx} y=${wy} ${ww}x${wh})`);
  const tx0 = Math.floor(wx / tileW), tx1 = Math.floor((wx + ww - 1) / tileW);
  const ty0 = Math.floor(wy / tileH), ty1 = Math.floor((wy + wh - 1) / tileH);
  const ntx = Math.ceil(width / tileW);

  // TileOffsets (324) is LONG; TileByteCounts (325) may be SHORT or LONG —
  // honour the declared tag type or the counts read as garbage.
  const offTag = tags.get(324), cntTag = tags.get(325);
  const tileOffsets = offTag.type === 3
    ? await readU16s(head, offTag.valOff, offTag.count, href, fetchRange)
    : await readU32s(head, offTag.valOff, offTag.count, href, fetchRange);
  const tileCounts = cntTag.type === 3
    ? await readU16s(head, cntTag.valOff, cntTag.count, href, fetchRange)
    : await readU32s(head, cntTag.valOff, cntTag.count, href, fetchRange);

  const out = new Uint16Array(ww * wh);
  const bps = bytesPerSample;

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const idx = ty * ntx + tx;
      const off = tileOffsets[idx];
      const cnt = tileCounts[idx];
      const raw = await fetchRange(off, off + cnt - 1);
      const tile = zlib.inflateSync(raw); // TIFF deflate = zlib stream
      // actual tile size (edge tiles are partial)
      const tw = Math.min(tileW, width - tx * tileW);
      const th = Math.min(tileH, height - ty * tileH);
      // undo predictor 2 (horizontal differencing), per row
      if (predictor === 2) {
        for (let y = 0; y < th; y++) {
          let prev = 0;
          const rowOff = y * tw * bps;
          if (bps === 2) {
            for (let x = 0; x < tw; x++) {
              let v = tile[rowOff + x * 2] | (tile[rowOff + x * 2 + 1] << 8);
              v = (v + prev) & 0xffff;
              prev = v;
              tile[rowOff + x * 2] = v & 0xff;
              tile[rowOff + x * 2 + 1] = v >> 8;
            }
          } else {
            for (let x = 0; x < tw; x++) {
              prev = (tile[rowOff + x] + prev) & 0xff;
              tile[rowOff + x] = prev;
            }
          }
        }
      }
      // blit tile -> window
      for (let y = 0; y < th; y++) {
        const gy = ty * tileH + y - wy;
        if (gy < 0 || gy >= wh) continue;
        for (let x = 0; x < tw; x++) {
          const gx = tx * tileW + x - wx;
          if (gx < 0 || gx >= ww) continue;
          const to = tile[y * tw * bps + x * bps];
          let v;
          if (bps === 2) v = to | (tile[y * tw * bps + x * bps + 1] << 8);
          else v = to;
          out[gy * ww + gx] = v;
        }
      }
    }
  }
  return { data: out, width: ww, height: wh, full_width: width, full_height: height };
}
