/**
 * `POST /v1/account/set-initial-password` — closes a Phase 8 client-side gap
 * discovered while migrating `marketplace-app`'s phone sign-up flow.
 *
 * Better Auth's `phoneNumber` plugin has no single-OTP endpoint that both
 * creates an account and sets its password: `phoneNumber.verify` creates the
 * account + session (`signUpOnVerification`), but a password can only be
 * attached afterward — and Better Auth's own credential-writing endpoint
 * (`auth.api.setPassword`) is server-only. A freshly-verified phone signup is
 * therefore passwordless until something finishes the job.
 * `marketplace-app/src/services/auth-service.ts`'s `verifyPhoneOtp` calls this
 * route once, immediately after a successful signup verification, with the
 * password the user actually chose on the sign-up screen.
 *
 * Guarded exactly like Better Auth's own `setPassword` (see
 * `packages/auth/src/admin.ts`'s `hasCredential`/`setUserPassword` docs): this
 * refuses outright if the account already has a credential, so it can never be
 * used to silently overwrite an existing password without proving the current
 * one — that is `changePassword`'s job, not this route's. It also asks for a
 * sign-in made in the last 15 minutes, so an old session cannot give a
 * passwordless account a password, and it refuses an account that has Google
 * or a proven email address.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isRecentSignIn } from '@Gezalink/auth';
import { hasCredential, hasOtherSignIn, setUserPassword } from '@Gezalink/auth/admin';
import { z } from 'zod';

import { fromThrown, raiseError, UNAUTHENTICATED_ERROR } from '../../errors.ts';

// the same bounds Better Auth applies: a longer password would be stored here and then refused at sign-in
const requestBody = z.object({ password: z.string().min(8).max(128) }).strict();

/** The bearer token *is* the session token Better Auth's `bearer()` plugin issued. */
function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

export async function registerSetInitialPasswordRoute(app: FastifyInstance): Promise<void> {
  app.post('/account/set-initial-password', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const parsed = requestBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      const mapped = raiseError('invalid_input');
      return reply.code(mapped.status).send(mapped.body);
    }

    try {
      // A first password is a new way into the account: only right after signing in, not from any older session.
      if (!isRecentSignIn(identity.session_created_at)) {
        const mapped = raiseError('reauth_required');
        return reply.code(mapped.status).send(mapped.body);
      }
      if (await hasCredential(identity.id)) {
        const mapped = raiseError('password_already_set');
        return reply.code(mapped.status).send(mapped.body);
      }
      // Only the step after a phone sign-up. An account with another way in (Google, a proven email) sets a password through that
      // email; here a session alone could create one and then pass it off as the current password (identity-proof.ts).
      if (await hasOtherSignIn(identity.id)) {
        const mapped = raiseError('forbidden');
        return reply.code(mapped.status).send(mapped.body);
      }
      await setUserPassword(identity.id, parsed.data.password, {
        keepSessionToken: bearerToken(req),
      });
      return reply.code(200).send({ data: { ok: true }, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
