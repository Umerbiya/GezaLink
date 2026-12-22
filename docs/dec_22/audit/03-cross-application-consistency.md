# 03. Cross-application consistency

| ID | Feature | Apps | Expected | Actual | Evidence | Impact | Correction |
|---|---|---|---|---|---|---|---|
| SEC-01 | Listing edit | API v1 vs web/app | One set of rules | v1 routes write without them | see [06](06-security-audit.md) | moderation and revenue bypass | stub the v1 writes |
| WEB-01 | Phone verification | web vs app | Both can verify | Web only verifies during phone sign-up; dashboard says "use the app" | `(public)/(member)/dashboard/page.tsx:110-118`; no phone screen under `(member)/account`; app: `marketplace-app/src/app/verify-phone.tsx` | email and Google users cannot submit a listing on web | add the web flow |
| WEB-02 | Identity / licence | web vs app vs admin | Submit where you list | Only the app submits; admin reviews | no caller of `submitVerification` under `apps/portal` | web agencies cannot get a trust badge | add a web upload screen before `v2_verification` |
| PAY-01 | Orders | all | Buyer can return to an unpaid order | No list anywhere | `billing.listMyOrders` has no consumer; `deep-link.ts:42` | lost or duplicate orders | orders list, reuse open order |
| COPY-01 | Contact gate | web, app | Copy matches the rule | Rule is "verified phone **or** email"; copy says "verify your phone in the Gezalink app" (which is unpublished) | `messages/en.json:286,2180`; `_can_reach_lister` | a user with an unverified email is sent to an app they cannot get | mention email |
| (carried) | Agency directory, reduced-price shelf | app | parity or a decision | not built | `docs/nov_30/stage_6_status.md:197,220` | minor | product decision |

**Checked and consistent:** enums and contract types (generated; freshness tests pass), offer, viewing, contact, message-safety, ranking and wizard rules (shared fixtures pass on both sides), notification deep links (generated fixture passes).
