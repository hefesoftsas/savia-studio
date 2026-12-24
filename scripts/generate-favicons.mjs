import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(rootDir, "apps/admin/public");
const source = readFileSync(
  join(rootDir, "assets/brand/savia-mark.svg"),
  "utf8",
);
const mark = source.replace(/<svg[^>]*>/, "").replace("</svg>", "");

// Keep the tips of all four leaves inside Android's 80%-diameter safe
// circle. The launcher supplies the silhouette, never the background.
const scales = { transparent: 0.96, install: 0.8, maskable: 0.58 };
function iconSvg(kind = "transparent") {
  const scale = scales[kind];
  const inset = (64 - 64 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g transform="translate(${inset} ${inset}) scale(${scale})">${mark}</g></svg>`;
}

function createIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // 1 = ICO type
  header.writeUInt16LE(count, 4); // Number of images

  let offset = 6 + count * 16;
  const dirEntries = [];
  for (const img of pngBuffers) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(img.width >= 256 ? 0 : img.width, 0);
    dir.writeUInt8(img.height >= 256 ? 0 : img.height, 1);
    dir.writeUInt8(0, 2); // Color palette count
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel
    dir.writeUInt32LE(img.buffer.length, 8); // Size of image data
    dir.writeUInt32LE(offset, 12); // Offset in file
    dirEntries.push(dir);
    offset += img.buffer.length;
  }

  return Buffer.concat([
    header,
    ...dirEntries,
    ...pngBuffers.map((b) => b.buffer),
  ]);
}

export async function generateFavicons() {
  // Versioned PNGs are immutable. Keep previous files in public/ for
  // installed apps, and never publish new artwork at a retired URL.
  const targets = [
    ["favicon-16-v3.png", 16],
    ["favicon-32-v3.png", 32],
    ["favicon-48-v3.png", 48],
    ["apple-touch-icon-v5.png", 180],
    ["savia-icon-192-v3.png", 192],
    ["savia-icon-512-v3.png", 512],
    ["savia-icon-192-v6.png", 192, "install"],
    ["savia-icon-512-v6.png", 512, "install"],
    ["savia-maskable-192-v6.png", 192, "maskable"],
    ["savia-maskable-512-v6.png", 512, "maskable"],
  ];
  for (const [name, size, kind = "transparent"] of targets) {
    const pipeline = sharp(Buffer.from(iconSvg(kind)), {
      density: kind === "transparent" ? 384 : 1152,
    }).resize(size, size);
    // Android can composite transparent pixels onto black during WebAPK
    // startup. Match the manifest background for both icon purposes.
    if (kind !== "transparent") pipeline.flatten({ background: "#ffffff" });
    await pipeline.png().toFile(join(publicDir, name));
    console.log(`Generated ${name}`);
  }
  writeFileSync(join(publicDir, "favicon.svg"), iconSvg() + "\n");
  // The web splash uses the page's color scheme, independently of the
  // phone's preference. Only the lower leaves need a lighter ink in dark UI.
  writeFileSync(
    join(publicDir, "savia-splash-v2.svg"),
    source.replace(
      "<defs>",
      `<style>@media (prefers-color-scheme: dark) { path[fill="#163440"] { fill: #b5ddd9; } }</style>
  <defs>`,
    ),
  );
  const ico = createIco(
    [16, 32, 48].map((size) => ({
      width: size,
      height: size,
      buffer: readFileSync(join(publicDir, `favicon-${size}-v3.png`)),
    })),
  );
  writeFileSync(join(publicDir, "favicon.ico"), ico);
  // The manifest is authored separately: generating icons must not erase
  // installed-app identity, shortcuts, scope, or display settings.
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await generateFavicons();
}
