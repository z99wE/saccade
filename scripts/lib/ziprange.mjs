// ZIP range-reader — fetch single files out of a huge remote ZIP via HTTP
// range requests, without downloading the archive. Same discipline as
// cog.mjs: parse the central directory (at the END of the file), then fetch
// only the byte ranges of the entries we need. Works on S3 (range requests).
//
// Supports: store (method 0) and deflate (method 8), ZIP64 off for archives
// under 4GB. Used to pull individual dermoscopy JPEGs out of the multi-GB
// ISIC 2018 training archives without downloading them.

const decoder = new TextDecoder();

async function fetchRange(url, start, end) {
  const res = await fetch(url, { headers: { range: `bytes=${start}-${end}` } });
  if (!res.ok && res.status !== 206) throw new Error(`range ${start}-${end} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function u16(buf, o, le = true) { return le ? buf.readUInt16LE(o) : buf.readUInt16BE(o); }
function u32(buf, o, le = true) { return le ? buf.readUInt32LE(o) : buf.readUInt32BE(o); }
function u64(buf, o, le = true) { return le ? buf.readBigUInt64LE(o) : buf.readBigUInt64BE(o); }

// Parse the central directory (ZIP and ZIP64); returns Map<name, {offset, compressedSize, size, method}>
export async function readCentralDirectory(url) {
  const probe = await fetch(url, { method: 'HEAD' });
  const sizeHeader = probe.headers.get('content-range') || probe.headers.get('content-length');
  const total = sizeHeader?.includes('/') ? +sizeHeader.split('/')[1] : +sizeHeader;
  if (!total) throw new Error('cannot determine archive size');

  const tailLen = Math.min(66000, total);
  const tail = await fetchRange(url, total - tailLen, total - 1);
  // find End Of Central Directory signature 0x06054b50 scanning backwards
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('EOCD not found');
  let nEntries = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);

  // ZIP64: 32-bit fields saturate at 0xFFFFFFFF; the real values live in the
  // ZIP64 EOCD record, found via its locator (20 bytes right before the EOCD)
  if (eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) {
    const z64eocdOff = Number(u64(tail, eocd - 20 + 8));
    const z64 = await fetchRange(url, z64eocdOff, z64eocdOff + 55);
    if (u32(z64, 0) === 0x06064b50) {
      nEntries = Number(u64(z64, 32));
      cdSize = Number(u64(z64, 40));
      cdOffset = Number(u64(z64, 48));
    }
  }

  const cd = await fetchRange(url, cdOffset, cdOffset + cdSize - 1);
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < nEntries; i++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error(`bad central dir entry ${i} at ${p}`);
    const method = u16(cd, p + 10);
    let compressedSize = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let localOffset = u32(cd, p + 42);
    const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field (id 0x0001): 8-byte values in canonical order for
    // whichever 32-bit fields saturated
    if (size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      let q = p + 46 + nameLen;
      const qEnd = q + extraLen;
      while (q + 4 <= qEnd) {
        const id = u16(cd, q);
        const sz = u16(cd, q + 2);
        if (id === 0x0001) {
          let r = q + 4;
          if (size === 0xffffffff) { size = Number(u64(cd, r)); r += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = Number(u64(cd, r)); r += 8; }
          if (localOffset === 0xffffffff) { localOffset = Number(u64(cd, r)); r += 8; }
          break;
        }
        q += 4 + sz;
      }
    }
    if (!name.endsWith('/')) entries.set(name, { offset: localOffset, compressedSize, size, method });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, total };
}

// Fetch and decompress one entry by exact name.
export async function readZipEntry(url, cd, name) {
  const e = cd.entries.get(name);
  if (!e) throw new Error(`entry not found: ${name}`);
  // local file header is 30 bytes + name + extra (extra len can differ from central)
  const lh = await fetchRange(url, e.offset, e.offset + 29);
  if (u32(lh, 0) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
  const nameLen = u16(lh, 26);
  const extraLen = u16(lh, 28);
  const dataStart = e.offset + 30 + nameLen + extraLen;
  const raw = await fetchRange(url, dataStart, dataStart + e.compressedSize - 1);
  if (e.method === 0) return raw;
  if (e.method === 8) {
    const { inflateRawSync } = await import('node:zlib');
    return inflateRawSync(raw);
  }
  throw new Error(`unsupported zip method ${e.method} for ${name}`);
}
