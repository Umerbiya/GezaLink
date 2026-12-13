/**
 * `identity` — the status doors of a verification (spec `listing-lifecycle.md` §3).
 *
 * | From | To | Actor | Door here | Matrix key |
 * |---|---|---|---|---|
 * | submitted | approved | moderator | `approveVerification` | verification.review |
 * | submitted | rejected | moderator | `rejectVerification` | verification.review |
 * | approved | revoked | moderator | `revokeVerification` | verification.revoke |
 * | approved | revoked | cron | `_expire_verifications` (service role, no actor) | — |
 * | approved | revoked | system | `_record_phone_verification`, when the phone number changed | — |
 * | (new) | approved | system | `_record_phone_verification`, on a successful OTP | — |
 *
 * Each human door asks the matrix whether the caller's role could act at all (so a lister or finance is `forbidden` for every id,
 * and learns nothing about which ids exist), loads the row (row security hides what the caller may not see), asks the matrix
 * again with the subject as the resource (which is how a moderator is kept off their own verification), validates the reason, and moves the status
 * through `_move_verification`. That one SQL function writes the status through the guard trigger (entity `verification`,
 * `enforce`), the reviewer columns, the audit row and the lister's notice in a single statement sequence, so there is no state in
 * which a revoked row still counts, or a decision exists without its notice. A trust badge is derived from the row, so the badge
 * is gone the moment the revoke commits: nothing else is updated.
 *
 * Approving also asks the private bucket for every evidence file's size (`storageObjectSize`, a HEAD, fail-closed: an error is
 * "missing"), so a moderator can never approve a document nobody can open, nor one over the size cap (R2.3).
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { checkUploadedObjects } from '../../storage/upload-size';
import { findVerification, type VerificationRecord } from './queries';
import { MAX_EVIDENCE_BYTES, parseDay, REJECTION_REASONS, REVOCATION_REASONS, today } from './rules';
import { defaultVerificationDeps, toItem, type VerificationDeps, type VerificationItem } from './verification';

async function load(tx: Tx, id: string): Promise<VerificationRecord> {
  const rec = await findVerification(tx, id);
  if (!rec) throw new DomainError('verification_not_found');
  return rec;
}

async function move(
  tx: Tx,
  rec: VerificationRecord,
  to: 'approved' | 'rejected' | 'revoked',
  opts: { reasonCode?: string | null; note?: string | null; expiresOn?: Date | null } = {},
): Promise<VerificationItem> {
  await tx.$queryRaw`
    SELECT public._move_verification(
      ${rec.id}::uuid, ${to}::"VerificationStatus", ${opts.reasonCode ?? null}, ${opts.note ?? null}, ${opts.expiresOn ?? null}::date)`;
  const after = await load(tx, rec.id);
  return toItem(after);
}

/**
 * submitted -> approved. `expires_on` overrides the date the lister gave (a moderator reads the real one off the document);
 * a licence must end up with one. The badge exists from this commit and ends on that date.
 */
export async function approveVerification(
  tx: Tx,
  actor: Actor,
  input: { id: string; expires_on?: string | null; note?: string | null },
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<VerificationItem> {
  assertCouldAct(actor, 'verification.review');
  const rec = await load(tx, input.id);
  assertCan(actor, 'verification.review', { ownerId: rec.profile_id });
  if (rec.status !== 'submitted' || rec.kind === 'phone') throw new DomainError('invalid_status');

  let expiresOn: Date | null = null;
  if (input.expires_on) {
    expiresOn = parseDay(input.expires_on);
    if (!expiresOn || expiresOn.getTime() < today(deps.now()).getTime()) throw new DomainError('invalid_expiry');
  }
  if (rec.evidence_keys.length === 0) throw new DomainError('evidence_missing');
  // Present AND within the cap (R2.3). Nothing is deleted here: the row still names the file, and the moderator can reject it.
  const stored = await checkUploadedObjects(rec.evidence_keys, { maxBytes: MAX_EVIDENCE_BYTES, size: deps.objectSize, remove: async () => {} });
  if (stored === 'file_too_large') throw new DomainError('file_too_large');
  if (stored === 'missing') throw new DomainError('evidence_missing');
  return move(tx, rec, 'approved', { note: input.note, expiresOn });
}

/** submitted -> rejected, with a reason code (`REJECTION_REASONS`) and a note (required for `other`). The lister may submit again. */
export async function rejectVerification(
  tx: Tx,
  actor: Actor,
  input: { id: string; reason_code: string; note?: string | null },
): Promise<VerificationItem> {
  assertCouldAct(actor, 'verification.review');
  const rec = await load(tx, input.id);
  assertCan(actor, 'verification.review', { ownerId: rec.profile_id });
  if (rec.status !== 'submitted' || rec.kind === 'phone') throw new DomainError('invalid_status');
  if (!(REJECTION_REASONS as readonly string[]).includes(input.reason_code)) throw new DomainError('invalid_reason');
  if (input.reason_code === 'other' && !input.note?.trim()) throw new DomainError('note_required');
  return move(tx, rec, 'rejected', { reasonCode: input.reason_code, note: input.note?.trim() || null });
}

/**
 * approved -> revoked. The Verified Owner or Verified Agency badge leaves the profile and every listing card in this same
 * transaction. The listings stay live, and auto-publish eligibility for the next submit is recomputed from the badge, so it follows.
 */
export async function revokeVerification(
  tx: Tx,
  actor: Actor,
  input: { id: string; reason_code: string; note?: string | null },
): Promise<VerificationItem> {
  assertCouldAct(actor, 'verification.revoke');
  const rec = await load(tx, input.id);
  assertCan(actor, 'verification.revoke', { ownerId: rec.profile_id });
  if (rec.status !== 'approved' || rec.kind === 'phone') throw new DomainError('invalid_status');
  if (!(REVOCATION_REASONS as readonly string[]).includes(input.reason_code)) throw new DomainError('invalid_reason');
  if (input.reason_code === 'other' && !input.note?.trim()) throw new DomainError('note_required');
  return move(tx, rec, 'revoked', { reasonCode: input.reason_code, note: input.note?.trim() || null });
}
