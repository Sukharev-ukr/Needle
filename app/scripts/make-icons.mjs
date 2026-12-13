// Makes placeholder icons: a green square with a white "N". Run: npm run icons
import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const GREEN = [0x0b, 0x6e, 0x4f];
const WHITE = [0xff, 0xff, 0xff];

// Is point (u, v) (0..1) part of the letter N?
function isLetter(u, v) {
  if (v < 0.22 || v > 0.78) return false;
  const leftBar = u >= 0.27 && u <= 0.37;
  const rightBar = u >= 0.63 && u <= 0.73;
  const diagonalU = 0.32 + ((v - 0.22) / 0.56) * 0.36;
  const diagonal = Math.abs(u - diagonalU) <= 0.055;
  return leftBar || rightBar || diagonal;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    rows.push(0); // no filter
    for (let x = 0; x < size; x++) {
      rows.push(...(isLetter(x / size, y / size) ? WHITE : GREEN));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 8 bits per colour
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = new URL("../public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("icon-192.png", out), png(192));
writeFileSync(new URL("icon-512.png", out), png(512));
writeFileSync(new URL("apple-touch-icon.png", out), png(180));
console.log("Icons written to public/icons/");
