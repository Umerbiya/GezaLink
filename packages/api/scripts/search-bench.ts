/**
 * S7.2: the web search (`runSearch`: the Premium strip's candidates and pick, the organic page, the total, the cards' badges and media
 * counts) timed in-process against a database, CONCURRENCY callers at once for DURATION_S seconds over a mix of filter sets.
 *
 * The portal page does this and then renders; this measures the data path the p95 < 400 ms target is about, without a portal build.
 * Point it at a load fixture (infra/load/seed-load.sql), never at production:
 *
 *   DATABASE_URL=postgres://...load-db CONCURRENCY=8 DURATION_S=60 \
 *     pnpm --filter @Gezalink/api exec tsx --conditions=react-server scripts/search-bench.ts
 */
import { prisma } from '@Gezalink/database';

import { runSearch, type SearchFilters } from '../src/public/search';

const SETS: Array<{ name: string; filters: SearchFilters }> = [
  { name: 'rent', filters: { purpose: 'rent' } },
  { name: 'sale apartment', filters: { purpose: 'sale', property_type: ['apartment'] } },
  { name: 'rent newest', filters: { purpose: 'rent', sort: 'newest' } },
  { name: 'rent price_asc', filters: { purpose: 'rent', sort: 'price_asc' } },
  { name: 'rent area + 2 bedrooms', filters: { purpose: 'rent', sub_city_id: '00000000-0000-4000-8001-000000000105', bedrooms: 2 } },
  { name: 'sale house, area', filters: { purpose: 'sale', property_type: ['house'], sub_city_id: '00000000-0000-4000-8001-000000000203' } },
];
// Free text (`q`) is measured on its own: four ILIKEs ORed across joins, with no trigram index (stage_7_status.md).
const TEXT: SearchFilters = { q: 'Area 2' };

const CONCURRENCY = Number(process.env.CONCURRENCY ?? 8);
const DURATION_S = Number(process.env.DURATION_S ?? 60);

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? NaN);
};

async function main() {
  // warm-up: one pass, not counted
  for (const s of SETS) await runSearch(prisma as never, s.filters);

  const times: Record<string, number[]> = Object.fromEntries(SETS.map((s) => [s.name, []]));
  const all: number[] = [];
  const until = Date.now() + DURATION_S * 1000;
  let errors = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async (_, worker) => {
      let i = worker;
      while (Date.now() < until) {
        const set = SETS[i++ % SETS.length];
        const t0 = performance.now();
        try {
          await runSearch(prisma as never, set.filters);
          const ms = performance.now() - t0;
          times[set.name].push(ms);
          all.push(ms);
        } catch {
          errors++;
        }
      }
    }),
  );

  const text: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await runSearch(prisma as never, TEXT);
    text.push(performance.now() - t0);
  }

  const row = (xs: number[]) => ({ n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), p99: pct(xs, 99), max: pct(xs, 100) });
  console.log(JSON.stringify({ concurrency: CONCURRENCY, duration_s: DURATION_S, errors, rps: Math.round(all.length / DURATION_S), all: row(all) }));
  for (const s of SETS) console.log(JSON.stringify({ set: s.name, ...row(times[s.name]) }));
  console.log(JSON.stringify({ set: 'free text q (sequential)', ...row(text) }));
  await prisma.$disconnect();
}

void main();
