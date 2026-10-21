'use server';

import { z } from 'zod';
import * as Sentry from '@sentry/nextjs';

import { ok, err, type ServerActionResult, getErrorName } from '../errors';
import { callRpc } from '../rpc';
import { logger } from '../logger';
import {
  mapMyRequirement,
  type MyRequirement,
  type MyRequirementRow,
} from './requirements-core';

/**
 * The customer's own requirements — the web half of `get_my_requirements()` and
 * `cancel_my_requirement()` that `marketplace-app` calls over REST.
 *
 *
 * `not_a_customer` is the one expected "empty" failure: `_actor_customer()` is strict
 * and never creates a customer, so a signed-in profile that has not yet made any
 * inquiry has no customer row. That is "no requests yet", not an error, and it is
 * mapped to an empty list — otherwise a brand-new account would open its request
 * screen to a red error banner.
 */

const CANCEL_MESSAGES: Record<string, string> = {
  requirement_not_found: 'We could not find that request.',
  requirement_not_active: 'This request is already closed.',
  unauthenticated: 'Please sign in to continue.',
};
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function getMyRequirements(): Promise<ServerActionResult<MyRequirement[]>> {
  try {
    const { data, error } = await callRpc<MyRequirementRow[]>('get_my_requirements');
    if (error) {
      if (error.message === 'not_a_customer') return ok([]);
      if (error.message === 'unauthenticated') return err('UNAUTHENTICATED', 'Please sign in to continue.');
      logger.error({ action: 'getMyRequirements', success: false, reason: error.message });
      return err('INTERNAL', 'Could not load your requests. Please try again.');
    }
    return ok(((data as MyRequirementRow[] | null) ?? []).map(mapMyRequirement));
  } catch (e: unknown) {
    logger.error({ action: 'getMyRequirements', error_type: getErrorName(e) });
    Sentry.captureException(e);
    return err('INTERNAL', 'Could not load your requests. Please try again.');
  }
}

/**
 * The customer closes their own requirement (`customer_cancelled`). The RPC runs
 * `_transition_requirement`, which cascades to the requirement's open offers,
 * showings and follow-ups and tells the advisor — nothing to do here but call it.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add
export async function cancelMyRequirement(requirementId: string): Promise<ServerActionResult<{ id: string }>> {
  if (!z.string().uuid().safeParse(requirementId).success) {
    return err('VALIDATION_ERROR', CANCEL_MESSAGES.requirement_not_found);
  }
  try {
    const { error } = await callRpc<{ id: string }>('cancel_my_requirement', [
      { value: requirementId, cast: 'uuid' },
    ]);
    if (error) {
      const message = CANCEL_MESSAGES[error.message];
      if (message) return err(error.message === 'unauthenticated' ? 'UNAUTHENTICATED' : 'VALIDATION_ERROR', message);
      logger.error({ action: 'cancelMyRequirement', success: false, reason: error.message });
      return err('INTERNAL', 'Could not cancel your request. Please try again.');
    }
    logger.info({ action: 'cancelMyRequirement', success: true });
    return ok({ id: requirementId });
  } catch (e: unknown) {
    logger.error({ action: 'cancelMyRequirement', error_type: getErrorName(e) });
    Sentry.captureException(e);
    return err('INTERNAL', 'Could not cancel your request. Please try again.');
  }
}
