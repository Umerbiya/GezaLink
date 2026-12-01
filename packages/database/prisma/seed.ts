import 'dotenv/config';
import { UserRole, ProfileStatus } from '@prisma/client';
import prisma from '../src/client';

// ============================================================================
// SEED
// ============================================================================

async function main() {
  console.log('🌱 Starting Database Seed...');

  // --------------------------------------------------------------------------
  // 1. GEOGRAPHY — idempotent via upsert
  // --------------------------------------------------------------------------
  console.log('🗺️  Seeding geography...');

  const addis = await prisma.city.upsert({
    where: { name: 'Addis Ababa' },
    update: {},
    create: { name: 'Addis Ababa' },
  });

  const bole = await prisma.subCity.upsert({
    where: { city_id_name: { city_id: addis.id, name: 'Bole' } },
    update: {},
    create: { name: 'Bole', city_id: addis.id },
  });

  console.log(`✓ City: ${addis.name} (${addis.id})`);
  console.log(`✓ SubCity: ${bole.name} (${bole.id})`);

  // --------------------------------------------------------------------------
  // 2. ADMIN PROFILE — idempotent via upsert
  //
  // In production: this profile's `id` must match the Better Auth user created separately
  // (see scripts/migrate-auth-users.ts). The phone_number is a placeholder: update it before
  // seeding production.
  // --------------------------------------------------------------------------
  console.log('👤 Seeding admin profile...');

  const adminId = '00000000-0000-0000-0000-000000000001';

  await prisma.profile.upsert({
    where: { id: adminId },
    update: {},
    create: {
      id: adminId,
      full_name: 'Gezalink Admin',
      phone_number: '+251000000001', // ⚠️  Replace with real number before production seed
      role: UserRole.admin,
      status: ProfileStatus.active,
    },
  });

  console.log(`✓ Admin seeded (id=${adminId})`);

  // --------------------------------------------------------------------------
  // 3. SYSTEM CONFIGURATION — singleton upsert
  //
  // update:{} means re-running seed will NOT reset values an admin has changed.
  // --------------------------------------------------------------------------
  console.log('🔧 Seeding SystemConfiguration...');

  await prisma.systemConfiguration.upsert({
    where: { id: 'GLOBAL_SETTINGS' },
    // do NOT overwrite: an admin may have changed these values via the portal
    update: {},
    create: { id: 'GLOBAL_SETTINGS' },
  });

  console.log('✓ SystemConfiguration seeded');

  // --------------------------------------------------------------------------
  // 4. SUMMARY
  // --------------------------------------------------------------------------
  console.log('');
  console.log('✅ Database Seed Completed Successfully!');
  console.log('');
  console.log('Next steps for production:');
  console.log('  1. Create the admin Better Auth user (UUID must match ' + adminId + ')');
  console.log('  2. Update phone_number on the admin profile via the portal or SQL');
  console.log('  3. Invite moderators and finance staff from the portal');
}

main()
  .catch((err) => {
    console.error('❌ Database Seed Failed:');
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
