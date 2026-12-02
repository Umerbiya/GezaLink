/**
 * S4.1: the quote arithmetic, with no database. Amounts are exact decimal strings and integer cents; VAT is extracted from a
 * VAT-inclusive price once, on the order total, rounded half up.
 */
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import { DomainError } from '../../../core/errors';
import { MAX_PRICE_MINOR, fromMinor, fromRateScaled, toMinor, toRateScaled, totalsOf, vatIncluded } from '../money';

const code = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
};

describe('toMinor / fromMinor', () => {
  it('reads a plain decimal exactly', () => {
    const table: Array<[string, bigint]> = [
      ['0', 0n], ['0.00', 0n], ['5', 500n], ['5.5', 550n], ['5.05', 505n], ['0.05', 5n], ['1250', 125000n], ['1250.50', 125050n],
      ['  1250.5 ', 125050n], ['9999999999999.99', 999999999999999n],
    ];
    for (const [text, minor] of table) expect(toMinor(text), text).toBe(minor);
  });

  it('refuses everything that is not a non-negative decimal with at most two places', () => {
    for (const bad of ['', ' ', '-1', '-0.01', '1.234', '1,250', '1e3', '.5', '5.', 'abc', '1 000', '0x10', '99999999999999.00', '１２'])
      expect(code(() => toMinor(bad)), JSON.stringify(bad)).toBe('invalid_amount');
    expect(code(() => toMinor(1250 as unknown as string))).toBe('invalid_amount');
  });

  it('prints two decimals, always, and round-trips', () => {
    expect(fromMinor(0n)).toBe('0.00');
    expect(fromMinor(5n)).toBe('0.05');
    expect(fromMinor(550n)).toBe('5.50');
    expect(fromMinor(125050n)).toBe('1250.50');
    expect(fromMinor(-5n)).toBe('-0.05');
    for (const text of ['0.00', '0.01', '12.30', '1250.50', '99999999.99']) expect(fromMinor(toMinor(text))).toBe(text);
  });

  it('the editor ceiling is 99,999,999.99 ETB', () => {
    expect(fromMinor(MAX_PRICE_MINOR)).toBe('99999999.99');
  });
});

describe('VAT rate', () => {
  it('reads a fraction from a string or a number, to four places', () => {
    expect(toRateScaled('0.15')).toBe(1500n);
    expect(toRateScaled('0.1500')).toBe(1500n);
    expect(toRateScaled(0.15)).toBe(1500n);
    expect(toRateScaled(0)).toBe(0n);
    expect(toRateScaled(1)).toBe(10000n);
    expect(toRateScaled('0.0725')).toBe(725n);
  });

  it('refuses a rate outside 0..1 and anything that is not a number', () => {
    for (const bad of [-0.01, 1.01, 15, Number.NaN, 'fifteen', Number.POSITIVE_INFINITY]) expect(code(() => toRateScaled(bad)), String(bad)).toBe('invalid_vat_rate');
  });

  it('prints four places', () => {
    expect(fromRateScaled(1500n)).toBe('0.1500');
    expect(fromRateScaled(0n)).toBe('0.0000');
    expect(fromRateScaled(10000n)).toBe('1.0000');
    expect(fromRateScaled(725n)).toBe('0.0725');
  });
});

describe('vatIncluded: the VAT inside a VAT-inclusive amount', () => {
  const vat = (gross: string, rate: string) => fromMinor(vatIncluded(toMinor(gross), toRateScaled(rate)));

  it('is gross × r / (1 + r), not gross × r', () => {
    expect(vat('115.00', '0.15')).toBe('15.00');
    expect(vat('1150.00', '0.15')).toBe('150.00');
    expect(vat('100.00', '0.15')).toBe('13.04'); // 13.0434…
    expect(vat('1000.00', '0.15')).toBe('130.43'); // 130.4347…
    expect(vat('200.00', '0.10')).toBe('18.18'); // 18.1818…
  });

  it('rounds half up to the cent', () => {
    // at a 100 % rate the VAT is exactly half the gross: an odd number of cents ends in .5
    expect(vatIncluded(1n, 10000n)).toBe(1n);
    expect(vatIncluded(2n, 10000n)).toBe(1n);
    expect(vatIncluded(3n, 10000n)).toBe(2n);
    expect(vatIncluded(5n, 10000n)).toBe(3n);
    // just under and just over the half
    expect(vat('0.04', '0.15')).toBe('0.01'); // 0.52 of a cent
    expect(vat('0.03', '0.15')).toBe('0.00'); // 0.39 of a cent
  });

  it('is zero at a zero rate and for a free product', () => {
    expect(vat('1250.00', '0')).toBe('0.00');
    expect(vat('0.00', '0.15')).toBe('0.00');
  });

  it('agrees with an independent decimal.js implementation over 5,000 random cases', () => {
    // a small fixed-seed generator, so a failure is reproducible
    let seed = 20261202;
    const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    for (let i = 0; i < 5000; i++) {
      const cents = BigInt(Math.floor(next() * 1e9));
      const rate = Math.round(next() * 3000) / 10000; // 0 .. 0.30, four places
      const reference = new Decimal(fromMinor(cents)).mul(rate).div(new Decimal(1).add(rate)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const got = fromMinor(vatIncluded(cents, toRateScaled(rate)));
      expect(got, `${fromMinor(cents)} @ ${rate}`).toBe(reference.toFixed(2));
    }
  });
});

describe('totalsOf: the order totals', () => {
  const rate = toRateScaled('0.15');
  const lines = (...pairs: Array<[string, number]>) => pairs.map(([unit, quantity]) => ({ unit: toMinor(unit), quantity }));
  const show = (t: { subtotal: bigint; vat: bigint; total: bigint }) => ({ subtotal: fromMinor(t.subtotal), vat: fromMinor(t.vat), total: fromMinor(t.total) });

  it('one line: the price is the total, the VAT is inside it', () => {
    expect(show(totalsOf(lines(['1150.00', 1]), rate))).toEqual({ subtotal: '1000.00', vat: '150.00', total: '1150.00' });
  });

  it('quantity multiplies the gross unit price', () => {
    expect(show(totalsOf(lines(['230.00', 3]), rate))).toEqual({ subtotal: '600.00', vat: '90.00', total: '690.00' });
  });

  it('several lines add up, and VAT is taken once on the total', () => {
    const t = show(totalsOf(lines(['100.00', 1], ['250.50', 2], ['9.99', 3]), rate));
    expect(t.total).toBe('630.97'); // 100 + 501 + 29.97
    expect(t.vat).toBe('82.30'); // 630.97 × 0.15 / 1.15 = 82.2960…
    expect(t.subtotal).toBe('548.67');
  });

  it('splitting an order into more lines never changes what is charged or the VAT shown', () => {
    const whole = totalsOf(lines(['333.33', 3]), rate);
    const split = totalsOf(lines(['333.33', 1], ['333.33', 1], ['333.33', 1]), rate);
    const merged = totalsOf(lines(['999.99', 1]), rate);
    expect(split).toEqual(whole);
    expect(merged).toEqual(whole);
  });

  it('subtotal + VAT = total, exactly, whatever the lines', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 2000; i++) {
      const n = 1 + Math.floor(next() * 5);
      const ls = Array.from({ length: n }, () => ({ unit: BigInt(Math.floor(next() * 5_000_000)), quantity: 1 + Math.floor(next() * 9) }));
      const t = totalsOf(ls, toRateScaled(Math.round(next() * 2500) / 10000));
      expect(t.subtotal + t.vat).toBe(t.total);
      expect(t.total).toBe(ls.reduce((s, l) => s + l.unit * BigInt(l.quantity), 0n));
      expect(t.vat).toBeGreaterThanOrEqual(0n);
    }
  });

  it('a zero rate leaves the subtotal equal to the total', () => {
    expect(show(totalsOf(lines(['1250.00', 2]), 0n))).toEqual({ subtotal: '2500.00', vat: '0.00', total: '2500.00' });
  });

  it('refuses a quantity that is not a positive whole number', () => {
    for (const quantity of [0, -1, 1.5, Number.NaN]) expect(code(() => totalsOf([{ unit: 100n, quantity }], rate)), String(quantity)).toBe('invalid_quantity');
  });

  it('no lines is a zero total', () => {
    expect(totalsOf([], rate)).toEqual({ subtotal: 0n, vat: 0n, total: 0n });
  });
});
