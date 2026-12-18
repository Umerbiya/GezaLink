// Copies MapLibre's web worker (and the shared module it imports) into public/maplibre/.
//
// Why: maplibre-gl 6 starts its worker from `new URL('./maplibre-gl-worker.mjs', import.meta.url)`.
// A Next/Turbopack production build rewrites import.meta.url to a file: URL, so MapLibre computed an
// empty worker URL and called `new Worker('')`, which is the page itself (the map never loaded, dec-13).
// The bundler also emits the worker under a hashed name while the worker imports './maplibre-gl-shared.mjs'
// by its plain name, so even a correct URL would 404. Serving both files by their plain names, from the
// same origin, and pointing MapLibre at them (`setWorkerUrl` in ui-web's ListingMap) avoids both problems.
// The output is generated from node_modules on every dev and build, so it always matches the installed
// version, and it is gitignored.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
const out = join(here, '..', 'public', 'maplibre');

mkdirSync(out, { recursive: true });
for (const file of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
  copyFileSync(join(dist, file), join(out, file));
}
console.log(`maplibre worker files copied to ${out}`);
