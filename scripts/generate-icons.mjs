/**
 * Generates dependency-free PNG icons for the PWA (macOS-style blue gradient tile + W).
 * Kept as a script so icons can be regenerated deterministically.
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, checksum]);
}

function rounded(x, y, w, h, radius, px, py) {
  if (px < x || px >= x + w || py < y || py >= y + h) return false;
  const dx = Math.max(x + radius - px, 0, px - (x + w - radius));
  const dy = Math.max(y + radius - py, 0, py - (y + h - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lengthSq));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function render(size, maskable = false) {
  const pixels = Buffer.alloc(size * size * 4, 0);
  const from = [94, 92, 230];
  const to = [10, 132, 255];
  const white = [255, 255, 255];
  const scale = maskable ? 0.68 : 1;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.22;
  const stroke = size * 0.085 * scale;
  const points = [
    [-0.24, -0.2],
    [-0.11, 0.22],
    [0, -0.06],
    [0.11, 0.22],
    [0.24, -0.2],
  ].map(([x, y]) => [cx + x * size * scale, cy + y * size * scale]);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      if (!maskable && !rounded(0, 0, size, size, radius, x, y)) continue;

      const t = Math.max(0, Math.min(1, (x + y) / (2 * size)));
      let color = mix(from, to, t);
      const sheen = Math.max(0, 1 - y / (size * 0.55)) * 0.18;
      color = mix(color, white, sheen);

      let distance = Infinity;
      for (let index = 0; index < points.length - 1; index += 1) {
        const [ax, ay] = points[index];
        const [bx, by] = points[index + 1];
        distance = Math.min(distance, distanceToSegment(x + 0.5, y + 0.5, ax, ay, bx, by));
      }
      const edge = 0.8;
      const coverage = Math.max(0, Math.min(1, (stroke + edge - distance) / (2 * edge)));
      color = mix(color, white, coverage);

      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = 255;
    }
  }

  const scanlines = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y += 1) {
    scanlines[y * (1 + size * 4)] = 0;
    pixels.copy(scanlines, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(scanlines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", render(192));
writeFileSync("public/icons/icon-512.png", render(512));
writeFileSync("public/icons/icon-maskable.png", render(512, true));
console.log("Generated public/icons/*.png");
