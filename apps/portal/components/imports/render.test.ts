/**
 * The agent-import screens rendered to static HTML: the batch list, the dry-run table in the states that matter (new, review required with and
 * without the overwrite choice, failed, committed), the picker with an account that cannot be imported for, the controls per batch state, and
 * the "switched off" notice. Not a pixel check: it proves the facts an Admin needs are in the markup, in words and not only in colour.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api/modules/imports/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return {
    searchImportAgenciesAction: ok,
    createImportBatchAction: ok,
    decideImportRowAction: ok,
    downloadImportTemplateAction: ok,
    uploadImportSheetAction: ok,
    moveImportBatchAction: ok,
    runImportCommitAction: ok,
    rollbackImportBatchAction: ok,
  };
});

import type { ImportBatchDetail, ImportBatchSummary, ImportRowView } from '@Gezalink/api/modules/imports';
import { BatchActions } from './BatchActions';
import { BatchHeader, BatchesTable, ImportsOff, RowsTable } from './ImportViews';
import { NewImportForm } from './NewImportForm';
import { RowDecision } from './RowDecision';
import { SheetPanel } from './SheetPanel';
import { batchControls } from '@/lib/imports-console';

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const BATCH = '5b0c1b6e-0e0b-4b0e-9a64-1c7a7a0d0a01';

const summary = (over: Partial<ImportBatchSummary> = {}): ImportBatchSummary => ({
  id: BATCH, owner_id: 'o1', owner_name: 'Sara Bekele', business_name: 'Bekele Homes', status: 'draft', label: 'Bole portfolio', file_name: 'bole.xlsx',
  created_by: 'a1', created_at: '2026-12-20T08:00:00Z', confirmed_at: null, committed_at: null, rolled_back_at: null,
  counts: { rows: { new: 3, review_required: 1 }, committed: 0, media: {} }, ...over,
});

const detail = (over: Partial<ImportBatchDetail> = {}): ImportBatchDetail => ({
  id: BATCH, owner_id: 'o1', owner_name: 'Sara Bekele', business_name: 'Bekele Homes', source_kind: 'agency', origin: 'admin_upload', status: 'draft', label: null,
  file_name: 'bole.xlsx', sheet_sha256: 'x', created_by: 'a1', confirmed_by: null, confirmed_at: null, committed_at: null, cancelled_at: null, rolled_back_at: null,
  rollback_summary: null, note: null, created_at: '2026-12-20T08:00:00Z', owner_eligible: true, owner_ineligible_reason: null,
  counts: { rows: { new: 3, updated: 1, unchanged: 2, review_required: 1, failed: 1 }, committed: 0, media: {} }, ...over,
});

const row = (over: Partial<ImportRowView> = {}): ImportRowView => ({
  id: 'r1', row_number: 2, external_ref: 'BOLE-0001', outcome: 'new', plan_reason: null, state: 'staged', error_code: null, error_detail: null, errors: [], warnings: [],
  content: { purpose: 'rent', property_type: 'apartment', price: 45000, i18n: { title: { en: 'Two bedroom', am: 'ባለ ሁለት መኝታ' } } },
  listing_id: null, plan_listing_id: null, decision: null, media: [], ...over,
});

describe('the batch list', () => {
  it('shows the agency, the label, the status in words and the row counts; an empty list says so', () => {
    const t = text(html(createElement(BatchesTable, { items: [summary(), summary({ id: 'b2', status: 'committed', business_name: null, counts: { rows: { new: 2 }, committed: 2, media: {} } })] })));
    expect(t).toContain('Bekele Homes');
    expect(t).toContain('Bole portfolio');
    expect(t).toContain('Draft');
    expect(t).toContain('Imported');
    expect(t).toContain('2 imported');
    expect(text(html(createElement(BatchesTable, { items: [] })))).toContain('No imports yet');
  });
});

describe('the batch header', () => {
  it('lists the six outcomes with their counts as filter links, and marks the active one', () => {
    const out = html(createElement(BatchHeader, { batch: detail(), activeOutcome: 'review_required' }));
    for (const label of ['New', 'Updated', 'Unchanged', 'Skipped', 'Needs a decision', 'Failed']) expect(text(out)).toContain(label);
    expect(out).toContain(`/admin/imports/${BATCH}?outcome=new`);
    expect(out).toContain('aria-current="true"');
  });

  it('warns when nothing more can be imported for the account, and reports a rollback', () => {
    const out = text(html(createElement(BatchHeader, { batch: detail({ owner_eligible: false, owner_ineligible_reason: 'owner_not_active', status: 'rolled_back', rollback_summary: { archived: 2, kept_not_draft: 1, kept_edited: 0 } }) })));
    expect(out).toContain('Nothing more can be imported for this account (owner not active)');
    expect(out).toContain('Rolled back: 2 archived, 1 kept (submitted since)');
  });
});

describe('the dry-run table', () => {
  const render = (items: ImportRowView[], locked = false) => html(createElement(RowsTable, { batchId: BATCH, items, total: items.length, page: 1, hrefFor: (p: number) => `?page=${p}`, locked }));

  it('shows both titles apart, the facts line and the outcome in words', () => {
    const t = text(render([row()]));
    expect(t).toContain('BOLE-0001');
    expect(t).toContain('Two bedroom');
    expect(t).toContain('ባለ ሁለት መኝታ');
    expect(t).toContain('apartment · for rent · 45,000 ETB / month');
    expect(t).toContain('New');
  });

  it('a review-required row says why and offers the overwrite only when the agency edited it', () => {
    const edited = render([row({ outcome: 'review_required', plan_reason: 'edited_since_import', plan_listing_id: 'l1' })]);
    expect(text(edited)).toContain('The agency edited this listing after the last import.');
    expect(edited).toContain('Overwrite with the sheet');
    expect(edited).toContain('Leave it alone');
    const live = render([row({ outcome: 'review_required', plan_reason: 'listing_not_editable' })]);
    expect(live).not.toContain('Overwrite with the sheet');
    expect(live).toContain('Leave it alone');
  });

  it('a failed row shows its problems with the column; a warning is shown too', () => {
    const t = text(render([row({ outcome: 'failed', state: 'failed', errors: [{ field: 'price', code: 'invalid_price', message: 'Enter a number.' }], warnings: [{ field: 'price', code: 'low_rent', message: 'That rent looks low.' }] })]));
    expect(t).toContain('Failed');
    expect(t).toContain('price: Enter a number.');
    expect(t).toContain('price: That rent looks low.');
  });

  it('a committed row says it was imported, and a locked table disables the decision', () => {
    expect(text(render([row({ state: 'committed', listing_id: 'l9' })]))).toContain('Imported');
    const locked = render([row({ outcome: 'review_required', plan_reason: 'edited_since_import' })], true);
    expect(locked).toContain('disabled');
  });

  it('an empty page says so', () => {
    expect(text(render([]))).toContain('No rows to show');
  });
});

describe('the decision buttons', () => {
  it('show a decision already made', () => {
    const t = text(html(createElement(RowDecision, { batchId: BATCH, rowId: 'r1', reason: 'edited_since_import', decision: 'skip' })));
    expect(t).toContain('Decided: leave alone');
  });
});

describe('the picker', () => {
  it('starts with the search and a button that cannot be pressed before an agency is chosen', () => {
    const out = html(createElement(NewImportForm));
    expect(out).toContain('Find an agency');
    expect(text(out)).toContain('Choose an agency to continue');
    expect(out).toContain('disabled');
    expect(text(out)).toContain('nothing is billed, boosted or published by the import');
  });
});

describe('the sheet panel', () => {
  it('offers the template and the upload while the batch is a draft, and only the template after', () => {
    const open = html(createElement(SheetPanel, { batchId: BATCH, fileName: null, disabled: false }));
    expect(open).toContain('Download the template');
    expect(open).toContain('Sheet file');
    expect(text(open)).toContain('English and Amharic are kept as two separate fields');
    const shut = html(createElement(SheetPanel, { batchId: BATCH, fileName: 'bole.xlsx', disabled: true }));
    expect(shut).not.toContain('Sheet file');
    expect(text(shut)).toContain('can no longer be changed');
    expect(text(shut)).toContain('Last read: bole.xlsx');
  });
});

describe('the batch controls', () => {
  const render = (status: Parameters<typeof batchControls>[0], rows: Record<string, number>, committed = 0) =>
    text(html(createElement(BatchActions, { batchId: BATCH, controls: batchControls(status, { rows, committed }), counts: { rows }, writable: (rows.new ?? 0) + (rows.updated ?? 0) })));

  it('a draft offers review-and-import and cancel; nothing destructive is offered for a batch that wrote nothing', () => {
    const t = render('draft', { new: 2 });
    expect(t).toContain('Review and import');
    expect(t).toContain('Cancel the import');
    expect(t).not.toContain('Roll back');
  });

  it('an importing batch offers to continue; a finished one offers a rollback', () => {
    expect(render('committing', { new: 2 })).toContain('Continue the import');
    expect(render('committed', { new: 2 }, 2)).toContain('Roll back');
    expect(render('rolled_back', { new: 2 }, 2)).not.toContain('Roll back');
  });
});

describe('when the flag is off', () => {
  it('says so and points at the flags page', () => {
    const out = html(createElement(ImportsOff));
    expect(text(out)).toContain('Agent imports are switched off');
    expect(out).toContain('/admin/flags');
  });
});
