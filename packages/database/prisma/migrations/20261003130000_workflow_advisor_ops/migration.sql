-- Workflow rewrite, Phase 2.5: advisor operations
-- (docs/new/implementation_plan/stage-2.md §Phase 2.5).
--
-- What this migration adds, and why it is SQL rather than TypeScript:
--
--   _requirement_advisor_candidates   the ONE definition of the advisor tiers:
--                                     continuity, sub-city, city, platform —
--                                     with each candidate's live load
--   resolve_requirement_advisor       REWRITTEN onto it (same signature, same
--                                     behaviour, no second copy of the tiers)
--
-- -------------------------------------------------------------------------
-- Deviation: §2.5 names no SQL at all, and this adds one function.
-- -------------------------------------------------------------------------
-- §2.5 asks `listCandidateAdvisors(requirementId, actor)` for "the same tiers
-- as the resolver, INCLUDING the platform tier", citing the empty-picker defect
-- in docs/crm/03 §4: `advisor-ownership.ts#listCandidateAdvisors` queried only
-- the listing's city and never fell through to the platform tier that
-- `resolve_offer_advisor` itself supports, so a city with no provisioned
-- advisors showed an empty override picker while the automatic resolver would
-- have found somebody. "Resolver by default, override with a mandatory reason"
-- is only true if both see the same candidate universe.
--
-- There were two ways to get that. Re-express the resolver's CTE in Prisma or
-- in a hand-written `$queryRaw`, which is the second implementation of advisor
-- assignment that the third-order review §15 explicitly ruled out and that
-- produced the defect in the first place. Or extract the candidate set so the
-- picker and the resolver read the same rows. This takes the second route, and
-- it is the same move Phase 2.4 made for criteria coercion: extract the rules,
-- rewrite the existing function onto them, keep one copy
-- (`runbook.md` §Phase 2.4 deviation 1).
--
-- `resolve_requirement_advisor` is REPLACED rather than left alone for exactly
-- that reason — leaving it would have kept the two copies this avoids. Its
-- signature, volatility, security and grants are unchanged, so CREATE OR
-- REPLACE preserves the EXECUTE grant Phase 1.7 made.
--
-- -------------------------------------------------------------------------
-- What the tiers are, verbatim from Phase 1.7's resolver
-- -------------------------------------------------------------------------
--   0  continuity  — already owns another LIVE requirement of this customer
--   1  sub-city    — assigned to the requirement's primary sub-city
--   2  city        — assigned to a sub-city of the requirement's city
--   3  platform    — any active advisor anywhere
-- An advisor qualifies for several tiers at once (a sub-city advisor is also a
-- city advisor and a platform advisor); `min(tier)` is their standing, which is
-- what `ORDER BY tier` in the old single-statement form computed implicitly.
--
-- `advisor_load` is the advisor's count of live requirements (`new`, `qualifying`,
-- `active`, `paused`), platform-wide — the resolver's own tiebreak. It is
-- returned rather than only ordered by, because the picker shows it: "resolver
-- by default, override with a reason" is a decision a human can only make
-- with the number the resolver used.
--
-- The `random()` tiebreak stays in `resolve_requirement_advisor`, not here: a
-- picker that reordered itself on every render would be unusable, so this
-- function orders deterministically (tier, load, name) and the automatic
-- resolver adds the jitter that stops the same least-loaded advisor taking
-- every new brief.
--
-- -------------------------------------------------------------------------
-- Checked against infra/postgres/extracted/
-- -------------------------------------------------------------------------
--   - `_requirement_advisor_candidates` does not exist (functions-index.txt);
--   - `resolve_requirement_advisor(uuid)` is Phase 1.7's and is replaced with
--     the same signature, so its grants survive the REPLACE;
--   - no entry is added to apps/api's http-map.ts: both are `service_role`
--     only and neither is reachable from a mobile client.

-- ===========================================================================
-- _requirement_advisor_candidates — the one tier definition
-- ===========================================================================

CREATE OR REPLACE FUNCTION public._requirement_advisor_candidates(p_requirement uuid)
RETURNS TABLE (advisor_id uuid, advisor_tier integer, advisor_load integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req record;
BEGIN
  SELECT r.id, r.customer_id, r.city_id, r.primary_sub_city_id INTO v_req
    FROM public.property_requirements r WHERE r.id = p_requirement;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  WITH advisors AS (
    SELECT p.id, p.full_name, ap.assigned_sub_city_id, sc.city_id
      FROM public.profiles p
      JOIN public.advisor_profiles ap ON ap.id = p.id
      JOIN public.sub_cities sc ON sc.id = ap.assigned_sub_city_id
     WHERE p.role = 'advisor' AND p.assignment_status = 'active' AND p.deleted_at IS NULL
       AND ap.assignment_status = 'active'
  ),
  candidates AS (
    SELECT a.id, 0 AS tier FROM advisors a
     WHERE EXISTS (SELECT 1 FROM public.property_requirements o
                    WHERE o.customer_id = v_req.customer_id AND o.id <> v_req.id
                      AND o.current_advisor_id = a.id
                      AND o.status IN ('new', 'qualifying', 'active', 'paused'))
    UNION ALL
    SELECT a.id, 1 FROM advisors a WHERE a.assigned_sub_city_id = v_req.primary_sub_city_id
    UNION ALL
    SELECT a.id, 2 FROM advisors a WHERE a.city_id = v_req.city_id
    UNION ALL
    SELECT a.id, 3 FROM advisors a
  ),
  loads AS (
    SELECT o.current_advisor_id AS id, count(*)::int AS n
      FROM public.property_requirements o
     WHERE o.status IN ('new', 'qualifying', 'active', 'paused') AND o.current_advisor_id IS NOT NULL
     GROUP BY o.current_advisor_id
  )
  SELECT c.id, min(c.tier)::int, coalesce(max(l.n), 0)::int
    FROM candidates c
    JOIN advisors a ON a.id = c.id
    LEFT JOIN loads l ON l.id = c.id
   GROUP BY c.id, a.full_name
   ORDER BY min(c.tier), coalesce(max(l.n), 0), a.full_name;
END
$$;

COMMENT ON FUNCTION public._requirement_advisor_candidates(uuid) IS
  'Phase 2.5: every active advisor eligible for a requirement, with their best '
  'tier (0 continuity, 1 sub-city, 2 city, 3 platform) and their live-requirement '
  'load. The ONE tier definition: resolve_requirement_advisor picks from this, '
  'and domain/assignment.ts#listCandidateAdvisors renders it. service_role only.';

-- ===========================================================================
-- resolve_requirement_advisor — rewritten onto the candidates, nothing else
-- changed. Same signature, so Phase 1.7's grants survive.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.resolve_requirement_advisor(p_requirement uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result uuid;
BEGIN
  -- `_requirement_advisor_candidates` raises requirement_not_found for an
  -- unknown id, which is the behaviour Phase 1.7 had.
  SELECT c.advisor_id INTO v_result
    FROM public._requirement_advisor_candidates(p_requirement) c
   ORDER BY c.advisor_tier, c.advisor_load, random()
   LIMIT 1;
  RETURN v_result;
END
$$;

COMMENT ON FUNCTION public.resolve_requirement_advisor(uuid) IS
  'Phase 1.7, rewritten in 2.5 onto _requirement_advisor_candidates: the tiered '
  'advisor pick (continuity, sub-city, city, platform) with a least-loaded, '
  'randomised tiebreak. NULL when no advisor is active at all.';

-- ===========================================================================
-- RBAC — service_role only, like every other `_*` core function (Phase 1.7)
-- ===========================================================================

REVOKE ALL ON FUNCTION public._requirement_advisor_candidates(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public._requirement_advisor_candidates(uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public.resolve_requirement_advisor(uuid) OWNER TO gezalink_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._requirement_advisor_candidates(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.resolve_requirement_advisor(uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public._requirement_advisor_candidates(uuid) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public._requirement_advisor_candidates(uuid) FROM authenticated;
  END IF;
END
$$;

-- The two must agree: a resolver that could pick somebody the picker never
-- offers is the defect this phase closes.
DO $$
BEGIN
  IF to_regproc('public._requirement_advisor_candidates') IS NULL
     OR to_regproc('public.resolve_requirement_advisor') IS NULL THEN
    RAISE EXCEPTION 'phase 2.5: expected both advisor functions';
  END IF;
END
$$;
