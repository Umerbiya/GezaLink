import { prisma } from './src/index.ts';

async function main() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS public.push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      profile_id UUID NOT NULL,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
    );
  `);
  
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS push_subscriptions_profile_id_idx ON public.push_subscriptions(profile_id);
  `);

  console.log("Table push_subscriptions created successfully.");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
