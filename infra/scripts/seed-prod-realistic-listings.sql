-- Realistic marketplace listings for the production demo data (2026-12-19).
--
-- WHAT IT DOES
--   Inserts 9 seed listers (6 individuals, 3 agencies with an agency page) and 36
--   ACTIVE listings across Addis Ababa and Sheger City, each with its metadata and
--   2-3 photos. Prices are ETB: rent is per month, sale is the full price.
--   Insert only. It never updates or deletes an existing row.
--
-- WHAT IT DOES NOT DO
--   * No verification rows, so no trust badge ("Verified ...") is ever shown for a
--     seed lister. No boosts, orders, subscriptions or analytics are faked.
--   * No new photo files: the media rows point at the 15 stock photos that
--     already sit in the public bucket under seed/ (same keys the earlier seed used),
--     so a photo repeats across listings of the same type.
--   * The seed listers have no Better Auth user: nobody can sign in as them.
--     Their phone numbers are in the unassigned +251900000xxx range.
--
-- IDEMPOTENT: every id is derived from md5('gezalink-seed-2026-12:<key>'), and every
-- insert is ON CONFLICT DO NOTHING, so a second run changes nothing.
--
-- REMOVE (restores the database to what it was):
--   infra/scripts/seed-prod-realistic-listings.down.sql
--
-- RUN (production, on the VPS; the root .env is production, so this goes over ssh):
--   ssh 161.97.86.152 'docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1' \
--     < infra/scripts/seed-prod-realistic-listings.sql

BEGIN;

-- The photo-analysis trigger would queue one job per photo, and production's R2 token is
-- wrong (release_runbook F.11), so those jobs would only park. The earlier seed photos
-- have no analysis either. Re-enabled before COMMIT.
ALTER TABLE listing_media DISABLE TRIGGER trg_listing_media_analyze;

-- ---------------------------------------------------------------------------------
-- 1. Listers
-- ---------------------------------------------------------------------------------
CREATE TEMP TABLE _listers (k text PRIMARY KEY, full_name text, phone text, kind text,
                            business text, slug text, about text, office text, sub text) ON COMMIT DROP;
INSERT INTO _listers VALUES
 ('hana',    'Hana Tesfaye',      '+251900000101', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('dawit',   'Dawit Mekonnen',    '+251900000102', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('selam',   'Selam Bekele',      '+251900000103', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('yonas',   'Yonas Girma',       '+251900000104', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('meron',   'Meron Alemu',       '+251900000105', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('kebede',  'Kebede Tadesse',    '+251900000106', 'individual', NULL, NULL, NULL, NULL, NULL),
 ('sheger',  'Mulugeta Assefa',   '+251900000107', 'agency', 'Sheger Homes', 'sheger-homes',
    'Residential sales and lettings across Bole, Kirkos and the Sheger City condominium sites. We show every home ourselves and answer in Amharic or English.',
    'Bole Medhanialem, Addis Ababa', 'Bole'),
 ('habesha', 'Rahel Desta',       '+251900000108', 'agency', 'Habesha Realty', 'habesha-realty',
    'Family homes and villas in Yeka, Gulele and Kirkos. Most of our listings are handled directly by the owners we represent.',
    'Megenagna, Addis Ababa', 'Yeka'),
 ('prime',   'Biniam Worku',      '+251900000109', 'agency', 'Addis Prime Properties', 'addis-prime-properties',
    'Offices, shops and plots for businesses, plus land in Burayu, Gelan and Furi.',
    'Lideta, Addis Ababa', 'Lideta');

INSERT INTO profiles (id, full_name, phone_number, role, account_type, status, contact_channels, notification_prefs)
SELECT md5('gezalink-seed-2026-12:profile:' || k)::uuid, full_name, phone, 'user',
       kind::"AccountType", 'active', ARRAY['phone','whatsapp'], '{"locale":"en"}'::jsonb
  FROM _listers
ON CONFLICT DO NOTHING;

INSERT INTO agency_profiles (profile_id, business_name, slug, about_en, office_address, sub_city_id, languages)
SELECT md5('gezalink-seed-2026-12:profile:' || l.k)::uuid, l.business, l.slug, l.about, l.office,
       (SELECT id FROM sub_cities WHERE name = l.sub), ARRAY['en','am']
  FROM _listers l WHERE l.kind = 'agency'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------
-- 2. Listings
--    flags: P parking, G generator, W water tank, E elevator, S security guard,
--           B balcony or terrace, F furnished
-- ---------------------------------------------------------------------------------
CREATE TEMP TABLE _l (n int PRIMARY KEY, lister text, ptype text, purpose text, sub text, hood text,
                      woreda text, title text, descr text, beds int, baths int, kitchens int,
                      area numeric, floors int, price numeric, nego boolean, lat numeric, lng numeric,
                      constr text, days_ago int, flags text) ON COMMIT DROP;

INSERT INTO _l VALUES
-- ------- rent: apartments, condominiums, houses --------------------------------------
( 1,'hana',   'apartment','rent','Bole','Bole Atlas','03',
  '1-Bedroom Apartment for Rent near Atlas, Bole',
  'Bright one-bedroom on the third floor of a quiet block, ten minutes on foot from Atlas. Tiled floors, fitted kitchen, a balcony facing east and a covered parking space. Rent is paid quarterly in advance.',
  1,1,1, 68, 6, 55000, true,  9.0004, 38.7889, 'ready_to_move', 3,  'PWSB'),
( 2,'sheger', 'apartment','rent','Bole','Bole Medhanialem','03',
  'Furnished 2-Bedroom Apartment in Bole Medhanialem',
  'Fully furnished two-bedroom with air conditioning in the living room, a washing machine and a dedicated generator for the building. Lift, 24-hour guard and basement parking. Suited to expatriates and embassy staff; lease of 12 months or more.',
  2,2,1, 112, 9, 95000, true, 8.9946, 38.7893, 'ready_to_move', 5, 'PGWESBF'),
( 3,'selam',  'apartment','rent','Kirkos','Kazanchis','09',
  'Studio Apartment for Rent in Kazanchis',
  'Compact furnished studio close to the UN offices and the Kazanchis restaurants. Own bathroom and kitchenette, water tank on the roof and a guard at the gate. Good for one person or a couple.',
  1,1,1, 38, 7, 32000, false, 9.0187, 38.7660, 'ready_to_move', 8, 'WESF'),
( 4,'sheger', 'apartment','rent','Kirkos','Meskel Flower','07',
  '3-Bedroom Apartment for Rent in Meskel Flower',
  'Spacious three-bedroom on the sixth floor with a view over the Meskel Flower road. Master bedroom with its own bathroom, a separate maid room, two parking spaces and a lift that is serviced monthly.',
  3,3,1, 165, 12, 120000, true, 9.0130, 38.7700, 'ready_to_move', 11, 'PGWESB'),
( 5,'dawit',  'condo','rent','Yeka','Megenagna','06',
  '2-Bedroom Condominium for Rent near Megenagna',
  'Clean government-built condominium on the second floor, two bedrooms, kitchen and a shared compound. Water runs every day from the building tank. Five minutes from the Megenagna taxi stand and the ring road.',
  2,1,1, 62, 4, 28000, true, 9.0201, 38.7983, 'ready_to_move', 14, 'W'),
( 6,'yonas',  'condo','rent','Nifas Silk-Lafto','Lafto','04',
  '3-Bedroom Condominium for Rent in Lafto',
  'Corner unit in a 20/80 condominium block with plenty of light. Three bedrooms, a large living room and a separate kitchen. Close to the Lafto market, schools and the main road to Jemo.',
  3,2,1, 98, 5, 32000, true, 8.9737, 38.7420, 'ready_to_move', 17, 'W'),
( 7,'meron',  'condo','rent','Gelan','Gelan Condominium Site','02',
  '2-Bedroom Condominium for Rent in Gelan',
  'Two-bedroom unit in the Gelan condominium site, ground floor with a small garden strip. Water and electricity are on every day. Staff shuttle buses to Bole pass the gate in the morning.',
  2,1,1, 58, 4, 14000, true, 8.8800, 38.9100, 'ready_to_move', 21, 'W'),
( 8,'kebede', 'house','rent','Nifas Silk-Lafto','Lafto','04',
  '3-Bedroom House for Rent in Lafto',
  'Detached single-storey house in a walled compound with a garden, three bedrooms, a large sitting room and a covered veranda. Borehole water, a guard room at the gate and space for two cars.',
  3,2,1, 220, 1, 48000, true, 8.9690, 38.7460, 'ready_to_move', 25, 'PWS'),
( 9,'habesha','house','rent','Gulele','Shiro Meda','05',
  '2-Bedroom House for Rent in Shiro Meda',
  'Two-bedroom house in a family compound near the Shiro Meda market. Own gate and meter, tiled floors and a small yard. Quiet neighbours; no short-term lets.',
  2,1,1, 90, 1, 24000, true, 9.0600, 38.7550, 'ready_to_move', 29, 'W'),
(10,'sheger', 'house','rent','Bole','Bole Bulbula','12',
  '4-Bedroom Villa for Rent in Bole Bulbula',
  'Modern four-bedroom villa in a gated street, with a landscaped garden, a staff quarter and a generator. Ensuite bedrooms, a fitted kitchen with a pantry and parking for three cars. Offered unfurnished.',
  4,4,2, 380, 2, 260000, true, 8.9657, 38.7894, 'ready_to_move', 9, 'PGWSB'),
(11,'habesha','house','rent','Yeka','Kotebe','08',
  '3-Bedroom House for Rent in Kotebe',
  'Family house on a 400 m2 plot close to the Kotebe campus road, with fruit trees and a large garden. Three bedrooms, a study, a borehole and a guard house. Lease of 12 months or more.',
  3,2,1, 240, 2, 65000, true, 9.0400, 38.8000, 'ready_to_move', 33, 'PWSB'),
(12,'hana',   'apartment','rent','Bole','Gerji','05',
  '3-Bedroom Apartment for Rent in Gerji',
  'Third-floor three-bedroom in a newer block near Gerji, with a lift, a back-up generator and covered parking. Wide balcony, fitted wardrobes and fibre internet in the building.',
  3,2,1, 135, 8, 78000, true, 9.0013, 38.8150, 'ready_to_move', 2, 'PGWEB'),
-- ------- rent: commercial -----------------------------------------------------------
(13,'prime',  'commercial','rent','Lideta','Lideta Mazoria','06',
  'Shop for Rent on the Lideta Main Road',
  'Ground-floor shop of 48 m2 with a glass front on a busy road, a storeroom at the back and its own toilet. Three-phase power is available. Good for pharmacy, phones or a boutique.',
  0,1,0, 48, 1, 70000, true, 9.0190, 38.7320, 'ready_to_move', 4, 'S'),
(14,'sheger', 'commercial','rent','Kirkos','Kazanchis','09',
  'Open-Plan Office Floor for Rent in Kazanchis',
  'One full floor of 180 m2 in a modern office building: open plan, two meeting rooms, a kitchenette and a server room. Lift, a generator and parking in the basement. Fibre is already installed.',
  0,2,1, 180, 8, 220000, true, 9.0187, 38.7690, 'ready_to_move', 7, 'PGWES'),
(15,'prime',  'commercial','rent','Burayu','Burayu Industrial Road','03',
  'Warehouse for Rent in Burayu',
  'Warehouse of 600 m2 with a high roof, a loading ramp for trucks and a fenced yard. Three-phase power, a small office and a guard room. Ten minutes from the Addis-Burayu ring junction.',
  0,2,0, 600, 1, 120000, true, 9.0640, 38.6580, 'ready_to_move', 19, 'PWS'),
(16,'yonas',  'commercial','rent','Gelan','Gelan Town','01',
  'Small Shop for Rent in Gelan Town',
  'Street-facing shop of 24 m2 in the centre of Gelan with a roll-up shutter and an electricity meter of its own. Water is shared with the compound.',
  0,1,0, 24, 1, 18000, true, 8.8750, 38.9150, 'ready_to_move', 36, ''),
-- ------- sale: condominiums and apartments --------------------------------------------
(17,'dawit',  'condo','sale','Yeka','Megenagna','06',
  '1-Bedroom Condominium for Sale in Megenagna',
  'One-bedroom condominium on the third floor with a title deed in the seller''s name. Newly painted, new kitchen cabinets and a water tank. A short walk to the Megenagna shops and the light rail.',
  1,1,1, 42, 4, 4800000, true, 9.0200, 38.7990, 'ready_to_move', 6, 'W'),
(18,'meron',  'condo','sale','Lideta','Lideta','06',
  '2-Bedroom Condominium for Sale in Lideta',
  'Two-bedroom condominium near the Lideta court, second floor, with a new tiled bathroom and metal doors. Ready for a mortgage buyer; the seller can show the title and utility bills.',
  2,1,1, 64, 4, 6200000, true, 9.0140, 38.7340, 'ready_to_move', 12, 'W'),
(19,'sheger', 'condo','sale','Bole','Bole Bulbula','12',
  '3-Bedroom Condominium for Sale in Bole Bulbula',
  'Large three-bedroom condominium at Bole Bulbula, fifth floor with a lift. Main bedroom with a bathroom, built-in wardrobes, a balcony and covered parking. Residents pay a monthly service charge.',
  3,2,1, 128, 10, 8900000, true, 8.9680, 38.7920, 'ready_to_move', 15, 'PWEB'),
(20,'sheger', 'condo','sale','Gelan','Gelan Condominium Site','02',
  'Condominium for Sale at the Gelan Site (2 Bedrooms)',
  'Two-bedroom unit, ground floor, in a settled block with shops and a clinic on site. A good first home or rental investment; a tenant is willing to stay on if the buyer wants.',
  2,1,1, 60, 4, 2900000, true, 8.8850, 38.9120, 'ready_to_move', 22, 'W'),
(21,'sheger', 'apartment','sale','Bole','Bole Atlas','03',
  '2-Bedroom Apartment for Sale near Atlas, Bole',
  'Second-floor two-bedroom in a well-kept block between Atlas and Edna Mall. Marble floors, a modern kitchen, a lift and basement parking. Title deed and building permit available.',
  2,2,1, 105, 9, 14500000, true, 9.0004, 38.7860, 'ready_to_move', 10, 'PGWESB'),
(22,'prime',  'apartment','sale','Kirkos','Kazanchis','09',
  '3-Bedroom Apartment for Sale in Kazanchis',
  'Three-bedroom apartment on the eighth floor, with a view to the north over Entoto. Two bathrooms, a maid room, parking for two cars and a backup generator for the lift.',
  3,3,1, 170, 14, 19800000, true, 9.0185, 38.7655, 'ready_to_move', 20, 'PGWESB'),
(23,'sheger', 'apartment','sale','Bole','Bole Medhanialem','03',
  'Penthouse for Sale in Bole Medhanialem',
  'Top-floor four-bedroom penthouse with a private terrace of about 60 m2. Double-height living room, ensuite bedrooms, a fitted kitchen and three parking spaces. Building has a lift, a generator and a guard.',
  4,4,1, 260, 12, 38000000, true, 8.9950, 38.7890, 'ready_to_move', 28, 'PGWESBF'),
(24,'selam',  'apartment','sale','Bole','CMC','10',
  '2-Bedroom Apartment for Sale near CMC (Under Construction)',
  'Off-plan two-bedroom apartment in a new block near CMC, handover planned in 14 months. Payment plan: 30% down, the rest in instalments during construction. Plans and permit shown on request.',
  2,2,1, 98, 8, 9600000, false, 9.0187, 38.8050, 'under_construction', 13, 'PGEB'),
-- ------- sale: houses and villas ------------------------------------------------------
(25,'kebede', 'house','sale','Nifas Silk-Lafto','Lafto','04',
  'G+1 House for Sale in Lafto',
  'Two-storey house built in 2018 on a 250 m2 plot, four bedrooms and three bathrooms, with a rental room at the gate. Tiled, plastered and painted, with a water tank and a guard room. Title deed in hand.',
  4,3,1, 250, 2, 14500000, true, 8.9737, 38.7440, 'ready_to_move', 16, 'PWS'),
(26,'sheger', 'house','sale','Bole','Bole Bulbula','12',
  '5-Bedroom Villa for Sale in Bole Bulbula',
  'Newly finished villa on 500 m2 in a gated compound. Five ensuite bedrooms, a family room, a home office, a staff quarter and a garden with space for a pool. Generator, borehole and parking for four cars.',
  5,6,2, 450, 2, 55000000, true, 8.9640, 38.7870, 'ready_to_move', 4, 'PGWSB'),
(27,'habesha','house','sale','Yeka','Ayat','11',
  '4-Bedroom Villa for Sale in Yeka',
  'Corner villa on a 400 m2 plot with a generous garden. Four bedrooms, a large lounge with a fireplace, a fitted kitchen and a double garage. Quiet street with its own guard post.',
  4,3,1, 320, 2, 32000000, true, 9.0345, 38.8630, 'ready_to_move', 18, 'PGWSB'),
(28,'habesha','house','sale','Gulele','Entoto Road','04',
  '3-Bedroom House for Sale in Gulele',
  'Single-storey house on 300 m2 off the Entoto road, with a mature garden, three bedrooms and a separate guest room. Cool climate, own water connection and room to extend upward.',
  3,2,1, 180, 1, 11000000, true, 9.0770, 38.7500, 'ready_to_move', 27, 'PWS'),
(29,'dawit',  'house','sale','Kirkos','Gotera','02',
  '3-Bedroom House for Sale in Kirkos',
  'Renovated house near Gotera, three bedrooms, two bathrooms and a new kitchen. Compound with parking for two cars. Close to the main road, schools and the Mexico area shops.',
  3,2,1, 210, 2, 16500000, true, 8.9930, 38.7640, 'ready_to_move', 31, 'PWS'),
(30,'meron',  'house','sale','Burayu','Burayu','01',
  '4-Bedroom House for Sale in Burayu',
  'New four-bedroom house on a 300 m2 plot in a developing Burayu neighbourhood. Plastered and tiled, with a water tank and a gated compound. Good value for a growing family.',
  4,3,1, 230, 2, 8800000, true, 9.0680, 38.6620, 'ready_to_move', 24, 'PWS'),
-- ------- sale: land -----------------------------------------------------------------
(31,'prime',  'land','sale','Burayu','Burayu','01',
  '250 m2 Residential Plot for Sale in Burayu',
  'Flat residential plot of 250 m2 with a title deed, 40 metres from a gravel road. Electricity and water lines are at the corner. Fully fenced by the neighbours on two sides.',
  0,0,0, 250, 0, 6500000, true, 9.0650, 38.6600, 'ready_to_move', 5, ''),
(32,'prime',  'land','sale','Gelan','Gelan','02',
  '500 m2 Plot for Sale in Gelan',
  'Level 500 m2 plot near the Gelan condominium site, with a lease paper and a clear boundary. Suitable for a small apartment block or a compound. Asphalt road 300 metres away.',
  0,0,0, 500, 0, 9000000, true, 8.8820, 38.9060, 'ready_to_move', 14, ''),
(33,'prime',  'land','sale','Furi','Furi','01',
  '1,000 m2 Plot for Sale in Furi',
  'Large 1,000 m2 plot on the Furi side road, flat and ready to build. Good for a factory shed, school or warehouse. Utility lines are close; the seller holds the title.',
  0,0,0, 1000, 0, 14000000, true, 8.9400, 38.6300, 'ready_to_move', 30, ''),
(34,'kebede', 'land','sale','Eka Tafo','Eka Tafo','01',
  '300 m2 Plot for Sale in Eka Tafo',
  'Residential plot of 300 m2 with a lease paper, gently sloping and well drained. Neighbours have already built; electricity is available on the road.',
  0,0,0, 300, 0, 5200000, true, 9.0420, 38.6700, 'ready_to_move', 37, ''),
-- ------- sale: commercial -----------------------------------------------------------
(35,'prime',  'commercial','sale','Lideta','Lideta Mazoria','06',
  'Shop for Sale in Lideta (Tenant in Place)',
  'Ground-floor shop of 52 m2 on the Lideta main road, rented at 65,000 birr a month to a pharmacy on a contract that runs to next year. Title deed available; buyers can view the contract.',
  0,1,0, 52, 1, 12000000, false, 9.0185, 38.7330, 'ready_to_move', 23, 'S'),
(36,'sheger', 'commercial','sale','Kirkos','Kazanchis','09',
  'Commercial Building for Sale in Kazanchis (G+5)',
  'Six-storey commercial building on a corner plot, 1,400 m2 of lettable space with two lifts, a generator and basement parking. Half of the offices are let. Seller will share the rent roll with serious buyers.',
  0,10,2, 1400, 6, 85000000, true, 9.0195, 38.7675, 'ready_to_move', 26, 'PGWES');

-- Three listings that "were reduced" so the home page shelf of reductions is not empty.
-- The row is inserted at the old price and moved to the new one below (the price-history
-- trigger records the change).
CREATE TEMP TABLE _cut (n int PRIMARY KEY, new_price numeric) ON COMMIT DROP;
INSERT INTO _cut VALUES (25, 13800000), (29, 15900000), (19, 8500000);

INSERT INTO listings (id, title, description, price, property_type, purpose, sub_city_id,
                      activated_at, published_at, ranked_at, expires_at, lat, lng, owner_id,
                      created_at, updated_at, is_negotiable, show_map, construction_status,
                      status, neighborhood, agent_display_name, available_from)
SELECT md5('gezalink-seed-2026-12:listing:' || x.n)::uuid, x.title, x.descr, x.price,
       x.ptype::"PropertyType", x.purpose::"ListingPurpose", sc.id,
       now() - make_interval(days => x.days_ago, hours => (x.n * 7) % 11),
       now() - make_interval(days => x.days_ago, hours => (x.n * 7) % 11),
       now() - make_interval(days => x.days_ago, hours => (x.n * 7) % 11),
       now() - make_interval(days => x.days_ago, hours => (x.n * 7) % 11) + interval '90 days',
       x.lat, x.lng, md5('gezalink-seed-2026-12:profile:' || x.lister)::uuid,
       now() - make_interval(days => x.days_ago + 1), now() - make_interval(days => x.days_ago),
       x.nego, (x.n % 3 <> 0), x.constr::"ConstructionStatus",
       'active', x.hood,
       CASE WHEN l.kind = 'agency' THEN l.full_name END,
       CASE WHEN x.purpose = 'rent' AND x.days_ago > 20 THEN current_date + 7 END
  FROM _l x
  JOIN _listers l ON l.k = x.lister
  JOIN sub_cities sc ON sc.name = x.sub
ON CONFLICT (id) DO NOTHING;

INSERT INTO property_metadata (id, woreda, bedrooms, bathrooms, area_sqm, floor_count, is_furnished,
                               has_parking, has_generator, has_water_tank, has_elevator,
                               has_security_guard, has_balcony_terrace, utilities_status, kitchens,
                               nearby_schools, nearby_hospitals, nearby_markets)
SELECT md5('gezalink-seed-2026-12:listing:' || x.n)::uuid, x.woreda, x.beds, x.baths, x.area, x.floors,
       position('F' in x.flags) > 0, position('P' in x.flags) > 0, position('G' in x.flags) > 0,
       position('W' in x.flags) > 0, position('E' in x.flags) > 0, position('S' in x.flags) > 0,
       position('B' in x.flags) > 0,
       jsonb_build_object('water', true, 'electricity', true,
                          'internet', x.ptype IN ('apartment', 'commercial') AND x.sub IN ('Bole', 'Kirkos')),
       x.kitchens, '{}', '{}', '{}'
  FROM _l x
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------------
-- 3. Photos: stock photos already in the public bucket, 3 per type, rotated so the
--    cover photo differs from one listing to the next.
-- ---------------------------------------------------------------------------------
CREATE TEMP TABLE _photos (ptype text, pos int, key text) ON COMMIT DROP;
INSERT INTO _photos VALUES
 ('house',     0, 'seed/photo-1568605114967-8130f3a36994.webp'),
 ('house',     1, 'seed/photo-1570129477492-45c003edd2be.webp'),
 ('house',     2, 'seed/photo-1583608205776-bfd35f0d9f83.webp'),
 ('apartment', 0, 'seed/photo-1522708323590-d24dbb6b0267.webp'),
 ('apartment', 1, 'seed/photo-1493809842364-78817add7ffb.webp'),
 ('apartment', 2, 'seed/photo-1502672260266-1c1ef2d93688.webp'),
 ('condo',     0, 'seed/photo-1512917774080-9991f1c4c750.webp'),
 ('condo',     1, 'seed/photo-1545324418-cc1a3fa10c00.webp'),
 ('condo',     2, 'seed/photo-1560448204-e02f11c3d0e2.webp'),
 ('commercial',0, 'seed/photo-1497366216548-37526070297c.webp'),
 ('commercial',1, 'seed/photo-1497366811353-6870744d04b2.webp'),
 ('commercial',2, 'seed/photo-1524758631624-e2822e304c36.webp'),
 ('land',      0, 'seed/photo-1500382017468-9049fed747ef.webp'),
 ('land',      1, 'seed/photo-1416879595882-3373a0480b5b.webp'),
 ('land',      2, 'seed/photo-1470071459604-3b5ec3a7fe05.webp');

-- Every listing gets 3 photos (land and shops 2), the ring starting at a different photo.
INSERT INTO listing_media (id, listing_id, storage_url, watermark_status, watermarked_url, upload_source,
                           is_primary, sort_order, uploaded_by_id, created_at, media_type, provider, status)
SELECT md5('gezalink-seed-2026-12:media:' || x.n || ':' || s.i)::uuid,
       md5('gezalink-seed-2026-12:listing:' || x.n)::uuid,
       p.key, 'applied', p.key, 'company_photographer', s.i = 0, s.i,
       md5('gezalink-seed-2026-12:profile:' || x.lister)::uuid,
       now() - make_interval(days => x.days_ago + 1), 'image', 'supabase', 'ready'
  FROM _l x
  CROSS JOIN LATERAL generate_series(0, CASE WHEN x.ptype IN ('land') OR x.area < 30 THEN 1 ELSE 2 END) AS s(i)
  JOIN _photos p ON p.ptype = x.ptype AND p.pos = (x.n + s.i) % 3
ON CONFLICT (id) DO NOTHING;

ALTER TABLE listing_media ENABLE TRIGGER trg_listing_media_analyze;

-- ---------------------------------------------------------------------------------
-- 4. What an approval would have stamped, and the reductions
-- ---------------------------------------------------------------------------------
UPDATE listings l
   SET approved_media_ids = coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                        FROM listing_media m
                                       WHERE m.listing_id = l.id AND m.media_type = 'image'
                                         AND m.pending_revision_id IS NULL), '{}'),
       reviewed_hash = _listing_content_hash(l)
 WHERE l.id IN (SELECT md5('gezalink-seed-2026-12:listing:' || n)::uuid FROM _l)
   AND l.reviewed_hash IS NULL;

-- The old (higher) price was inserted above for these three: set the current one.
-- Only runs while the row still carries the "before" price, so a re-run does nothing.
UPDATE listings l SET price = c.new_price, updated_at = now() - interval '1 day'
  FROM _cut c
 WHERE l.id = md5('gezalink-seed-2026-12:listing:' || c.n)::uuid AND l.price > c.new_price;

-- ---------------------------------------------------------------------------------
-- 5. Report
-- ---------------------------------------------------------------------------------
SELECT purpose, property_type, count(*) AS listings, min(price) AS min_price, max(price) AS max_price
  FROM listings
 WHERE id IN (SELECT md5('gezalink-seed-2026-12:listing:' || n)::uuid FROM _l)
 GROUP BY 1, 2 ORDER BY 1, 2;
SELECT count(*) AS seed_listings,
       (SELECT count(*) FROM listing_media WHERE listing_id IN (SELECT md5('gezalink-seed-2026-12:listing:' || n)::uuid FROM _l)) AS photos,
       (SELECT count(*) FROM listing_price_history WHERE listing_id IN (SELECT md5('gezalink-seed-2026-12:listing:' || n)::uuid FROM _l)) AS price_history_rows
  FROM _l;

COMMIT;
