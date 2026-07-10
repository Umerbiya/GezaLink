# Schema Changes — SubCity Admin Field Operations

## `SubCityAdminProfile.blocked_from_showings` (Boolean, default `false`)

**Added** to `packages/database/prisma/schema.prisma` → model `SubCityAdminProfile`.

**Why:** The spec's "Blocked by City Admin" state (§3) requires representing a
SubCity Admin who is *restricted from receiving new showing assignments* while
their existing showings remain actionable. No existing field captured this:
- `is_active` means the admin account is deactivated entirely (too coarse — it
  would hide existing showings too).
- The broker equivalent is `LocalBrokerProfile.compliance_flag`; this mirrors it
  for SubCity Admins so both reps share the same semantics and the field
  Schedule banner logic is symmetric.

**Behaviour:** When `true`, the field Schedule screen shows the restriction
banner and the Call-Center assignment path must exclude this admin. Existing
`showing_requests` are unaffected (they still render and can be started/verified/
completed/rescheduled). Toggled by City Admin (web office context — not part of
this field build).

Applied to the dev database via `prisma db push` (additive, no data loss).

No other schema changes were required — all other field features reuse existing
models (`ShowingRequest.started_at/start_lat/start_lng/outcome`, `CalendarSlot`,
`ListingTransaction` deal-closure columns, `BrokerApplication`, `AuditLog`,
`InAppNotification`).
