✅ KirayLink Test Accounts — All Roles
Role	Email	Password
super_admin	superadmin@kiraylink.test	KirayLink@2025
city_admin	cityadmin@kiraylink.test	KirayLink@2025
subcity_admin	subcityadmin@kiraylink.test	KirayLink@2025
local_broker	broker@kiraylink.test	KirayLink@2025
direct_owner	owner@kiraylink.test	KirayLink@2025
tenant	tenant@kiraylink.test	KirayLink@2025
What was done:
3 new migrations applied to fully sync Supabase with schema.prisma:

20260610000000 — Added cities, sub_cities, subcity_admin_profiles tables
20260610000001 — Replaced old UserRole enum (admin/salesperson/client) with the new values
20260610000002 — Added BrokerTier enum + tier column, removed legacy columns from local_broker_profiles
Database wiped and reseeded with a full Addis Ababa → Bole geography chain and all 6 role-based profiles with correct FK relationships.

⚠️ Note: These profiles use mock UUIDs (not real Supabase Auth users). To actually log in via the portal, you'll need to create real Supabase Auth users with matching emails and then the login action will find their profiles. Add SUPABASE_SERVICE_ROLE_KEY to .env to enable the seed script to do this automatically next time.

export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20
pnpm run dev
