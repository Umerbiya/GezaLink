# Super Admin audit — 2026-10-15

Scope: the `super_admin` role in `apps/portal` — sidebar, route gate, pages, and the actions behind them.
Method: static read of `apps/portal/lib/sidebar-nav.ts`, `lib/route-rules.ts`, `components/layout/Sidebar.tsx`, every
`apps/portal/src/app/[locale]/admin/**/page.tsx`, `packages/api/src/domain/permissions.ts`, and the System/Settings actions.
**Nothing was run** (no browser pass, no tests). "Verified" = confirmed from the filesystem or code; "judgement" = recommendation.

Stance: the existing sidebar and route table are **not** treated as correct. Where an entry doesn't serve a super admin's
actual job (oversight, configuration, money controls, access), this audit says remove it, even if the permission matrix allows it.

Companion: `implementation_plan.md`.

---

## 1. Summary

A super admin sees **35 entries in 6 sections**. It is every other role's menu merged together, because `super_admin` was added to
every role list that was widened. Specifically:

- **2 dead links** (404): Activity, Pending Deals.
- **1 orphaned page**: Reservation Conflicts (no link anywhere).
- **3 duplicate destinations**: Requirement Funnel and Intake Performance are also cards in the Reports hub; "Dashboard" appears twice.
- **~14 entries** are other roles' worklists, or sub-pages that already live in a tab bar of another entry.
- Dashboard has no super-admin content; most tiles are inert.
- Several role-gating mismatches between nav, route rules and the page itself.

---

## 2. Broken things (fix first)

| # | Finding | Evidence | Sev |
|---|---|---|---|
| B1 | `Activity` → `/admin/activity` has **no page**. Shown to super/city/subcity admin, intake, advisor. | No `admin/activity/` dir; route rule admits `CRM_ROLES`, so it 404s past the middleware. | High |
| B2 | `Pending Deals` → `/admin/pending-deals` has **no page and no rule** (falls to `/admin` catch-all). No other code references it. | No such dir. | High |
| B3 | Nav test can't catch B1/B2: it checks "no duplicate href" and "middleware admits route", never "a page exists". | `lib/sidebar-nav.test.ts`. | Process |
| B4 | `/admin/system-config` redirects unauthorized users to **`/auth/login`**, not `/admin/unauthorized`. | `system-config/page.tsx:15-17`. | Med |
| B5 | System Config page and `updateSystemConfig` admit `city_admin`, but the route rule is super_admin-only → the "city admin sets call-center phone" feature is unreachable. Pick one. | `system-config.ts` (`canEditIntake`) vs `route-rules.ts`. | Med |
| B6 | Reports nav + route rule admit `city_finance`; hub page redirects them. `Notifications` is nav'd to 6 roles but the page admits only super/city admin. Four roles get a link that bounces them. | `reports/page.tsx:25`, `notifications/page.tsx`. | Med (other roles) |

---

## 3. Sidebar audit (super_admin, today → verdict)

Verdict key: **Keep**, **Remove** (drop from nav; route/permission untouched), **Fold** (becomes a tab/link inside another page), **Move**, **Add**.

### Overview
| Item | Verdict |
|---|---|
| Dashboard | Keep — but rebuild (§5). |

### Intake — remove the whole section
| Item | Verdict | Why |
|---|---|---|
| Dashboard (`/admin/intake`) | **Remove** | The intake agent's inbox, and a second "Dashboard". Oversight = SLA tile + intake report. |
| Lister Verification | **Remove** | Chase queue for intake/advisors. Not oversight. |
| Intake Settings | **Fold** into System Config | Pure configuration (SLA, hours). `SystemConfigForm` doesn't duplicate those fields (verified), so this is a relocation. |

### Organization
| Item | Verdict |
|---|---|
| Geography | Keep |
| Administrators | Keep, **rename Staff** (page lists city/subcity admin, finance, intake, advisor). |
| Tenants | Keep |

### Marketplace (12)
| Item | Verdict | Why |
|---|---|---|
| Requirements, Offers, Showings | Keep | Core oversight, scoped lists exist. |
| Customers | **Remove** | PII-heavy CRM; a super admin reaches a customer through a requirement/offer detail. `customer.merge`/`set_status` stay available from the detail page. Judgement. |
| Schedule | **Remove** | Per-person field calendar; Showings is the oversight view. The code comment shows it was added to fix a missing link, not for a super-admin job. |
| Activity | **Remove** | Dead (B1); an activity feed is a worklist artefact. |
| Listings | Keep | Boost Requests already a tab (`ListingTabs`). |
| Listing Reports | **Fold** into Listings tab bar | Same subject (flagged listings). |
| Brokers | Keep | Applications already a tab (`BrokerTabs`). |
| Transactions | Keep → Money | |
| Agreement Codes | Keep → Money | Code custody is a deal control. |
| Disputes | Keep | |
| *Reservation Conflicts* | **Add** | Page + `reservation_conflict.resolve` exist, super_admin = YES, but no link (verified by grep). |

### Finance (7)
| Item | Verdict | Why |
|---|---|---|
| Commissions | **Remove** | Settlement queue; super_admin is read-only there (`canSettle` = city_finance only). The Commissions report covers viewing. |
| Pending Deals | **Remove** | Dead (B2). |
| Verifications | Keep | `deal.verify` = "manual override" for super admin. |
| Payouts | Keep | |
| Adjustments, Reconciliation | **Remove** | city_finance's daily work. Super admin keeps route access as backstop. |
| Lease Contracts | **Move** to Money | Contract management, not finance. |

### System (9)
| Item | Verdict | Why |
|---|---|---|
| Commission Rules + Commission Overrides | **Merge** → one "Commission" entry, Overrides as a tab (`/commission/proposals`). | Two entries for one subject; "Overrides" reads like a settings page but is a review queue. |
| Reports | Keep | Hub already lists all 7 reports. |
| Requirement Funnel, Intake Performance | **Remove** | Duplicates of hub cards. |
| Audit Logs | Keep | |
| Notifications | Keep, **rename Notification Log** | It's an SMS/email delivery log, not an inbox. |
| System Config | Keep | Hosts Boost Pricing, Payment Accounts, Intake. |
| Settings | **Move** to profile footer | Personal account settings for all roles; sitting next to System Config invites confusion. Its other hub cards just duplicate System Config. |

Cosmetic: `Shield` icon reused (Brokers, Administrators); `CreditCard` reused (Transactions, Payouts, My Ledger); `Banknote` reused.

---

## 4. Permission model — decide, don't inherit

`permissions.ts` makes `super_admin` **YES** on most CRM writes (`customer.update`, `requirement.qualify/assign`, `showing.book`,
`activity.log`, `follow_up.schedule`, `offer.property_side_respond` "on behalf", `offer.ghost_call`, `lister_task.resolve`…) while `NEVER`
for showing execution and agreement capture, and "✓ support" for `deal.close`. `CLAUDE.md` says authority "comes from relationship,
not role". For CRM work, the matrix quietly makes super admin a full agent. Recommendation (judgement): **narrow super admin to
oversight + intervention** — keep reassign, cancel, merge, set_status, resolve conflict, verify/override, flag bypass; **drop** the
day-to-day agent writes (qualify, book showing, log activity, schedule follow-up, property-side "on behalf" responses, lister tasks).
This reduces the blast radius of the most-privileged account and matches the removal of their worklists from the nav. It's a
matrix change and needs allow + deny tests per row (CLAUDE.md), and the SQL `SECURITY DEFINER` side must be checked separately — the
mobile RPCs may have their own role checks. Needs owner sign-off (D1).

---

## 5. Missing / needs updating

1. **Dashboard** is the generic grid; only city_admin gets a section. Super admin needs: per-city rollup, needs-attention list
   (conflicts, over-SLA intake, pending verifications/payouts, open disputes, advisors blocked), money totals.
2. **Tiles are inert** except two. Active Listings, Pending Verifications, Renewals, Intake SLA, Payouts, Closed Deals, Disputes need links.
3. **Reservation Conflicts** unreachable; no count tile.
4. **No platform-health view**: 12 cron jobs, notification retry queue, R2/Redis. Only delivery logs exist. Super admin is who gets paged.
5. **No staff access view**: no active sessions, no 2FA status; `REQUIRE_2FA` is off by default (commit `3ddd570`), so the most
   privileged role is optional-2FA. Recommend mandatory 2FA for super_admin regardless of the global flag.
6. **System Config**: edits commission %, anti-leakage threshold, boost cap with no change history or confirm step seen (form
   reviewed only by grep). Show last-changed-by/at, and confirm on money knobs.
7. **Audit log completeness** — not verified that config/commission-rule/role changes write audit rows. Check before relying on it.
8. **Settings hub** duplicates System for super admin (3 of 4 cards).
9. **Labels hard-coded English** in `sidebar-nav.ts`; `am` locale shows English.

---

## 6. Proposed sidebar (super_admin)

```
Overview
  Dashboard

Organization
  Geography
  Staff
  Tenants

Marketplace
  Listings            (tabs: Listings · Boost Requests · Reports)
  Brokers             (tabs: Brokers · Applications)
  Requirements
  Offers
  Showings
  Disputes
  Reservation Conflicts

Money
  Transactions
  Verifications
  Payouts
  Agreement Codes
  Lease Contracts

System
  Commission          (tabs: Rules · Override Requests)
  Reports
  Audit Logs
  Notification Log
  System Config       (tabs: Platform · Boost Pricing · Payment Accounts · Intake)

Footer: profile → Account settings · Sign out
```

**35 → 21 entries**, 5 sections, none over 7 items, no dead links, no duplicate destinations. Removed routes stay reachable
by URL (`/admin/intake`, `/admin/schedule`, `/admin/customers`, finance adjustments/reconciliation/commissions, lister-verification) —
only the advertising changes; route rules are not loosened or tightened by this.

## 7. Not verified
- No runtime pass of any page as a real super_admin.
- Whether `/admin/legacy`, `/admin/agreements/new`, `/admin/listings/new` should be super-admin reachable.
- Cron/job-status data source for a health page (apps/api exposes `/internal/cron/*` but no read-side was checked).
- Mobile RPC role checks (see §4).
