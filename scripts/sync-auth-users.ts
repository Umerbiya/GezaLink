#!/usr/bin/env tsx
/**
 * scripts/sync-auth-users.ts
 *
 * Fixes the 403 "No portal profile found" error caused by a mismatch between
 * mock profile UUIDs (from the seed) and real Supabase Auth user UUIDs.
 *
 * Uses the Supabase Admin REST API directly (no JS client) to avoid the
 * Node.js WebSocket/realtime initialisation error.
 *
 * Strategy:
 *   For each test account:
 *   1. Call the Supabase Admin REST API to list/create auth users.
 *   2. Get the real UUID back.
 *   3. Run raw SQL via Prisma to update the profiles.id PK.
 *
 * Usage (from repo root):
 *   export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20
 *   cd apps/portal && set -a && source .env && set +a
 *   npx tsx ../../scripts/sync-auth-users.ts
 */

import { prisma } from '@kiraylink/database';

// ── Config ─────────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('\n❌  Missing required env vars.');
  console.error('    NEXT_PUBLIC_SUPABASE_URL =', SUPABASE_URL ? '✓' : '✗ MISSING');
  console.error('    SUPABASE_SERVICE_ROLE_KEY =', SERVICE_ROLE_KEY ? '✓' : '✗ MISSING');
  process.exit(1);
}

const AUTH_URL = `${SUPABASE_URL}/auth/v1/admin`;
const HEADERS = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  apikey: SERVICE_ROLE_KEY,
};

const TEST_ACCOUNTS = [
  { email: 'superadmin@kiraylink.test',  password: 'KirayLink@2025', role: 'super_admin'   },
  { email: 'cityadmin@kiraylink.test',   password: 'KirayLink@2025', role: 'city_admin'    },
  { email: 'subcityadmin@kiraylink.test',password: 'KirayLink@2025', role: 'subcity_admin' },
  { email: 'broker@kiraylink.test',      password: 'KirayLink@2025', role: 'local_broker'  },
  { email: 'owner@kiraylink.test',       password: 'KirayLink@2025', role: 'direct_owner'  },
  { email: 'tenant@kiraylink.test',      password: 'KirayLink@2025', role: 'tenant'        },
];

// ── Admin REST helpers ─────────────────────────────────────────────────────

interface AuthUser { id: string; email: string }

async function listAuthUsers(): Promise<AuthUser[]> {
  const res = await fetch(`${AUTH_URL}/users?per_page=1000`, { headers: HEADERS });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`listUsers failed ${res.status}: ${body}`);
  }
  const json = await res.json() as { users: AuthUser[] };
  return json.users ?? [];
}

async function createAuthUser(email: string, password: string): Promise<AuthUser> {
  const res = await fetch(`${AUTH_URL}/users`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`createUser(${email}) failed ${res.status}: ${body}`);
  }
  return (await res.json()) as AuthUser;
}

// ── Main ────────────────────────────────────────────────────────────────────


async function main() {
  console.log('\n🔄  KirayLink — Auth User Sync Script');
  console.log('   Target:', SUPABASE_URL, '\n');

  // Fetch all existing auth users up-front (1 API call)
  const allAuthUsers = await listAuthUsers();
  console.log(`   Found ${allAuthUsers.length} existing auth users.\n`);

  for (const account of TEST_ACCOUNTS) {
    const { email, password, role } = account;
    process.stdout.write(`  ▸ ${email} (${role}) … `);

    try {
      // Step 1: find or create the auth user
      let authUser = allAuthUsers.find((u) => u.email === email);
      let isNew = false;

      if (!authUser) {
        authUser = await createAuthUser(email, password);
        isNew = true;
      }

      const realAuthId = authUser.id;

      // Step 2: find the existing profile for this role
      const existing = await (prisma as any).profile.findFirst({
        where: { role },
        select: { id: true },
      });

      if (!existing) {
        console.log(`⚠️   No profile row with role="${role}" — skipping.`);
        continue;
      }

      const mockId: string = existing.id;

      if (mockId === realAuthId) {
        console.log(`✅  Already synced (${realAuthId.slice(0, 8)}…)`);
        continue;
      }

      // Step 3: update the profile PK via raw SQL.
      // Prisma relations use ON UPDATE CASCADE by default, so updating the profile
      // ID will automatically cascade to city_admin_profiles, subcity_admin_profiles, etc.
      await prisma.$executeRawUnsafe(
        `UPDATE profiles SET id = $1 WHERE id = $2`, realAuthId, mockId
      );

      const action = isNew ? '✨ auth user created' : '🔗 auth user linked';
      console.log(`${action} — profile id: ${mockId.slice(0,8)}… → ${realAuthId.slice(0,8)}…`);

    } catch (err: any) {
      console.log(`\n    ❌  ${err.message}`);
    }
  }

  console.log('\n✅  Done. You can now sign in at /auth/login with the test credentials.\n');
}

main()
  .catch((err) => { console.error('\n💥 Fatal:', err.message); process.exit(1); })
  .finally(() => prisma.$disconnect());
