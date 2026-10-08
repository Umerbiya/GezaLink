/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isShowingActionable,
  isShowingFinished,
  ledToAgreement,
  showingStateLabel,
  toShowingState,
} from '../showing-state';

test('v2 status is read as is', () => {
  for (const s of ['requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'] as const) {
    assert.equal(toShowingState(s, 'whatever'), s);
  }
});

test('the legacy status is only a fallback, with the collapsed stages folded', () => {
  assert.equal(toShowingState(null, 'dispatched'), 'confirmed');
  assert.equal(toShowingState(undefined, 'scheduled'), 'confirmed');
  assert.equal(toShowingState(null, 'bypassed'), 'cancelled');
  assert.equal(toShowingState(null, 'completed'), 'completed');
  // v2 wins over a disagreeing legacy value.
  assert.equal(toShowingState('completed', 'in_progress'), 'completed');
});

test('an unknown or missing status reads as requested, the least committal state', () => {
  assert.equal(toShowingState(null, null), 'requested');
  assert.equal(toShowingState(undefined, 'mystery'), 'requested');
});

test('finished = completed, cancelled or no_show; actionable = requested or confirmed', () => {
  assert.equal(isShowingFinished('completed'), true);
  assert.equal(isShowingFinished('cancelled'), true);
  assert.equal(isShowingFinished('no_show'), true);
  assert.equal(isShowingFinished('in_progress'), false);
  assert.equal(isShowingActionable('requested'), true);
  assert.equal(isShowingActionable('confirmed'), true);
  assert.equal(isShowingActionable('in_progress'), false);
  assert.equal(isShowingActionable('no_show'), false);
});

test('labels', () => {
  assert.equal(showingStateLabel('in_progress'), 'In progress');
  assert.equal(showingStateLabel('no_show'), 'No-show');
});

test('only a completed, interested showing can start an agreement', () => {
  assert.equal(ledToAgreement('completed', 'interested'), true);
  assert.equal(ledToAgreement('completed', 'not_interested'), false);
  assert.equal(ledToAgreement('completed', null), false);
  assert.equal(ledToAgreement('no_show', 'interested'), false);
});
