# Phase 0 — Findings

> Companion to [`impelementation_plan.md`](./impelementation_plan.md) §Phase 0 and [`audit.md`](./audit.md).
> Date: 2026-11-28. Phase 0 changed no product code.

## 1. Status against the Phase 0 checklist

| Checklist item | State |
|---|---|
| Baseline screenshots for every cell of §0.3 | **Not done.** The capture script exists (`baseline/capture.mjs`) and passes a syntax check, but has never run. See §5. |
| Lighthouse workflow runs green | **Not done.** Repointed to `@Gezalink/portal` (§2) but never run on GitHub. It is manual-trigger only. |
| `shadcn add --dry-run` table recorded | **Done**, §3. |
| Audit §6 questions answered | **Partly.** C-25 and C-36 have evidence but need an owner decision; C-11, C-14, C-16 and R-05 need a browser. §4. |
| Guard test scaffolds | **Done.** Three files with 21 `it.todo`; vitest picks them up (`21 todo`, 0 failures). |

## 2. What changed in the repo

| File | Change |
|---|---|
| `.github/workflows/lighthouse.yml` | Rewritten. Was `pnpm build --filter public-web` (app deleted). Now: Postgres 17 + Redis services, `roles.sql`, `prisma migrate deploy`, seed, a pgbouncer container (the portal refuses a production `DATABASE_URL` that is not `:6543` + `pgbouncer=true`), portal build + start, then `lhci` on mobile and desktop. `workflow_dispatch` only, job is `continue-on-error`. |
| `lighthouserc.json` → `lighthouserc.cjs` | The old file pointed at `pnpm start --filter public-web`, port 3001 and `/en/properties` (a route that does not exist). New file measures `/en`, `/en/listings`, and `/en/listings/<id>` when `LHCI_LISTING_ID` is set. Every assertion is `warn` (LCP ≤ 2.5 s, CLS ≤ 0.1, a11y ≥ 0.95, performance ≥ 0.85, best-practices ≥ 0.9, SEO ≥ 0.9). Renamed because the id has to come from the seeded DB. |
| `apps/portal/components/marketplace/__guards__/{tokens-contrast,am-parity,no-raw-controls}.test.ts` | `it.todo` scaffolds, one per planned guard, each todo naming the audit finding it will pin. |
| `docs/UI/public_web/baseline/capture.mjs` | Playwright matrix capture. Kept under `docs/` so it adds no dependency, lint or type-check surface to the portal. |

**Unverified in the workflow:** the pgbouncer image/env names (`edoburu/pgbouncer`), `next start` with `output: 'standalone'`
(Next prints a warning; the Dockerfile runs `node server.js` instead), and whether the seed produces an active, public listing
(the final step falls back to "none found" and skips the detail URL). Expect the first manual run to need one or two fixes.

## 3. shadcn base-nova dry-run

Command: `apps/portal/node_modules/.bin/shadcn add <name> --dry-run`. **`pnpm --filter @Gezalink/portal exec shadcn …` fails**
here (`Command "shadcn" not found`) even though the binary exists, so the plan's invocation is wrong; use the binary directly.
The registry is fetched from `ui.shadcn.com`, and two lookups (`popover`, `command`) failed once with `EAI_AGAIN` and passed on retry.

**Every planned component exists in base-nova. None is missing.**

| Component | Result | New files | New npm deps | Overwrites existing file? |
|---|---|---|---|---|
| skeleton, tabs, label, checkbox, slider, empty, alert, breadcrumb, aspect-ratio, spinner, scroll-area, accordion, popover, collapsible, toggle | available | one each | none | no |
| toggle-group | available | `toggle`, `toggle-group` | none | no |
| field | available | `field`, `label` | none | **`separator.tsx`** |
| item | available | `item` | none | **`separator.tsx`** |
| input-group | available | `input-group` | none | **`button.tsx`, `input.tsx`, `textarea.tsx`** |
| carousel | available | `carousel` | **`embla-carousel-react`** | **`button.tsx`** |
| command | available | `command`, `input-group` | **`cmdk`** | **`button.tsx`, `input.tsx`, `textarea.tsx`, `dialog.tsx`** |
| sonner | available | `sonner` | **`sonner`** (`next-themes` already present) | no |
| drawer | available | `drawer` | none (built on `@base-ui/react`, already installed) | no |

### What the overwrites actually are (from `--diff`)

- `button`, `input`, `dialog`, `separator`: the **only** difference is the import line. The registry emits `import { cn } from "cn"`
  where this repo has `import { cn } from "@/lib/utils"`. So the local copies are stock base-nova, and these four are safe.
  The same bad import appears in every newly generated file; **fix it to `@/lib/utils` in the first commit of each install.**
- `textarea`: **a real difference.** The local file is a `forwardRef` component with `min-h-[80px]`, `px-3`, `text-sm`; the
  registry version is a plain function with `field-sizing-content`, `min-h-16`, `px-2.5`, `text-base md:text-sm`. Taking it
  would change every admin textarea. **Keep the local file.**

**Consequence for Phase 2.1:** the plan's rule "never `--overwrite`" is right, and now has a concrete case. Install `input-group`
and `command` without `--overwrite`, then check `git diff apps/portal/components/ui/` shows no change to `textarea.tsx`. I did
not test whether `-y` without `--overwrite` skips existing files or prompts, so run the first install interactively.

### Corrections to the plan

- Phase 2 lists `vaul` as a possible dependency. **It is not needed:** base-nova's `drawer` is built on `@base-ui/react`.
- Phase 2's install list should add `item` (Phase 3's `Alert`/`Item` banners, R-13) and note that `command` also pulls in `input-group`.
- Phase 2.1 PR B (`popover, command, carousel, sonner`) adds exactly three npm packages: `cmdk`, `embla-carousel-react`, `sonner`.

## 4. Audit §6 open confirmations

| ID | Answer | Evidence / what is still needed |
|---|---|---|
| **C-25** support email | **Likely stale; owner must confirm.** The repo disagrees with itself. `infra/env/portal.env.example` (the deploy template) uses **`.et`** for the site, API, cookie domain, CDN and `EMAIL_FROM=no-reply@gezalink.et`. `apps/portal/.env.example` still uses `.com` (`EMAIL_FROM`, `NEXT_PUBLIC_SITE_URL`, cookie domain). `SUPPORT_EMAIL = 'support@gezalink.com'` is hard-coded **twice**: `company/contact/page.tsx:24` and `company/privacy/page.tsx:22`. | Ask which mailbox actually receives mail. Phase 1.12 must change both files, not only the contact page. The current `apps/portal/.env` also points the CDN at `dcdn.roltek.et`, a third domain. |
| **C-36** social handles | **Cannot be answered from code.** `site-footer.tsx:56-58` hard-codes `t.me/gezalink`, `facebook.com/gezalink`, `instagram.com/gezalink`. | Owner confirms each handle exists; unconfirmed ones get hidden in Phase 1.10. A `curl` would not help (t.me returns 200 for unknown names; the other two block bots). |
| **C-16** header nav in ISR HTML | **Not checked.** Needs a production build served against a database. | Run after the first green Lighthouse workflow, or locally with a pgbouncer in front of the replica: `curl -s http://localhost:3000/en/discounts \| grep -c 'aria-label="Primary'`. |
| **C-11** hero image fetched twice | **Not checked.** Needs a browser. | Network panel on `/en/listings/<id>` at 1280 px. |
| **R-05** every carousel slide loaded per card | **Not checked.** Needs a browser. | Network panel on `/en/listings` with 4 cards in view. |
| **C-14** Amharic heading clipping | **Not checked.** Needs screenshots. | Comes out of the first `am` baseline run. |

## 5. Why there are no baseline screenshots yet

Three things were missing; none is a code problem.

1. **No usable data.** The local replica (`localhost:55433/gezalink`) has 6 listings, **0 active and public**, and 0 with photos. `apps/portal/.env` points at the production Supabase project and the root `.env` at the VPS through an SSH tunnel; I did not run the portal against either. A baseline on an empty database would capture empty states and would mislead Phase 3 and 4 diffs.
2. **No browser.** The Playwright MCP server failed to connect, and installing Chromium (~200 MB) into the scratchpad stalled twice on this network.
3. **No production-mode server.** Anything that needs ISR output (C-16) needs `NODE_ENV=production`, and `packages/database/src/client.ts` then requires a `:6543` + `pgbouncer=true` URL, so a plain Postgres is not enough.

**To finish Phase 0**, on a machine with a browser and a seeded database:

```bash
cd docs/UI/public_web/baseline
npm init -y >/dev/null && npm i --no-save playwright && npx playwright install chromium
BASE_URL=http://localhost:3000 node capture.mjs --out shots/before          # full matrix
BASE_URL=http://localhost:3000 node capture.mjs --out shots/smoke --locales en --themes light --widths 375,1280   # quick check
```

The script has not been run, so treat its first run as a test of the script as well.

## 6. Decisions needed from you

1. **Seeded data for the baseline:** seed the local replica (`pnpm db:seed` with `DATABASE_URL` and `DIRECT_URL` set inline to `localhost:55433`) or capture against a staging copy? Seeding the replica is a write to a dev database only; I did not do it without asking.
2. **C-25 / C-36:** the real support mailbox and the real social handles.
3. **Lighthouse PR trigger:** keep it manual until one green run, then add `pull_request` for `apps/portal/**`?
