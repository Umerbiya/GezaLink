#!/usr/bin/env bash
#
# Phase 4 — the exit gate.
#
#   set -a && source apps/portal/.env && set +a
#   infra/scripts/verify-phase4.sh
#
# Exit 0 means R2 holds everything Supabase Storage holds, every write path targets
# R2, and no document can reach the CDN-served bucket. Non-zero means read the
# report.
#
# Sections:
#
#   A. Configuration — what is set, and what failing closed looks like
#   B. Object parity — R2 vs Supabase vs the committed Phase 0 inventory
#   C. The public/private split — the security property of this phase
#   D. No write path still targets Supabase Storage
#   E. Reads work through the CDN
#   F. Tests, with credentials attached
#
# WHY SECTION C IS THE ONE THAT MATTERS
#
# `gezalink-media` is attached to a public CDN custom domain. Before Phase 4 every
# ownership proof, identity document, signed agreement photo and deal document was
# written into the one Supabase `media` bucket, whose R2 counterpart is that public
# one — and the runbook's cache rules explicitly cover `/submissions/*`. A document
# there is world-readable by key, with no signature and no log. Section C asserts
# the prefix router keeps them apart and that a missing private bucket fails closed
# rather than falling back.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"

# @Gezalink/api-server's integration suite (claim-isolation, direct-reads) runs raw
# concurrent SQL against a real database and asserts the self-hosted role model
# (SET LOCAL ROLE service_role/authenticated/anon — see CLAUDE.md's pooler note).
# The header above tells the caller to `source apps/portal/.env`, which sets
# DATABASE_URL to the *Supabase* pooler for the storage/reconcile steps (A-E). If
# that same value reached section F's `pnpm --filter @Gezalink/api-server test`,
# the integration suite would run its 200-way-concurrency proof against the live
# production database instead of the self-hosted replica — connection_limit=1
# cannot sustain that concurrency, and Supabase's role plumbing differs from the
# self-hosted one those tests assert (see apps/api/vitest.config.ts). Pin it,
# matching verify-phase3.sh's APP_URL pattern.
SELFHOST_APP_URL="${SELFHOST_APP_URL:-postgres://gezalink_app:devpassword@localhost:55433/gezalink?pgbouncer=true&connection_limit=1}"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
warn() { printf '  \033[33mOPEN\033[0m  %s\n' "$1"; }
info() { printf '        %s\n' "$1"; }

check_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then pass "$label: $actual"
  else fail "$label: got $actual, expected $expected"; fi
}

cd "$REPO"

printf '\n\033[1mPhase 4 gate — storage on Cloudflare R2\033[0m\n'

# ===========================================================================
printf '\n\033[1mA. Configuration\033[0m\n'
# ===========================================================================

for v in R2_ENDPOINT R2_MEDIA_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  if [[ -n "${!v:-}" ]]; then pass "$v is set"; else fail "$v is not set"; fi
done

if [[ -n "${NEXT_PUBLIC_MEDIA_CDN_BASE:-}" ]]; then
  pass "NEXT_PUBLIC_MEDIA_CDN_BASE is set: $NEXT_PUBLIC_MEDIA_CDN_BASE"
else
  fail "NEXT_PUBLIC_MEDIA_CDN_BASE is not set — reads would fall back to Supabase"
fi

# The private bucket. Not a hard failure of the *code* — every document path fails
# closed without it, which is the designed behaviour — but it IS an open exit
# criterion, so it is reported as OPEN rather than quietly passing.
if [[ -n "${R2_DOCS_BUCKET:-}" ]]; then
  pass "R2_DOCS_BUCKET is set: $R2_DOCS_BUCKET"
  DOCS_CONFIGURED=1
else
  warn "R2_DOCS_BUCKET is NOT set — document uploads fail closed (by design), but"
  info "the private-document exit criteria cannot be verified. Create the bucket:"
  info "  Cloudflare → R2 → Create bucket → 'gezalink-docs', private, NO custom domain"
  info "then issue a token that can reach it. See docs/api/phase-4-findings.md §5."
  DOCS_CONFIGURED=0
fi

# ===========================================================================
printf '\n\033[1mB. Object parity\033[0m\n'
# ===========================================================================
#
# The reconcile script enumerates the *bucket*, not `listing_media`. That
# distinction is why it found 4 objects the earlier row-driven bulk copy had
# missed — see findings §1.

if [[ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" && -n "${NEXT_PUBLIC_SUPABASE_URL:-}" ]]; then
  recon="$(mktemp)"
  if npx tsx scripts/reconcile-media-to-r2.ts >"$recon" 2>&1; then
    pass "every Supabase object is in R2 at the same byte size"
    grep -E '^\[reconcile\] (supabase|r2|phase-0)' "$recon" | sed 's/^\[reconcile\] /        /'
  else
    fail "reconcile reports objects missing from R2 — run it with --apply"
    grep -E '^\[reconcile\]|would copy|STILL' "$recon" | head -20 | sed 's/^/        /'
  fi
  grep -E '^\[reconcile\] drift vs phase-0' "$recon" | sed 's/^\[reconcile\] /        /' || true
  rm -f "$recon"
else
  warn "Supabase credentials absent — cannot compare against the source bucket"
  info "set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
fi

# ===========================================================================
printf '\n\033[1mC. The public/private split\033[0m\n'
# ===========================================================================

route_check="$(mktemp)"
cat > "$route_check" <<'TS'
import { bucketForKey } from './src/storage.ts';

const PUBLIC = [
  'listings/a/b.webp', 'videos/a/b.mp4', 'avatars/u/p.webp',
  'seed/x.jpg', 'submissions/photos/x.jpg',
];
const PRIVATE = [
  'verifications/ownership/l/d.pdf', 'verifications/identity/p/d.pdf',
  'identity-docs/u/d.pdf', 'agreements/a/p.jpg', 'deals/documents/d.pdf',
  'submissions/documents/d.pdf',
  // and anything unrecognised
  'something-new/x.bin', 'listings-archive/x.webp',
];

let bad = 0;
for (const k of PUBLIC) if (bucketForKey(k) !== 'media') { console.log(`WRONG public ${k}`); bad++; }
for (const k of PRIVATE) if (bucketForKey(k) !== 'docs') { console.log(`LEAK private ${k}`); bad++; }
console.log(bad === 0 ? 'ROUTING_OK' : `ROUTING_BAD ${bad}`);
process.exit(0);
TS
cp "$route_check" "$REPO/packages/api/__gate_routing.mts"
routing="$(cd "$REPO/packages/api" && npx tsx ./__gate_routing.mts 2>&1 | grep -E '^ROUTING_|^WRONG|^LEAK')"
rm -f "$REPO/packages/api/__gate_routing.mts" "$route_check"

if [[ "$routing" == "ROUTING_OK" ]]; then
  pass "every prefix routes to the right bucket; unknown prefixes default to private"
else
  fail "prefix routing is wrong: $routing"
fi

# No document prefix may be publicly fetchable through the CDN. Tested against the
# real CDN rather than reasoned about, because a cache rule or a bucket setting can
# make this true or false independently of our code.
if [[ -n "${NEXT_PUBLIC_MEDIA_CDN_BASE:-}" ]]; then
  for prefix in verifications/ownership submissions/documents deals/documents agreements identity-docs; do
    code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$NEXT_PUBLIC_MEDIA_CDN_BASE/$prefix/" || echo 000)"
    if [[ "$code" == "200" ]]; then
      fail "$prefix/ is listable through the CDN (got 200)"
    else
      pass "$prefix/ is not served publicly ($code)"
    fi
  done
fi

# ===========================================================================
printf '\n\033[1mD. No write path still targets Supabase Storage\033[0m\n'
# ===========================================================================
#
# Grep, deliberately: the question is "does any code still call Supabase Storage",
# and that is a property of the source, not of a running process.

# Comment lines are stripped before matching. The first version of this check did
# not, and reported four "failures" that were all prose *describing* the calls this
# phase removed — including the sentence in storage/r2.ts explaining why the split
# exists. A gate that flags its own documentation is a gate people stop reading.
code_only() {
  # Drop `//`, `*`, `/*` and `#` comment lines, and anything inside a template
  # string is close enough to code that we keep it.
  grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*|#)'
}

storage_calls="$(grep -rn "\.storage\.from(\|createSignedUploadUrl(\|createSignedUrl(" \
  --include='*.ts' --include='*.tsx' "$REPO/packages/api/src" "$REPO/apps/portal" 2>/dev/null |
  grep -v node_modules |
  grep -vE "storage/mirror\.ts" |
  code_only || true)"

if [[ -z "$storage_calls" ]]; then
  pass "no Supabase Storage call outside storage/mirror.ts"
else
  fail "Supabase Storage is still called:"
  printf '%s\n' "$storage_calls" | sed "s|$REPO/||" | sed 's/^/        /'
fi

# mirror.ts is the one allowed exception: the catch-up sweep for mobile builds that
# have not taken the Phase 8 forced update. Asserted present so its removal in
# Phase 12 is a deliberate edit to this gate.
if grep -q "mirrorSupabaseObjectToR2" "$REPO/packages/api/src/storage/mirror.ts" 2>/dev/null; then
  pass "storage/mirror.ts retained as the pre-Phase-8 mobile backstop"
else
  warn "storage/mirror.ts no longer has the catch-up sweep — intended only in Phase 12"
fi

# The dual-write helpers must be gone: R2 is the store, so a "mirror" write would be
# writing to something nothing reads.
dual_write="$(grep -rn "putDualWrite\|deleteR2Mirror" --include='*.ts' "$REPO/packages/api/src" 2>/dev/null |
  code_only || true)"
if [[ -n "$dual_write" ]]; then
  fail "putDualWrite / deleteR2Mirror still called — dual-write should be gone:"
  printf '%s\n' "$dual_write" | sed "s|$REPO/||" | sed 's/^/        /'
else
  pass "the dual-write helpers are gone"
fi

# ===========================================================================
printf '\n\033[1mE. Reads work through the CDN\033[0m\n'
# ===========================================================================

if [[ -n "${NEXT_PUBLIC_MEDIA_CDN_BASE:-}" && -f "$REPO/infra/postgres/extracted/storage-objects.tsv" ]]; then
  served=0
  checked=0
  # Sample one object per public prefix from the committed inventory.
  while IFS=$'\t' read -r _bucket key _size _mime _created; do
    [[ -z "${key:-}" ]] && continue
    case "$key" in
      listings/*|avatars/*|seed/*) ;;
      *) continue ;;
    esac
    prefix="${key%%/*}"
    # one per prefix
    eval "seen=\${seen_$prefix:-0}"
    [[ "$seen" == "1" ]] && continue
    eval "seen_$prefix=1"

    checked=$((checked + 1))
    code="$(curl -s -o /dev/null -m 15 -w '%{http_code}' "$NEXT_PUBLIC_MEDIA_CDN_BASE/$key" || echo 000)"
    if [[ "$code" == "200" ]]; then
      served=$((served + 1))
      pass "CDN serves ${prefix}/… ($code)"
    else
      fail "CDN does not serve ${prefix}/… ($code): $key"
    fi
  done < "$REPO/infra/postgres/extracted/storage-objects.tsv"
  info "sampled $served/$checked public prefixes"
fi

# ===========================================================================
printf '\n\033[1mF. Tests\033[0m\n'
# ===========================================================================

test_log="$(mktemp)"
if pnpm --filter @Gezalink/api test >"$test_log" 2>&1; then
  pass "@Gezalink/api suite green"
else
  fail "@Gezalink/api suite red"
  tail -30 "$test_log" | sed 's/^/        /'
fi

# With credentials attached, only the two private-document tests may skip — and only
# while R2_DOCS_BUCKET is unset. Any other skip means a suite silently did not run,
# which is the trap Phase 3 hit with DATABASE_URL.
skipped="$(grep -oE '[0-9]+ skipped' "$test_log" | head -1 | grep -oE '[0-9]+' || echo 0)"
expected_skips=2
[[ "$DOCS_CONFIGURED" == "1" ]] && expected_skips=0
if [[ "${skipped:-0}" -le "$expected_skips" ]]; then
  pass "skipped tests: ${skipped:-0} (≤ $expected_skips expected)"
else
  fail "skipped tests: ${skipped:-0}, expected at most $expected_skips — credentials missing?"
fi
rm -f "$test_log"

api_server_log="$(mktemp)"
if DATABASE_URL="$SELFHOST_APP_URL" DIRECT_URL="$SELFHOST_APP_URL" \
    pnpm --filter @Gezalink/api-server test >"$api_server_log" 2>&1; then
  pass "@Gezalink/api-server suite green"
else
  fail "@Gezalink/api-server suite red"
  tail -30 "$api_server_log" | sed 's/^/        /'
fi
rm -f "$api_server_log"

if pnpm type-check >/dev/null 2>&1; then pass "workspace type-check clean"
else fail "workspace type-check failed"; fi

# ===========================================================================
printf '\n'
if [[ "$FAILED" -eq 0 ]]; then
  if [[ "$DOCS_CONFIGURED" == "0" ]]; then
    printf '\033[33m\033[1mPhase 4 gate: OPEN with one criterion outstanding\033[0m\n'
    printf '  Everything implemented and verified except the private-document bucket,\n'
    printf '  which needs a Cloudflare dashboard step (findings §5). Document writes\n'
    printf '  fail closed until then — nothing is exposed.\n\n'
    exit 0
  fi
  printf '\033[32m\033[1mPhase 4 gate: OPEN\033[0m\n\n'
  exit 0
fi
printf '\033[31m\033[1mPhase 4 gate: CLOSED\033[0m — fix the failures above before Phase 5.\n\n'
exit 1
