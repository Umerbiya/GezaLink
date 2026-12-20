/**
 * Transcription parity between `PERMISSION_MATRIX` and the authoritative table in
 * `docs/architecture/permission-matrix.md` (the v2 matrix, spec `roles-and-permissions.md` §3, S1.6).
 *
 * The matrix is hand-transcribed from markdown, and a single cell copied from the wrong column is
 * invisible in review and silently widens or narrows authorization: exactly the failure this suite exists
 * to catch.
 *
 * What is checked is **grant vs. deny per cell**, not the precise rule: the document writes "own" and
 * "only threads with an open report" in prose, and encoding that prose twice would just move the
 * transcription problem. Grant/deny is the half that decides whether a role can reach a key at all. The
 * rules themselves are pinned by `permissions.test.ts`.
 *
 * Every intended divergence is listed in `DIVERGENCES` with its reason. An unlisted divergence fails, and a
 * listed one that no longer diverges fails too, so the list cannot rot. It is empty: the code and the
 * document agree cell for cell (the narrowings of the spec are in the document itself).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ACTIONS, COLUMNS, PERMISSION_MATRIX, type Action, type Column } from '../core/permissions';

const MATRIX_DOC = join(__dirname, '..', '..', '..', '..', 'docs', 'architecture', 'permission-matrix.md');

/** A doc cell that grants nothing: `–`, or an empty cell. */
function docCellDenies(cell: string): boolean {
  // Strip emphasis and the trailing parenthetical the document uses for reasons ("– (own listing)").
  const c = cell
    .replace(/[`*]/g, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
  return c === '' || c === '–' || c === '-';
}

/** Row label (as the table writes it) → the keys implementing that row. */
const ROW_ACTIONS: Record<string, Action[]> = {
  'listing.create': ['listing.create'],
  'listing.update / listing.submit': ['listing.update', 'listing.submit'],
  'listing.pause / listing.resume / listing.archive': ['listing.pause', 'listing.resume', 'listing.archive'],
  'listing.mark_rented_sold / listing.reopen': ['listing.mark_rented_sold', 'listing.reopen'],
  'listing.renew': ['listing.renew'],
  'listing.boost / listing.boost_cancel': ['listing.boost', 'listing.boost_cancel'],
  'subscription.manage': ['subscription.manage'],
  'listing.approve / listing.reject': ['listing.approve', 'listing.reject'],
  'listing.remove (take-down)': ['listing.remove'],
  'listing.report': ['listing.report'],
  'report.resolve': ['report.resolve'],
  'verification.submit': ['verification.submit'],
  'agency.manage': ['agency.manage'],
  'verification.review / verification.revoke': ['verification.review', 'verification.revoke'],
  'conversation.start': ['conversation.start'],
  'message.send': ['message.send'],
  'conversation.read': ['conversation.read'],
  'conversation.read_reported': ['conversation.read_reported'],
  'user.block': ['user.block'],
  'notification.preferences': ['notification.preferences'],
  'account.own_data': ['account.own_data'],
  'offer.submit / offer.withdraw': ['offer.submit', 'offer.withdraw'],
  'offer.counter (either side)': ['offer.counter'],
  'offer.accept / offer.decline': ['offer.accept', 'offer.decline'],
  'viewing.request / viewing.cancel': ['viewing.request', 'viewing.cancel'],
  'viewing.confirm / viewing.decline / viewing.reschedule': ['viewing.confirm', 'viewing.decline', 'viewing.reschedule'],
  'contact.reveal_phone': ['contact.reveal_phone'],
  'contact.preferences': ['contact.preferences'],
  'account.delete': ['account.delete'],
  'order.create': ['order.create'],
  'order.cancel / payment.submit_receipt': ['order.cancel', 'payment.submit_receipt'],
  'payment.confirm / payment.reject': ['payment.confirm', 'payment.reject'],
  'payment.refund / entitlement.grant': ['payment.refund', 'entitlement.grant'],
  'invoice.read': ['invoice.read'],
  'catalog.manage / plan.manage / bank_account.manage': ['catalog.manage', 'plan.manage', 'bank_account.manage'],
  'user.suspend / user.reinstate': ['user.suspend', 'user.reinstate'],
  'staff.manage (grant or revoke staff roles)': ['staff.manage'],
  'location.manage / settings.manage / feature_flag.manage': ['location.manage', 'settings.manage', 'feature_flag.manage'],
  'audit.read': ['audit.read'],
  'report.revenue': ['report.revenue'],
  'analytics.listing (views, leads)': ['analytics.listing'],
  'import.manage (agent inventory import)': ['import.manage'],
};

/** Intended, documented divergences: `<action>/<column>` → why. */
const DIVERGENCES: Record<string, string> = {};

interface DocRow {
  label: string;
  cells: Record<Column, string>;
}

function parseRows(md: string): DocRow[] {
  const rows: DocRow[] = [];
  let inTable = false;

  for (const line of md.split('\n')) {
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells[0] === 'Action') {
      inTable = cells.length === COLUMNS.length + 1;
      continue;
    }
    if (!inTable || /^-+$/.test(cells[0])) continue;

    const label = cells[0].replace(/`/g, '').trim();
    if (!ROW_ACTIONS[label]) continue;
    const mapped = {} as Record<Column, string>;
    COLUMNS.forEach((column, i) => {
      mapped[column] = cells[i + 1] ?? '';
    });
    rows.push({ label, cells: mapped });
  }
  return rows;
}

describe('v2 matrix: transcription parity with docs/architecture/permission-matrix.md', () => {
  // No skip when the document is missing: a parity check that can vanish is not one.
  const md = readFileSync(MATRIX_DOC, 'utf8');
  const rows = parseRows(md);

  it('finds every row of the table', () => {
    expect(rows.length).toBe(Object.keys(ROW_ACTIONS).length);
  });

  it('has the five columns of spec §3, in order', () => {
    expect([...COLUMNS]).toEqual(['user_seeker', 'user_lister', 'moderator', 'finance', 'admin']);
    const header = md.split('\n').find((l) => l.startsWith('| Action |'));
    expect(header).toBe('| Action | user (seeker) | user (lister, own) | moderator | finance | admin |');
  });

  it('maps every documented row to at least one key', () => {
    const labels = new Set(rows.map((r) => r.label));
    for (const label of Object.keys(ROW_ACTIONS)) {
      expect(labels.has(label), `"${label}" is mapped but no longer in the document`).toBe(true);
    }
  });

  it('covers every key with a documented row, and every mapped key exists', () => {
    const covered = new Set(Object.values(ROW_ACTIONS).flat());
    for (const action of ACTIONS) {
      expect(covered.has(action), `${action} is not traceable to a row of the document`).toBe(true);
    }
    for (const action of covered) {
      expect(PERMISSION_MATRIX[action], `${action} is documented but is not in the matrix`).toBeDefined();
    }
    expect(covered.size).toBe(ACTIONS.length);
  });

  it("each key's label is the document row it is mapped to", () => {
    for (const [label, actions] of Object.entries(ROW_ACTIONS)) {
      for (const action of actions) {
        expect(PERMISSION_MATRIX[action].label, action).toBe(label);
      }
    }
  });

  for (const docRow of rows) {
    for (const action of ROW_ACTIONS[docRow.label]) {
      describe(`${docRow.label} → ${action}`, () => {
        for (const column of COLUMNS) {
          const cell = docRow.cells[column];
          const key = `${action}/${column}`;
          const docDenies = docCellDenies(cell);
          const codeDenies = PERMISSION_MATRIX[action].cells[column].kind === 'deny';

          it(`${column}: "${cell || '(empty)'}"`, () => {
            if (DIVERGENCES[key]) {
              expect(docDenies, `${key} no longer diverges — drop it from DIVERGENCES`).not.toBe(codeDenies);
              return;
            }
            expect(codeDenies, `${key}: document says "${cell}", code says ${codeDenies ? 'deny' : 'grant'}`).toBe(docDenies);
          });
        }
      });
    }
  }
});
