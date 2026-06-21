import 'dotenv/config';
import prisma from '@kiraylink/database/client';

async function main() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "public"."city_admin_profiles" (
        "id" UUID NOT NULL,
        "assigned_city_id" UUID NOT NULL,
        "bank_account_number" TEXT,
        "bank_name" TEXT,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "city_admin_profiles_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "city_admin_profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "city_admin_profiles_assigned_city_id_fkey" FOREIGN KEY ("assigned_city_id") REFERENCES "public"."cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    );
  `);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "bedrooms" INT NOT NULL DEFAULT 0;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "bathrooms" INT NOT NULL DEFAULT 0;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "area_sqm" DECIMAL(10,2);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_parking" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_generator" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_water_tank" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_elevator" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_security_guard" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "has_balcony_terrace" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."property_metadata" ADD COLUMN IF NOT EXISTS "utilities_status" JSONB NOT NULL DEFAULT '{}'::jsonb;`);

  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "is_public" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "activated_at" TIMESTAMPTZ(6);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "is_boosted" BOOLEAN NOT NULL DEFAULT false;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "boosted_at" TIMESTAMPTZ(6);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "lat" DECIMAL(10,7);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "lng" DECIMAL(10,7);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "ownership_verified_at" TIMESTAMPTZ(6);`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."listings" ADD COLUMN IF NOT EXISTS "local_broker_id" UUID;`);

  console.log("Updated tables with missing columns.");
}

main().catch(console.error);
