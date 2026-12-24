# Implementation plan (dec-23)

Finding IDs are explained in the [audit report](../audit_report.md).

| Phase | Goal | Fixes | Needs from the owner |
|---|---|---|---|
| [1](phase-1-navigation-and-layout.md) | No link leads to a dead page, and account pages fit a phone | ACC-01 to ACC-07, QA-6 | nothing |
| [2](phase-2-add-listing-on-web.md) | Members can publish on the web | BIZ-01, WEB-01 | go-ahead to release and switch on |
| [3](phase-3-verification-on-web.md) | ID and licence upload on the web | WEB-02 | a moderator to work the queue |
| [4](phase-4-orders-and-billing-pages.md) | Orders can be found again, billing pages read correctly | PAY-01, ACC-08 to ACC-10 | nothing |
| [5](phase-5-app-parity.md) | The app matches | APP-01 to APP-06, ACC-06 in the app | a new build, a test phone |
| [6](phase-6-switch-billing-on.md) | My plan, Invoices and Pricing go live | BILL-01 to BILL-03 | prices, plan terms, bank accounts |

Progress is in [STATUS.md](../STATUS.md); prompts are in [PROMPT.md](../PROMPT.md).

**Order:** 1, then 2. Phase 3 can follow at any time. 4 and 5 must be finished before 6.

Phases 2, 3 and 4 replace stages 3 and 4 of the [dec-22 plan](../../dec_22/implementation_plan/README.md), which had the same work with less detail.

## Rules for every phase

- Write a test that fails first. `pnpm type-check`, lint and the touched package's tests pass at the end.
- Database tests run against a throwaway local Postgres, never with the root `.env` (it is production).
- New text goes into both `en.json` and `am.json`. The Amharic needs a native speaker's read.
- A page and every link to it ask the same flags.
- Nothing here needs a migration. If one appears, its folder must sort after `20261231130000_v2_no_pending_phone`.
- Production changes, flags included, need the owner's go-ahead each time.
