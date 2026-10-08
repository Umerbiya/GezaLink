-- Synthetic PRE-Stage-5 legacy CRM rows for scripts/__tests__/backfill-workflow-v2.test.ts.
-- Loaded into a scratch clone of a database that still has the legacy tables (the
-- Stage 5.2 rehearsal template). Fixed UUIDs so the test can assert on specific rows.
-- No real person: every name and number below is invented.
--
--   people     adv1 / adv2 advisors, tenant1 / tenant2, owner, subadmin, intake (call_center_agent)
--   leads      ld1 + ld2: one person (same phone), one rent purpose -> ONE requirement
--              ld3: a different person, closed
--              ld1's advisor was reassigned adv1 -> adv2 (audit_logs.lead_advisor_reassigned)
--   attempts   ca1 pending, ca2 converted to ld1, ca3 expired, ca4 unreachable
--   others     offers (lead-keyed + lead-less), showing, agreement, deal, lister task,
--              callback, offer_advisor_action, lead_submission_log

\set ON_ERROR_STOP on

INSERT INTO profiles (id, full_name, role, assignment_status, phone_number) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Fixture Advisor One', 'advisor', 'active', NULL),
  ('a0000000-0000-4000-8000-000000000002', 'Fixture Advisor Two', 'advisor', 'active', NULL),
  ('a0000000-0000-4000-8000-000000000011', 'Fixture Tenant One', 'tenant', 'active', '+251911000001'),
  ('a0000000-0000-4000-8000-000000000012', 'Fixture Tenant Two', 'tenant', 'active', '+251911000002'),
  ('a0000000-0000-4000-8000-000000000021', 'Fixture Owner', 'tenant', 'active', '+251911000021'),
  ('a0000000-0000-4000-8000-000000000031', 'Fixture SubCity Admin', 'subcity_admin', 'active', NULL),
  ('a0000000-0000-4000-8000-000000000041', 'Fixture Intake', 'call_center_agent', 'active', NULL);

INSERT INTO cities (id, name) VALUES ('c0000000-0000-4000-8000-000000000001', 'Fixture City');
INSERT INTO sub_cities (id, city_id, name) VALUES
  ('c0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'Fixture Sub');

INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'active'),
  ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'active');
INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id, assignment_status) VALUES
  ('a0000000-0000-4000-8000-000000000031', 'c0000000-0000-4000-8000-000000000002', 'active');

INSERT INTO listings (id, title, price, property_type, purpose, sub_city_id, listing_source, owner_id, updated_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Fixture Listing A', 10000, 'apartment', 'rent',
   'c0000000-0000-4000-8000-000000000002', 'owner_self_listed', 'a0000000-0000-4000-8000-000000000021', now()),
  ('b0000000-0000-4000-8000-000000000002', 'Fixture Listing B', 12000, 'apartment', 'rent',
   'c0000000-0000-4000-8000-000000000002', 'owner_self_listed', 'a0000000-0000-4000-8000-000000000021', now());

-- ---- leads --------------------------------------------------------------
INSERT INTO leads (id, listing_id, prospect_name, prospect_contact, message, authenticated_prospect_id,
                   status, source, tc_accepted_at, created_at, owning_advisor_id, city_id, sub_city_id,
                   qualified_at, qualified_by_id, occupant_count, qualification_notes, budget_confirmed)
VALUES
  ('d0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Fixture Tenant One',
   '0911000001', 'interested', 'a0000000-0000-4000-8000-000000000011', 'qualified', 'contact',
   now() - interval '20 days', now() - interval '20 days', 'a0000000-0000-4000-8000-000000000002',
   'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
   now() - interval '19 days', 'a0000000-0000-4000-8000-000000000041', 2, 'wants two bedrooms', true),
  ('d0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'Fixture Tenant One',
   '0911000001', 'also this one', NULL, 'new', 'contact',
   now() - interval '10 days', now() - interval '10 days', NULL,
   'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', NULL, NULL, NULL, NULL, false);
INSERT INTO leads (id, listing_id, prospect_name, prospect_contact, message, status, source, tc_accepted_at,
                   created_at, closure_reason, closure_note, closed_at, closed_by_id, city_id, sub_city_id)
VALUES
  ('d0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Fixture Stranger',
   '0911000003', 'asked once', 'archived', 'contact', now() - interval '30 days', now() - interval '30 days',
   'not_interested', NULL, now() - interval '25 days', 'a0000000-0000-4000-8000-000000000041',
   'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002');

-- ld1 started with adv1 and was handed to adv2 (the only record of the first owner).
INSERT INTO audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note, created_at) VALUES
  ('lead_advisor_reassigned', 'lead', 'd0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000031',
   '{"owning_advisor_id": "a0000000-0000-4000-8000-000000000001"}',
   '{"owning_advisor_id": "a0000000-0000-4000-8000-000000000002"}',
   'workload', now() - interval '15 days');

-- ---- contact attempts ----------------------------------------------------
INSERT INTO contact_attempts (id, listing_id, prospect_contact, device_id, authenticated_prospect_id, status,
                              expires_at, converted_lead_id, converted_at, created_at) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', NULL, 'device-ca1', NULL,
   'pending', now() + interval '1 day', NULL, NULL, now() - interval '1 day'),
  ('e0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', '0911000001', 'device-ca2',
   'a0000000-0000-4000-8000-000000000011', 'converted', now() - interval '19 days',
   'd0000000-0000-4000-8000-000000000001', now() - interval '20 days', now() - interval '21 days'),
  ('e0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', NULL, 'device-ca3', NULL,
   'expired', now() - interval '5 days', NULL, NULL, now() - interval '12 days'),
  ('e0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', '0911000004', 'device-ca4', NULL,
   'unreachable', now() - interval '3 days', NULL, NULL, now() - interval '8 days');

-- ---- offers: one lead-keyed, one lead-less -------------------------------
INSERT INTO offers (id, listing_id, tenant_id, occupant_count, move_in_date, initial_amount, current_amount,
                    status, last_actor_role, lead_id, created_at, updated_at) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000011', 2, current_date + 30, 9500, 9500, 'awaiting_owner', 'tenant',
   'd0000000-0000-4000-8000-000000000001', now() - interval '5 days', now() - interval '5 days'),
  ('f0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002',
   'a0000000-0000-4000-8000-000000000012', 1, current_date + 40, 11000, 11000, 'awaiting_owner', 'tenant',
   NULL, now() - interval '4 days', now() - interval '4 days');
INSERT INTO offer_events (offer_id, actor_id, actor_role, type, amount, created_at) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000011', 'tenant', 'offer', 9500,
   now() - interval '5 days');

-- ---- showing -------------------------------------------------------------
INSERT INTO showing_requests (id, listing_id, client_id, lead_id, status, scheduled_at, created_at, updated_at,
                              city_id, sub_city_id) VALUES
  ('90000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000001', 'requested',
   NULL, now() - interval '6 days', now() - interval '6 days',
   'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002');

-- ---- an agreement keyed to the lead, and a pre-rewrite deal ---------------
INSERT INTO agreements (id, listing_id, lead_id, status, filled_by_id, tenant_name, tenant_phone, owner_name,
                        agreed_amount, created_at, updated_at) VALUES
  ('94000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001', 'draft', 'a0000000-0000-4000-8000-000000000002',
   'Fixture Tenant One', '0911000001', 'Fixture Owner', 9500, now() - interval '2 days', now() - interval '2 days');
INSERT INTO listing_transactions (id, listing_id, closing_price, closed_at, executed_by_id, listing_source,
                                  lead_id, verification_status) VALUES
  ('95000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 11000,
   '2026-09-01T00:00:00Z', 'a0000000-0000-4000-8000-000000000002', 'owner_self_listed',
   'd0000000-0000-4000-8000-000000000003', 'pending_financial_verification');

-- ---- lister task, offer advisor action, submission log -----------
INSERT INTO lister_verification_tasks (id, listing_id, trigger, lead_id, sla_due_at, updated_at) VALUES
  ('91000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'availability_check',
   'd0000000-0000-4000-8000-000000000001', now() + interval '1 day', now());

INSERT INTO lead_submission_log (id, ip, device_id, phone, listing_id, created_at) VALUES
  ('92000000-0000-4000-8000-000000000001', '203.0.113.7', 'device-ca1', '0911000001',
   'b0000000-0000-4000-8000-000000000001', now() - interval '20 days');

INSERT INTO offer_advisor_actions (id, offer_id, advisor_id, type, note, created_at) VALUES
  ('93000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000002', 'note', 'owner said next week', now() - interval '3 days');
