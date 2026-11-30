/**
 * The transaction handle every module service takes.
 *
 * It is whatever `withUser(identity, tx => …)` hands its callback: one Prisma
 * transaction with `SET LOCAL ROLE` and `request.jwt.claims` already applied, so
 * `auth.uid()` and RLS resolve for the caller. A service that receives a `Tx`
 * must use it for every statement and must never import the bare `prisma` client
 * (a bare call runs as `service_role`, which is `BYPASSRLS`, and fails silently).
 */

import type { withUser } from '../rpc-core';

export type Tx = Parameters<Parameters<typeof withUser>[1]>[0];
