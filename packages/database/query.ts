import { prisma } from '@kiraylink/database';
async function main() {
  const res = await prisma.$queryRawUnsafe(`
    SELECT listing_source, broker_share_percentage, subcity_admin_share_percentage, city_admin_share_percentage, company_share_percentage,
    (broker_share_percentage + subcity_admin_share_percentage + city_admin_share_percentage + company_share_percentage) AS total
    FROM commission_settings;
  `);
  console.log('--- Commission Settings ---');
  console.log(res);

  const res2 = await prisma.$queryRawUnsafe(`
    SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'commission_settings'::regclass;
  `);
  console.log('--- Check Constraints ---');
  console.log(res2);
}
main();
