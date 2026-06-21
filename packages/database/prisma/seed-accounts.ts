/**
 * KirayLink — Full Reset & Seed Script
 *
 * Creates one Supabase auth user + Prisma Profile row per role.
 * Requires SUPABASE_SERVICE_ROLE_KEY in .env (never expose this publicly).
 *
 * Run: npx ts-node -e "require('./packages/database/prisma/seed-accounts.ts')"
 * Or:  cd packages/database && pnpm ts-node prisma/seed-accounts.ts
 */

import 'dotenv/config';
import { UserRole } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import prisma from '../src/client';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('\n❌  Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
  process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ─────────────────────────────────────────────────────────────────────────────
// TEST ACCOUNTS — one per role, predictable credentials
// ─────────────────────────────────────────────────────────────────────────────

const TEST_PASSWORD = 'KirayLink@2025'; // Single password for all test accounts

const ACCOUNTS: Array<{
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
}> = [
  {
    email: 'superadmin@kiraylink.test',
    fullName: 'Super Admin',
    phone: '+251900000001',
    role: UserRole.super_admin,
  },
  {
    email: 'cityadmin@kiraylink.test',
    fullName: 'City Admin - Addis Ababa',
    phone: '+251900000002',
    role: UserRole.city_admin,
  },
  {
    email: 'subcityadmin@kiraylink.test',
    fullName: 'SubCity Admin - Bole',
    phone: '+251900000003',
    role: UserRole.subcity_admin,
  },
  {
    email: 'broker@kiraylink.test',
    fullName: 'Local Broker Test',
    phone: '+251900000004',
    role: UserRole.local_broker,
  },
  {
    email: 'owner@kiraylink.test',
    fullName: 'Direct Owner Test',
    phone: '+251900000005',
    role: UserRole.direct_owner,
  },
  {
    email: 'tenant@kiraylink.test',
    fullName: 'Tenant Test',
    phone: '+251900000006',
    role: UserRole.tenant,
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// HELPER: Create or get auth user
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'crypto';

async function upsertAuthUser(email: string, role: UserRole): Promise<string> {
  const { data: users, error: listError } = await supabaseAdmin.auth.admin.listUsers();
  if (listError) {
    console.error(`  ❌  Failed to list users: ${listError.message}`);
    throw listError;
  }

  let user = users.users.find(u => u.email === email);

  if (user) {
    console.log(`  ✓  Found existing auth user: ${email} (${user.id})`);
    // Delete and recreate to ensure clean state and correct password
    await supabaseAdmin.auth.admin.deleteUser(user.id);
  }

  const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
    email,
    password: TEST_PASSWORD,
    email_confirm: true,
  });

  if (createError || !newUser.user) {
    console.error(`  ❌  Failed to create auth user ${email}:`, createError);
    throw createError || new Error('User creation failed');
  }

  console.log(`  ✓  Created new auth user: ${email} (${newUser.user.id})`);
  return newUser.user.id;
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🔥  KirayLink — Full Reset & Seed\n');

  // ── Step 1: Migrate ──────────────────────────────────────────────────────
  console.log('📦  Applying pending migrations via prisma migrate deploy...');
  const { execSync } = await import('child_process');
  try {
    execSync('npx prisma migrate deploy', {
      cwd: `${__dirname}/..`,
      stdio: 'inherit',
      env: { ...process.env },
    });
    console.log('  ✓  Migrations applied.\n');
  } catch {
    console.warn('  ⚠️  migrate deploy failed or no pending migrations — continuing.\n');
  }

  // ── Step 2: Wipe existing Prisma data (reverse-FK order) ────────────────
  console.log('🧹  Purging existing data...');
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename != '_prisma_migrations';`;
  for (const { tablename } of tables) {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "public"."${tablename}" CASCADE;`);
  }
  console.log('  ✓  Database cleared.\n');

  // ── Step 3: Skipped wiping existing auth users due to lack of admin privileges ──
  console.log('🗑️   (Skipping auth user wipe: using anon key, will sign in to existing users if needed)');
  console.log();

  // ── Step 4: Create new auth users + profile rows ─────────────────────────
  console.log('👥  Creating foundational geography...');
  const city = await prisma.city.create({
    data: { name: 'Addis Ababa' }
  });
  const subCity = await prisma.subCity.create({
    data: { name: 'Bole', city_id: city.id }
  });

  console.log('👥  Creating test accounts...\n');
  const created: typeof ACCOUNTS[0][] = [];
  
  // Create Super Admin, City Admin, Owner, Tenant first (no foreign key dependencies between them)
  const baseAccounts = ACCOUNTS.filter(a => !['subcity_admin', 'local_broker'].includes(a.role));
  for (const account of baseAccounts) {
    const authId = await upsertAuthUser(account.email, account.role);
    await prisma.profile.create({
      data: {
        id: authId,
        full_name: account.fullName,
        phone_number: account.phone,
        role: account.role,
        identity_verification_status: 'verified',
      },
    });
    created.push(account);
  }

  // Create SubCity Admin (depends on SubCity)
  const subCityAdminAcct = ACCOUNTS.find(a => a.role === 'subcity_admin')!;
  const subCityAdminId = await upsertAuthUser(subCityAdminAcct.email, subCityAdminAcct.role);
  await prisma.profile.create({
    data: {
      id: subCityAdminId,
      full_name: subCityAdminAcct.fullName,
      phone_number: subCityAdminAcct.phone,
      role: subCityAdminAcct.role,
      identity_verification_status: 'verified',
    },
  });
  await prisma.subCityAdminProfile.create({
    data: {
      id: subCityAdminId,
      assigned_sub_city_id: subCity.id,
    }
  });
  created.push(subCityAdminAcct);

  // Create Local Broker (depends on SubCity Admin and SubCity)
  const brokerAcct = ACCOUNTS.find(a => a.role === 'local_broker')!;
  const brokerId = await upsertAuthUser(brokerAcct.email, brokerAcct.role);
  await prisma.profile.create({
    data: {
      id: brokerId,
      full_name: brokerAcct.fullName,
      phone_number: brokerAcct.phone,
      role: brokerAcct.role,
      identity_verification_status: 'verified',
    },
  });
  await prisma.localBrokerProfile.create({
    data: {
      id: brokerId,
      primary_sub_city_id: subCity.id,
      managed_by_subcity_admin_id: subCityAdminId,
    }
  });
  created.push(brokerAcct);

  // ── Step 5: Print credentials table ──────────────────────────────────────
  console.log('\n\n═══════════════════════════════════════════════════════════════════════');
  console.log('   ✅  KIRAYLINK TEST ACCOUNTS (ALL ROLES)');
  console.log('═══════════════════════════════════════════════════════════════════════');
  console.log(`${'ROLE'.padEnd(20)} ${'EMAIL'.padEnd(35)} ${'PASSWORD'}`);
  console.log('─'.repeat(75));
  for (const acct of created) {
    console.log(`${acct.role.padEnd(20)} ${acct.email.padEnd(35)} ${TEST_PASSWORD}`);
  }
  console.log('═══════════════════════════════════════════════════════════════════════\n');
}

main()
  .catch((e) => {
    console.error('\n❌  Seed failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
