/**
 * The template editor's error copy (dec-13 R6.3): what an Admin reads when the wording they wrote is refused.
 *
 * Two things refuse wording: the editor's own check, which the preview action runs while the Admin types (`TemplateProblem`, with the
 * placeholder named), and the table's guard trigger, which answers a save with a bare code (`template_variable_unknown`, ...) and no field
 * or name. Both end up as a `FormError` on the title, the body or the form. A save that the door refuses is shown against the field of the
 * problem the preview already found for that code, so the message can name the placeholder the trigger does not.
 *
 * English only (the staff console).
 */
import type { TemplateProblem, TemplateProblemCode } from '@Gezalink/api/modules/notifications';

export type FormErrorField = 'title' | 'body' | 'form';

export interface FormError {
  field: FormErrorField;
  message: string;
}

/** One sentence per code the wording check can produce. `Record<TemplateProblemCode, ...>` fails to compile when the service adds a code. */
const PROBLEM_COPY: Record<TemplateProblemCode, (detail?: string) => string> = {
  template_variable_unknown: (name) =>
    name
      ? `{{${name}}} is not a placeholder this notice can fill. Use only the placeholders listed beside the form.`
      : 'A placeholder in the text is not one this notice can fill. Use only the placeholders listed beside the form.',
  template_variable_malformed: () => 'A placeholder is half written. Write it as {{name}}, with no spaces inside the braces, or remove the braces.',
  template_copy_rule: () => 'Remove exclamation marks and emoji: a notice states the fact calmly.',
  template_title_required: () => 'Write a title.',
  template_title_too_long: () => 'The title can be at most 200 characters.',
  template_body_required: () => 'Write the message.',
  template_body_too_long: () => 'The message can be at most 2,000 characters.',
};

/** Codes that belong to no one field. */
const FORM_COPY: Record<string, string> = {
  template_wording_only: 'Only the wording of a notice can be changed here, not its links, its category or its placeholders.',
  template_not_found: 'This template no longer exists. Reload the page.',
  forbidden: 'Only an Admin can edit notification wording.',
  FORBIDDEN: 'Only an Admin can edit notification wording.',
  account_suspended: 'Your account is suspended, so it cannot save changes.',
  UNAUTHENTICATED: 'You are signed out. Sign in again.',
  invalid_input: 'That request was not valid. Reload the page and try again.',
};

const GENERIC = 'The wording could not be saved. Try again.';

const has = (table: object, code: string): boolean => Object.prototype.hasOwnProperty.call(table, code);
const isProblemCode = (code: string): code is TemplateProblemCode => has(PROBLEM_COPY, code);

/** The form error of one problem the wording check found. */
export function problemError(problem: TemplateProblem): FormError {
  return { field: problem.field, message: PROBLEM_COPY[problem.code](problem.detail) };
}

/**
 * The form errors for an action's failure. `error.message` carries the bare code of a refusal (as the flags and settings consoles read it)
 * and `error.code` the portal's own class (`FORBIDDEN`, `CONFLICT`, ...). `known` is what the preview last found wrong with the draft: a
 * refused code is shown on the field(s) of the same code there, with the placeholder named; without one it goes on the form.
 */
export function saveFailure(error: { code: string; message: string }, known: readonly TemplateProblem[] = []): FormError[] {
  const bare = isProblemCode(error.message) || has(FORM_COPY, error.message) ? error.message : error.code;
  if (isProblemCode(bare)) {
    const matching = known.filter((p) => p.code === bare);
    if (matching.length > 0) return matching.map(problemError);
    return [{ field: 'form', message: PROBLEM_COPY[bare]() }];
  }
  return [{ field: 'form', message: has(FORM_COPY, bare) ? FORM_COPY[bare]! : GENERIC }];
}

/** The messages for one field, in the order given. */
export function errorsFor(errors: readonly FormError[], field: FormErrorField): string[] {
  return errors.filter((e) => e.field === field).map((e) => e.message);
}

/** `{{name}}`: what the chip inserts and the list shows. */
export const placeholder = (name: string): string => `{{${name}}}`;

/** Insert `text` into `value` replacing the selection `[start, end)`, and where the caret goes after it. */
export function insertAt(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const a = Math.max(0, Math.min(start, value.length));
  const b = Math.max(a, Math.min(end, value.length));
  return { value: value.slice(0, a) + text + value.slice(b), caret: a + text.length };
}
