import { prisma } from '@kiraylink/database';
async function main() {
  console.log('--- Task 1: Inserting missing row ---');
  await prisma.$executeRawUnsafe(`
    INSERT INTO commission_settings (
      id, listing_source, broker_share_percentage, subcity_admin_share_percentage,
      city_admin_share_percentage, company_share_percentage, updated_at, updated_by_id
    )
    VALUES (
      gen_random_uuid(),
      'premium_broker_sourced',
      50, 20, 0, 30,
      NOW(),
      (SELECT id FROM profiles WHERE role = 'super_admin' LIMIT 1)
    );
  `);
  
  const res = await prisma.$queryRawUnsafe(`
    SELECT listing_source, broker_share_percentage, subcity_admin_share_percentage, city_admin_share_percentage, company_share_percentage,
    (broker_share_percentage + subcity_admin_share_percentage + city_admin_share_percentage + company_share_percentage) AS total
    FROM commission_settings;
  `);
  console.log(res);

  console.log('--- Task 2: Adding CHECK constraint ---');
  await prisma.$executeRawUnsafe(`
    ALTER TABLE commission_settings
    ADD CONSTRAINT chk_commission_sum_100
    CHECK (
      broker_share_percentage +
      subcity_admin_share_percentage +
      city_admin_share_percentage +
      company_share_percentage = 100
    );
  `);
  console.log('Constraint added successfully.');

  console.log('--- Task 2: Testing constraint ---');
  try {
    await prisma.$executeRawUnsafe(`
      INSERT INTO commission_settings (id, listing_source, broker_share_percentage, subcity_admin_share_percentage, city_admin_share_percentage, company_share_percentage, updated_at, updated_by_id)
      VALUES (gen_random_uuid(), 'owner_self_listed', 50, 50, 50, 50, NOW(), (SELECT id FROM profiles WHERE role = 'super_admin' LIMIT 1));
    `);
    console.log('Error: Insert succeeded when it should have failed!');
  } catch (err: any) {
    console.log('Insert failed as expected:', err.message);
  }
}
main();
