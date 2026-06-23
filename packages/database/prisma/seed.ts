import 'dotenv/config';
import {
  UserRole,
  ListingSource,
  Prisma,
} from '@prisma/client';
import prisma from '../src/client';

// Prisma.Decimal is the public-facing Decimal type exposed by @prisma/client.
// Do NOT import from '@prisma/client/runtime/library' — that path is internal
// and not part of the public API; it has no type declarations for consumers.
const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

// ============================================================================
// VALIDATION HELPER
// ============================================================================

function assertSumsTo100(
  source: ListingSource,
  broker: Decimal,
  subcity: Decimal,
  city: Decimal,
  company: Decimal
) {
  const sum = broker.add(subcity).add(city).add(company);
  if (!sum.equals(new Decimal('100.00'))) {
    throw new Error(
      `Commission split for ${source} sums to ${sum} — must be exactly 100.00. ` +
        `broker=${broker}, subcity=${subcity}, city=${city}, company=${company}`
    );
  }
}

// ============================================================================
// SEED DATA DEFINITIONS
// ============================================================================

// Commission splits — one row per ListingSource.
// Rule: broker + subcity_admin + city_admin + company = 100.00 (enforced below).
const COMMISSION_SETTINGS: Array<{
  listing_source: ListingSource;
  broker_share_percentage: Decimal;
  subcity_admin_share_percentage: Decimal;
  city_admin_share_percentage: Decimal;
  company_share_percentage: Decimal;
}> = [
  {
    listing_source: ListingSource.owner_self_listed,
    broker_share_percentage:        new Decimal('0.00'),
    subcity_admin_share_percentage: new Decimal('30.00'),
    city_admin_share_percentage:    new Decimal('30.00'),
    company_share_percentage:       new Decimal('40.00'),
  },
  {
    listing_source: ListingSource.subcity_admin_sourced,
    broker_share_percentage:        new Decimal('0.00'),
    subcity_admin_share_percentage: new Decimal('60.00'),
    city_admin_share_percentage:    new Decimal('15.00'),
    company_share_percentage:       new Decimal('25.00'),
  },
  {
    listing_source: ListingSource.standard_broker_sourced,
    broker_share_percentage:        new Decimal('40.00'),
    subcity_admin_share_percentage: new Decimal('25.00'),
    city_admin_share_percentage:    new Decimal('20.00'),
    company_share_percentage:       new Decimal('15.00'),
  },
  // ✓ BLOCKER 1 FIXED — this row was missing
  {
    listing_source: ListingSource.premium_broker_sourced,
    broker_share_percentage:        new Decimal('55.00'),
    subcity_admin_share_percentage: new Decimal('20.00'),
    city_admin_share_percentage:    new Decimal('15.00'),
    company_share_percentage:       new Decimal('10.00'),
  },
];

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
  // created separately in the Supabase dashboard or via the admin API.
  // The phone_number here is a placeholder — update it before seeding production.
  // --------------------------------------------------------------------------
  console.log('👤 Seeding Super Admin profile...');

  const superAdminId = '00000000-0000-0000-0000-000000000001';

  await prisma.profile.upsert({
    where: { id: superAdminId },
    update: {},
    create: {
      id: superAdminId,
      full_name: 'KirayLink Super Admin',
      phone_number: '+251000000001', // ⚠️  Replace with real number before production seed
      role: UserRole.super_admin,
    },
  });

  console.log(`✓ Super Admin seeded (id=${superAdminId})`);

  // --------------------------------------------------------------------------
  // 3. COMMISSION SETTINGS — validate before upsert, then upsert all 4 rows
  // --------------------------------------------------------------------------
  console.log('⚙️  Seeding commission settings...');

  // Validate all splits sum to 100.00 BEFORE touching the database.
  for (const s of COMMISSION_SETTINGS) {
    assertSumsTo100(
      s.listing_source,
      s.broker_share_percentage,
      s.subcity_admin_share_percentage,
      s.city_admin_share_percentage,
      s.company_share_percentage
    );
  }

  for (const s of COMMISSION_SETTINGS) {
    await prisma.commissionSetting.upsert({
      where: { listing_source: s.listing_source },
      // do NOT overwrite on re-run — admin may have adjusted values via portal
      update: {},
      create: {
        listing_source:                 s.listing_source,
        broker_share_percentage:        s.broker_share_percentage,
        subcity_admin_share_percentage: s.subcity_admin_share_percentage,
        city_admin_share_percentage:    s.city_admin_share_percentage,
        company_share_percentage:       s.company_share_percentage,
        updated_by_id:                  superAdminId,
      },
    });
    console.log(`  ✓ ${s.listing_source}: broker=${s.broker_share_percentage} subcity=${s.subcity_admin_share_percentage} city=${s.city_admin_share_percentage} company=${s.company_share_percentage}`);
  }

  // Double-check all 4 rows exist in the database
  const dbSettings = await prisma.commissionSetting.findMany({
    orderBy: { listing_source: 'asc' },
  });

  if (dbSettings.length !== 4) {
    throw new Error(
      `Expected 4 commission settings rows, found ${dbSettings.length}. ` +
        `Missing: ${Object.values(ListingSource).filter(
          (s) => !dbSettings.some((d: typeof dbSettings[number]) => d.listing_source === s)
        ).join(', ')}`
    );
  }

  // Re-validate from DB values (guards against a stale update:{} on the upsert)
  for (const s of dbSettings) {
    assertSumsTo100(
      s.listing_source,
      new Decimal(s.broker_share_percentage.toString()),
      new Decimal(s.subcity_admin_share_percentage.toString()),
      new Decimal(s.city_admin_share_percentage.toString()),
      new Decimal(s.company_share_percentage.toString())
    );
  }

  console.log('✓ All 4 commission settings present and validated (each sums to 100.00)');

  // --------------------------------------------------------------------------
  // 4. SYSTEM CONFIGURATION — singleton upsert (BLOCKER 2 FIXED)
  //
  // update:{} means re-running seed will NOT reset values an admin has changed.
  // --------------------------------------------------------------------------
  console.log('🔧 Seeding SystemConfiguration...');

  await prisma.systemConfiguration.upsert({
    where: { id: 'GLOBAL_SETTINGS' },
    // do NOT overwrite — admin may have changed these values via the portal
    update: {},
    create: {
      id:                           'GLOBAL_SETTINGS',
      company_commission_percentage: new Decimal('5.00'),
      anti_leakage_threshold_etb:   new Decimal('30000.00'),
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
  // 5. SUMMARY
  // --------------------------------------------------------------------------
  console.log('');
  console.log('✅ Database Seed Completed Successfully!');
  console.log('');
  console.log('Next steps for production:');
  console.log('  1. Create the Super Admin Supabase Auth user (UUID must match ' + superAdminId + ')');
  console.log('  2. Update phone_number on the super_admin profile via portal or SQL');
  console.log('  3. Run prisma/supabase_only.sql in the Supabase SQL Editor');
  console.log('  4. Create City Admin + SubCity Admin users via the portal invite flow');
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
