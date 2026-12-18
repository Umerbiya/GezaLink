# Stage 7: hardening and launch (switch on monetization)

Goal: v2 is complete in production, paid features are live and the old surface is fully gone. Release **R-E**.

## S7.1 Security review

- Authorization: matrix coverage report (every key has allow and deny tests). An IDOR sweep of every `:id` endpoint (conversations, orders, invoices, verifications, receipts) using a second user's token.
- Storage: every private prefix (`receipts/`, `verifications/`, `messages/`, `invoices/`) is presign-only. `bucketForKey` routing test updated for the new prefixes.
- Money: concurrency tests repeated against production-like data. Financial tables have no `UPDATE`/`DELETE` grants beyond the transitions.
- Abuse: rate limits on chat, reveals, offers, sign-up and OTP. Captcha (Turnstile) on sign-up if OTP abuse is seen.
- Dependency audit, secrets audit, CSP update (new presigned hosts).

## S7.2 Performance and reliability

- Load test (k6) on staging: search with the Premium strip, the listing detail, SSE with 2,000 concurrent connections, the message send path. Targets: p95 search < 400 ms, p95 send < 250 ms.
- Index review (`EXPLAIN` on the ranking and inbox queries). Partition maintenance for `listing_events`.
- Backups and a restore drill (`restore-drill.sh`). Advisory-lock cron health alerts.

## S7.3 Remove compatibility shims

> **Re-sequenced (dec-13 R6.4, 2026-12-18): S7.3 runs AFTER S7.4**, not before it. The shims exist for installed builds, and an installed build stops needing them only once the store release (S7.4, built as dec-13 R6.2) is the `min_supported_version` floor and 14 days have passed with no v1 call from a supported version. The original order (S7.3, then S7.4) could not satisfy its own condition. Gate and evidence: `docs/dec_13/implementation_plan/stage-6-launch-completion.md` R6.4, `docs/nov_30/stage_7_status.md` (S7.3).


- Once `min_supported_version` covers v2 for 14 days: delete the 410 stubs, the remaining `http-map` entries, the old generator path (R7) if it is now empty, and the `deal_*` columns on `mobile_listings`.
- Final legacy sweep. `archive_v1` stays (read-only). A retention decision on it is recorded for 12 months later.

## S7.4 Store releases and communication

- marketplace-app: store listing refresh (screenshots for lister flows, inbox, badges), release notes in both languages, then raise `min_supported_version`.
- Notify users, especially existing listers: what's new, the free launch window end date (Q4), pricing, how verification works.
- Help center and safety tips published.

## S7.5 Switch on monetization (D19)

Preconditions: Q1 prices set and approved, Q2 VAT confirmed, bank accounts live, Finance trained on the runbook, at least 2 Finance and 2 Moderator staff accounts.

Sequence:
1. `v2_billing`, `v2_boosts`, `v2_subscriptions` on, while `billing_enforce` is still false. Boosts and plans go on sale and posting stays free (the remainder of the free window).
2. T-14 and T-3 days: notify listers that posting fees start on date D.
3. Day D: `billing_enforce = true`. Migrated listings keep their `migration` slots until the grace ends (Q4).
4. Monitor daily for 2 weeks: payment queue SLA, conversion from draft to paid, abandoned orders, support tickets. Adjust prices through the catalog (new version), never by hotfix.

## S7.6 Close-out

- `stage_7_status.md`, plus a final v2 summary in `docs/nov_30/README.md`.
- CLAUDE.md fully rewritten for v2 (repo overview, roles, domain, mobile, env vars: no partner-app, no workflow). Memory index updated.
- Roadmap handoff: Chapa/Telebirr adapter, agency team seats, coupons, a third language.

## Launch gate

- [ ] Security review findings closed or accepted in writing.
- [ ] Load test targets met.
- [ ] No v1 endpoint calls in 7 days of `v1-endpoint-usage.sh`.
- [ ] Billing switched on. First 50 real payments confirmed within SLA.
