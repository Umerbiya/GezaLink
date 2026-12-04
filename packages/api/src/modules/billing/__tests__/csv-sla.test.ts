/** S4.7: the pure parts of the Finance console: CSV quoting (spreadsheet-safe) and the SLA clock. */
import { describe, expect, it } from 'vitest';

import { csvCell, toCsv } from '../csv';
import { PAYMENT_SLA_HOURS, slaState } from '../rules';

describe('csv', () => {
  it('quotes what needs it and leaves the rest bare', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  it('defuses a cell a spreadsheet would run as a formula, but keeps a number\'s sign', () => {
    for (const evil of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=1', '=HYPERLINK("x")']) {
      expect(csvCell(evil).replace(/^"/, '').startsWith("'"), evil).toBe(true);
    }
    expect(csvCell('-575.00')).toBe('-575.00');
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell('+251911000000')).toBe("'+251911000000");
  });

  it('joins rows with CRLF and ends with one', () => {
    expect(toCsv(['a', 'b'], [[1, 'x,y'], [2, null]])).toBe('a,b\r\n1,"x,y"\r\n2,\r\n');
    expect(toCsv(['a'], [])).toBe('a\r\n');
  });
});

describe('the SLA clock', () => {
  it('is 24 hours, ok under three quarters of it, due soon up to it, late from it', () => {
    expect(PAYMENT_SLA_HOURS).toBe(24);
    expect(slaState(0)).toBe('ok');
    expect(slaState(18 * 60 - 1)).toBe('ok');
    expect(slaState(18 * 60)).toBe('due_soon');
    expect(slaState(24 * 60 - 1)).toBe('due_soon');
    expect(slaState(24 * 60)).toBe('late');
    expect(slaState(40 * 60)).toBe('late');
  });
  it('takes the SLA as a parameter', () => {
    expect(slaState(61, 1)).toBe('late');
    expect(slaState(46, 1)).toBe('due_soon');
  });
});
