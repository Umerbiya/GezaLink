import { PrismaClient } from './packages/database/node_modules/@prisma/client/index.js';
const prisma = new PrismaClient();
async function main() {
  try {
    const res = await prisma.listing.findMany({
      take: 1,
      select: {
          id: true,
          title: true,
          price: true,
          status: true,
          listing_tier: true,
          listing_source: true,
          property_type: true,
          purpose: true,
          created_at: true,
          is_boosted: true,
          is_demoted: true,
          ownership_verification_status: true,
          show_map: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          sourcing_admin: { select: { profile: { select: { full_name: true } } } },
          local_broker: { select: { profile: { select: { full_name: true } }, tier: true } },
      }
    });
    console.log(res);
  } catch(e) {
    console.error("PRISMA ERROR:", e);
  } finally {
    await prisma.$disconnect();
  }
}
main();
