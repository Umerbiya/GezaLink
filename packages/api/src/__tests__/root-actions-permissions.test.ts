/**
 * Oct-19 plan P6.2: the `public-actions-permissions.test.ts` scan, widened to the root-level
 * `'use server'` modules (audit H6, plan P2.3 step 3). `actions-permissions.test.ts` reads
 * `actions/`, that file reads `public/` and `cron/`; this one reads the files next to
 * `index.ts`.
 *
 * Every exported function of a root `'use server'` module is a Server Action, callable from any
 * browser. Each must
 *   - reach the matrix (`authorize*()`, `assertCan()`, `can()`, `couldAct()`), or
 *   - carry `// permissions: n/a — <why>` directly above it (own rows only / authentication), or
 *   - be on `INLINE_ROLE_CHECK_DEBT`: a read that still authorizes by an inline role string.
 *
 * The debt list is honest, not an opt-out: those exports are NOT claimed to need no authorization,
 * they are known not to be on a matrix row yet. It may only shrink: an entry that has since reached
 * the matrix (or gained an opt-out, or been deleted) fails the stale check until removed, and its
 * length is capped. Every mutating export is already on the matrix (`admin-authorization.test.ts`);
 * the entries here are reads plus the few mutators whose authority is relational (an assignment,
 * a SQL `SECURITY DEFINER` door), which `ResourceScope` cannot yet express at the door.
 *
 * Second half: the senders (`sendExpoPush`, `dispatchNotification`, `dispatchMultiChannel`,
 * `notifyInApp`, `getCurrentSystemConfig`) take a recipient and a body with no caller check, so
 * they must not be Server Actions at all (audit D2: client-triggered push spam).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { can, couldAct, type Action, type Actor, type ActorRole } from '../domain/permissions';


const SRC = join(__dirname, '..');

const EXPORTED_FN = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm;
const TOP_LEVEL_EXPORT = /^export\b/gm;

/** Same extraction as public-actions-permissions.test.ts: the function's source plus the line above it. */
function exportedFunctions(src: string): { name: string; source: string }[] {
  const boundaries: number[] = [];
  for (const m of src.matchAll(TOP_LEVEL_EXPORT)) boundaries.push(m.index as number);
  const out: { name: string; source: string }[] = [];
  for (const m of src.matchAll(EXPORTED_FN)) {
    const start = m.index as number;
    let end = boundaries.find((b) => b > start) ?? src.length;
    // The opt-out sits on the line above the NEXT export; it belongs to that function, not this one.
    while (end > start) {
      const prev = src.lastIndexOf('\n', end - 2) + 1;
      if (!src.slice(prev, end).trimStart().startsWith('//')) break;
      end = prev;
    }
    const commentStart = src.lastIndexOf('\n', Math.max(0, start - 2)) + 1;
    out.push({ name: m[1], source: src.slice(Math.min(commentStart, start), end) });
  }
  return out;
}

const AUTHORIZES = /\bauthorize\w*\(|\bassertCan\s*\(|\bcan\s*\(|\bcouldAct\s*\(|\bensureCanWriteUsers\(/;
const OPT_OUT = /\/\/\s*permissions:\s*n\/a\s*[—-]\s*(\S[^\n]{14,})/;
const USE_SERVER = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use server['"]/;

/** Reads and relational mutators that still authorize by an inline role check. Only shrinks. */
const INLINE_ROLE_CHECK_DEBT = [
  'advisor-deals.ts#getAdvisorDeals',
  'agreement-codes.ts#listCodeInventory',
  'agreement-codes.ts#searchAllocatees',
  'agreement-codes.ts#listCodeBatches',
  'audit.ts#getAuditLogs',
  'boost.ts#getBoostPackages',
  'boost.ts#getBoostBankAccounts',
  'boost.ts#getBoostRequestStats',
  'boost.ts#getBoostRequests',
  'broker-applications.ts#listBrokerApplications',
  'brokers.ts#listBrokers',
  'brokers.ts#getBrokerStats',
  'brokers.ts#getBrokerDetail',
  'commission-rules.ts#getEffectiveCommissionRule',
  'commission-rules.ts#getCommissionRules',
  'commission-rules.ts#getCommissionProposals',
  'company-payment-accounts.ts#getCompanyPaymentAccounts',
  'dashboard.ts#getDashboardMetrics',
  'dashboard.ts#getCityAdminDashboard',
  'disputes.ts#getDisputes',
  'disputes.ts#getDisputeDetail',
  'documents.ts#getListingDocuments',
  'documents.ts#getLeaseDocuments',
  'documents.ts#verifyDocumentHash',
  'finance.ts#getVerificationStats',
  'finance.ts#getPendingVerifications',
  'finance.ts#getVerificationDetail',
  'finance.ts#getCommissionQueue',
  'finance.ts#getAdjustmentStats',
  'finance.ts#getAdjustments',
  'finance.ts#reconcileBankStatement',
  'geography.ts#listCities',
  'geography.ts#listSubCitiesByCity',
  'leases.ts#getLeaseContracts',
  'leases.ts#getLeaseDetail',
  'ledger.ts#getTransactionLedger',
  'ledger.ts#getMyLedger',
  'lister-verification.ts#getListerVerificationQueue',
  'lister-verification.ts#logListerVerificationAttempt',
  'lister-verification.ts#resolveListerVerificationTask',
  'listing-offers.ts#getListingOffers',
  'listing-reports.ts#getListingReports',
  'listings.ts#ensureListingActor',
  'listings.ts#searchOwnerCandidates',
  'listings.ts#listListings',
  'listings.ts#getListingStats',
  'listings.ts#getListing',
  'listings.ts#getListingDetail',
  'media.ts#getListingMedia',
  'media.ts#getListingVideo',
  'notifications.ts#getNotificationLogs',
  'notifications.ts#retryNotification',
  'payouts.ts#getPayoutStats',
  'payouts.ts#getPayouts',
  'profile.ts#getMySubCityName',
  'reservations.ts#listReservationConflicts',
  'role-assignment.ts#getBlockImpact',
  'role-assignment.ts#blockStaff',
  'role-assignment.ts#unblockStaff',
  'role-assignment.ts#revokeStaff',
  'subcity-field.ts#getFieldContext',
  'subcity-field.ts#getFieldApplications',
  'subcity-field.ts#getFieldApplication',
  'subcity-field.ts#getFieldReviewListings',
  'subcity-field.ts#getFieldReviewListing',
  'subcity-field.ts#getScheduleReps',
  'subcity-field.ts#getScheduleReport',
  'subcity-field.ts#getFieldSchedule',
  'subcity-profile.ts#getSubCityAdminProfile',
  'system-config.ts#getSystemConfig',
  'transactions.ts#closeListingDeal',
  'transactions.ts#resubmitDeal',
  'transactions.ts#abandonDeal',
  'transactions.ts#getTransactions',
  'transactions.ts#getTransaction',
  'users.ts#listUsers',
  'users.ts#getUserStats',
  'users.ts#getUserDetail',
  'verifications.ts#getIdentityVerifications',
  'verifications.ts#getOwnershipVerifications',
];
const MAX_DEBT = 80; // set to the list's length when this file is written; lower it as entries go

/** Names that mean "deliver something to a recipient": never a Server Action. */
const SENDER_NAMES = ['sendExpoPush', 'dispatchNotification', 'dispatchMultiChannel', 'notifyInApp', 'getCurrentSystemConfig'];
const PLAIN_MODULES = ['push.ts', 'notify-core.ts', 'system-config-core.ts'];

const rootModules = readdirSync(SRC)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && f !== 'index.ts')
  .sort()
  .map((file) => ({ file, src: readFileSync(join(SRC, file), 'utf8') }))
  .filter(({ src }) => USE_SERVER.test(src));

const debt = new Set(INLINE_ROLE_CHECK_DEBT);

describe('packages/api/src (root-level Server Action modules)', () => {
  it('finds the Server Action modules (the scan cannot pass vacuously)', () => {
    expect(rootModules.length).toBeGreaterThanOrEqual(30);
  });

  for (const { file, src } of rootModules) {
    describe(file, () => {
      const fns = exportedFunctions(src);
      it('exports at least one function', () => {
        expect(fns.length).toBeGreaterThan(0);
      });
      for (const fn of fns) {
        it(`${fn.name} reaches the matrix, states why it need not, or is known debt`, () => {
          if (OPT_OUT.test(fn.source)) return;
          if (AUTHORIZES.test(fn.source)) return;
          expect(
            debt.has(`${file}#${fn.name}`),
            `${file}#${fn.name} has no authorize*()/assertCan()/can() call and no "// permissions: n/a — <why>" line. Put it on a matrix row.`,
          ).toBe(true);
        });
      }
    });
  }

  it('an opt-out that also calls the matrix is a stale opt-out', () => {
    const stale: string[] = [];
    for (const { file, src } of rootModules) {
      for (const fn of exportedFunctions(src)) {
        if (OPT_OUT.test(fn.source) && AUTHORIZES.test(fn.source)) stale.push(`${file}#${fn.name}`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('every debt entry still exists and is still unmatrixed (the list only shrinks)', () => {
    const stale: string[] = [];
    for (const entry of INLINE_ROLE_CHECK_DEBT) {
      const [file, name] = entry.split('#');
      const mod = rootModules.find((m) => m.file === file);
      const fn = mod && exportedFunctions(mod.src).find((f) => f.name === name);
      if (!fn || OPT_OUT.test(fn.source) || AUTHORIZES.test(fn.source)) stale.push(entry);
    }
    expect(stale, 'remove these from INLINE_ROLE_CHECK_DEBT: they are done').toEqual([]);
    expect(INLINE_ROLE_CHECK_DEBT.length).toBeLessThanOrEqual(MAX_DEBT);
  });

  it('the three reads P6.2 moved onto matrix rows stay on them', () => {
    const MUST_AUTHORIZE: Record<string, string[]> = {
      'broker-integrity.ts': ['getBrokerIntegrityMetrics'],
      'legacy-records.ts': ['resolveLegacyRecord'],
      'reports.ts': ['getListingsReport', 'getDealsReport', 'getCommissionsReport', 'getLeakageReport', 'getBlockedFallbackReport'],
    };
    for (const [file, names] of Object.entries(MUST_AUTHORIZE)) {
      const src = readFileSync(join(SRC, file), 'utf8');
      const fns = exportedFunctions(src);
      for (const name of names) {
        expect(fns.some((f) => f.name === name), `${file}#${name} is missing`).toBe(true);
      }
      // reports.ts authorizes once, in authorizeReportScope, which every report calls.
      expect(AUTHORIZES.test(src), `${file} must call the matrix`).toBe(true);
      expect(debt.has(`${file}#${names[0]}`)).toBe(false);
    }
    const reports = readFileSync(join(SRC, 'reports.ts'), 'utf8');
    expect(reports.match(/await authorizeReportScope\(\)/g)?.length).toBe(5);
  });
});

describe('the senders are not Server Actions (audit D2)', () => {
  for (const file of PLAIN_MODULES) {
    it(`${file} is a plain module`, () => {
      expect(USE_SERVER.test(readFileSync(join(SRC, file), 'utf8'))).toBe(false);
    });
  }

  it('no \'use server\' module exports a sender', () => {
    const offenders: string[] = [];
    const dirs = ['', 'actions', 'public'];
    for (const dir of dirs) {
      const base = join(SRC, dir);
      for (const f of readdirSync(base).filter((n) => n.endsWith('.ts') && !n.endsWith('.d.ts'))) {
        const src = readFileSync(join(base, f), 'utf8');
        if (!USE_SERVER.test(src)) continue;
        for (const fn of exportedFunctions(src)) {
          if (SENDER_NAMES.includes(fn.name)) offenders.push(`${dir}/${f}#${fn.name}`);
        }
        if (/^export\s*\{[^}]*\b(processNotificationRetries|sendExpoPush|dispatchNotification|notifyInApp)\b/m.test(src)) {
          offenders.push(`${dir}/${f} re-exports a sender`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

const actor = (role: ActorRole, assignmentStatus: Actor['assignmentStatus'] = 'active'): Actor => ({
  id: `00000000-0000-0000-0000-${role.padEnd(12, '0').slice(0, 12)}`,
  role,
  assignmentStatus,
});
const ROLES: ActorRole[] = ['intake_agent', 'advisor', 'subcity_admin', 'city_admin', 'super_admin', 'city_finance', 'local_broker', 'tenant'];

/**
 * action → roles that may ever do it. `report.read` is `scope` for city_admin, so it is asked with
 * `couldAct` (the role capability; the module narrows to the city), the other two with `can`.
 */
const READ_ROWS: { action: Action; allowed: ActorRole[]; ask: (a: Actor, x: Action) => boolean }[] = [
  { action: 'report.read', allowed: ['city_admin', 'super_admin'], ask: couldAct },
  { action: 'broker_integrity.read', allowed: ['city_admin', 'super_admin', 'city_finance'], ask: (a, x) => can(a, x) },
  { action: 'legacy.resolve', allowed: ['intake_agent', 'advisor', 'subcity_admin', 'city_admin', 'super_admin', 'city_finance'], ask: (a, x) => can(a, x) },
];

describe('P6.2 read rows: allow and deny', () => {
  for (const { action, allowed, ask } of READ_ROWS) {
    describe(action, () => {
      for (const role of ROLES) {
        const should = allowed.includes(role);
        it(`${role}: ${should ? 'allowed' : 'denied'}`, () => {
          expect(ask(actor(role), action)).toBe(should);
        });
      }
      it('a revoked actor is refused in every allowed role', () => {
        for (const role of allowed) expect(ask(actor(role, 'revoked'), action), role).toBe(false);
      });
      // These are read rows, so "blocked = read-only" keeps them (matrix can()); only a write row
      // loses a blocked actor. This is the settled rule, not an oversight (permission-matrix.md).
      it('a blocked actor keeps the read', () => {
        for (const role of allowed) expect(ask(actor(role, 'blocked'), action), role).toBe(true);
      });
    });
  }
});
