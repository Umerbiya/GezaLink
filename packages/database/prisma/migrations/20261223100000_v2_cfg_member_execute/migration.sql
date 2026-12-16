-- dec-13 R5.3, finding F2 (reopens S4.4): `_cfg(text)` must be executable by `authenticated` and `anon`.
--
-- `_cfg` is the SECURITY DEFINER read of the whitelisted numeric settings in `system_configuration` (VAT rate, billing_enforce,
-- the free-window length, the Premium and Featured slot counts, the spot-check rate, ...). None of them is a secret, and
-- `GET /v1/config` already publishes `billing_enforce`. The member-side services read it from inside `withUser`, as the member:
-- `posting-fee.ts`, `boosts.ts`, `catalog.ts`, `entitlements.ts`, `checks/facts.ts`, the search's Premium and Featured counts,
-- and the SECURITY INVOKER function `_offer_response_interval`.
--
-- The baseline revokes `_cfg` from `anon` and `authenticated` by name (a copy of production's ACL). On a database built by CI the
-- function keeps its default PUBLIC execute, so every test passed through PUBLIC. Production has no PUBLIC execute on it (its ACL
-- was {gezalink_owner, service_role}), so a member's submit-plan, submit, boost sheet and VAT quote failed with 42501. Found on
-- staging, a production-derived database, by the R5.3 gate; verified read only against production with
-- has_function_privilege('authenticated', '_cfg(text)', 'EXECUTE') = false.
--
-- The grant is explicit, so it does not depend on PUBLIC. Idempotent: a GRANT already held is a no-op.

GRANT EXECUTE ON FUNCTION public._cfg(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public._cfg(text) TO service_role;
