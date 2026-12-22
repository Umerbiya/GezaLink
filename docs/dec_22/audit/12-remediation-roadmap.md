# 12. Remediation roadmap

| Order | Group | Items | Priority | Depends on | Size | Regression risk |
|---|---|---|---|---|---|---|
| 1 | Critical fixes + security | SEC-01, TEST-01, SEC-02 | P0 | none | S-M | low (no current caller) |
| 2 | Reliability and baseline | REL-01, CI-01, OPS-01, DEP-01 | P2 | none | S | low |
| 3 | Cross-application and UX | BIZ-01, WEB-01, COPY-01, WEB-02 | P1 | owner decision; 1 before opening publishing | M-L | medium (auth) |
| 4 | Business logic (payments) | PAY-01 | P2 | before `v2_billing` | M | low |
| - | Performance, cleanup | dec-13 R6.4, R8.x | P4 | store release | M | - |

No database-model or performance stage is proposed: no new finding justifies one. Files and steps per item are in [the plan](../implementation_plan/README.md).
