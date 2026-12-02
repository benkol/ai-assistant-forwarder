// Tiny PNG / ICO writer, used for the tray icons (at runtime) and the app icon (at build time).
import zlib from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** rgba: Uint8Array of size*size*4 */
export function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function hex(c) {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}

/**
 * Draws the app mark: a filled circle (status colour) with a white
 * speech bubble and an arrow, anti-aliased by supersampling.
 */
export function drawMark(size, color, { ring = false } = {}) {
  const [r, g, b] = hex(color);
  const out = new Uint8Array(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let fill = 0, white = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const u = (x + (sx + 0.5) / S) / size * 2 - 1;
        const v = (y + (sy + 0.5) / S) / size * 2 - 1;
        const d = Math.hypot(u, v);
        if (d > 0.98) continue;
        // Bubble: rounded box with a tail; arrow cut out of it.
        const inBox = Math.abs(u) < 0.5 && v > -0.42 && v < 0.22 && !(Math.abs(u) > 0.38 && (v < -0.3 || v > 0.1) && Math.hypot(Math.abs(u) - 0.38, v < 0 ? v + 0.3 : v - 0.1) > 0.12);
        const inTail = v >= 0.2 && v < 0.5 && u > -0.38 && u < -0.1 && (u + 0.38) > (v - 0.2) * 0.9;
        const arrowShaft = v > -0.15 && v < -0.03 && u > -0.28 && u < 0.12;
        const arrowHead = u >= 0.08 && u < 0.32 && Math.abs(v + 0.09) < (0.32 - u) * 0.9;
        const bubble = (inBox || inTail) && !(arrowShaft || arrowHead);
        const ringHit = ring && d > 0.82;
        if (bubble && !ringHit) white++;
        else fill++;
      }
      const i = (y * size + x) * 4;
      const tot = fill + white;
      if (!tot) continue;
      out[i] = Math.round((r * fill + 255 * white) / tot);
      out[i + 1] = Math.round((g * fill + 255 * white) / tot);
      out[i + 2] = Math.round((b * fill + 255 * white) / tot);
      out[i + 3] = Math.round((tot / (S * S)) * 255);
    }
  }
  return encodePng(size, out);
}

export function encodeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, n) => {
    const o = n * 16;
    dir[o] = size >= 256 ? 0 : size; dir[o + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}
