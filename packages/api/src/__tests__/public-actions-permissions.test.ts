/**
 * Oct-19 plan P5.2: the `actions-permissions.test.ts` scan, widened to `public/*` and the cron
 * entry points (audit H6).
 *
 * Part 1, `public/*`. Every exported function of a `'use server'` module there is a Server Action,
 * so it is callable from any browser. Each one must either
 *   - reach the matrix (`authorize*()`, `assertCan()`, `can()`, `couldAct()`), or
 *   - carry `// permissions: n/a — <why>` directly above it, with a reason.
 *
 * The opt-out is for the two cases the matrix does not model: an authentication entry point (the
 * credential is the authorization) and a read or write confined to the signed-in user's own rows,
 * or one whose authorization is a `SECURITY DEFINER` function keyed on `auth.uid()`. The reason is
 * required to be a sentence, not a shrug, so an opt-out is a claim a reviewer can check.
 *
 * Part 2, cron. A cron module is a system actor with no principal to authorize, so the question is
 * not "who may call it" but "can anyone but the scheduler": none may be a `'use server'` module,
 * and each must be registered behind `apps/api`'s secret-guarded `/internal/cron/:job`.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const PUBLIC_DIR = join(SRC, 'public');
const CRON_DIR = join(SRC, 'cron');
const INTERNAL_ROUTES = join(SRC, '..', '..', '..', 'apps', 'api', 'src', 'routes', 'internal', 'index.ts');

const EXPORTED_FN = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm;
const TOP_LEVEL_EXPORT = /^export\b/gm;
const AUTHORIZES = /\bauthorize\w*\(|\bassertCan\s*\(|\bcan\s*\(|\bcouldAct\s*\(/;
const OPT_OUT = /\/\/\s*permissions:\s*n\/a\s*[—-]\s*(\S[^\n]{14,})/;
const USE_SERVER = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use server['"]/;

interface ExportedFn {
  name: string;
  /** The function's source, plus the line immediately above it (where the opt-out lives). */
  source: string;
}

export function exportedFunctions(src: string): ExportedFn[] {
  const boundaries: number[] = [];
  for (const m of src.matchAll(TOP_LEVEL_EXPORT)) boundaries.push(m.index as number);
  const out: ExportedFn[] = [];
  for (const m of src.matchAll(EXPORTED_FN)) {
    const start = m.index as number;
    let end = boundaries.find((b) => b > start) ?? src.length;
    // The opt-out sits on the line above the NEXT export; it belongs to that function, not this one.
    while (end > start) {
      const prev = src.lastIndexOf('\n', end - 2) + 1;
      if (!src.slice(prev, end).trimStart().startsWith('//')) break;
      end = prev;
    }
    const commentStart = src.lastIndexOf('\n', Math.max(0, start - 2)) + 1;
    out.push({ name: m[1], source: src.slice(Math.min(commentStart, start), end) });
  }
  return out;
}

const serverModules = existsSync(PUBLIC_DIR)
  ? readdirSync(PUBLIC_DIR)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
      .sort()
      .map((file) => ({ file, src: readFileSync(join(PUBLIC_DIR, file), 'utf8') }))
      .filter(({ src }) => USE_SERVER.test(src))
  : [];

describe('packages/api/src/public', () => {
  it('finds the Server Action modules (the scan cannot pass vacuously)', () => {
    expect(serverModules.length).toBeGreaterThanOrEqual(19);
  });

  for (const { file, src } of serverModules) {
    describe(file, () => {
      const fns = exportedFunctions(src);

      it('exports at least one function', () => {
        expect(fns.length).toBeGreaterThan(0);
      });

      for (const fn of fns) {
        it(`${fn.name} reaches the matrix or states why it need not`, () => {
          if (OPT_OUT.test(fn.source)) return;
          expect(
            AUTHORIZES.test(fn.source),
            `${file}#${fn.name} has no authorize*()/assertCan()/can() call and no "// permissions: n/a — <why>" line`,
          ).toBe(true);
        });
      }
    });
  }

  it('an opt-out that also calls the matrix is a stale opt-out', () => {
    const stale: string[] = [];
    for (const { file, src } of serverModules) {
      for (const fn of exportedFunctions(src)) {
        if (OPT_OUT.test(fn.source) && AUTHORIZES.test(fn.source)) stale.push(`${file}#${fn.name}`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('the owner and broker listing mutations are on matrix rows, not opted out', () => {
    const MUST_AUTHORIZE: Record<string, string[]> = {
      'owner-listings.ts': ['createOwnerListingDraft', 'updateOwnerListing', 'submitOwnerListingForReview', 'softDeleteOwnerListing', 'getOwnerListing'],
      'owner-lifecycle.ts': ['renewListing', 'requestBoost', 'getBoostStatus'],
      'owner-media.ts': ['generateOwnerMediaUploadUrl', 'createOwnerListingMedia', 'setOwnerPrimaryMedia', 'deleteOwnerMedia', 'getOwnerListingMedia'],
      'owner-verification.ts': ['generateOwnershipUploadUrl', 'submitOwnershipDocument', 'getVerificationStatus'],
      'owner-auth.ts': ['generateIdentityUploadUrl', 'submitIdentityDocument'],
      'broker.ts': ['createBrokerListingDraft', 'updateBrokerListing', 'submitBrokerListingForReview', 'getBrokerListing'],
    };
    for (const [file, names] of Object.entries(MUST_AUTHORIZE)) {
      const fns = exportedFunctions(readFileSync(join(PUBLIC_DIR, file), 'utf8'));
      for (const name of names) {
        const fn = fns.find((f) => f.name === name);
        expect(fn, `${file}#${name} is missing`).toBeDefined();
        expect(AUTHORIZES.test(fn!.source), `${file}#${name} must call the matrix`).toBe(true);
        expect(OPT_OUT.test(fn!.source), `${file}#${name} must not opt out`).toBe(false);
      }
    }
  });
});

describe('packages/api/src/cron', () => {
  const files = readdirSync(CRON_DIR).filter((f) => f.endsWith('.ts') && f !== 'index.ts').sort();

  it('finds the cron modules', () => {
    expect(files.length).toBeGreaterThanOrEqual(13);
  });

  const routes = readFileSync(INTERNAL_ROUTES, 'utf8');

  for (const file of files) {
    const src = readFileSync(join(CRON_DIR, file), 'utf8');
    const base = file.replace(/\.ts$/, '');

    it(`${file} is not a 'use server' module (a Server Action is callable from the browser)`, () => {
      expect(USE_SERVER.test(src)).toBe(false);
    });

    it(`${file} is registered behind the secret-guarded /internal/cron/:job`, () => {
      expect(routes.includes(`@Gezalink/api/cron/${base}`), `${file} has no entry in apps/api internal routes`).toBe(true);
    });
  }

  it('the internal cron routes check the shared secret', () => {
    expect(routes).toMatch(/x-cron-secret/);
    expect(routes).toMatch(/timingSafeEqual/);
  });
});
