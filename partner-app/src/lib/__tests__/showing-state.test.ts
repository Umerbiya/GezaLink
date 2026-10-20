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

test('every server status is read as is', () => {
  for (const s of ['requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'] as const) {
    assert.equal(toShowingState(s), s);
  }
});

test('an unknown, retired or missing status reads as requested, the least committal state', () => {
  assert.equal(toShowingState(null), 'requested');
  assert.equal(toShowingState(undefined), 'requested');
  assert.equal(toShowingState('mystery'), 'requested');
  assert.equal(toShowingState('dispatched'), 'requested');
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
