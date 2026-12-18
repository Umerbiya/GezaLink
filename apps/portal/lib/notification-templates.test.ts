import { describe, expect, it } from 'vitest';

import { errorsFor, insertAt, placeholder, problemError, saveFailure } from './notification-templates';

describe('problemError', () => {
  it('names the placeholder that is not declared, on the field it is in', () => {
    expect(problemError({ field: 'body', code: 'template_variable_unknown', detail: 'nonsense' })).toEqual({
      field: 'body',
      message: '{{nonsense}} is not a placeholder this notice can fill. Use only the placeholders listed beside the form.',
    });
  });

  it.each([
    ['template_variable_malformed', /half written/],
    ['template_copy_rule', /exclamation marks and emoji/],
    ['template_title_required', /Write a title/],
    ['template_title_too_long', /200 characters/],
    ['template_body_required', /Write the message/],
    ['template_body_too_long', /2,000 characters/],
  ] as const)('%s has its own sentence', (code, text) => {
    expect(problemError({ field: 'title', code }).message).toMatch(text);
  });
});

describe('saveFailure: the trigger\'s refusals become form errors', () => {
  const unknown = { field: 'body', code: 'template_variable_unknown', detail: 'nonsense' } as const;

  it('shows a refused placeholder against the field and name the preview found', () => {
    expect(saveFailure({ code: 'CONFLICT', message: 'template_variable_unknown' }, [unknown])).toEqual([
      { field: 'body', message: expect.stringContaining('{{nonsense}}') },
    ]);
  });

  it('keeps every field the preview flagged for the same code', () => {
    const both = [unknown, { field: 'title', code: 'template_variable_unknown', detail: 'other' } as const];
    const errors = saveFailure({ code: 'CONFLICT', message: 'template_variable_unknown' }, both);
    expect(errors.map((e) => e.field)).toEqual(['body', 'title']);
  });

  it('puts a refusal the preview did not see on the form, with the same wording rule', () => {
    expect(saveFailure({ code: 'CONFLICT', message: 'template_variable_unknown' })).toEqual([
      { field: 'form', message: expect.stringContaining('not one this notice can fill') },
    ]);
    expect(saveFailure({ code: 'CONFLICT', message: 'template_copy_rule' }, [unknown])).toEqual([
      { field: 'form', message: expect.stringContaining('exclamation marks and emoji') },
    ]);
    expect(saveFailure({ code: 'CONFLICT', message: 'template_variable_malformed' })[0]!.field).toBe('form');
  });

  it('maps the codes that belong to no field', () => {
    expect(saveFailure({ code: 'CONFLICT', message: 'template_wording_only' })[0]!.message).toMatch(/Only the wording/);
    expect(saveFailure({ code: 'NOT_FOUND', message: 'template_not_found' })[0]!.message).toMatch(/no longer exists/);
    expect(saveFailure({ code: 'FORBIDDEN', message: 'forbidden' })[0]!.message).toMatch(/Only an Admin/);
    expect(saveFailure({ code: 'FORBIDDEN', message: 'You are not allowed to do that.' })[0]!.message).toMatch(/Only an Admin/);
    expect(saveFailure({ code: 'CONFLICT', message: 'account_suspended' })[0]!.message).toMatch(/suspended/);
    expect(saveFailure({ code: 'UNAUTHENTICATED', message: 'You are not signed in.' })[0]!.message).toMatch(/Sign in/);
  });

  it('never shows an unknown code, and never throws on one', () => {
    for (const code of ['internal_error', 'something_new', '']) {
      const [e] = saveFailure({ code: 'CONFLICT', message: code });
      expect(e).toEqual({ field: 'form', message: 'The wording could not be saved. Try again.' });
    }
  });

  it('a prototype name is not a code', () => {
    expect(saveFailure({ code: 'CONFLICT', message: 'constructor' })[0]!.message).toBe('The wording could not be saved. Try again.');
    expect(saveFailure({ code: 'CONFLICT', message: 'toString' })[0]!.message).toBe('The wording could not be saved. Try again.');
  });
});

describe('errorsFor, placeholder, insertAt', () => {
  it('groups messages by field', () => {
    const errors = [
      { field: 'title', message: 'a' },
      { field: 'body', message: 'b' },
      { field: 'title', message: 'c' },
    ] as const;
    expect(errorsFor(errors, 'title')).toEqual(['a', 'c']);
    expect(errorsFor(errors, 'form')).toEqual([]);
  });

  it('writes a placeholder and inserts it at the caret or over a selection', () => {
    expect(placeholder('listing_title')).toBe('{{listing_title}}');
    expect(insertAt('Open it', 5, 5, '{{x}} ')).toEqual({ value: 'Open {{x}} it', caret: 11 });
    expect(insertAt('Open it', 0, 4, '{{x}}')).toEqual({ value: '{{x}} it', caret: 5 });
    expect(insertAt('abc', 99, 120, 'Z')).toEqual({ value: 'abcZ', caret: 4 });
  });
});
