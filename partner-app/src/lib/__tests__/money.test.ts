/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  centsToDecimal,
  formatCents,
  isPositiveMoney,
  parseMoneyCents,
  sanitizeMoneyInput,
  toMoneyPayload,
} from '../money';

test('sanitizeMoneyInput keeps digits, one dot, at most two fraction digits', () => {
  assert.equal(sanitizeMoneyInput('1250000'), '1250000');
  assert.equal(sanitizeMoneyInput('1,250,000.50'), '1250000.50');
  assert.equal(sanitizeMoneyInput('1.2.3'), '1.23');
  assert.equal(sanitizeMoneyInput('10.999'), '10.99');
  assert.equal(sanitizeMoneyInput('ETB 45k'), '45');
  assert.equal(sanitizeMoneyInput('12.'), '12.');
  assert.equal(sanitizeMoneyInput(''), '');
});

test('parseMoneyCents converts on the digits, not through a float', () => {
  assert.equal(parseMoneyCents('1250000.50'), 125000050);
  assert.equal(parseMoneyCents('0.01'), 1);
  assert.equal(parseMoneyCents('0.1'), 10);
  assert.equal(parseMoneyCents('7'), 700);
  assert.equal(parseMoneyCents(25000), 2500000);
  // The classic float trap: 0.1 + 0.2 style representation error never appears,
  // because the fraction is read as its own integer.
  assert.equal(parseMoneyCents('1.15'), 115);
  assert.equal(parseMoneyCents('8.29'), 829);
});

test('parseMoneyCents rejects blank and malformed values instead of guessing', () => {
  for (const bad of ['', '   ', '.', '1.2.3', 'abc', '1,000', '10.999', '1e6', null, undefined]) {
    assert.equal(parseMoneyCents(bad as string), null, `expected null for ${JSON.stringify(bad)}`);
  }
  assert.equal(parseMoneyCents(Number.NaN), null);
  assert.equal(parseMoneyCents(Number.POSITIVE_INFINITY), null);
});

test('parseMoneyCents refuses to answer beyond exact integer range', () => {
  assert.equal(parseMoneyCents('99999999999999999999'), null);
});

test('formatCents groups thousands and keeps cents only when non-zero', () => {
  assert.equal(formatCents(125000050), '1,250,000.50');
  assert.equal(formatCents(2500000), '25,000');
  assert.equal(formatCents(1), '0.01');
  assert.equal(formatCents(0), '0');
  assert.equal(formatCents(-125000050), '-1,250,000.50');
});

test('centsToDecimal produces the canonical wire form', () => {
  assert.equal(centsToDecimal(125000050), '1250000.50');
  assert.equal(centsToDecimal(2500000), '25000.00');
  assert.equal(centsToDecimal(1), '0.01');
});

test('toMoneyPayload round-trips a Decimal(15,2) value exactly', () => {
  assert.equal(toMoneyPayload('1250000.50'), '1250000.50');
  assert.equal(toMoneyPayload('25000'), '25000.00');
  assert.equal(toMoneyPayload('0.1'), '0.10');
  assert.equal(toMoneyPayload(''), null);
  assert.equal(toMoneyPayload(null), null);
  assert.equal(toMoneyPayload('1.2.3'), null);
});

test('isPositiveMoney gates a form without a float comparison', () => {
  assert.equal(isPositiveMoney('0.01'), true);
  assert.equal(isPositiveMoney('0'), false);
  assert.equal(isPositiveMoney('0.00'), false);
  assert.equal(isPositiveMoney(''), false);
  assert.equal(isPositiveMoney('abc'), false);
});

test('cents comparison is exact where a double comparison is not', () => {
  // As doubles these two are indistinguishable; as cents they differ by one.
  const a = parseMoneyCents('90071992547409.91');
  const b = parseMoneyCents('90071992547409.92');
  assert.notEqual(a, b);

  // The deal-price rule: a deal price must sit strictly below the asking price.
  const asking = parseMoneyCents('1000000.00')!;
  const deal = parseMoneyCents('999999.99')!;
  assert.ok(deal < asking);
  assert.ok(parseMoneyCents('1000000.00')! < asking === false);
});
