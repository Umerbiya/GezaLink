/**
 * Authorization audit of the v2 permission matrix (S1.6).
 *
 *   npx tsx scripts/audit/authz-matrix.ts [--report-out=<file.md>]
 *
 * Needs no database: it evaluates `can()` for every `PERMISSION_MATRIX` key against every principal, once
 * with a row the principal is tied to ("related") and once with a row they are not ("unrelated"), prints the
 * table, and asserts the invariants of `docs/nov_30/spec/roles-and-permissions.md` §1 and §3: status,
 * separation of duties, "staff cannot list or chat", the moderator never reaching staff.
 *
 * v1 had a Part B here that ran inside one rolled-back transaction against the live schema (grants on `_*`
 * functions, two-customer isolation across the consumer RPCs, anti-leakage of activity bodies). It exercised
 * the brokerage workflow tables and RPCs that v2 deletes (S1.4, S1.5, Stage 2), so it went with them. The
 * database half of this audit is rebuilt against the v2 schema in S2.5.
 *
 * Exit status is non-zero if any check fails.
 */

import { writeFileSync } from 'node:fs';
import {
  ACTIONS,
  PERMISSION_MATRIX,
  can,
  type Action,
  type Actor,
  type ActorRole,
  type ResourceScope,
} from '../../packages/api/src/core/permissions';

type Check = { section: string; name: string; expected: string; actual: string; pass: boolean };
const checks: Check[] = [];
const record = (section: string, name: string, expected: string, actual: string) =>
  checks.push({ section, name, expected, actual, pass: expected === actual });

const U = 'u-1';
const X = 'x';

type Persona = { label: string; role: ActorRole; status?: Actor['status'] };
const ROLES: ActorRole[] = ['admin', 'moderator', 'finance', 'user'];
const PERSONAS: Persona[] = [
  ...ROLES.map((role) => ({ label: role, role })),
  { label: 'user (suspended)', role: 'user', status: 'suspended' },
];
const actorFor = (p: Persona): Actor => ({ id: U, role: p.role, status: p.status ?? 'active' });

/** A row tied to `U` on every axis a rule can ask about. */
const related = (): ResourceScope => ({
  ownerId: U, listingOwnerId: U, participantIds: [U], hasOpenReport: true, targetRole: 'user',
});
/** A row tied to somebody else on every axis. */
const unrelated = (): ResourceScope => ({
  ownerId: X, listingOwnerId: X, participantIds: [X], hasOpenReport: true, targetRole: 'user',
});
/** Seeker side: somebody else's listing and a row of somebody else's, with `U` in the thread. */
const seekerSide = (): ResourceScope => ({ ownerId: X, listingOwnerId: X, participantIds: [U, X], hasOpenReport: true, targetRole: 'user' });

const mark = (b: boolean) => (b ? 'A' : '·');
const matrixRows: string[] = [];
matrixRows.push(`| key | ${PERSONAS.map((p) => p.label).join(' | ')} |`, `|${' --- |'.repeat(PERSONAS.length + 1)}`);
for (const action of ACTIONS) {
  const cells = PERSONAS.map((p) => {
    const a = actorFor(p);
    return `${mark(can(a, action, related()))}/${mark(can(a, action, seekerSide()))}/${mark(can(a, action, unrelated()))}`;
  });
  matrixRows.push(`| ${action} | ${cells.join(' | ')} |`);
}

const verdict = (b: boolean) => (b ? 'allow' : 'deny');

// Status: deleted is denied everything, suspended is denied every write (spec §1).
{
  let deletedAllowed = 0;
  let suspendedWriteAllowed = 0;
  for (const role of ROLES) {
    for (const action of ACTIONS) {
      for (const res of [related(), seekerSide(), unrelated(), {}]) {
        if (can({ id: U, role, status: 'deleted' }, action, res)) deletedAllowed++;
        if (PERMISSION_MATRIX[action].mode === 'write' && can({ id: U, role, status: 'suspended' }, action, res)) suspendedWriteAllowed++;
      }
    }
  }
  record('A/status', 'a deleted actor is allowed nothing (every key, role and row)', '0', String(deletedAllowed));
  record('A/status', 'a suspended actor is allowed no write key', '0', String(suspendedWriteAllowed));
}

// Staff cannot list, chat, offer, ask for a viewing, reveal a phone number or buy.
const USER_ONLY: Action[] = ACTIONS.filter((a) => {
  const cells = PERMISSION_MATRIX[a].cells;
  return cells.moderator.kind === 'deny' && cells.finance.kind === 'deny' && cells.admin.kind === 'deny'
    && (cells.user_seeker.kind !== 'deny' || cells.user_lister.kind !== 'deny');
});
for (const role of ['admin', 'moderator', 'finance'] as ActorRole[]) {
  let allowed = 0;
  for (const action of USER_ONLY) for (const res of [related(), seekerSide(), unrelated()]) if (can({ id: U, role, status: 'active' }, action, res)) allowed++;
  record('A/staff', `${role} is allowed none of the ${USER_ONLY.length} user-only keys, on any row`, '0', String(allowed));
}

// Separation of duties: staff do not act on their own rows.
for (const action of ['payment.confirm', 'payment.reject', 'payment.refund'] as Action[]) {
  record('A/duties', `${action}: finance on an order that is theirs`, 'deny', verdict(can({ id: U, role: 'finance', status: 'active' }, action, { ownerId: U })));
  record('A/duties', `${action}: finance on somebody else's order`, 'allow', verdict(can({ id: U, role: 'finance', status: 'active' }, action, { ownerId: X })));
}
record('A/duties', 'staff.manage: admin on themselves', 'deny', verdict(can({ id: U, role: 'admin', status: 'active' }, 'staff.manage', { ownerId: U })));
record('A/duties', 'user.suspend: admin on themselves', 'deny', verdict(can({ id: U, role: 'admin', status: 'active' }, 'user.suspend', { ownerId: U, targetRole: 'admin' })));

// The moderator never reaches staff, and reads only reported threads.
for (const target of ['admin', 'moderator', 'finance'] as ActorRole[]) {
  record('A/moderator', `user.suspend: moderator on a ${target}`, 'deny', verdict(can({ id: U, role: 'moderator', status: 'active' }, 'user.suspend', { ownerId: X, targetRole: target })));
}
record('A/moderator', 'user.suspend: moderator on a plain user', 'allow', verdict(can({ id: U, role: 'moderator', status: 'active' }, 'user.suspend', { ownerId: X, targetRole: 'user' })));
record('A/moderator', 'conversation.read_reported: moderator, thread with no open report', 'deny', verdict(can({ id: U, role: 'moderator', status: 'active' }, 'conversation.read_reported', { hasOpenReport: false })));
record('A/moderator', 'conversation.read_reported: moderator, thread with an open report', 'allow', verdict(can({ id: U, role: 'moderator', status: 'active' }, 'conversation.read_reported', { hasOpenReport: true })));

// Only admin reaches configuration.
for (const action of ['catalog.manage', 'plan.manage', 'bank_account.manage', 'staff.manage', 'location.manage', 'settings.manage', 'feature_flag.manage'] as Action[]) {
  for (const role of ROLES) {
    record('A/config', `${action}: ${role}`, role === 'admin' ? 'allow' : 'deny', verdict(can({ id: U, role, status: 'active' }, action, { ownerId: X })));
  }
}

// A lister acts on their own listing and never on somebody else's; the seeker cells never fire on one's own.
for (const action of ['listing.update', 'listing.pause', 'offer.accept', 'viewing.confirm'] as Action[]) {
  record('A/lister', `${action}: lister on own listing`, 'allow', verdict(can({ id: U, role: 'user', status: 'active' }, action, { listingOwnerId: U })));
  record('A/lister', `${action}: user on somebody else's listing`, 'deny', verdict(can({ id: U, role: 'user', status: 'active' }, action, { listingOwnerId: X })));
}
for (const action of ['offer.submit', 'viewing.request', 'contact.reveal_phone', 'listing.report'] as Action[]) {
  record('A/seeker', `${action}: user on somebody else's listing`, 'allow', verdict(can({ id: U, role: 'user', status: 'active' }, action, { listingOwnerId: X })));
  record('A/seeker', `${action}: lister on own listing`, 'deny', verdict(can({ id: U, role: 'user', status: 'active' }, action, { listingOwnerId: U })));
}

const failed = checks.filter((c) => !c.pass);
const lines: string[] = [];
lines.push('# v2 permission matrix audit', '');
lines.push(`**${checks.length - failed.length}/${checks.length} checks passed, ${failed.length} failed.**`, '');
lines.push('## A. Permission matrix (every key x principal)', '');
lines.push('Cell = `related/seeker side/unrelated`: `A` allowed, `·` denied. Related = every tie the principal could hold to the row; seeker side = somebody else\'s listing, with the principal in the thread; unrelated = a row that is somebody else\'s throughout.', '');
lines.push(...matrixRows, '');
lines.push('## Checks', '', '| section | check | expected | actual | |', '| --- | --- | --- | --- | --- |');
for (const c of checks) lines.push(`| ${c.section} | ${c.name} | ${c.expected || '(none)'} | ${c.actual || '(none)'} | ${c.pass ? 'PASS' : '**FAIL**'} |`);
const out = lines.join('\n') + '\n';

const reportArg = process.argv.find((a) => a.startsWith('--report-out='))?.slice('--report-out='.length);
if (reportArg) writeFileSync(reportArg, out);
console.log('## Checks' + out.split('## Checks')[1]);
console.log(`\n${checks.length - failed.length}/${checks.length} passed; ${ACTIONS.length} keys x ${PERSONAS.length} principals in the matrix.`);
process.exit(failed.length ? 1 : 0);
