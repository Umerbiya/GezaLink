/**
 * Transcription parity between `PERMISSION_MATRIX` and the authoritative table
 * in `docs/architecture/permission-matrix.md` (§2.1 plus the §2.6 update table,
 * extracted unchanged from the archived stage-2.md on 2026-10-20).
 *
 * Phase 2.1's acceptance criterion is "100% of matrix rows are covered". The
 * matrix is hand-transcribed from markdown, and a single cell copied from the
 * wrong column is invisible in review and silently widens or narrows
 * authorization — exactly the failure mode this suite exists to catch. One such
 * slip (`customer.set_status` granting `subcity_admin`) was caught by writing
 * it.
 *
 * What is checked is **grant vs. deny per cell**, not the precise rule: the
 * document writes "scope", "owner", "when capturer" in prose, and encoding that
 * prose twice would just move the transcription problem. Grant/deny is the half
 * that decides whether a role can reach an action at all.
 *
 * Every intended divergence is listed in `DIVERGENCES` with its reason. An
 * unlisted divergence fails, and a listed one that no longer diverges fails too,
 * so the list cannot rot.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { COLUMNS, PERMISSION_MATRIX, type Action, type Column } from '../domain/permissions';

const MATRIX_DOC = join(__dirname, '..', '..', '..', '..', 'docs', 'architecture', 'permission-matrix.md');

const NEVER_GRANTS = new Set(['deny', 'veto', 'system', 'rpc_only']);

/** A doc cell that grants nothing: `–`, an empty cell, or a "system only" row. */
function docCellDenies(cell: string): boolean {
  // Strip emphasis and the trailing parenthetical the document uses for
  // reasons ("– (D2)", "**no** (cancel/reassign only)").
  const c = cell
    .replace(/[`*]/g, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
  if (c === '' || c === '–' || c === '-') return true;
  if (/^no\b/i.test(c)) return true;
  if (/^system\b/i.test(c)) return true;
  if (/^via entry RPCs$/i.test(c)) return true;
  if (/^never\b/i.test(c)) return true;
  return false;
}

/** Row label (as the table writes it) → the actions implementing that row. */
const ROW_ACTIONS: Record<string, Action[]> = {
  'customer.read (360)': ['customer.read'],
  'customer.create / find': ['customer.create', 'customer.find'],
  'customer.update (name, contacts, prefs)': ['customer.update'],
  'customer.set_status': ['customer.set_status'],
  'customer.merge': ['customer.merge'],
  'inquiry.handle (link / unreachable / spam)': ['inquiry.handle'],
  'requirement.create': ['requirement.create'],
  'requirement.update_criteria': ['requirement.update_criteria'],
  'requirement.qualify / activate': ['requirement.qualify', 'requirement.activate'],
  'requirement.assign (initial)': ['requirement.assign'],
  'requirement.reassign': ['requirement.reassign'],
  'requirement.pause / resume': ['requirement.pause', 'requirement.resume'],
  'requirement.cancel': ['requirement.cancel'],
  'requirement.fulfill': ['requirement.fulfill'],
  'requirement.expire': ['requirement.expire'],
  'requirement.merge / move_listing': ['requirement.merge', 'requirement.move_listing'],
  'shortlist.write': ['shortlist.write'],
  'activity.log': ['activity.log'],
  'follow_up.schedule': ['follow_up.schedule'],
  'follow_up.complete': ['follow_up.complete'],
  'showing.book': ['showing.book'],
  'showing.assign_executor (before start)': ['showing.assign_executor'],
  'showing.reschedule': ['showing.reschedule'],
  'showing.cancel': ['showing.cancel'],
  'showing.start / verify_otp / complete / no_show / outcome': [
    'showing.start',
    'showing.verify_otp',
    'showing.complete',
    'showing.no_show',
    'showing.outcome',
  ],
  'calendar.manage_own': ['calendar.manage_own'],
  'showing.flag_bypass': ['showing.flag_bypass'],
  'offer.draft': ['offer.draft'],
  'offer.guest_verify / guest_draft / guest_cancel (phone-only customer)': ['offer.guest_verify', 'offer.guest_draft', 'offer.guest_cancel'],
  'offer.confirm_draft': ['offer.confirm_draft'],
  'offer.submit': ['offer.submit'],
  'offer.customer_side_respond (counter/accept/reject/withdraw)': ['offer.customer_side_respond'],
  'offer.property_side_respond': ['offer.property_side_respond'],
  'offer.report_fall_through': ['offer.report_fall_through'],
  'offer.outreach_log / nudge': ['offer.outreach_log', 'offer.nudge'],
  'offer.ghost_call / resolve_off_platform': ['offer.ghost_call', 'offer.resolve_off_platform'],
  'lister_task.resolve': ['lister_task.resolve'],
  'reservation.extend': ['reservation.extend'],
  'agreement.create / fill / tenant_signed (D10) [1]': ['agreement.create', 'agreement.tenant_signed'],
  'agreement.edit (after create)': ['agreement.edit'],
  'agreement.owner_signed / photo + bind code': ['agreement.owner_signed', 'agreement.photo'],
  'agreement_code.hold (custody; be allocated)': ['agreement_code.hold'],
  'agreement_code.issue / allocate / void': [
    'agreement_code.issue',
    'agreement_code.allocate',
    'agreement_code.void',
  ],
  'reservation_conflict.resolve': ['reservation_conflict.resolve'],
  'deal.close (confirms the bound code)': ['deal.close'],
  'deal.resubmit (after finance asks for a correction)': ['deal.resubmit'],
  'deal.abandon (a deal awaiting correction)': ['deal.abandon'],
  'deal.verify / reject / finance': ['deal.verify', 'deal.reject', 'deal.finance'],
  'offers / showings / requirements read (oversight)': ['requirement.read', 'offer.read', 'showing.read'],
  // §2.7 (P2.3 step 2): the admin-module rows.
  'finance.verify / reject': ['finance.verify', 'finance.reject'],
  'finance.settle (submit / confirm commission payment)': ['finance.settle'],
  'finance.adjust (request adjustment / reversal)': ['finance.adjust'],
  'payout.approve': ['payout.approve'],
  'payout.settle / reject': ['payout.settle', 'payout.reject'],
  'variance.approve': ['variance.approve'],
  'deal.manual_override / adjustment.decide': ['deal.manual_override', 'adjustment.decide'],
  'user.manage (provision / role / block / edit)': ['user.manage'],
  // §2.7, batch 2.
  'boost.configure (packages, bank accounts)': ['boost.configure'],
  'boost.review (approve / reject)': ['boost.review'],
  'broker_application.review (approve / reject)': ['broker_application.review'],
  'broker.manage (create / status / delete / compliance)': ['broker.manage'],
  'broker.set_tier': ['broker.set_tier'],
  'commission_rule.manage (create / decide proposals)': ['commission_rule.manage'],
  'commission_rule.propose': ['commission_rule.propose'],
  'payment_account.manage': ['payment_account.manage'],
  'geography.manage_city': ['geography.manage_city'],
  'geography.manage_subcity': ['geography.manage_subcity'],
  'dispute.resolve': ['dispute.resolve'],
  'dispute.raise (deal / payout)': ['dispute.raise'],
  'listing_report.review': ['listing_report.review'],
  'listing.create': ['listing.create'],
  'listing.edit (update / publish / renew / delete)': ['listing.edit'],
  'listing.review (approve / reject / boost / unboost)': ['listing.review'],
  'listing.close (close / reopen)': ['listing.close'],
  'listing.media (media, ownership documents)': ['listing.media'],
  'listing.configure (map visibility)': ['listing.configure'],
  'listing.reclassify': ['listing.reclassify'],
  'verification.review (ownership / identity)': ['verification.review'],
  'verification.upload_identity': ['verification.upload_identity'],
  'subcity_profile.manage': ['subcity_profile.manage'],
  'system_config.edit': ['system_config.edit'],
  'system_config.edit_financial': ['system_config.edit_financial'],
  'commission.escalate': ['commission.escalate'],
  'lease.renew': ['lease.renew'],
  'document.upload': ['document.upload'],
  'owner_listing.create': ['owner_listing.create'],
  'owner_listing.edit (update / submit / renew / boost request / delete)': ['owner_listing.edit'],
  'owner_listing.media': ['owner_listing.media'],
  'owner_listing.verify (ownership documents)': ['owner_listing.verify'],
  'owner_listing.read (own listing, media, boost and verification status)': ['owner_listing.read'],
  'report.read (platform reports)': ['report.read'],
  'broker_integrity.read (variance / mismatch / dispute rates)': ['broker_integrity.read'],
  'legacy.resolve (old CRM link to its destination)': ['legacy.resolve'],
  // §2.6's update table only.
  'be assigned as executor (eligibility)': ['showing.be_executor'],
};

/** Intended, documented divergences: `<action>/<column>` → why. */
const DIVERGENCES: Record<string, string> = {
  'agreement.tenant_signed/executor':
    "Precision 1: the grouped row's executor grant (`✓ when executor of the completed showing`) " +
    'belongs to the `create` step. D10 rule 3 and `_require_agreement_capturer` gate ' +
    '`tenant_signed` on `filled_by_id`, so the step is reachable only through `filled_by`.',
};

interface DocRow {
  label: string;
  cells: Partial<Record<Column, string>>;
  table: '2.1' | '2.6';
}

/** The §2.6 table's six columns, in its own order. */
const COLUMNS_2_6: Column[] = [
  'intake_agent',
  'advisor',
  'subcity_admin',
  'city_admin',
  'super_admin',
  'executor',
];

function parseRows(md: string): DocRow[] {
  const lines = md.split('\n');
  const rows: DocRow[] = [];
  let table: DocRow['table'] | null = null;
  let order: Column[] = [];

  for (const line of lines) {
    if (!line.startsWith('|')) {
      table = null;
      continue;
    }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells[0] === 'Action') {
      // Header: the nine-column table is §2.1, the six-column one is §2.6.
      table = cells.length === 10 ? '2.1' : cells.length === 7 ? '2.6' : null;
      order = table === '2.1' ? [...COLUMNS] : COLUMNS_2_6;
      continue;
    }
    if (!table) continue;
    if (/^-+$/.test(cells[0])) continue; // separator

    const label = cells[0].replace(/`/g, '').trim();
    if (!ROW_ACTIONS[label]) continue;
    const mapped: Partial<Record<Column, string>> = {};
    order.forEach((column, i) => {
      mapped[column] = cells[i + 1] ?? '';
    });
    rows.push({ label, cells: mapped, table });
  }
  return rows;
}

describe('§2.1 / §2.6 transcription parity', () => {
  // No skip when the document is missing: this suite silently stopped running once
  // already (stage-2.md was deleted), and a parity check that can vanish is not one.
  const md = readFileSync(MATRIX_DOC, 'utf8');
  const rows = parseRows(md);

  it('finds both tables', () => {
    expect(rows.filter((r) => r.table === '2.1').length).toBe(93); // 47 in §2.1 + 10 + 28 in §2.7 + 5 owner self-serve (P5.2) + 3 root reads (P6.2)
    expect(rows.filter((r) => r.table === '2.6').length).toBe(5);
  });

  it('maps every documented row to at least one action', () => {
    const labels = new Set(rows.map((r) => r.label));
    for (const label of Object.keys(ROW_ACTIONS)) {
      expect(labels.has(label), `"${label}" is mapped but no longer in the document`).toBe(true);
    }
  });

  it('covers every action with a documented row', () => {
    const covered = new Set(Object.values(ROW_ACTIONS).flat());
    for (const action of Object.keys(PERMISSION_MATRIX) as Action[]) {
      expect(covered.has(action), `${action} is not traceable to a §2.1/§2.6 row`).toBe(true);
    }
  });

  for (const docRow of rows) {
    for (const action of ROW_ACTIONS[docRow.label]) {
      describe(`${docRow.label} → ${action} (§${docRow.table})`, () => {
        for (const [column, cell] of Object.entries(docRow.cells) as [Column, string][]) {
          const key = `${action}/${column}`;
          const docDenies = docCellDenies(cell);
          const codeDenies = NEVER_GRANTS.has(PERMISSION_MATRIX[action].cells[column].kind);

          it(`${column}: "${cell || '(empty)'}"`, () => {
            if (DIVERGENCES[key]) {
              expect(docDenies, `${key} no longer diverges — drop it from DIVERGENCES`).not.toBe(codeDenies);
              return;
            }
            expect(codeDenies, `${key}: document says "${cell}", code says ${codeDenies ? 'deny' : 'grant'}`).toBe(
              docDenies,
            );
          });
        }
      });
    }
  }
});
