/**
 * Phase 2 — import Supabase `auth.users` into Better Auth's `ba_user`.
 *
 * Migration plan §2.3. Reads the two CSVs that `infra/scripts/export-auth-users.sh`
 * writes **outside the repository**, and creates:
 *
 *   ba_user     one row per auth user, UNDER THE SAME UUID
 *   ba_account  providerId='credential' with the bcrypt hash verbatim
 *   ba_account  providerId='google' per auth.identities row
 *
 * ---------------------------------------------------------------------------
 * The one non-negotiable
 * ---------------------------------------------------------------------------
 * `Profile.id` IS `auth.users.id`, and 59 Prisma models hang off it. If this
 * script lets Better Auth generate new ids, every profile, listing, lead, offer
 * and payout in the database is orphaned from its user — irreversibly, because
 * there is no second copy of the mapping. So ids are always written explicitly,
 * never defaulted, and the reconciliation at the end fails the run if a single
 * non-deleted profile ends up without a matching `ba_user`.
 *
 * ---------------------------------------------------------------------------
 * Four things worth knowing before running it
 * ---------------------------------------------------------------------------
 * 1. **Phone-only users need a synthesised email.** `ba_user.email` is NOT NULL and
 *    UNIQUE; Supabase allowed NULL. Two of the 23 live users are phone-only
 *    (`infra/postgres/extracted/auth-inventory.txt`). The address comes from
 *    `phoneTempEmail()` — the SAME function `phoneNumber.signUpOnVerification`
 *    uses — so when such a user next signs in by phone they land on this account
 *    instead of creating a duplicate.
 *
 * 2. **The bcrypt hash is copied verbatim, not re-hashed.** That is what lets
 *    every user keep their existing password;
 *    `packages/auth/src/legacy-password.ts` verifies bcrypt and upgrades to
 *    scrypt on first successful sign-in.
 *
 * 3. **Google identities are not optional.** Miss one and the user's next Google
 *    sign-in creates a *second* account with the same email — a new uuid, an
 *    empty history, and no error anywhere.
 *
 * 4. **Idempotent, and dry-run by default.** Re-running upserts on id. Nothing is
 *    written unless `--apply` is passed.
 *
 * Usage:
 *   set -a && . apps/portal/.env && set +a
 *   pnpm migrate:auth-users -- --dir ~/gezalink-cutover            # dry run
 *   pnpm migrate:auth-users -- --dir ~/gezalink-cutover --apply
 *
 * Run it at CUTOVER against the real export. A Phase 0 copy is stale by Phase 11:
 * any password changed in between silently reverts, and any user created in
 * between cannot log in at all.
 */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

import { phoneTempEmail } from '@Gezalink/auth';

// ---------------------------------------------------------------------------
// Database client — deliberately NOT @Gezalink/database's singleton
// ---------------------------------------------------------------------------
// Two reasons, and both are lessons the earlier phases already paid for.
//
// 1. **The workspace singleton is a pooled, long-lived client.** (Before Phase 7
//    moved the portal off Cloudflare Workers, `packages/database/src/client.ts`
//    also imported `@prisma/client/edge`, whose `.wasm` query compiler Node's ESM
//    loader could not instantiate outside a bundler — every model call failed with
//    "the loaded wasm module was unexpectedly undefined". That branch is gone now,
//    but this script still wants its own direct-connection client, not the shared
//    pgBouncer-pooled singleton — see point 2.)
//
// 2. **`SET ROLE service_role` is mandatory, not hygiene.** phase-1-findings §1:
//    `gezalink_app` is `NOINHERIT`, so a fresh connection can read *nothing* — a
//    plain query gets "permission denied for schema public", which is exactly what
//    the first run of this script did. The role is set on every pooled connection
//    below. `service_role` has BYPASSRLS, which this script needs: `ba_user` has
//    RLS enabled with no policy.
//
// Direct connection, not the pgBouncer pooler — same reasoning as
// `prisma/run-seed.ts`: a bulk import wants a real session.
// ---------------------------------------------------------------------------

function connectionString(): string {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('DIRECT_URL (preferred) or DATABASE_URL must be set. Source apps/portal/.env first.');
    process.exit(2);
  }
  return url;
}

const pool = new Pool({
  connectionString: connectionString(),
  max: 4,
  // The role is set as a **startup parameter**, not by issuing `SET ROLE` on the
  // 'connect' event. Same effect, but it is applied before the connection is
  // handed out, so there is no window in which Prisma can race a query ahead of
  // it — and no `client.query()`-while-busy deprecation warning from doing so.
  //
  // Harmless on a database where `service_role` does not exist as a grantable
  // role for this user: Postgres would refuse the connection, which is a loud
  // failure rather than a silent permission error later.
  options: '-c role=service_role',
});

const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

// ---------------------------------------------------------------------------
// CSV parsing
// ---------------------------------------------------------------------------
// Hand-rolled rather than a dependency, because the input is not arbitrary CSV:
// it is exactly what `psql \copy ... WITH (FORMAT csv, HEADER)` produces. But it
// DOES contain quoted fields with embedded commas and newlines — `raw_user_meta_data`
// is JSON — so a `split(',')` would silently mangle rows. This handles RFC 4180
// quoting, which is what psql emits, and nothing more.

function parseCsv(text: string): Array<Record<string, string | null>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const [header, ...body] = rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''));
  if (!header) return [];
  return body.map((cells) =>
    Object.fromEntries(
      header.map((key, idx) => {
        const raw = cells[idx];
        // psql writes an unquoted empty field for NULL.
        return [key, raw === undefined || raw === '' ? null : raw];
      }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

type AuthUserRow = {
  id: string;
  email: string | null;
  phone: string | null;
  encrypted_password: string | null;
  email_confirmed_at: string | null;
  phone_confirmed_at: string | null;
  raw_user_meta_data: string | null;
  created_at: string | null;
  updated_at: string | null;
  last_sign_in_at: string | null;
  deleted_at: string | null;
};

type AuthIdentityRow = {
  user_id: string;
  provider: string;
  provider_id: string;
  identity_data: string | null;
};

const BCRYPT_RE = /^\$2[aby]?\$\d{2}\$/;

function metaName(rawMeta: string | null, email: string | null): string {
  let meta: Record<string, unknown> = {};
  if (rawMeta) {
    try {
      meta = JSON.parse(rawMeta) as Record<string, unknown>;
    } catch {
      /* a malformed metadata blob must not fail the import */
    }
  }
  const pick = (key: string): string | null => {
    const v = meta[key];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  // Same coalesce chain as handle_new_user() / profileDefaultsFor().
  return pick('full_name') ?? pick('name') ?? (email ? email.split('@')[0] : null) ?? 'Gezalink User';
}

const asDate = (v: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

type Args = { dir: string; apply: boolean };

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const dirIdx = argv.indexOf('--dir');
  if (dirIdx === -1 || !argv[dirIdx + 1]) {
    console.error(
      'usage: tsx scripts/migrate-auth-users.ts --dir <export-dir> [--apply]\n' +
        '  <export-dir> is what infra/scripts/export-auth-users.sh wrote (OUTSIDE the repo).',
    );
    process.exit(2);
  }
  return { dir: resolve(argv[dirIdx + 1]), apply: argv.includes('--apply') };
}

async function main(): Promise<void> {
  const { dir, apply } = parseArgs();

  const users = parseCsv(readFileSync(join(dir, 'auth-users.csv'), 'utf8')) as unknown as AuthUserRow[];
  const identities = parseCsv(
    readFileSync(join(dir, 'auth-identities.csv'), 'utf8'),
  ) as unknown as AuthIdentityRow[];

  console.log(`→ read ${users.length} users, ${identities.length} identities from ${dir}`);
  if (!apply) console.log('→ DRY RUN — nothing will be written. Pass --apply to commit.\n');

  // Refuse to proceed on a hash format the verifier does not handle: a user whose
  // hash we cannot check is a user who cannot log in, and finding that out after
  // cutover is the expensive way.
  const unknownHashes = users
    .filter((u) => u.encrypted_password && !BCRYPT_RE.test(u.encrypted_password))
    .map((u) => u.id);
  if (unknownHashes.length > 0) {
    console.error(
      `✗ ${unknownHashes.length} user(s) have a non-bcrypt password hash. ` +
        'verifyLegacyOrCurrent() handles bcrypt and scrypt only; add a verifier for the ' +
        'other format before importing.\n  ' +
        unknownHashes.join('\n  '),
    );
    process.exit(1);
  }

  // Synthesised addresses must not collide with a real one, and two phone-only
  // users must not normalise to the same address. Both would surface as a unique
  // violation mid-import; catching them here says which rows are at fault.
  const emailOwners = new Map<string, string>();
  const planned = users
    .filter((u) => {
      if (u.deleted_at) {
        console.log(`   skip ${u.id} — soft-deleted in auth.users`);
        return false;
      }
      return true;
    })
    .map((u) => {
      const email = (u.email?.trim().toLowerCase() || null) ?? (u.phone ? phoneTempEmail(u.phone) : null);
      if (!email) {
        console.error(`✗ ${u.id} has neither an email nor a phone number — cannot be imported.`);
        process.exit(1);
      }
      const prior = emailOwners.get(email);
      if (prior) {
        console.error(`✗ email collision on "${email}": users ${prior} and ${u.id}.`);
        process.exit(1);
      }
      emailOwners.set(email, u.id);
      return { row: u, email };
    });

  let createdUsers = 0;
  let createdCredentials = 0;
  let createdOauth = 0;
  let passwordless = 0;

  for (const { row, email } of planned) {
    const now = new Date();
    const createdAt = asDate(row.created_at) ?? now;
    const updatedAt = asDate(row.updated_at) ?? createdAt;

    const userData = {
      // Explicit. Never defaulted. See the header.
      id: row.id,
      email,
      emailVerified: Boolean(row.email_confirmed_at),
      name: metaName(row.raw_user_meta_data, row.email),
      phoneNumber: row.phone?.trim() || null,
      phoneNumberVerified: Boolean(row.phone_confirmed_at),
      lastSignInAt: asDate(row.last_sign_in_at),
      createdAt,
      updatedAt,
    };

    if (apply) {
      await prisma.ba_user.upsert({
        where: { id: row.id },
        // Re-running must not clobber a password already upgraded to scrypt, nor a
        // phone verified since the export — so update only the identity columns
        // that the export is authoritative for.
        update: {
          email: userData.email,
          emailVerified: userData.emailVerified,
          name: userData.name,
          phoneNumber: userData.phoneNumber,
        },
        create: userData,
      });
    }
    createdUsers++;

    if (row.encrypted_password) {
      if (apply) {
        const existing = await prisma.ba_account.findFirst({
          where: { userId: row.id, providerId: 'credential' },
          select: { id: true },
        });
        if (!existing) {
          await prisma.ba_account.create({
            data: {
              id: randomUUID(),
              userId: row.id,
              accountId: row.id,
              providerId: 'credential',
              // Verbatim. This is what preserves everyone's password.
              password: row.encrypted_password,
              createdAt,
              updatedAt,
            },
          });
        }
      }
      createdCredentials++;
    } else {
      passwordless++;
    }
  }

  const importedIds = new Set(planned.map((p) => p.row.id));
  for (const identity of identities) {
    // `email` is GoTrue's own provider for password accounts — not an OAuth link.
    if (identity.provider === 'email' || identity.provider === 'phone') continue;
    if (!importedIds.has(identity.user_id)) {
      console.log(`   skip identity ${identity.provider} for ${identity.user_id} — user not imported`);
      continue;
    }
    if (apply) {
      const existing = await prisma.ba_account.findFirst({
        where: { userId: identity.user_id, providerId: identity.provider },
        select: { id: true },
      });
      if (!existing) {
        await prisma.ba_account.create({
          data: {
            id: randomUUID(),
            userId: identity.user_id,
            // Better Auth matches an OAuth callback on (providerId, accountId),
            // where accountId is the provider's own subject id. Getting this wrong
            // does not error — it silently creates a duplicate account on the
            // user's next Google sign-in.
            accountId: identity.provider_id,
            providerId: identity.provider,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        });
      }
    }
    createdOauth++;
  }

  console.log(
    `\n→ ${apply ? 'imported' : 'would import'}: ${createdUsers} users, ` +
      `${createdCredentials} credentials, ${createdOauth} OAuth links` +
      `\n→ ${passwordless} user(s) with no password (OAuth-only or invited-never-set) — expected, but now counted`,
  );

  // -------------------------------------------------------------------------
  // Reconciliation — the gate (plan §2.3)
  // -------------------------------------------------------------------------
  if (!apply) {
    console.log('\n→ dry run: skipping reconciliation (nothing was written).');
    return;
  }

  console.log('\n→ reconciling');

  const orphanProfiles = await prisma.$queryRaw<Array<{ id: string; email: string | null; role: string }>>`
    SELECT p.id, p.email, p.role::text AS role
    FROM public.profiles p
    LEFT JOIN public.ba_user u ON u.id = p.id
    WHERE u.id IS NULL AND p.deleted_at IS NULL
  `;
  const orphanUsers = await prisma.$queryRaw<Array<{ id: string; email: string }>>`
    SELECT u.id, u.email
    FROM public.ba_user u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE p.id IS NULL
  `;

  console.log(`   profiles with no ba_user : ${orphanProfiles.length}`);
  console.log(`   ba_user with no profile  : ${orphanUsers.length}`);

  if (orphanUsers.length > 0) {
    // Not fatal: a user who never finished registration legitimately has no
    // profile, and `become_owner()` self-heals. Worth seeing, not worth blocking.
    for (const u of orphanUsers) console.log(`     ${u.id}  ${u.email}`);
  }

  if (orphanProfiles.length > 0) {
    console.error(
      `\n✗ GATE FAILED: ${orphanProfiles.length} non-deleted profile(s) have no ba_user row. ` +
        'Each one is a user who can never log in again. A super_admin among them is an outage.',
    );
    for (const p of orphanProfiles) console.error(`     ${p.id}  ${p.role}  ${p.email ?? '(no email)'}`);
    process.exit(1);
  }

  console.log('\n✓ gate passed: every non-deleted profile has a ba_user row with the same uuid.');
  console.log('→ now shred the export: shred -u ' + join(dir, '*.csv'));
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
  });
