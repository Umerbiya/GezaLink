# Implementation plan (dec-22)

Four stages, only for findings in the [register](../audit/11-master-issue-register.md). Work already tracked by dec-13 stays there.

| Stage | Theme | Phases | When |
|---|---|---|---|
| [1](stage-1-close-v1-writes.md) | Close the v1 write paths | 1.1-1.4 | now |
| [2](stage-2-baseline.md) | Push, CI, alerting, dependencies | 2.1-2.4 | now, parallel to 1 |
| [3](stage-3-publishing-journey.md) | Publishing journey across web and app | 3.1-3.5 | before switching the wizard on |
| [4](stage-4-orders.md) | Orders, before billing | 4.1-4.2 | before `v2_billing` |

Rules for every phase: a test that fails first; `pnpm type-check` and the touched package's tests pass (database tests against a scratch Postgres, never the root `.env`); new migration folders sort after `20261230100000_v2_contact_email_verified`; production actions need the owner's go-ahead.
