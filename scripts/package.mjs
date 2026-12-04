// Builds the Chrome Web Store upload: dist/headerstamp-<version>.zip containing
// only what the extension needs at runtime. No dependencies: writes the zip
// format directly. Timestamps are fixed so builds are reproducible.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, crc32 } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (manifest.version !== version) {
  console.error(`Version mismatch: package.json ${version}, manifest.json ${manifest.version}.`);
  process.exit(1);
}

// Only ship file types the extension uses. Anything else (dotfiles, keys,
// editor backups, symlinks) fails the build so it gets noticed, not uploaded.
const ALLOWED = /\.(js|html|css|png|json)$/;
const walk = (dir) =>
  readdirSync(join(root, dir)).flatMap((name) => {
    const rel = join(dir, name);
    const st = lstatSync(join(root, rel));
    if (st.isDirectory()) return walk(rel);
    if (st.isSymbolicLink() || name.startsWith(".") || !ALLOWED.test(name)) {
      console.error(`Refusing to package unexpected file: ${rel}`);
      process.exit(1);
    }
    return [rel];
  });
const files = ["manifest.json", "LICENSE", ...walk("icons"), ...walk("src")]
  .map((f) => f.split(sep).join("/"))
  .sort();

const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const locals = [];
const centrals = [];
let offset = 0;
for (const name of files) {
  const data = readFileSync(join(root, name));
  const packed = deflateRawSync(data, { level: 9 });
  const nameBuf = Buffer.from(name, "utf8");
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(0, 10); // time
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, nameBuf, packed);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4); // version made by
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(DOS_DATE, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameBuf);
  offset += local.length + nameBuf.length + packed.length;
}
const centralBuf = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralBuf.length, 12);
end.writeUInt32LE(offset, 16);

mkdirSync(join(root, "dist"), { recursive: true });
const out = join(root, "dist", `headerstamp-${version}.zip`);
writeFileSync(out, Buffer.concat([...locals, centralBuf, end]));
console.log(`Wrote ${relative(root, out)} (${files.length} files)`);
