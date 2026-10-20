/**
 * Push notifications that follow a successful RPC, sent by the server.
 *
 * The apps used to ask for these themselves, with `POST /v1/offers/:id/notify`
 * and `POST /v1/showings/:id/notify-started` after the RPC returned. The offer
 * route checked only "signed in", so any user could push to the parties of any
 * offer (`docs/oct_19/audit.md` D2/H3), and a dropped follow-up call meant no
 * push. Both routes are gone (`docs/oct_19/implementation_plan.md` P1.4). The
 * push now fires here, only after the RPC that authorized the change committed,
 * and only for the offer or showing that RPC just acted on.
 *
 * Fire-and-forget: the RPC already wrote the in-app notification row in its
 * own transaction, and a push failure must never turn a successful call into an
 * error. `notifyOfferParties` never throws; `notifyShowingStarted` is caught.
 *
 * The portal's offer actions do not pass through here. Moving every push into
 * an outbox written by the SQL itself is P3.6.
 */
import { notifyOfferParties } from '@Gezalink/api/notify-offer';
import { notifyShowingStarted } from '@Gezalink/api/notify-showing';

/** RPCs whose `:id` path parameter is the offer they changed. */
const OFFER_RPCS_BY_PATH_ID = new Set(['confirm_offer_draft', 'respond_offer', 'withdraw_offer', 'report_fall_through']);

type Log = (message: string) => void;

export function afterRpcCommit(
  rpcName: string,
  pathParams: Record<string, unknown>,
  data: unknown,
  actorId: string | null,
  log: Log,
): void {
  const run = (p: Promise<unknown>) => void p.catch((e) => log(`[after-commit] ${rpcName}: ${String(e)}`));

  if (OFFER_RPCS_BY_PATH_ID.has(rpcName) && typeof pathParams.id === 'string') {
    run(notifyOfferParties(pathParams.id));
    return;
  }
  if (rpcName === 'submit_offer' && typeof data === 'string') {
    run(notifyOfferParties(data));
    return;
  }
  if (rpcName === 'start_broker_showing' && typeof pathParams.showingId === 'string' && actorId) {
    run(notifyShowingStarted(pathParams.showingId, actorId));
  }
}
