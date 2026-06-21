import { randomUUID } from 'crypto';
import prisma from '../src/client';

export async function main() {
  console.log('🌱 Starting Marketplace Seed...');

  // 1. CLEAR EXISTING DATA (Respecting FK Constraints)
  console.log('🧹 Purging existing data...');
  const tables = [
    'transaction_ledger_entries',
    'payment_intents',
    'listing_transactions',
    'showing_requests',
    'leads',
    'listing_media',
    'ownership_verifications',
    'property_metadata',
    'vehicle_metadata',
    'listings',
    'salesperson_profiles',
    'profiles',
  ];

  for (const table of tables) {
    // We use raw query here to truncate and cascade, ensuring local environment is perfectly wiped.
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "public"."${table}" CASCADE;`);
  }

  // 2. CREATE PROFILES
  console.log('👤 Creating Profiles...');
  const adminId = randomUUID();
  await prisma.profile.create({
    data: {
      id: adminId,
      full_name: 'System Admin',
      phone_number: '+251911000000',
      role: 'admin',
    },
  });

  const salesIds: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const id = randomUUID();
    salesIds.push(id);
    await prisma.profile.create({
      data: {
        id,
        full_name: `Sales Agent ${i}`,
        phone_number: `+25191100001${i}`,
        role: 'salesperson',
      },
    });
    await prisma.salespersonProfile.create({
      data: {
        id,
        assigned_sub_city: 'bole',
        guarantor_name: `Guarantor for Sales ${i}`,
        guarantor_id_url: `https://mock-s3-bucket.kiraylink.com/guarantors/${i}.jpg`,
      },
    });
  }

  const brokerIds: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const id = randomUUID();
    brokerIds.push(id);
    await prisma.profile.create({
      data: {
        id,
        full_name: `Local Broker ${i}`,
        phone_number: `+25191100002${i}`,
        role: 'local_broker',
      },
    });
    await prisma.localBrokerProfile.create({
      data: {
        id,
        full_name: `Local Broker ${i}`,
        phone_number: `+25191100002${i}`,
        primary_sub_city: 'bole',
        managed_by_salesperson_id: salesIds[0], // Assigning to first salesperson
      },
    });
  }

  const clientIds: string[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = randomUUID();
    clientIds.push(id);
    await prisma.profile.create({
      data: {
        id,
        full_name: `Client User ${i}`,
        phone_number: `+25191100003${i}`,
        role: 'client',
      },
    });
  }

  // 3. CREATE REAL ESTATE (Tier 1 & Tier 2)
  console.log('🏢 Creating Real Estate Listings...');
  const realEstateIds: string[] = [];
  const subCities = ['bole', 'yeka', 'kirkos', 'lideta', 'lemi_kura'] as const;

  for (let i = 1; i <= 10; i++) {
    const isPremium = i <= 5;
    const tier = isPremium ? 'tier_2_premium' : 'tier_1_free';
    const subCity = subCities[i % subCities.length];
    
    const listing = await prisma.listing.create({
      data: {
        title: `${isPremium ? 'Luxury' : 'Standard'} Apartment in ${subCity.toUpperCase()}`,
        description: `A beautifully situated apartment offering incredible value in ${subCity}. Features great amenities and nearby access to transport.`,
        price: isPremium ? 120000 + (i * 5000) : 45000 + (i * 2000),
        category: 'real_estate',
        sub_city: subCity,
        owner_id: clientIds[i - 1], // The clients own these
        status: 'active',
        listing_tier: tier,
        listing_source: 'owner_self_listed',
        ownership_verification_status: 'verified',
        is_public: true,
        activated_at: new Date(),
        // Mock media
        media: {
          create: [
            {
              storage_url: `https://mock-s3-bucket.kiraylink.com/properties/${i}.jpg`,
              is_primary: true,
              upload_source: 'owner_upload',
              uploaded_by_id: clientIds[i - 1],
            }
          ]
        },
        property_metadata: {
          create: {
            karta_id: `KARTA-${1000 + i}`,
            floor_count: (i % 5) + 1,
            is_furnished: isPremium,
            woreda: `Woreda ${i % 10}`,
            utilities_status: { water: true, electricity: true, internet: isPremium },
          }
        }
      }
    });
    realEstateIds.push(listing.id);
  }

  // 4. CREATE ENGAGEMENTS
  console.log('📅 Creating Showing Requests and Leads...');
  const allListings = [...realEstateIds];
  const statuses: any[] = ['requested', 'dispatched', 'confirmed', 'completed'];

  for (let i = 0; i < 15; i++) {
    await prisma.showingRequest.create({
      data: {
        listing_id: allListings[i],
        client_id: clientIds[i % clientIds.length],
        assigned_salesperson_id: i % 2 === 0 ? salesIds[0] : null,
        status: statuses[i % statuses.length],
        meeting_point: 'Bole Medhanealem Mall',
      }
    });
  }

  for (let i = 0; i < 10; i++) {
    await prisma.lead.create({
      data: {
        listing_id: allListings[19 - i],
        prospect_name: `Interested Buyer ${i}`,
        prospect_contact: `+25192200001${i}`,
        message: 'Is this still available? I would like to visit.',
        recipient_id: adminId, // Routing to admin for unassigned leads
        status: 'new',
      }
    });
  }

  // 6. CREATE LEDGER ENTRIES
  console.log('💰 Creating Financial Ledger Entries...');
  for (let i = 0; i < 20; i++) {
    // Mix of entry types: commission_credit, platform_share, payout_debit, adjustment
    let entryType: any = 'commission_credit';
    let recipient = salesIds[0];
    
    if (i % 4 === 0) {
      entryType = 'payout_debit';
      recipient = salesIds[1];
    } else if (i % 4 === 1) {
      entryType = 'commission_credit';
      recipient = adminId;
    } else if (i % 4 === 2) {
      entryType = 'adjustment';
      recipient = brokerIds[0];
    }

    await prisma.transactionLedgerEntry.create({
      data: {
        recipient_id: recipient,
        amount: 500 + (i * 150),
        entry_type: entryType,
        created_at: new Date(Date.now() - (i * 1000 * 60 * 60 * 24)), // Spread over last 20 days
      }
    });
  }

  // Optional: Create a few payment intents to represent premium upgrades
  for (let i = 0; i < 5; i++) {
    await prisma.paymentIntent.create({
      data: {
        tx_ref: `KLYNK-SEED-${crypto.randomUUID().slice(0, 8)}`,
        listing_id: realEstateIds[i],
        provider: i % 2 === 0 ? 'chapa' : 'telebirr',
        status: 'confirmed',
        amount: 500.00,
      }
    });
  }

  console.log('✅ Seed completed successfully!');
}


