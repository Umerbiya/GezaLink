# Phase 7 findings — Portal off Cloudflare Workers

**Status:** Phase 7's five concrete deliverables are done and verified against the
working tree. The plan's own status line had never been updated to say so — Phases
8, 9, 10 and 11 all ran "out of order" ahead of it (none depend on it), and nobody
went back and closed this one out. There is no outstanding code work here; this
finding is the sign-off that was missing, plus the one exit criterion that is still
genuinely open.
**Run:** 2026-10-01, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §10,
[`phase-10-findings.md`](./phase-10-findings.md) §7–§9 (the Dockerfile build/run
evidence this finding leans on rather than repeats).

---

## 0. Summary

| §10 item | Status | Evidence |
|---|---|---|
| 1. `next.config.ts`: `output: 'standalone'`, drop Supabase host, add R2 CDN host | ✅ done | `apps/portal/next.config.ts:37` — `output: 'standalone'` present; R2 CDN host documented alongside the retained Supabase fallback (§4.4's "one decision", not undone) |
| 2. Delete `cron-entry.ts`, `wrangler.jsonc`, `cloudflare-env.d.ts`, `cf:*` scripts, `@opennextjs/cloudflare`, `wrangler` | ✅ done | None of these paths exist in the working tree; `grep -c "cf:" apps/portal/package.json package.json` → 0 matches in both |
| 3. Retire `vercel.json` | ✅ done | Not present anywhere in the repo |
| 4. Port `@cf-wasm/photon` → `sharp` | ✅ done, deliberately | `apps/portal/package.json` carries `"sharp": "^0.35.3"`; `apps/portal/src/app/api/listings/[id]/media/route.ts:16` has the decision recorded inline: *"Uses `sharp` (native binary) rather than `@cf-wasm/photon` (WASM)"* |
| 5. Multi-stage Dockerfile | ✅ done, not as originally sketched | `apps/portal/Dockerfile` exists and builds — see §1 below for how it differs from §10's snippet |
| Exit: standalone build | ✅ verified (Phase 10, not re-run here) | `phase-10-findings.md` §7–§8: full `next build` completed (compile + TypeScript + all ~200 pages' static generation), after fixing two real app bugs (§1 below) |
| Exit: `[locale]` routes render | ✅ verified (Phase 10) | same build; route manifest printed every page's rendering mode |
| Exit: i18n + RBAC pass | ✅ verified (this phase) | `route-rules.test.ts` — 43/43 passing, run fresh this session (§2) |
| Exit: images load from R2 | — not independently verified | covered by Phase 4's own exit criteria, not re-checked here |
| Exit: Prisma connects through pgBouncer | ✅ verified (Phase 10) | `phase-10-findings.md` §9.3 — the role/auth/SCRAM chain through a real pgBouncer, end to end |
| Exit: `next start` memory stable under load | ❌ **still open** | never run against sustained load; see §3 |

**Net:** every *deliverable* in §10 is done. One *exit criterion* — memory stability
under sustained load — has never actually been tested, on this branch or any
other. That's the one honest gap left in Phase 7, and it's worth tracking
explicitly rather than leaving it implied by "Phase 7 next" forever.

---

## 1. Why the Dockerfile doesn't match §10's snippet, and why that's fine

§10's own sketch is annotated in place as not building — three defects
(`COPY packages/*/package.json packages/`'s glob-flattening bug, a missing
`turbo.json` copy, a missing `prisma.config.ts`/`schema.prisma` copy), found and
fixed during Phase 10's implementation, not this one. `apps/portal/Dockerfile`
carries the fix (one explicit `COPY` line per workspace package instead of a glob).
Phase 10 then found two further bugs **in this app's own code**, not the
Dockerfile, while getting the build to actually finish:

- `ioredis` was reachable from a client bundle through the `@Gezalink/api` barrel
  (`packages/api/src/index.ts`'s `export * from './ratelimit'`), which Turbopack
  tried to resolve for the browser and failed on Node builtins. Fixed by giving
  `ratelimit` its own subpath export and removing it from the barrel.
- `/auth/reset-password` called `useSearchParams()` with no `Suspense` boundary,
  unlike its sibling `/auth/verify-2fa`. Fixed by copying that sibling's
  `Suspense`-wrapped shell pattern.

Both are cited rather than re-fixed here because they're already fixed, on this
branch, in this working tree — `phase-10-findings.md` §8 has the full account.
This finding doesn't re-verify them by rebuilding the image: three attempts this
session to rebuild `apps/portal/Dockerfile` in this sandbox were each killed by
the harness tearing down mid-build (background processes and even a single
10-minute foreground build were cut off before completion, twice reaching
`Compiled successfully` and once reaching the TypeScript check before the
session ended under it). Docker itself and the already-running
`gezalink-selfhost-postgres`/`redis` containers survived those teardowns
untouched — only processes tied to my own turns die — which says the instability
is specific to how this sandbox schedules long-running shell commands across
turns, not to the build or the image. Re-running the full build is Phase 11's or
anyone's to redo with a stable shell; nothing here depends on redoing it, since
Phase 10 already has the build's full output on record from a session that
didn't get interrupted.

## 2. i18n + RBAC — re-verified fresh this session

```
pnpm --filter @Gezalink/portal test -- route-rules
 ✓ lib/route-rules.test.ts (43 tests) 98ms
```

No dedicated i18n test file exists (`next-intl` isn't unit-tested directly) — that
exit criterion is covered by the live build actually rendering every `[locale]`
route, which is what Phase 10's static-generation pass did (every page, every
rendering mode, in the route manifest). There's nothing to add here beyond citing
that it happened.

## 3. What's still actually open: sustained-load memory stability

§10's exit line is specific: *"`next start` memory is stable under load."* Nothing
in Phase 7 or Phase 10 has run that check. Phase 10's own §11 lists this
explicitly among what even its live stack-up didn't cover. It needs: a built
image, running for a sustained period under realistic concurrent traffic, with
memory sampled over that window — not a single health-check hit, which is all
either phase has done so far. This is exactly the kind of check that belongs
with Phase 11's rehearsal (a real VPS, real traffic shape) rather than a sandbox
that cannot keep a background process alive between two consecutive tool calls.

**Recommendation:** don't block Phase 11 prep on this, but don't skip it either —
fold it into the rehearsal's own checklist rather than treating "the image
builds and boots" (already proven) as equivalent to "it doesn't leak" (not
proven).

---

## 4. What this means for the plan's status line

`migration-to-rest-api.md`'s top-of-file status line should read Phase 7 as
**done, with one exit criterion (sustained-load memory) deferred to Phase 11's
rehearsal** — not "Phase 7 next" indefinitely while Phases 8–11 are already
built on top of it. Updated in place.
