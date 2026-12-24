/**
 * Contract-first routes (v2 decision R7, S0.3).
 *
 * Every endpoint declared with `defineEndpoint` in
 * `packages/core-sdk/src/contracts/` is registered here, by one loop, the way
 * `rpc-routes.ts` registers the RPCs. The difference is where the handler
 * comes from: not a Postgres function named in a registry, but a TypeScript
 * service in `packages/api/src/modules/<module>/service.ts`.
 *
 * ---------------------------------------------------------------------------
 * The order of operations is the security property (same shape as `rpc-routes.ts`)
 * ---------------------------------------------------------------------------
 *   1. the handler comes from {@link HANDLERS}, keyed by contract name — never from the request;
 *   2. `auth: 'required'` → 401 before anything touches the database;
 *   3. zod validates path + query/body against the contract's (strict) input schema → 422;
 *   4. `withUser(identity, tx => service(tx, actor, input))` — one transaction, `SET LOCAL ROLE`
 *      and `request.jwt.claims` applied, so `auth.uid()` and RLS resolve for the caller;
 *   5. the service authorizes with `assertCan` (a public read says why it does not);
 *   6. the result is parsed with the contract's `output` schema, so a service that returns the
 *      wrong shape fails here, loudly, instead of in a mobile build.
 *
 * Nothing in this file calls `prisma` directly. The `actor` is loaded *inside* the
 * transaction, for signed-in callers of `auth: 'required'` endpoints only; a public
 * endpoint gets `actor = null`, because a guest and a signed-in reader see the same
 * rows.
 *
 * **Known gap, hit by the first `required` contract.** `authenticated` holds no grant on
 * `profiles` and the role tables (S0.2 found this: `stage_0_status.md`), so `loadActor`
 * run inside `withUser` fails with `42501`. Every `required` endpoint therefore needs
 * the actor to come from a `SECURITY DEFINER` reader (the way `current_profile_role()`
 * serves flags) or from a grant added in the Stage 1 roles work (S1.6). Prove it with a
 * `*.db.test.ts` on the first `required` contract; do not hand the endpoint a bare
 * `prisma` read to get round it.
 *
 * Errors keep the v1 envelope and the v1 rule that codes are API: a thrown
 * `DomainError` is passed through as its bare code, a denied `assertCan` is
 * `forbidden` (or `account_suspended` for a suspended user), a bare Postgres `RAISE` code is passed through verbatim, and anything
 * else becomes `internal_error` and is logged (never forwarded).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DomainError, isDomainError, isPermissionDenied, loadSessionActor, type Actor, type Tx } from '@Gezalink/api/core';
import { extractPgMessage, withUser } from '@Gezalink/api/rpc-core';
import * as admin from '@Gezalink/api/modules/admin';
import * as billing from '@Gezalink/api/modules/billing';
import * as discovery from '@Gezalink/api/modules/discovery';
import * as engagement from '@Gezalink/api/modules/engagement';
import * as identity from '@Gezalink/api/modules/identity';
import * as listings from '@Gezalink/api/modules/listings';
import * as notifications from '@Gezalink/api/modules/notifications';
import {
  contracts,
  type ContractName,
  type OutputOf,
  type ParsedInputOf,
} from '@Gezalink/core-sdk/contracts';

import { toRpcIdentity } from '../../context.ts';
import { fromThrown, raiseError, toHttpError, UNAUTHENTICATED_ERROR, type HttpError } from '../../errors.ts';

type Contracts = typeof contracts;

export type HandlerContext<N extends ContractName> = {
  tx: Tx;
  /** `null` for a guest, and for any `auth: 'public'` endpoint. */
  actor: Actor | null;
  /** The signed-in caller's id on any endpoint, public ones included (for a feature flag's audience). `null` for a guest. */
  userId: string | null;
  input: ParsedInputOf<Contracts[N]>;
  /** The caller's session (`created_at`: when they signed in), or `null` for a guest. Only an endpoint that asks for a recent sign-in reads it. */
  session: { created_at: Date | null } | null;
  /**
   * Run `fn` once the transaction has COMMITTED (never when it rolled back), before the response is sent. For work that cannot be inside the
   * transaction and must not run if the change did not stick: deleting the login of a deleted account. A throw is logged and does not change
   * the response, so the callback must be safe to lose (the endpoint that uses it queues its own retry).
   */
  afterCommit(fn: () => Promise<unknown>): void;
};

export type ContractHandler<N extends ContractName> = (ctx: HandlerContext<N>) => Promise<OutputOf<Contracts[N]>>;

/**
 * A `required` endpoint always has an actor. A session whose profile is gone has none, and is refused as signed out.
 */
function need(actor: Actor | null): Actor {
  if (!actor) throw new DomainError('unauthenticated');
  return actor;
}

/**
 * One entry per contract, and the type makes a missing one a compile error.
 * Each is a one-liner into a module service.
 */
export const HANDLERS: { [N in ContractName]: ContractHandler<N> } = {
  'billing.applyBoost': ({ tx, actor, input }) =>
    billing.applyBoost(tx, need(actor), { listing_id: input.id, kind: input.kind, duration_days: input.duration_days ?? null }),
  'billing.buyBoost': ({ tx, actor, input }) => billing.openBoostOrder(tx, need(actor), { listing_id: input.id, product_id: input.product_id }),
  'billing.cancelBoost': ({ tx, actor, input }) => billing.cancelBoost(tx, need(actor), { boost_id: input.id }),
  'billing.getBoostPlan': ({ tx, actor, input }) => billing.getBoostPlan(tx, need(actor), { listing_id: input.id }),
  'billing.cancelPlan': ({ tx, actor, input }) => billing.cancelSubscription(tx, need(actor), input),
  'billing.downgradePlan': ({ tx, actor, input }) => billing.downgradeSubscription(tx, need(actor), input),
  'billing.getInvoiceDownload': ({ tx, actor, input }) => billing.getInvoiceDownload(tx, need(actor), input),
  'billing.getMyPlan': ({ tx, actor }) => billing.getMyPlan(tx, need(actor)),
  'billing.getBillingDetails': ({ tx, actor }) => billing.getBillingDetails(tx, need(actor)),
  'billing.saveBillingDetails': ({ tx, actor, input }) => billing.saveBillingDetails(tx, need(actor), input),
  'billing.getPricing': ({ tx, userId }) => billing.getPricing(tx, userId),
  'billing.listMyInvoices': async ({ tx, actor }) => ({ items: await billing.listMyInvoices(tx, need(actor)) }),
  'billing.renewPlan': ({ tx, actor }) => billing.ensureRenewalOrder(tx, need(actor)),
  'billing.subscribe': ({ tx, actor, input }) => billing.subscribe(tx, need(actor), input),
  'billing.upgradePlan': ({ tx, actor, input }) => billing.upgradeSubscription(tx, need(actor), input),
  'billing.cancelOrder': ({ tx, actor, input }) => billing.cancelOrder(tx, need(actor), { order_id: input.id }),
  'billing.checkout': ({ tx, actor, input }) => billing.checkout(tx, need(actor), { items: input.items }),
  'billing.getOrder': ({ tx, actor, input }) => billing.getOrder(tx, need(actor), { id: input.id }),
  'billing.getPaymentInstructions': ({ tx, actor, input }) => billing.getPaymentInstructions(tx, need(actor), { id: input.id }),
  'billing.listMyOrders': async ({ tx, actor }) => ({ items: await billing.listMyOrders(tx, need(actor)) }),
  'billing.requestReceiptUpload': ({ tx, actor, input }) =>
    billing.requestReceiptUpload(tx, need(actor), { order_id: input.id, content_type: input.content_type, size_bytes: input.size_bytes }),
  'billing.submitReceipt': ({ tx, actor, input }) =>
    billing.submitReceipt(tx, need(actor), {
      order_id: input.id,
      storage_key: input.storage_key,
      sha256: input.sha256,
      payer_name: input.payer_name,
      payer_bank: input.payer_bank,
      paid_at: input.paid_at,
      bank_reference: input.bank_reference,
    }),
  // Smart search (flag `v2_smart_search`): public reads, the flag asked in the service.
  'discovery.countMatches': ({ tx, actor, input }) => discovery.countMatches(tx, actor, input),
  'discovery.search': ({ tx, actor, input }) => discovery.search(tx, actor, input),
  'discovery.searchMap': ({ tx, actor, input }) => discovery.searchMap(tx, actor, input),
  'discovery.suggest': ({ tx, actor, input }) => discovery.suggestContract(tx, actor, input),
  'engagement.acceptOffer': ({ tx, actor, input }) => engagement.acceptOffer(tx, need(actor), { id: input.id }),
  'engagement.counterOffer': ({ tx, actor, input }) => engagement.counterOffer(tx, need(actor), { id: input.id, amount: input.amount, note: input.note }),
  'engagement.declineOffer': ({ tx, actor, input }) => engagement.declineOffer(tx, need(actor), { id: input.id, reason: input.reason }),
  'engagement.getOffer': ({ tx, actor, input }) => engagement.getOffer(tx, need(actor), { id: input.id }).then((offer) => ({ offer })),
  'engagement.listOffers': ({ tx, actor, input }) => engagement.listOffers(tx, need(actor), input),
  'engagement.rescindOffer': ({ tx, actor, input }) => engagement.rescindOffer(tx, need(actor), { id: input.id, note: input.note }),
  'notifications.getPreferences': ({ tx, actor }) => notifications.getMyNotificationPreferences(tx, need(actor)),
  'notifications.setLocale': ({ tx, actor, input }) => notifications.setMyNotificationLocale(tx, need(actor), { locale: input.locale }),
  'notifications.setPreference': ({ tx, actor, input }) =>
    notifications.setMyNotificationPreference(tx, need(actor), { category: input.category, channel: input.channel, enabled: input.enabled }),
  'engagement.revealPhone': ({ tx, actor, input }) => engagement.revealPhone(tx, need(actor), { listing_id: input.id, channel: input.channel }),
  'engagement.getListingContactChannels': async ({ tx, input }) => ({ channels: await engagement.listingContactChannels(tx, input.id) }),
  'engagement.getContactPreferences': ({ tx, actor }) => engagement.getContactPreferences(tx, need(actor)),
  'engagement.setContactPreferences': ({ tx, actor, input }) =>
    engagement.setContactPreferences(tx, need(actor), { channels: input.channels, telegram_username: input.telegram_username ?? null }),
  'engagement.submitOffer': ({ tx, actor, input }) =>
    engagement.submitOffer(tx, need(actor), {
      listing_id: input.id,
      amount: input.amount,
      move_in_date: input.move_in_date,
      lease_term_months: input.lease_term_months,
      financing_note: input.financing_note,
      message: input.message,
    }),
  'engagement.withdrawOffer': ({ tx, actor, input }) => engagement.withdrawOffer(tx, need(actor), { id: input.id, note: input.note }),
  'engagement.cancelViewing': ({ tx, actor, input }) => engagement.cancelViewing(tx, need(actor), { id: input.id, reason: input.reason }),
  'engagement.completeViewing': ({ tx, actor, input }) => engagement.completeViewing(tx, need(actor), { id: input.id }),
  'engagement.confirmViewing': ({ tx, actor, input }) =>
    engagement.confirmViewing(tx, need(actor), { id: input.id, starts_at: input.starts_at, meeting_note: input.meeting_note }),
  'engagement.declineViewing': ({ tx, actor, input }) => engagement.declineViewing(tx, need(actor), { id: input.id, reason: input.reason }),
  'engagement.getViewing': ({ tx, actor, input }) => engagement.getViewing(tx, need(actor), { id: input.id }).then((viewing) => ({ viewing })),
  'engagement.getViewingCalendar': ({ tx, actor, input }) => engagement.getViewingCalendar(tx, need(actor), { id: input.id }),
  'engagement.listViewings': ({ tx, actor, input }) => engagement.listViewings(tx, need(actor), input),
  'engagement.markViewingNoShow': ({ tx, actor, input }) => engagement.markViewingNoShow(tx, need(actor), { id: input.id }),
  'engagement.requestViewing': ({ tx, actor, input }) =>
    engagement.requestViewing(tx, need(actor), { listing_id: input.id, slots: input.slots, note: input.note }),
  'engagement.rescheduleViewing': ({ tx, actor, input }) =>
    engagement.rescheduleViewing(tx, need(actor), { id: input.id, slots: input.slots, meeting_note: input.meeting_note, note: input.note }),
  'engagement.blockUser': ({ tx, actor, input }) => engagement.blockUser(tx, need(actor), { user_id: input.id }),
  'engagement.deleteMessage': ({ tx, actor, input }) => engagement.deleteMessage(tx, need(actor), { message_id: input.id }),
  'engagement.editMessage': ({ tx, actor, input }) => engagement.editMessage(tx, need(actor), { message_id: input.id, body: input.body }),
  'engagement.getConversation': ({ tx, actor, input }) => engagement.getConversation(tx, need(actor), { id: input.id }),
  'engagement.getListingAnalytics': ({ tx, actor, input }) => engagement.getListingAnalytics(tx, need(actor), { listing_id: input.id, days: input.days }),
  'engagement.getUnreadCount': ({ tx, actor }) => engagement.getUnreadCount(tx, need(actor)),
  'engagement.hideMessage': ({ tx, actor, input }) => engagement.hideMessage(tx, need(actor), { message_id: input.id }),
  'engagement.listBlockedUsers': ({ tx, actor }) => engagement.listBlockedUsers(tx, need(actor)),
  'engagement.listConversations': ({ tx, actor, input }) => engagement.listConversations(tx, need(actor), input),
  'engagement.listMessages': ({ tx, actor, input }) =>
    engagement.listMessages(tx, need(actor), { conversation_id: input.id, before: input.before, limit: input.limit }),
  'engagement.listMyListingStats': ({ tx, actor }) => engagement.listMyListingStats(tx, need(actor)),
  'engagement.markRead': ({ tx, actor, input }) => engagement.markRead(tx, need(actor), { conversation_id: input.id, message_id: input.message_id }),
  'engagement.openConversation': ({ tx, actor, input }) => engagement.openConversation(tx, need(actor), input),
  'engagement.recordListingEvents': ({ tx, input }) => engagement.recordListingEvents(tx, input.events),
  'engagement.reportMessage': ({ tx, actor, input }) =>
    engagement.reportMessage(tx, need(actor), { message_id: input.id, reason: input.reason, note: input.note }),
  'engagement.requestAttachmentUpload': ({ tx, actor, input }) =>
    engagement.requestAttachmentUpload(tx, need(actor), { conversation_id: input.id, content_type: input.content_type, size_bytes: input.size_bytes }),
  'engagement.sendMessage': ({ tx, actor, input }) =>
    engagement.sendMessage(tx, need(actor), {
      conversation_id: input.id,
      body: input.body,
      attachment_keys: input.attachment_keys,
      client_id: input.client_id,
    }),
  'engagement.setArchived': ({ tx, actor, input }) => engagement.setArchived(tx, need(actor), { conversation_id: input.id, archived: input.archived }),
  'engagement.setMuted': ({ tx, actor, input }) => engagement.setMuted(tx, need(actor), { conversation_id: input.id, muted: input.muted }),
  'engagement.unblockUser': ({ tx, actor, input }) => engagement.unblockUser(tx, need(actor), { user_id: input.id }),
  'identity.becomeAgency': ({ tx, actor, input }) => identity.becomeAgency(tx, need(actor), input),
  'identity.deleteMyAccount': async ({ tx, actor, input, session, afterCommit }) => {
    const deleted = await identity.deleteMyAccount(tx, need(actor), { reason: input.reason }, {
      hasRecentReauth: async () => identity.isRecentSignIn(session?.created_at ?? null),
    });
    afterCommit(() => identity.completeAccountDeletion(deleted));
    return {
      deleted: true as const,
      listings_archived: deleted.listings_archived,
      orders_cancelled: deleted.orders_cancelled,
      orders_left_for_finance: deleted.orders_left_for_finance.length,
      subscriptions_ended: deleted.subscriptions_ended,
    };
  },
  'identity.getListingLister': async ({ tx, actor, input }) => ({ lister: (await identity.getListingLister(tx, need(actor), { listing_id: input.id })) as never }),
  'identity.getMyAgency': async ({ tx, actor }) => ({ agency: await identity.getMyAgency(tx, need(actor)) }),
  'identity.isAgencySlugAvailable': async ({ tx, actor, input }) => ({ available: await identity.isSlugAvailable(tx, need(actor), input) }),
  'identity.updateAgency': ({ tx, actor, input }) => identity.updateAgency(tx, need(actor), input),
  'identity.requestAgencyImageUpload': ({ tx, actor, input }) => identity.requestAgencyImageUpload(tx, need(actor), input),
  'identity.getProfileBadges': ({ tx, input }) => identity.getProfileBadges(tx, input.id),
  'identity.listMyVerifications': ({ tx, actor }) => identity.listMyVerifications(tx, need(actor)),
  'identity.requestEvidenceUpload': ({ tx, actor, input }) => identity.requestEvidenceUpload(tx, need(actor), input),
  'identity.submitVerification': ({ tx, actor, input }) => identity.submitVerification(tx, need(actor), input),
  'listings.addMedia': ({ tx, actor, input }) => listings.addMedia(tx, need(actor), { listing_id: input.id, storage_url: input.storage_url, is_primary: input.is_primary, sort_order: input.sort_order }),
  'listings.archive': ({ tx, actor, input }) => listings.archiveListing(tx, need(actor), input),
  'listings.cancelSubmission': ({ tx, actor, input }) => listings.cancelSubmission(tx, need(actor), input),
  'listings.close': ({ tx, actor, input }) => listings.markClosed(tx, need(actor), input),
  'listings.create': ({ tx, actor, input }) => listings.createListing(tx, need(actor), input),
  'listings.deleteMedia': ({ tx, actor, input }) => listings.deleteMedia(tx, need(actor), { listing_id: input.id, media_id: input.media_id }),
  'listings.getChecks': ({ tx, actor, input }) => listings.getLatestChecks(tx, need(actor), input),
  'listings.getMine': ({ tx, actor, input }) => listings.getListing(tx, need(actor), input),
  'listings.getSubmitPlan': ({ tx, actor, input }) => listings.getSubmitPlan(tx, need(actor), input),
  'listings.listMedia': ({ tx, actor, input }) => listings.listMedia(tx, need(actor), { listing_id: input.id }),
  'listings.listMine': ({ tx, actor, input }) => listings.listMyListings(tx, need(actor), input),
  'listings.pause': ({ tx, actor, input }) => listings.pauseListing(tx, need(actor), input),
  'listings.previewChecks': ({ tx, actor, input }) => listings.previewChecks(tx, need(actor), input),
  'listings.reopen': ({ tx, actor, input }) => listings.reopenListing(tx, need(actor), input),
  'listings.renew': ({ tx, actor, input }) => listings.renewListing(tx, need(actor), input),
  'listings.requestVideo': ({ tx, actor, input }) => listings.requestVideoSlot(tx, need(actor), { listing_id: input.id, content_type: input.content_type, size_bytes: input.size_bytes }),
  'listings.resume': ({ tx, actor, input }) => listings.resumeListing(tx, need(actor), input),
  'listings.saveDraft': ({ tx, actor, input }) => listings.saveDraft(tx, need(actor), input),
  'listings.setMediaOrder': ({ tx, actor, input }) => listings.setMediaOrder(tx, need(actor), { listing_id: input.id, ids: input.ids }),
  'listings.setPrimaryMedia': ({ tx, actor, input }) => listings.setPrimaryMedia(tx, need(actor), { listing_id: input.id, media_id: input.media_id }),
  'listings.submit': ({ tx, actor, input }) => listings.submitListing(tx, need(actor), input),
  'listings.update': ({ tx, actor, input }) => listings.updateListing(tx, need(actor), input),
  'locations.listCities': ({ tx, actor, input }) => admin.listCities(tx, actor, input),
  'locations.listSubCities': ({ tx, actor, input }) => admin.listSubCities(tx, actor, input),
};

/** Map anything a service can throw onto the HTTP envelope. */
export function errorFor(error: unknown, log: (msg: string) => void): HttpError {
  if (isDomainError(error)) {
    const mapped = raiseError(error.code);
    return error.data ? { status: mapped.status, body: { ...mapped.body, details: error.data } } : mapped;
  }
  // `account_suspended` when a suspension is the only thing in the way, `forbidden` otherwise (S1.6).
  if (isPermissionDenied(error)) return raiseError(error.reason);
  // A SQL `RAISE EXCEPTION 'code'` reaches us as a Prisma raw-query error. Only those are
  // unwrapped: any other thrown Error is a bug, and its text must never become a wire code.
  if (error instanceof Error && error.name === 'PrismaClientKnownRequestError') {
    return toHttpError(extractPgMessage(error), log);
  }
  return fromThrown(error, log);
}

function makeHandler(name: ContractName) {
  const contract = contracts[name];
  const handle = HANDLERS[name] as ContractHandler<ContractName>;

  return async function handler(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const identity = req.identity;

    if (contract.auth === 'required' && !identity) {
      return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);
    }

    // Path keys come from `req.params`, the rest from the query (GET, DELETE) or the body.
    const raw = {
      ...((contract.source === 'query' ? req.query : req.body) as Record<string, unknown> | undefined),
      ...(req.params as Record<string, unknown> | undefined),
    };
    const parsed = contract.input.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply.code(422).send({
        data: null,
        error: 'invalid_input',
        message: issue ? `${issue.path.join('.') || 'input'}: ${issue.message}` : 'invalid_input',
      });
    }

    const after: Array<() => Promise<unknown>> = [];
    try {
      const data = await withUser(toRpcIdentity(identity), async (tx) => {
        // Inside `withUser` the actor is read through `current_actor()`: `authenticated` has no grant on `profiles` (S3.1).
        const actor = identity && contract.auth === 'required' ? await loadSessionActor(tx) : null;
        return handle({
          tx,
          actor,
          userId: identity?.id ?? null,
          input: parsed.data,
          session: identity ? { created_at: identity.session_created_at } : null,
          afterCommit: (fn) => void after.push(fn),
        });
      });
      // The transaction committed: now the work that could not be inside it (R3.1). A failure does not undo the change.
      for (const fn of after) {
        try {
          await fn();
        } catch (e) {
          req.log.error({ err: e, contract: name }, 'an after-commit step failed; the change is committed');
        }
      }
      const out = contract.output.safeParse(data);
      if (!out.success) {
        // The service broke the contract. Never forward the payload.
        req.log.error({ contract: name, issues: out.error.issues }, 'contract output validation failed');
        const mapped = raiseError('internal_error');
        return reply.code(500).send(mapped.body);
      }
      return reply.code(200).send({ data: out.data, error: null });
    } catch (error) {
      const mapped = errorFor(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  };
}

export async function registerContractRoutes(app: FastifyInstance): Promise<void> {
  for (const name of Object.keys(contracts) as ContractName[]) {
    const contract = contracts[name];
    app.route({
      method: contract.method,
      url: contract.path,
      handler: makeHandler(name),
      config: { contract: name, summary: contract.summary },
    });
  }
}
