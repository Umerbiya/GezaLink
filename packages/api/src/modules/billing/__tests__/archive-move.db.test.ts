/**
 * S4.1: the migration's data move. S2.3 left the accounts to move in `archive_v1.v2_handoff_bank_accounts` (`boost_bank_accounts` U
 * `company_payment_accounts`, de-duplicated by account number); the S4.1 migration turned them into `company_bank_accounts`.
 *
 * A database built from the baseline (CI) has no `archive_v1`, so there the test only proves the table starts empty. The replica
 * and production have it, and there the test compares the result with the handoff table itself, not with a list typed into the
 * test: every handoff account number is present exactly once, nothing else is, a wallet stays a wallet, and the order is kept.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

const KEY = `regexp_replace(lower(account_number), '[^a-z0-9]', '', 'g')`;

d('the archive move', () => {
  it('every archived account number is one company_bank_accounts row, and no row is invented', (ctx) =>
    inWorld(async (w) => {
      // `archive_v1` is closed to the application roles, so look at it as the connecting role (a superuser on the replica).
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`); // the pool starts as service_role, so RESET ROLE would return to that
      let handoff: boolean;
      try {
        handoff = (await w.one<{ ok: boolean }>(`SELECT to_regclass('archive_v1.v2_handoff_bank_accounts') IS NOT NULL AS ok`)).ok;
      } catch {
        ctx.skip(); // this connection may not look at the archive
        return;
      }
      const current = await w.rows<{ key: string; kind: string; is_active: boolean; bank_name: string; sort_order: number }>(
        `SELECT ${KEY} AS key, kind::text, is_active, bank_name, sort_order FROM company_bank_accounts ORDER BY sort_order`,
      );
      if (!handoff) {
        expect(current).toEqual([]);
        return;
      }
      const source = await w.rows<{ key: string; bank_name: string | null; account_name: string | null; is_active: boolean; sort_order: number; wallet: boolean }>(
        `SELECT regexp_replace(lower(h.account_number), '[^a-z0-9]', '', 'g') AS key, h.bank_name, h.account_name, h.is_active, h.sort_order,
                to_regclass('archive_v1.company_payment_accounts') IS NOT NULL
                  AND EXISTS (SELECT 1 FROM archive_v1.company_payment_accounts c WHERE btrim(c.account_number) = btrim(h.account_number) AND c.kind = 'wallet') AS wallet
           FROM archive_v1.v2_handoff_bank_accounts h`,
      );
      const usable = source.filter((r) => r.key !== '' && (r.bank_name ?? '').trim() !== '' && (r.account_name ?? '').trim() !== '');
      expect(current.map((r) => r.key).sort()).toEqual([...new Set(usable.map((r) => r.key))].sort());
      expect(new Set(current.map((r) => r.key)).size).toBe(current.length);
      for (const row of current) {
        const from = usable.filter((r) => r.key === row.key);
        expect(row.is_active, row.key).toBe(from.some((r) => r.is_active)); // a duplicate that had an active row survives active
        expect(row.kind, row.key).toBe(from.some((r) => r.wallet) ? 'wallet' : 'bank');
      }
      // the order is rewritten as 10, 20, 30, … and keeps the handoff's order
      expect(current.map((r) => r.sort_order)).toEqual(current.map((_, i) => (i + 1) * 10));
    }));
});
