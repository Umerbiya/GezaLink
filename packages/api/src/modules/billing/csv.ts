/**
 * `billing` — CSV for the accounting export (S4.7, spec monetization §8). Pure.
 *
 * RFC 4180 quoting plus one rule of its own: a cell that a spreadsheet would run as a formula (it starts with `=`, `+`, `-` or `@`)
 * is prefixed with a single quote, because a buyer's name is user input and lands in this file. Numbers pass through untouched: the
 * amounts are decimal strings and a negative amount is a number, not a formula, so a cell that is only a number keeps its sign.
 */

const NUMBER = /^-?\d+(\.\d+)?$/;

export function csvCell(value: string | number | null | undefined): string {
  let s = value == null ? '' : String(value);
  if (!NUMBER.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
