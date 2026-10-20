/**
 * `afterRpcCommit`: the server-sent pushes that replaced the client-triggered
 * `/v1/offers/:id/notify` and `/v1/showings/:id/notify-started` routes (P1.4).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const notifyOfferParties = vi.fn(async () => undefined);
const notifyShowingStarted = vi.fn(async () => ({ error: null, data: { skipped: true } }));
vi.mock('@Gezalink/api/notify-offer', () => ({ notifyOfferParties }));
vi.mock('@Gezalink/api/notify-showing', () => ({ notifyShowingStarted }));

const { afterRpcCommit } = await import('../rpc/after-commit.ts');

const OFFER = '00000000-0000-0000-0000-0000000000a1';
const SHOWING = '00000000-0000-0000-0000-0000000000b1';
const ACTOR = '00000000-0000-0000-0000-0000000000c1';
const log = vi.fn();

describe('afterRpcCommit', () => {
  beforeEach(() => {
    notifyOfferParties.mockClear();
    notifyShowingStarted.mockClear();
  });

  it.each(['confirm_offer_draft', 'respond_offer', 'withdraw_offer', 'report_fall_through'])(
    '%s pushes for the offer in its path',
    (name) => {
      afterRpcCommit(name, { id: OFFER }, { state: 'x' }, ACTOR, log);
      expect(notifyOfferParties).toHaveBeenCalledWith(OFFER);
    },
  );

  it('submit_offer pushes for the offer id it returned', () => {
    afterRpcCommit('submit_offer', {}, OFFER, ACTOR, log);
    expect(notifyOfferParties).toHaveBeenCalledWith(OFFER);
  });

  it('start_broker_showing notifies as the caller (the notifier re-checks the executor)', () => {
    afterRpcCommit('start_broker_showing', { showingId: SHOWING }, { started_at: 'now' }, ACTOR, log);
    expect(notifyShowingStarted).toHaveBeenCalledWith(SHOWING, ACTOR);
  });

  it('other RPCs push nothing', () => {
    afterRpcCommit('get_my_offers', {}, [], ACTOR, log);
    afterRpcCommit('respond_offer', {}, null, ACTOR, log);
    expect(notifyOfferParties).not.toHaveBeenCalled();
    expect(notifyShowingStarted).not.toHaveBeenCalled();
  });

  it('a failing push is logged, never thrown', async () => {
    notifyShowingStarted.mockRejectedValueOnce(new Error('boom'));
    expect(() => afterRpcCommit('start_broker_showing', { showingId: SHOWING }, {}, ACTOR, log)).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
