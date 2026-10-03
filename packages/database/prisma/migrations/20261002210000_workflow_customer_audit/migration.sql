-- Workflow rewrite, Phase 2.2: the two AuditAction values customer operations write
-- (docs/new/implementation_plan/stage-2.md §Phase 2.2).
--
-- Phase 1.7 added the values its OWN functions write (`customer_merge_review`,
-- `customer_status_changed`). These two are written by `domain/customers.ts`:
--
--   customer_updated  updateCustomer / addCustomerContact / removeCustomerContact.
--                     One action for all three, because §2.1's matrix row is one
--                     grant ("customer.update (name, contacts, prefs)") and the
--                     diff in new_value says which of the three it was. A separate
--                     value per field would make the audit read as three unrelated
--                     capabilities when it is one.
--   customer_merged   mergeCustomers. The `customer.merge` row is its own matrix
--                     row (city_admin/super_admin only), so it is its own action:
--                     a merge is irreversible and has to be findable on its own.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02):
-- neither label exists on "AuditAction" (nor anywhere else in the file).
--
-- `ALTER TYPE ... ADD VALUE` is legal inside a transaction on PG >= 12 as long as
-- the new label is not USED in the same transaction. Nothing here uses one; the
-- functions that do are plpgsql/TypeScript and run later.

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_updated';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_merged';
