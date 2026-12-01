// Wallpaper Engine scene.pkg 提取器（逆向格式：[u32 magic=8]["PKGV0009%"] + [u32 nameLen][name][u32 offset][u32 size] * N）
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { inflateSync } from "node:zlib";
import path from "node:path";

const pkgPath = process.argv[2];
const outDir = process.argv[3] || "extracted";
const data = readFileSync(pkgPath);
mkdirSync(outDir, { recursive: true });

// 目录从 offset 16 开始
let pos = 16;
const entries = [];
while (pos + 16 <= data.length) {
  const nameLen = data.readUInt32LE(pos);
  if (nameLen <= 0 || nameLen > 512) break;
  const name = data.toString("utf8", pos + 4, pos + 4 + nameLen).replace(/\0/g, "");
  if (!name || /[^\x20-\x7e\u4e00-\u9fa5]/.test(name.replace(/[\w\-/. ]/g, ""))) break;
  const offset = data.readUInt32LE(pos + 4 + nameLen);
  const size = data.readUInt32LE(pos + 8 + nameLen);
  if (offset > data.length || size > data.length) break;
  entries.push({ name, offset, size });
  pos += 12 + nameLen;
}

console.log(`共 ${entries.length} 个文件：`);
for (const e of entries) {
  const raw = data.subarray(e.offset, e.offset + e.size);
  let content = raw;
  let compressed = false;
  if (raw[0] === 0x78) {
    try { content = inflateSync(raw); compressed = true; } catch { /* raw */ }
  }
  const out = path.join(outDir, ...e.name.split(/[\\/]/));
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, content);
  console.log(`  ${e.name}  ${e.size}${compressed ? "(zlib)" : ""} -> ${content.length}`);
}
