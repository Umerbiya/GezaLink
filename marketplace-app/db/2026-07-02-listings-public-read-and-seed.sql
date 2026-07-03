-- KirayLink mobile: public read views + seed listings. Idempotent.
-- Applied 2026-07-02 to shared Supabase (axsprpztosatvolqnyvm).
begin;
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000001','Modern 3-Bedroom Apartment with City View','A bright, contemporary apartment in the heart of Bole, minutes from Edna Mall and the airport. Floor-to-ceiling windows, a fitted kitchen, secure parking, and 24/7 water and generator backup.',55000,'apartment','rent','1bc5d770-6a2a-4ead-b516-d697def8ed67','active','tier_1_free',true,now(),true,now(),'owner_self_listed','verified',now(),now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000001',3,2,120,true,true,false,true,true,true,false,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000002','Luxury Villa with Private Garden','An elegant family villa on a quiet Old Airport street. Landscaped garden, staff quarters, double garage, and a spacious open-plan living area finished to a high standard.',180000,'house','rent','16c60585-0126-48ad-b132-c0ca71c508fa','active','tier_1_free',true,now(),false,null,'owner_self_listed','verified',now(),now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000002',5,4,450,true,true,false,false,true,false,false,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000003','Cozy Condominium near CMC','A comfortable, well-maintained condo unit close to CMC Michael. Ideal for a small family or professionals, with reliable transport links and nearby shops.',22000,'condo','rent','1bc5d770-6a2a-4ead-b516-d697def8ed67','active','tier_1_free',true,now(),true,now(),'owner_self_listed','unverified',null,now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000003',2,1,78,true,false,true,false,false,false,false,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000004','Prime Commercial Space on Main Road','High-visibility ground-floor commercial unit on a busy Kazanchis road. Suitable for a showroom, cafe, or office. Large frontage and dedicated customer parking.',95000,'commercial','rent','21c5157b-5726-499b-a7f4-1d8f44481c82','active','tier_1_free',true,now(),false,null,'owner_self_listed','verified',now(),now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000004',0,2,200,true,true,false,false,false,false,false,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000005','Fenced Residential Land Plot','A 500 sqm fenced plot in a fast-developing Ayat neighbourhood with clear title and road access. Ready to build, with utilities available at the boundary.',8500000,'land','sale','16c60585-0126-48ad-b132-c0ca71c508fa','active','tier_1_free',true,now(),true,now(),'owner_self_listed','unverified',null,now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000005',0,0,500,false,false,false,false,false,false,false,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
insert into public.listings
 (id,title,description,price,property_type,purpose,sub_city_id,status,listing_tier,is_public,activated_at,is_boosted,boosted_at,listing_source,ownership_verification_status,ownership_verified_at,last_renewed_at,owner_id,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000006','Furnished Studio for Young Professionals','A neat, fully furnished studio in Sarbet - move-in ready with a kitchenette, fast internet, and a shared rooftop. Perfect for a single professional.',18000,'apartment','rent','16c60585-0126-48ad-b132-c0ca71c508fa','active','tier_1_free',true,now(),false,null,'owner_self_listed','unverified',null,now(),'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now(),now())
 on conflict (id) do update set title=excluded.title, description=excluded.description, price=excluded.price, property_type=excluded.property_type, purpose=excluded.purpose, sub_city_id=excluded.sub_city_id, status='active', is_public=true, is_boosted=excluded.is_boosted, ownership_verification_status=excluded.ownership_verification_status, updated_at=now();
insert into public.property_metadata (id,bedrooms,bathrooms,area_sqm,has_parking,has_generator,has_water_tank,has_elevator,has_security_guard,has_balcony_terrace,is_furnished,created_at,updated_at)
 values ('a0000000-0000-4000-8000-000000000006',1,1,45,false,false,false,false,true,false,true,now(),now())
 on conflict (id) do update set bedrooms=excluded.bedrooms, bathrooms=excluded.bathrooms, area_sqm=excluded.area_sqm, has_parking=excluded.has_parking, has_generator=excluded.has_generator, has_water_tank=excluded.has_water_tank, has_elevator=excluded.has_elevator, has_security_guard=excluded.has_security_guard, has_balcony_terrace=excluded.has_balcony_terrace, is_furnished=excluded.is_furnished, updated_at=now();
delete from public.listing_media where listing_id in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006');
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000001','https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000001','https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000001','https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000002','https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000002','https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000003','https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000003','https://images.unsplash.com/photo-1502005229762-cf1b2da7c5d6?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1502005229762-cf1b2da7c5d6?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000004','https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000004','https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000005','https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000006','https://images.unsplash.com/photo-1502005229762-cf1b2da7c5d6?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1502005229762-cf1b2da7c5d6?auto=format&fit=crop&w=800&q=70','owner_upload',true,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());
insert into public.listing_media (listing_id,storage_url,watermark_status,watermarked_url,upload_source,is_primary,uploaded_by_id,created_at)
 values ('a0000000-0000-4000-8000-000000000006','https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=70','applied','https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=70','owner_upload',false,'f3564c1c-eb2c-41e2-b5d0-7ec7cf276335',now());

create or replace view public.mobile_listings as
select l.id, l.title, l.description, l.price, l.property_type, l.purpose,
       l.is_boosted, l.ownership_verification_status, l.created_at,
       sc.name as subcity_name, c.name as city_name,
       pm.bedrooms, pm.bathrooms, pm.area_sqm,
       pm.has_parking, pm.has_generator, pm.has_water_tank, pm.has_elevator,
       pm.has_security_guard, pm.has_balcony_terrace, pm.is_furnished,
       o.full_name as owner_name, o.phone_number as owner_phone
from public.listings l
join public.sub_cities sc on sc.id = l.sub_city_id
join public.cities c on c.id = sc.city_id
left join public.property_metadata pm on pm.id = l.id
left join public.profiles o on o.id = l.owner_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;

create or replace view public.mobile_listing_media as
select lm.listing_id, lm.storage_url, lm.is_primary
from public.listing_media lm
join public.listings l on l.id = lm.listing_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant usage on schema public to anon, authenticated;
grant select on public.mobile_listings to anon, authenticated;
grant select on public.mobile_listing_media to anon, authenticated;
commit;
