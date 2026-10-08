import 'dotenv/config';
import {
  UserRole,
  Prisma,
} from '@prisma/client';
import prisma from '../src/client';

// Prisma.Decimal is the public-facing Decimal type exposed by @prisma/client.
// Do NOT import from '@prisma/client/runtime/library' — that path is internal
// and not part of the public API; it has no type declarations for consumers.
const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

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
  // 2. SUPER ADMIN PROFILE — idempotent via upsert
  //
  // In production: this profile's `id` must match the Supabase Auth user UUID
  // created separately through Better Auth (see scripts/migrate-auth-users.ts).
  // The phone_number here is a placeholder — update it before seeding production.
  // --------------------------------------------------------------------------
  console.log('👤 Seeding Super Admin profile...');

  const superAdminId = '00000000-0000-0000-0000-000000000001';

  await prisma.profile.upsert({
    where: { id: superAdminId },
    update: {},
    create: {
      id: superAdminId,
      full_name: 'Gezalink Super Admin',
      phone_number: '+251000000001', // ⚠️  Replace with real number before production seed
      role: UserRole.super_admin,
    },
  });

  console.log(`✓ Super Admin seeded (id=${superAdminId})`);

  // --------------------------------------------------------------------------
  // 3. SYSTEM CONFIGURATION — singleton upsert (BLOCKER 2 FIXED)
  //
  // update:{} means re-running seed will NOT reset values an admin has changed.
  // --------------------------------------------------------------------------
  console.log('🔧 Seeding SystemConfiguration...');

  await prisma.systemConfiguration.upsert({
    where: { id: 'GLOBAL_SETTINGS' },
    // do NOT overwrite — admin may have changed these values via the portal
    update: {},
    create: {
      id: 'GLOBAL_SETTINGS',
      company_commission_percentage: new Decimal('5.00'),
      anti_leakage_threshold_etb: new Decimal('30000.00'),
    },
  });

  // Verify the row persisted with the correct Decimal type
  const config = await prisma.systemConfiguration.findUniqueOrThrow({
    where: { id: 'GLOBAL_SETTINGS' },
  });

  if (typeof (config.company_commission_percentage as unknown) === 'number') {
    throw new Error(
      'FATAL: company_commission_percentage is stored as Float — schema migration for ' +
      'SystemConfiguration decimal fields was not applied. Run `npx prisma migrate deploy` first.'
    );
  }

  console.log(`✓ SystemConfiguration seeded`);
  console.log(`  anti_leakage_threshold_etb   = ${config.anti_leakage_threshold_etb}`);
  console.log(`  company_commission_percentage = ${config.company_commission_percentage}`);

  // --------------------------------------------------------------------------
  // 4. DEV FIXTURES — opt-in (SEED_DEV_FIXTURES=1), never part of a production seed.
  //
  // One staff member per workflow role that matters locally, and one customer with a live
  // requirement owned by the advisor, so the intake inbox and the advisor dashboard are not
  // empty. Deterministic ids + upserts: re-running changes nothing.
  // --------------------------------------------------------------------------
  if (process.env.SEED_DEV_FIXTURES === '1') {
    console.log('🧪 Seeding dev fixtures...');
    const intakeId = '00000000-0000-0000-0000-0000000000a1';
    const advisorId = '00000000-0000-0000-0000-0000000000a2';
    const customerId = '00000000-0000-0000-0000-0000000000c1';
    const requirementId = '00000000-0000-0000-0000-0000000000d1';

    await prisma.profile.upsert({
      where: { id: intakeId },
      update: {},
      create: { id: intakeId, full_name: 'Dev Intake Agent', phone_number: '+251000000011', role: UserRole.intake_agent },
    });
    await prisma.intakeCityAssignment.upsert({
      where: { profile_id_city_id: { profile_id: intakeId, city_id: addis.id } },
      update: {},
      create: { profile_id: intakeId, city_id: addis.id },
    });

    await prisma.profile.upsert({
      where: { id: advisorId },
      update: {},
      create: { id: advisorId, full_name: 'Dev Advisor', phone_number: '+251000000012', role: UserRole.advisor },
    });
    await prisma.advisorProfile.upsert({
      where: { id: advisorId },
      update: {},
      create: { id: advisorId, assigned_sub_city_id: bole.id },
    });

    await prisma.customer.upsert({
      where: { id: customerId },
      update: {},
      create: { id: customerId, full_name: 'Dev Customer' },
    });
    await prisma.propertyRequirement.upsert({
      where: { id: requirementId },
      update: {},
      create: {
        id: requirementId,
        customer_id: customerId,
        city_id: addis.id,
        status: 'active',
        purpose: 'rent',
        current_advisor_id: advisorId,
      },
    });
    console.log('✓ Dev fixtures: intake agent, advisor, customer + active requirement');
  }

  // --------------------------------------------------------------------------
  // 5. SUMMARY
  // --------------------------------------------------------------------------
  console.log('');
  console.log('✅ Database Seed Completed Successfully!');
  console.log('');
  console.log('Next steps for production:');
  console.log('  1. Create the Super Admin Better Auth user (UUID must match ' + superAdminId + ')');
  console.log('  2. Update phone_number on the super_admin profile via portal or SQL');
  console.log('  3. Create City Admin + SubCity Admin users via the portal invite flow');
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
