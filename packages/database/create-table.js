import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS public.saved_searches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      profile_id UUID NOT NULL,
      name TEXT NOT NULL,
      filters JSONB NOT NULL,
      last_notified_at TIMESTAMPTZ(6),
      created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
    );
  `);
  
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS saved_searches_profile_id_idx ON public.saved_searches(profile_id);
  `);

  console.log("Table saved_searches created successfully.");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
