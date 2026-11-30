# Gezalink v2: professional listing platform (planning set, 2026-11-30)

Gezalink moves from a platform-operated brokerage to a **self-serve property listing marketplace**. It earns its revenue from **posting fees, boosts and subscriptions**. There are two clients (the web app and one mobile app) and a slim staff console run by three roles: Admin, Moderator and Finance.

This folder supersedes `docs/oct_*` for any forward-looking work. Those folders stay as history.

## Read in this order

| # | Doc | What it is |
|---|---|---|
| 1 | `decisions.md` | Every product decision (D, confirmed), planning recommendation (R) and open question (Q) |
| 2 | `master_plan.md` | Vision, scope, personas, module architecture, domain model, monetization summary, migration, rollout, risks |
| 3 | `spec/roles-and-permissions.md` | Roles, account types, the v2 permission matrix, admin route rules, the badge contract |
| 4 | `spec/listing-lifecycle.md` | Listing state machine, automated checks, moderation, verification, agency profile |
| 5 | `spec/monetization.md` | Catalog, orders and manual payments, entitlements, boosts and ranking, subscriptions, invoices |
| 6 | `spec/engagement.md` | Chat, offers, viewings, phone reveal, notifications, lister analytics |
| 7 | `spec/data-model.md` | Table fate (keep, new, archive), Prisma sketches, constraints, row mapping |
| 8 | `spec/removal-inventory.md` | Every file, route, RPC, cron and table being removed, by stage |
| 9 | `implementation_plan/README.md` | Stage index, ground rules, verification, dependency graph |
| 10 | `implementation_plan/stage-0…7-*.md` | Phase-by-phase tasks and exit gates |
| 11 | **`STATUS.md`** | Live tracker: every stage and phase, marked automatically from commit trailers |
| 12 | **`prompt.md`** | A copy-paste Claude Code prompt for every phase and stage gate |

## Tracking progress

`STATUS.md` is generated, never edited by hand. A phase is marked when a commit carries a trailer:

```text
Phase: S3.2          → 🟡 in progress
Phase-Done: S3.2     → ✅ done
Phase-Blocked: S3.2  → ⛔ blocked
Phase-Reopen: S3.2   → 🟡 back in progress
Gate-Passed: 3       → stage 3 exit gate ✅
```

`pnpm v2:status` regenerates it locally (`--check` fails if it is stale). The `v2 status tracker` workflow regenerates and commits it on every push to `main` or `v2/main`. The prompts in `prompt.md` add these trailers for you. New `## S<n>.<m>` headings in a stage file appear in the tracker automatically.

## Stages at a glance

| Stage | Theme | Release |
|---|---|---|
| 0 | Foundations: clean tree, flags, module scaffold, contracts | internal |
| 1 | Decommission operations, the workflow and partner-app; roles in code | R-A |
| 2 | Archive v1, migrate data, new schema and baseline | R-B |
| 3 | Listing lifecycle, moderation, verification, badges, dashboard | R-C |
| 4 | Monetization (flagged off) | — |
| 5 | Chat, offers, viewings, phone reveal, notifications | R-D |
| 6 | Admin console completion, UX polish, i18n, SEO | — |
| 7 | Hardening, store release, switch-on of billing | R-E |

## Open before Stage 7 (from `decisions.md`)

Q1 prices · Q2 VAT/TIN · Q3 refund policy · Q4 free-window and grace length · Q5 accepted ID documents · Q6–Q9 defaults stated (confirm or override).

## Status files

`stage_<N>_status.md` is added here as each stage closes. Amharic copy for review accumulates in `amharic_review.md`.
