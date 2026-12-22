# 11. Master issue register

| ID | Issue | Category | Severity | Class | Apps | Evidence | Recommendation | Plan |
|---|---|---|---|---|---|---|---|---|
| SEC-01 | v1 writes bypass review, checks, fee, ranking | Security / business | P0 | Confirmed Bug | API, DB | [06](06-security-audit.md), reproduced | stub them | 1.1, 1.2 |
| BIZ-01 | No self-serve publishing in production | Business | P1 | Needs Verification (flags from deploy log) | web, app | `release_runbook.md` F.8, F.13; `site-config.ts:38-46` | owner decides the launch path | 3.1, 3.4 |
| WEB-01 | No phone verification on web | Cross-app | P1 | Confirmed Missing Feature | web | [03](03-cross-application-consistency.md) | add it | 3.2 |
| WEB-02 | No verification submission on web | Cross-app | P2 | Confirmed Missing Feature | web | no `submitVerification` caller | add before the flag | 3.5 |
| PAY-01 | No orders list; boost orders duplicate | Business | P2 | Confirmed Bug (latent, billing off) | all | `boosts.ts:336`; `/me/orders` unused | list + reuse | 4.1, 4.2 |
| CI-01 | Legacy sweep fails at HEAD | Quality | P2 | Confirmed Bug | repo | run output | fix hit, update pins | 2.2 |
| REL-01 | Unpushed commits; uncommitted Google fix | Reliability | P2 | Architectural Risk | API, app | `git status` | commit, push, verify sign-in | 2.1 |
| TEST-01 | Nothing fails when a retired write stays open | Testing | P2 | Technical Debt | API, DB | [10](10-test-coverage-and-verification.md) | allow-list test | 1.3 |
| OPS-01 | Production alerting not connected (carried) | Operations | P2 | Confirmed (per runbook) | scheduler | `release_runbook.md:1110` | set webhook | 2.3 |
| SEC-02 | Avatar accepts any URL | Security | P3 | Confirmed Bug (by source) | API, app | baseline `:1874` | validate key | 1.4 |
| COPY-01 | Contact-gate copy outdated | UX | P3 | Confirmed Inconsistency | web, app | `en.json:286,2180` | reword en and am | 3.3 |
| DEP-01 | Dependency advisories | Security | P3 | Needs Verification | all | `pnpm audit` | triage | 2.4 |
| DOC-01 | CLAUDE.md says reveal needs a verified phone; portal lint note | Docs | P3 | Technical Debt | repo | `CLAUDE.md` S5.4 vs `_can_reach_lister` | fold into dec-13 R7.1 | 3.3 |
| CLN-01 | v1 stubs still routed (carried AUD-016) | Cleanup | P4 | Technical Debt | API | [09](09-removal-and-simplification.md) | dec-13 R6.4 | (dec-13) |
| CLN-02 | Unpaged legacy feed | Performance | P4 | Potential Issue | API | `direct-reads.ts` | remove with R6.4 | (dec-13) |

**Still open in dec-13, not re-planned here:** AUD-001/019 (R5.3 exit gates), AUD-014, AUD-022, AUD-023 (R7.1), AUD-026/027 (R6.5), R8.3.
