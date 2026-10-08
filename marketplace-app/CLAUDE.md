@AGENTS.md

# Marketplace App — Project Brain

Mobile (Expo Router + React Native + NativeWind) client for the **Gezalink** Ethiopian
property rental/sales platform. This app consumes the same backend as the existing web
monorepo (`portal` + `public-web`). Keep these business rules in mind across **every** phase.

## Stack (Phase 1 — scaffolded)

- **Expo SDK 57** with **Expo Router** (file-based routing under `src/app/`).
- **TypeScript** (strict), path alias `@/* -> ./src/*`.
- **NativeWind 4** (Tailwind CSS v3.4 for RN) — styling via `className`.
  - Global stylesheet: `src/global.css` (`@tailwind` directives), wired through
    `metro.config.js` (`withNativeWind`) and imported in `src/app/_layout.tsx`.
  - `babel.config.js` uses `jsxImportSource: "nativewind"` + `nativewind/babel`.
  - `tailwind.config.js` scans `src/app`, `src/components`, `src/hooks`.
- Reanimated 4 + `react-native-worklets`, `react-native-safe-area-context`, `react-native-screens`.

## Geographical Hierarchy (RBAC)

Authority flows top-down through geography:

```
Super Admin  →  City Admin  →  SubCity Admin  →  Local Broker / Direct Owner
```

- **Super Admin** — platform-wide control across all cities.
- **City Admin** — scoped to one city; manages that city's subcities and users.
- **SubCity Admin** — scoped to one subcity; manages brokers/owners within it.
- **Local Broker** — creates and manages listings on behalf of owners (partner-app).
- **Intake Agent / Advisor** — GezaLink staff who handle a customer's inquiries and own
  their requirements (portal only; see `docs/architecture/workflow.md`).
- **Tenant** — end user browsing listings, sending inquiries and offers (the primary
  audience of this mobile app). A tenant who lists their own property carries the
  `Profile.is_owner` flag; there is no separate owner role.

## Role → Profile Mapping

Every authenticated user (Supabase Auth) has a base **`Profile`** row keyed by role. Elevated
roles carry a 1:1 extension table with geography scoping:

| Role           | Base       | Extension table         | Scope        |
|----------------|------------|-------------------------|--------------|
| super_admin    | `Profile`  | —                       | global       |
| city_admin     | `Profile`  | `CityAdminProfile`      | one city     |
| subcity_admin  | `Profile`  | `SubCityAdminProfile`   | one subcity  |
| local_broker   | `Profile`  | `LocalBrokerProfile`    | subcity area |
| intake_agent   | `Profile`  | `IntakeCityAssignment`  | assigned cities |
| advisor        | `Profile`  | `AdvisorProfile`        | one subcity  |
| tenant         | `Profile`  | —                       | self         |

Never query the DB directly from the app — all data access goes through the backend
Server Actions layer (`@Gezalink/api`), returning `{ data, error }`.

## Anti-Leakage Inquiry Protocol

To prevent brokers/owners and tenants from bypassing the platform, contact details are gated:

- **Below the contact threshold**, a listing may expose limited/direct contact affordances.
- **Above the threshold** (high-demand / boosted / after N views), **hide all direct
  contact links** (phone, external URLs, messaging handles). The user **must send an inquiry
  or an offer** to express interest.
- Inquiries are captured server-side (`create_inquiry`), attached to a customer and a
  requirement, and routed to an advisor; the platform mediates the connection. Do **not** render raw phone numbers or external links in the UI
  once the anti-leakage gate is active.

## Listing Lifecycle — 30 / 60 Day Rule

Listings age and are automatically managed by backend cron jobs:

- **Day 30 — Renewal checkpoint.** The listing owner is prompted to renew/refresh. A renewed
  listing resets its freshness and stays in primary placement.
- **Day 60 — Demotion.** A listing not renewed is **demoted** (deprioritized in search /
  eventually delisted) rather than kept in prime placement.
- The mobile app should surface renewal prompts to owners/brokers and reflect demoted status
  in listing state — but the lifecycle transitions themselves are owned by the backend
  (`listing-lifecycle`, `boost-expiry`, `lease-renewal` cron jobs).

## Phase Discipline

- **Phase 1 (done):** scaffolding, routing infra, NativeWind design-system config, smoke test.
- **Do not** build feature screens or business logic until a phase explicitly calls for it.
- Before writing Expo/RN code, consult the versioned docs referenced in `AGENTS.md`.
