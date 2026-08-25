// Rasterizes the vector source assets into the PNGs that Expo's managed config
// plugins require (native app icons + splash accept PNG only, not SVG).
//
// Run with: npm run gen:assets
//
// Outputs are committed to the repo so a plain `expo prebuild` / EAS build works
// without needing sharp at build time — this script is only re-run when the
// source SVGs change.
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asset = (...p) => path.join(root, 'assets', ...p);

/** @type {{ from: string; to: string; size: number }[]} */
const jobs = [
  // Android adaptive icon layers — 1024×1024, transparent. Android uses only the
  // alpha channel of the monochrome layer and tints it for themed (dark) icons.
  {
    from: asset('app-icon', 'android', 'adaptive-foreground.svg'),
    to: asset('app-icon', 'android', 'adaptive-foreground.png'),
    size: 1024,
  },
  {
    from: asset('app-icon', 'android', 'adaptive-monochrome.svg'),
    to: asset('app-icon', 'android', 'adaptive-monochrome.png'),
    size: 1024,
  },
  // Splash icons — centered mark, transparent; the plugin scales via imageWidth.
  {
    from: asset('splash', 'splash-icon-light.svg'),
    to: asset('splash', 'splash-icon-light.png'),
    size: 576,
  },
  {
    from: asset('splash', 'splash-icon-dark.svg'),
    to: asset('splash', 'splash-icon-dark.png'),
    size: 576,
  },
  // Web favicon — replaces the deleted assets/images/favicon.png.
  {
    from: asset('brand', 'icon-only', 'icon-brand.svg'),
    to: asset('brand', 'favicon.png'),
    size: 48,
  },
];

async function run() {
  for (const { from, to, size } of jobs) {
    await mkdir(path.dirname(to), { recursive: true });
    await sharp(from, { density: 384 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(to);
    console.log(`✓ ${path.relative(root, to)} (${size}×${size})`);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
