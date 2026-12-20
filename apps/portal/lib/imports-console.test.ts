import { describe, expect, it } from 'vitest';

import {
  BATCH_STATUS_LABEL,
  OUTCOMES,
  OUTCOME_HELP,
  OUTCOME_LABEL,
  OUTCOME_TONE,
  batchControls,
  canApply,
  commitBlocker,
  importErrorText,
  isFeatureOff,
  leftOutNotice,
  parseOutcome,
  previewRow,
  problemText,
  reviewReasonText,
} from './imports-console';

const counts = (rows: Record<string, number>, committed = 0) => ({ rows, committed });

describe('outcomes', () => {
  it('every one of the six outcomes has a label, a tone and a help line, and the failed one is a danger', () => {
    expect([...OUTCOMES].sort()).toEqual(['failed', 'new', 'review_required', 'skipped', 'unchanged', 'updated']);
    for (const o of OUTCOMES) {
      expect(OUTCOME_LABEL[o], o).toBeTruthy();
      expect(OUTCOME_HELP[o], o).toBeTruthy();
      expect(OUTCOME_TONE[o], o).toBeTruthy();
    }
    expect(OUTCOME_TONE.failed).toBe('danger');
  });

  it('a filter value is one of the six outcomes, or nothing', () => {
    expect(parseOutcome('new')).toBe('new');
    expect(parseOutcome(['review_required', 'new'])).toBe('review_required');
    expect(parseOutcome('deleted')).toBeUndefined();
    expect(parseOutcome(undefined)).toBeUndefined();
  });

  it('no help line promises that a missing property will be removed', () => {
    for (const o of OUTCOMES) expect(OUTCOME_HELP[o].toLowerCase(), o).not.toMatch(/delet|deactivat|remov/);
  });
});

describe('review decisions', () => {
  it('only a listing the agency edited can be overwritten; the other two reasons can only be left alone', () => {
    expect(canApply('edited_since_import')).toBe(true);
    expect(canApply('listing_not_editable')).toBe(false);
    expect(canApply('listing_closed')).toBe(false);
    expect(canApply(null)).toBe(false);
  });

  it('says every reason in words, and a reason it does not know without showing the code', () => {
    expect(reviewReasonText('edited_since_import')).toMatch(/edited/);
    expect(reviewReasonText('listing_closed')).toMatch(/closed/);
    expect(reviewReasonText('something_new')).toBe('Needs a decision.');
    expect(reviewReasonText(null)).toBe('Needs a decision.');
  });
});

describe('which controls a batch offers', () => {
  it('a draft with a new or updated row can be imported, cancelled and have its sheet replaced', () => {
    expect(batchControls('draft', counts({ new: 3 }))).toEqual({ canEditSheet: true, canCommit: true, canResume: false, canCancel: true, canRollback: false });
    expect(batchControls('draft', counts({ updated: 1 })).canCommit).toBe(true);
  });

  it('a draft with nothing to write cannot be imported, and says why', () => {
    for (const rows of [{}, { unchanged: 4 }, { failed: 2 }, { review_required: 1, skipped: 1 }] as Record<string, number>[]) {
      expect(batchControls('draft', counts(rows)).canCommit, JSON.stringify(rows)).toBe(false);
      expect(commitBlocker('draft', { rows }), JSON.stringify(rows)).toBeTruthy();
    }
    expect(commitBlocker('draft', { rows: { new: 1 } })).toBeNull();
  });

  it('failed rows and undecided rows do not block the import (the door does not), but the Admin is told what is left out', () => {
    const c = counts({ new: 2, failed: 1, review_required: 2 });
    expect(batchControls('draft', c).canCommit).toBe(true);
    expect(leftOutNotice(c)).toBe('Not imported: 1 failed row and 2 rows waiting for a decision. They stay as they are, and a later sheet can fix them.');
    expect(leftOutNotice(counts({ new: 2 }))).toBeNull();
  });

  it('an importing batch can only be continued; a finished one can be rolled back only if it wrote something; the rest offer nothing', () => {
    expect(batchControls('committing', counts({ new: 2 }))).toEqual({ canEditSheet: false, canCommit: false, canResume: true, canCancel: false, canRollback: false });
    expect(batchControls('committed', counts({ new: 2 }, 2)).canRollback).toBe(true);
    expect(batchControls('committed', counts({ unchanged: 2 }, 0)).canRollback).toBe(false);
    for (const s of ['cancelled', 'rolled_back'] as const) {
      expect(batchControls(s, counts({ new: 2 }, 2)), s).toEqual({ canEditSheet: false, canCommit: false, canResume: false, canCancel: false, canRollback: false });
    }
  });

  it('a batch past draft has no blocker to show', () => {
    expect(commitBlocker('committed', { rows: {} })).toBeNull();
  });

  it('every status has a label', () => {
    for (const s of ['draft', 'committing', 'committed', 'cancelled', 'rolled_back'] as const) expect(BATCH_STATUS_LABEL[s]).toBeTruthy();
  });
});

describe('error copy', () => {
  it('says a bare code in words, from the message first and the code second, and never shows a code it does not know', () => {
    expect(importErrorText({ code: 'CONFLICT', message: 'import_batch_not_draft' })).toMatch(/no longer a draft/);
    expect(importErrorText({ code: 'FORBIDDEN', message: 'forbidden' })).toMatch(/Only an Admin/);
    expect(importErrorText({ code: 'CONFLICT', message: 'some_future_code' })).toBe('That could not be done. Try again in a moment.');
    expect(importErrorText(null)).toBe('Something went wrong. Try again.');
  });

  it('knows the refusal the flag gives', () => {
    expect(isFeatureOff({ code: 'CONFLICT', message: 'feature_disabled' })).toBe(true);
    expect(isFeatureOff({ code: 'FORBIDDEN', message: 'forbidden' })).toBe(false);
    expect(isFeatureOff(null)).toBe(false);
  });
});

describe('the row preview', () => {
  it('keeps the English and the Amharic title apart and says the facts in a line', () => {
    const p = previewRow({
      purpose: 'rent', property_type: 'apartment', price: 45000, bedrooms: 2, area_sqm: 85.5, neighborhood: 'Bole Atlas',
      title: 'Two bedroom ባለ ሁለት መኝታ', i18n: { title: { en: 'Two bedroom', am: 'ባለ ሁለት መኝታ' } },
    });
    expect(p.title_en).toBe('Two bedroom');
    expect(p.title_am).toBe('ባለ ሁለት መኝታ');
    expect(p.summary).toBe('apartment · for rent · 45,000 ETB / month · 2 bed · 85.5 m² · Bole Atlas');
  });

  it('survives a row with nothing in it', () => {
    expect(previewRow({})).toEqual({ title_en: null, title_am: null, summary: '' });
    expect(previewRow({ purpose: 'sale', price: 5_000_000, property_type: 'land' }).summary).toBe('land · for sale · 5,000,000 ETB');
  });

  it('says a problem with its column', () => {
    expect(problemText({ field: 'price', code: 'invalid_price', message: 'Enter a number.' })).toBe('price: Enter a number.');
    expect(problemText({ code: 'x' })).toBe('x');
    expect(problemText(null)).toBe('Problem');
  });
});
