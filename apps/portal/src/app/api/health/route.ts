import { NextResponse } from 'next/server';

// GET /api/health
//
// Liveness probe for the Phase 10 VPS stack (docs/api/migration-to-rest-api.md
// §13.5): the portal's Docker healthcheck and the external uptime checker hit
// this. Deliberately excluded from the i18n/RBAC middleware matcher (see
// middleware.ts's `matcher`, which already skips `/api/*`), so it answers with
// no locale redirect and no auth lookup — a check that needed the database or
// Supabase to be reachable would turn "Postgres is briefly slow" into "the
// portal container is unhealthy and gets restarted," which is the wrong
// failure mode for a liveness probe.
export function GET() {
  return NextResponse.json({ ok: true });
}
