# 04. Business logic

## Incorrect workflows (all via SEC-01)

| Rule the product states | How v1 breaks it | Verified |
|---|---|---|
| A material edit to a live listing is reviewed (`listing_revisions`) | `owner_update_listing` updates the row; 0 revisions written | reproduced |
| Text policy runs on every live edit (dec-13 R3.4) | a title with a phone number stayed `active` | reproduced |
| Submitting needs a verified phone, six checks, and a posting fee when billing is on | `owner_submit_listing` moved to `pending_review` with no verified phone, `billing_enforce` true, and no review job | reproduced |
| Moving up the ranking is the paid Refresh boost, once per 24 h | `owner_renew_listing` sets `ranked_at = now()`, no boost, no limit | reproduced |
| A photo change over the threshold waits for a moderator (R3.5) | `owner_delete_listing_media` deletes live photos directly | by source |

The status guard itself works: every v1 status move still goes through `_transition_listing`.

## Other rule gaps

- **PAY-01.** `openBoostOrder` (`modules/billing/boosts.ts:336`) does not look for an open order for the same listing and product, so a second click path creates a second payable order. Subscriptions do reuse theirs (`openOrderFor`). Latent while `v2_billing` is off.
- **BIZ-01.** With the current production flags, supply can only come from staff action or the unpublished app.

## Commission, customers, requirements, advisors, deals

Not applicable. The platform takes no part in the deal and charges no commission. No code path for them remains (the legacy sweep guards the vocabulary; its current failure is CI-01, a count drift, not a returned feature).

## Checked, no issue found

Lifecycle guard graph, offer/viewing turn rules and concurrency, entitlement consumption, invoice numbering, reveal limits: covered by database tests that pass (4,274 in `packages/api`).
