/**
 * Gezalink — Full Reset & Seed Script
 *
 * Creates one Supabase auth user + Prisma Profile row per role.
 * Requires SUPABASE_SERVICE_ROLE_KEY in .env (never expose this publicly).
 *
 * Run: npx ts-node -e "require('./packages/database/prisma/seed-accounts.ts')"
 * Or:  cd packages/database && pnpm ts-node prisma/seed-accounts.ts
 */

import 'dotenv/config';
import {
  UserRole,
  PropertyType,
  ListingPurpose,
  ListingStatus,
  ListingTier,
  ListingSource,
  VerificationStatus,
  MediaUploadSource,
  WatermarkStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../src/client';

const Decimal = Prisma.Decimal;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('\n❌  Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// GoTrue admin API over plain fetch.
// We intentionally avoid `@supabase/supabase-js` here: its client eagerly spins
// up a Realtime WebSocket in the constructor, which hard-crashes under Node 20
// (no global WebSocket). Raw REST needs none of that.
// ─────────────────────────────────────────────────────────────────────────────

const authHeaders = {
  apikey: serviceRoleKey,
  Authorization: `Bearer ${serviceRoleKey}`,
  'Content-Type': 'application/json',
};

interface AuthUser { id: string; email?: string }

const authAdmin = {
  async listUsers(): Promise<AuthUser[]> {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=200`, { headers: authHeaders });
    if (!res.ok) throw new Error(`listUsers failed (${res.status}): ${await res.text()}`);
    const body = await res.json();
    return (body.users ?? body) as AuthUser[];
  },
  async deleteUser(id: string): Promise<void> {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (!res.ok) throw new Error(`deleteUser failed (${res.status}): ${await res.text()}`);
  },
  async createUser(email: string, password: string): Promise<AuthUser> {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (!res.ok) throw new Error(`createUser failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as AuthUser;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// TEST ACCOUNTS — one per role, predictable credentials
// ─────────────────────────────────────────────────────────────────────────────

const TEST_PASSWORD = 'Gezalink@2025'; // Single password for all test accounts

const ACCOUNTS: Array<{
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
  isOwner?: boolean;
}> = [
    {
      email: 'superadmin@Gezalink.test',
      fullName: 'Super Admin',
      phone: '+251900000001',
      role: UserRole.super_admin,
    },
    {
      email: 'cityadmin@Gezalink.test',
      fullName: 'City Admin - Addis Ababa',
      phone: '+251900000002',
      role: UserRole.city_admin,
    },
    {
      email: 'subcityadmin@Gezalink.test',
      fullName: 'SubCity Admin - Bole',
      phone: '+251900000003',
      role: UserRole.subcity_admin,
    },
    {
      email: 'broker@Gezalink.test',
      fullName: 'Local Broker Test',
      phone: '+251900000004',
      role: UserRole.local_broker,
    },
    {
      // "Direct Owner" is a capability layered on top of `tenant` (Profile.is_owner),
      // not a distinct role — this account is a tenant with is_owner: true.
      email: 'owner@Gezalink.test',
      fullName: 'Direct Owner Test',
      phone: '+251900000005',
      role: UserRole.tenant,
      isOwner: true,
    },
    {
      email: 'tenant@Gezalink.test',
      fullName: 'Tenant Test',
      phone: '+251900000006',
      role: UserRole.tenant,
    },
  ];

// ─────────────────────────────────────────────────────────────────────────────
// HELPER: Create or get auth user
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'crypto';

async function upsertAuthUser(email: string, _role: UserRole): Promise<string> {
  const users = await authAdmin.listUsers();
  const existing = users.find(u => u.email === email);

  if (existing) {
    console.log(`  ✓  Found existing auth user: ${email} (${existing.id})`);
    // Delete and recreate to ensure clean state and correct password
    await authAdmin.deleteUser(existing.id);
  }

  const newUser = await authAdmin.createUser(email, TEST_PASSWORD);
  console.log(`  ✓  Created new auth user: ${email} (${newUser.id})`);
  return newUser.id;
}

// ─────────────────────────────────────────────────────────────────────────────
// MOCK PROPERTY GENERATION
// ─────────────────────────────────────────────────────────────────────────────

// How many mock listings to create. Override with MOCK_LISTINGS=<n>.
const MOCK_LISTING_COUNT = Number(process.env.MOCK_LISTINGS ?? 48);

// Sub-cities to spread listings across (Bole is also used for admin/broker).
// [name, approx lat, approx lng] — coordinates cluster around central Addis Ababa.
const SUBCITIES: Array<[string, number, number]> = [
  ['Bole', 8.9950, 38.7890],
  ['Yeka', 9.0400, 38.8010],
  ['Kirkos', 9.0100, 38.7520],
  ['Nifas Silk-Lafto', 8.9530, 38.7220],
  ['Gulele', 9.0620, 38.7410],
  ['Lideta', 9.0110, 38.7330],
];

// Canonical seed photo IDs. The actual image objects live in the Supabase
// `media` bucket at `seed/<id>.webp` — provisioned once per environment by
// scripts/backfill-unsplash-seed-media.ts (which downloads them from Unsplash
// and uploads them). We seed BARE KEYS (not Unsplash URLs) so seeded media
// renders through the same production-locked CSP / image-optimizer path as real
// uploads — production CSP intentionally does NOT allow images.unsplash.com.
const PHOTOS: Record<string, string[]> = {
  house: [
    'photo-1568605114967-8130f3a36994',
    'photo-1570129477492-45c003edd2be',
    'photo-1583608205776-bfd35f0d9f83',
  ],
  apartment: [
    'photo-1522708323590-d24dbb6b0267',
    'photo-1493809842364-78817add7ffb',
    'photo-1502672260266-1c1ef2d93688',
  ],
  condo: [
    'photo-1512917774080-9991f1c4c750',
    'photo-1560448204-e02f11c3d0e2',
    'photo-1545324418-cc1a3fa10c00',
  ],
  commercial: [
    'photo-1497366216548-37526070297c',
    'photo-1497366811353-6870744d04b2',
    'photo-1524758631624-e2822e304c36',
  ],
  land: [
    'photo-1500382017468-9049fed747ef',
    'photo-1416879595882-3373a0480b5b',
    'photo-1470071459604-3b5ec3a7fe05',
  ],
};

// Returns a bare Supabase Storage key (resolved to a display URL at render time
// by resolveMediaUrl via NEXT_PUBLIC_MEDIA_CDN_BASE / NEXT_PUBLIC_SUPABASE_URL).
// The referenced object must exist in the `media` bucket — run
// scripts/backfill-unsplash-seed-media.ts after seeding to upload it.
function photoKey(id: string): string {
  return `seed/${id}.webp`;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
function randInt(min: number, max: number): number {
  return Math.floor(rand(min, max + 1));
}
function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
function chance(p: number): boolean {
  return Math.random() < p;
}
function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

// Per property-type price/size envelopes. Rent = monthly ETB, sale = total ETB.
const TYPE_SPECS: Record<PropertyType, {
  label: string;
  beds: [number, number];
  baths: [number, number];
  area: [number, number];
  rent: [number, number];
  sale: [number, number];
}> = {
  house: { label: 'Villa', beds: [3, 6], baths: [2, 5], area: [180, 600], rent: [25000, 90000], sale: [8_000_000, 45_000_000] },
  apartment: { label: 'Apartment', beds: [1, 4], baths: [1, 3], area: [55, 220], rent: [15000, 60000], sale: [4_500_000, 22_000_000] },
  condo: { label: 'Condominium', beds: [1, 3], baths: [1, 2], area: [45, 140], rent: [12000, 38000], sale: [3_500_000, 14_000_000] },
  commercial: { label: 'Commercial Space', beds: [0, 0], baths: [1, 4], area: [80, 800], rent: [30000, 200000], sale: [15_000_000, 120_000_000] },
  land: { label: 'Plot of Land', beds: [0, 0], baths: [0, 0], area: [200, 2000], rent: [0, 0], sale: [3_000_000, 40_000_000] },
};

const WOREDAS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'];

async function seedMockListings(ownerId: string, subCities: Array<{ id: string; name: string }>) {
  console.log(`\n🏠  Seeding ${MOCK_LISTING_COUNT} mock listings...`);

  const subCityCoord = new Map(SUBCITIES.map(([name, lat, lng]) => [name, { lat, lng }]));
  const types = Object.keys(TYPE_SPECS) as PropertyType[];
  let created = 0;

  for (let i = 0; i < MOCK_LISTING_COUNT; i++) {
    const type = pick(types);
    const spec = TYPE_SPECS[type];
    // Land is sale-only; everything else is a rent/sale mix.
    const purpose: ListingPurpose =
      type === 'land' ? ListingPurpose.sale : (chance(0.6) ? ListingPurpose.rent : ListingPurpose.sale);

    const sc = pick(subCities);
    const coord = subCityCoord.get(sc.name) ?? { lat: 9.01, lng: 38.76 };

    const beds = randInt(spec.beds[0], spec.beds[1]);
    const baths = randInt(spec.baths[0], spec.baths[1]);
    const area = roundTo(rand(spec.area[0], spec.area[1]), 5);

    const priceRaw = purpose === ListingPurpose.rent
      ? roundTo(rand(spec.rent[0], spec.rent[1]), 500)
      : roundTo(rand(spec.sale[0], spec.sale[1]), 50_000);

    const bedsLabel = beds > 0 ? `${beds}-Bedroom ` : '';
    const title = type === 'land'
      ? `${Math.round(area)}m² Plot for Sale in ${sc.name}`
      : `${bedsLabel}${spec.label} for ${purpose === ListingPurpose.rent ? 'Rent' : 'Sale'} in ${sc.name}`;

    // Lifecycle: most listings active & public; a few rented/sold/closed for realism.
    const roll = Math.random();
    let status: ListingStatus = ListingStatus.active;
    let isPublic = true;
    if (roll > 0.9) status = ListingStatus.rented;
    else if (roll > 0.85) status = ListingStatus.sold;

    const activatedDaysAgo = randInt(0, 28);
    const activatedAt = new Date(Date.now() - activatedDaysAgo * 86_400_000);
    const expiresAt = new Date(activatedAt.getTime() + 30 * 86_400_000);

    const tier: ListingTier = chance(0.3) ? ListingTier.tier_2_premium : ListingTier.tier_1_free;
    const ownershipVerified = tier === ListingTier.tier_2_premium || chance(0.5);
    const isBoosted = status === ListingStatus.active && chance(0.2);

    const photoIds = PHOTOS[type];
    const mediaCount = randInt(1, Math.min(3, photoIds.length));
    const media = Array.from({ length: mediaCount }, (_, m) => {
      const key = photoKey(photoIds[m % photoIds.length]);
      return {
        storage_url: key,
        watermarked_url: key,
        watermark_status: WatermarkStatus.applied,
        upload_source: MediaUploadSource.company_photographer,
        uploaded_by_id: ownerId,
        is_primary: m === 0,
        sort_order: m,
      };
    });

    await prisma.listing.create({
      data: {
        title,
        description:
          `A well-maintained ${spec.label.toLowerCase()} located in the ${sc.name} sub-city of Addis Ababa. ` +
          `${beds > 0 ? `Featuring ${beds} bedrooms and ${baths} bathrooms across ${Math.round(area)}m². ` : `Total area of ${Math.round(area)}m². `}` +
          `Close to main roads, schools, and amenities. Contact us to arrange a viewing.`,
        price: new Decimal(priceRaw.toFixed(2)),
        property_type: type,
        purpose,
        sub_city_id: sc.id,
        status,
        listing_tier: tier,
        is_public: isPublic,
        is_demoted: false,
        activated_at: activatedAt,
        expires_at: expiresAt,
        last_renewed_at: activatedAt,
        last_verified_at: activatedAt,
        is_boosted: isBoosted,
        boosted_at: isBoosted ? activatedAt : null,
        listing_source: ListingSource.owner_self_listed,
        ownership_verification_status: ownershipVerified
          ? VerificationStatus.verified
          : VerificationStatus.unverified,
        ownership_verified_at: ownershipVerified ? activatedAt : null,
        lat: new Decimal((coord.lat + rand(-0.012, 0.012)).toFixed(7)),
        lng: new Decimal((coord.lng + rand(-0.012, 0.012)).toFixed(7)),
        owner_id: ownerId,
        property_metadata: {
          create: {
            woreda: pick(WOREDAS),
            bedrooms: beds,
            bathrooms: baths,
            area_sqm: new Decimal(area.toFixed(2)),
            floor_count: type === 'house' ? randInt(1, 3) : (type === 'land' ? 0 : 1),
            is_furnished: chance(0.4),
            has_parking: chance(0.6),
            has_generator: chance(0.4),
            has_water_tank: chance(0.7),
            has_elevator: type === 'apartment' || type === 'condo' ? chance(0.5) : false,
            has_security_guard: chance(0.5),
            has_balcony_terrace: chance(0.5),
            utilities_status: { water: true, electricity: true, internet: chance(0.6) },
          },
        },
        media: { create: media },
      },
    });
    created++;
  }

  console.log(`  ✓  Created ${created} mock listings (across ${subCities.length} sub-cities).`);
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🔥  Gezalink — Full Reset & Seed\n');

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

  // Create every sub-city; Bole is reused below for the admin/broker assignments.
  const allSubCities: Array<{ id: string; name: string }> = [];
  for (const [name] of SUBCITIES) {
    const sc = await prisma.subCity.create({ data: { name, city_id: city.id } });
    allSubCities.push({ id: sc.id, name: sc.name });
  }
  const subCity = allSubCities.find(sc => sc.name === 'Bole')!;
  console.log(`  ✓  ${allSubCities.length} sub-cities created.`);

  console.log('👥  Creating test accounts...\n');
  const created: typeof ACCOUNTS[0][] = [];
  const idByEmail: Record<string, string> = {};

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
        is_owner: account.isOwner ?? false,
        identity_verification_status: 'verified',
      },
    });
    idByEmail[account.email] = authId;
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

  // ── Step 4b: Bulk mock listings owned by the Direct Owner ────────────────
  await seedMockListings(idByEmail['owner@Gezalink.test'], allSubCities);

  // ── Step 5: Print credentials table ──────────────────────────────────────
  console.log('\n\n═══════════════════════════════════════════════════════════════════════');
  console.log('   ✅  Gezalink TEST ACCOUNTS (ALL ROLES)');
  console.log('═══════════════════════════════════════════════════════════════════════');
  console.log(`${'ROLE'.padEnd(20)} ${'EMAIL'.padEnd(35)} ${'PASSWORD'}`);
  console.log('─'.repeat(75));
  for (const acct of created) {
    const label = acct.isOwner ? `${acct.role} (owner)` : acct.role;
    console.log(`${label.padEnd(20)} ${acct.email.padEnd(35)} ${TEST_PASSWORD}`);
  }
  console.log('═══════════════════════════════════════════════════════════════════════\n');
}

main()
  .catch((e) => {
    console.error('\n❌  Seed failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
