#!/usr/bin/env bash
#
# Phase 0.3 / Phase 2 — export the identity rows for the Better Auth import.
#
# SEPARATE FROM extract-live-sql.sh ON PURPOSE.
#
# This writes bcrypt password hashes, email addresses and phone numbers for
# every user. The migration plan as drafted put that file in
# infra/postgres/extracted/, i.e. in git — where a hash, once pushed, cannot be
# recalled from every clone, fork and CI cache that has seen it. Password
# hashes are credential material: bcrypt cost 10 is offline-crackable for weak
# passwords, and these hashes stay valid after the migration precisely because
# Better Auth reuses them.
#
# So the output goes outside the repository, 0600, under a directory you choose:
#
#   set -a && . apps/portal/.env && set +a
#   AUTH_EXPORT_DIR=~/gezalink-cutover infra/scripts/export-auth-users.sh
#
# Defaults to a timestamped directory under $TMPDIR if unset.
#
# Run this at CUTOVER, not now. A copy taken during Phase 0 is stale by Phase
# 11 — any password changed in between silently reverts, and any user created
# in between cannot log in at all. Phase 0 runs it once only to prove the
# export works and the hashes are all bcrypt.

set -euo pipefail

: "${DIRECT_URL:?DIRECT_URL is not set — source apps/portal/.env first}"

DEST="${AUTH_EXPORT_DIR:-${TMPDIR:-/tmp}/gezalink-auth-export-$(date -u +%Y%m%dT%H%M%SZ)}"

# Refuse to write anywhere under the repository, however the path is spelled —
# the whole point of this script is that these files never reach git.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEST_ABS="$(realpath -m "$DEST")"
if [[ "$DEST_ABS" == "$REPO_ROOT" || "$DEST_ABS" == "$REPO_ROOT"/* ]]; then
  echo "refusing: $DEST_ABS is inside the repository ($REPO_ROOT)." >&2
  echo "          Password hashes must not be written anywhere git can see." >&2
  exit 1
fi
DEST="$DEST_ABS"

mkdir -p "$DEST"
chmod 700 "$DEST"

echo "→ exporting to $DEST (not tracked by git)"

psql "$DIRECT_URL" -X -q --no-psqlrc -c "\copy (
  SELECT id, email, phone, encrypted_password,
         email_confirmed_at, phone_confirmed_at,
         raw_user_meta_data, raw_app_meta_data,
         created_at, updated_at, last_sign_in_at,
         banned_until, deleted_at
  FROM auth.users
  ORDER BY created_at
) TO STDOUT WITH (FORMAT csv, HEADER)" > "$DEST/auth-users.csv"

# OAuth links. Losing these does not fail loudly — the next Google sign-in
# creates a SECOND account with the same email and the user's history vanishes.
psql "$DIRECT_URL" -X -q --no-psqlrc -c "\copy (
  SELECT user_id, provider, provider_id, identity_data, created_at
  FROM auth.identities
  ORDER BY user_id, provider
) TO STDOUT WITH (FORMAT csv, HEADER)" > "$DEST/auth-identities.csv"

chmod 600 "$DEST"/*.csv

echo
echo "→ rows exported"
printf '   auth-users.csv      %s\n' "$(($(wc -l < "$DEST/auth-users.csv") - 1))"
printf '   auth-identities.csv %s\n' "$(($(wc -l < "$DEST/auth-identities.csv") - 1))"

# The Phase 2 gate: Better Auth verifies bcrypt directly, so as long as every
# hash is bcrypt, users keep their existing passwords. Anything else needs a
# custom verifier written before Phase 2 can be scoped.
echo
echo "→ hash algorithms present"
tail -n +2 "$DEST/auth-users.csv" \
  | awk -F, '{print $4}' | grep -o '^\$[^$]*' | sort | uniq -c \
  | sed 's/^/   /'
echo
echo "   \$2a / \$2b / \$2y = bcrypt → Better Auth verifies these as-is."
echo "   Anything else means Phase 2 needs a matching verifier."
echo
echo "→ shred these files once the import is verified:"
echo "     shred -u $DEST/*.csv && rmdir $DEST"
