# `engagement` module (M5)

Chat, offers, viewings and phone reveal.

| | |
|---|---|
| **Owns (tables)** | `conversations`, `conversation_participants`, `messages`, `user_blocks`, `message_hides`, `message_reports` (S5.1); `offers`, `offer_events` (S5.2); `viewings`, `viewing_events` (S5.3); `contact_reveals` (S5.4) |
| **Depends on** | identity, listings |

Source: `docs/nov_30/master_plan.md` §4. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts`, never the tables and never `queries.ts` directly.
- **No bare `prisma`.** Every function takes the `Tx` from `withUser(identity, tx => …)` (`../../core/tx.ts`). A bare call runs as `service_role` and bypasses RLS without an error.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` function, with one allow and one deny test per matrix key. A public read carries `// permissions: n/a — <reason>` instead.
- **Status changes only through `transitions.ts`**, the TS door to the SQL transition guard. Never a bare `UPDATE … SET status`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## What is built (S5.1, S5.2, S5.3, S5.4)

`conversations.ts` (the seeker's and lister's side: open, inbox, thread, send, edit, delete, hide, read, archive, mute, block, report, the image upload slot), `moderation.ts` (a reported thread, audited), `rules.ts` (text cleaning, attachment keys, limits, Redis keys). The status of a conversation has no TypeScript writer (`transitions.ts` says why). `offers.ts` (S5.2: submit, counter, accept, decline, withdraw, rescind, the two lists and one offer's history) calls the SQL doors, which post the `offer` card into the thread and ask `_pair_blocked(a, b)`; `viewings.ts` (S5.3: request, confirm, decline, reschedule, cancel, complete, no-show, the two lists, one viewing's history and the `.ics` of a confirmed one) does the same with `_viewing_log`; the exact pin and the lister's meeting note leave SQL only for a confirmed or completed viewing (`_viewing_rows`). `contact.ts` (S5.4: `revealPhone`, the one way to a lister's number, over `_reveal_phone`) and `analytics.ts` (S5.4: `recordListingEvents`, `listMyListingStats`, `getListingAnalytics`; the event log, the hourly rollup and the plan gate are SQL) complete the module. `plumbing.ts` holds the savepoint wrapper `door()` and the injectable dependencies the files use. `actions.ts` carries the Server Actions of the portal's screens: the moderator's reports (S5.1), offers (S5.2), viewings (S5.3), the phone reveal and analytics (S5.4) and, from S5.6, the member's inbox (the same functions the REST contracts call, run as the signed-in member).

## Files

| File | Purpose |
|---|---|
| `service.ts` | Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | The status state machines for the entities this module owns (conversation, offer, viewing). |
| `offers.ts` | Offers: the doors, the lists and the live offer behind a card. |
| `viewings.ts` | Viewings: the doors, the lists, the live viewing behind a card (the location gate) and the calendar file. |
| `contact.ts` | The phone reveal: matrix check, then the SQL door that gates, limits and logs it. |
| `analytics.ts` | Event capture (impressions, views) and the lister's counters, trend, sources and benchmark. |
| `plumbing.ts` | `door()` (a refusal becomes a `DomainError` and leaves the transaction usable) and the injectable dependencies. |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.
