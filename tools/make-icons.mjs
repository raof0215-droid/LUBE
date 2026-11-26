// 앱 아이콘 PNG 생성: node tools/make-icons.mjs
// 세이지 그린 배경 + 흰색 링(필라테스 링) + 작은 점. 외부 라이브러리 없이 PNG를 직접 인코딩한다.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = resolve(fileURLToPath(import.meta.url), '..', '..', 'icons');
mkdirSync(out, { recursive: true });

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x, y);
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BG = [95, 127, 107];
const FG = [255, 255, 255];
const SS = 4; // supersampling

function coverage(u, v) {
  // u, v in [0,1]
  const dx = u - 0.5, dy = v - 0.52;
  const d = Math.hypot(dx, dy);
  const ring = d > 0.25 && d < 0.32; // ring
  const dot = Math.hypot(u - 0.5, v - 0.12) < 0.055; // small head dot above ring
  const pads = (Math.abs(dy) < 0.04 && Math.abs(Math.abs(dx) - 0.315) < 0.045); // ring handles
  return ring || dot || pads ? 1 : 0;
}

function render(size) {
  return png(size, (x, y) => {
    let c = 0;
    for (let i = 0; i < SS; i++) {
      for (let j = 0; j < SS; j++) c += coverage((x + (i + 0.5) / SS) / size, (y + (j + 0.5) / SS) / size);
    }
    const a = c / (SS * SS);
    return BG.map((bg, k) => Math.round(bg * (1 - a) + FG[k] * a));
  });
}

for (const size of [180, 192, 512]) {
  writeFileSync(join(out, `icon-${size}.png`), render(size));
  console.log(`icons/icon-${size}.png`);
}
