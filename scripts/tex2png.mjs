// Wallpaper Engine .tex → PNG 转换器
// 格式: TEXV0005\0TEXI0001\0 + [u32 0][u32 mips][u32 width][u32 height]... 数据可能为 zlib 压缩 RGBA
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";

const [src, dst] = process.argv.slice(2);
const blob = readFileSync(src);

const ti = blob.indexOf(Buffer.from("TEXV"));
if (ti === -1) throw new Error("未找到 TEXV 魔数");
const b = (o) => blob.readUInt32LE(ti + o);
console.log("TEXV at blob:", ti);
console.log("u32@18:", b(18), "u32@22(mips?):", b(22), "width:", b(26), "height:", b(30));
console.log("u32@34:", b(34), "u32@38:", b(38), "u16@38:", blob.readUInt16LE(ti + 38));

const width = b(26);
const height = b(30);
if (!width || !height) throw new Error("无法解析尺寸");

// 数据起点: 头部之后，尝试多个偏移找 zlib 流
let pixels = null;
for (const off of [40, 44, 48, 52, 56, 64, ti ? 0 : 0]) {
  const p = ti + off;
  if (p + 2 > blob.length) continue;
  if (blob[p] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(blob[p + 1])) {
    try {
      const out = inflateSync(blob.subarray(p));
      console.log(`zlib 解压成功 @+${off}: ${out.length} 字节`);
      if (out.length >= width * height * 4) { pixels = out; break; }
      pixels = out; // 也可能是压缩 RGB 等
      break;
    } catch {}
  }
}
if (!pixels) {
  // 未压缩：把剩余全部当像素
  pixels = blob.subarray(ti + 40);
  console.log("未检测到 zlib，按裸数据处理:", pixels.length, "字节");
}

const expected = width * height * 4;
console.log(`期望 RGBA 大小: ${expected}, 实际: ${pixels.length}`);

// ---------- 最小 PNG 编码器 (RGBA, filter 0) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

if (pixels.length < expected) {
  console.error("像素数据不足，无法编码");
  process.exit(1);
}
const png = encodePNG(width, height, pixels.subarray(0, expected));
writeFileSync(dst, png);
console.log(`✅ ${dst}: ${width}x${height}, PNG ${(png.length / 1048576).toFixed(2)} MB`);
