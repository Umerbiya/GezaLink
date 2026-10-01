#!/usr/bin/env bash
#
# Phase 10 — the exit gate (docs/api/migration-to-rest-api.md §13).
#
#   infra/scripts/verify-phase10.sh
#
# Unlike verify-phase1..4.sh, this doesn't stand up the stack against a real
# VPS — there isn't one in CI or a dev sandbox. It checks what's checkable
# without one: the Compose file is well-formed and resolves the images/builds
# it names, the nginx config is syntactically valid, the shell scripts parse,
# Postgres stays off the `ports:` list (§13.2), and secrets never leak into
# git. The things it CANNOT check — TLS issuance, an actual restore, cron
# firing on schedule — are §13's and Phase 11's runbook items, not this gate's.
#
# Sections:
#   A. Compose file — parses, builds resolve, Postgres not published
#   B. Dockerfiles exist for every `build:` entry
#   C. nginx config — syntactically valid
#   D. Shell scripts — parse clean
#   E. Secrets/env — real files are gitignored, templates are not
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
INFRA="$REPO/infra"
cd "$REPO"

FAILED=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAILED=1; }
info() { printf '        %s\n' "$1"; }

printf '\n\033[1mPhase 10 gate — VPS infrastructure\033[0m\n'

# ===========================================================================
printf '\n\033[1mA. infra/docker-compose.prod.yml\033[0m\n'
# ===========================================================================

if ! command -v docker >/dev/null; then
  fail "docker not found on PATH — cannot validate the compose file at all"
else
  # `config` needs the secrets/env files to exist (not their contents) and
  # substitutes nothing sensitive — safe to run against placeholders.
  tmp_secrets=0
  for s in pg_password gezalink_app_password; do
    if [[ ! -f "$INFRA/secrets/$s" ]]; then
      mkdir -p "$INFRA/secrets"; printf 'placeholder\n' > "$INFRA/secrets/$s"
      tmp_secrets=1
    fi
  done
  tmp_envs=0
  for e in api portal scheduler backup; do
    if [[ ! -f "$INFRA/env/$e.env" ]]; then
      cp "$INFRA/env/$e.env.example" "$INFRA/env/$e.env"
      tmp_envs=1
    fi
  done

  if docker compose -f "$INFRA/docker-compose.prod.yml" config >/tmp/phase10-compose-config.yml 2>/tmp/phase10-compose-err.txt; then
    pass "docker compose config resolves cleanly"
  else
    fail "docker compose config failed — see /tmp/phase10-compose-err.txt"
    cat /tmp/phase10-compose-err.txt | sed 's/^/        /'
  fi

  # Checked against the SOURCE file (2-space service names, 4-space keys) —
  # easier to reason about than the fully-resolved `config` output, and it's
  # the source that's committed anyway.
  postgres_block="$(awk '/^  postgres:/{f=1;next} f&&/^  [a-zA-Z]/{exit} f' "$INFRA/docker-compose.prod.yml")"
  if grep -q 'ports:' <<< "$postgres_block"; then
    fail "postgres has a ports: mapping — §13.2 requires it NOT be port-published"
  else
    pass "postgres has no ports: mapping (§13.2)"
  fi

  # Cleanup only what this run created.
  [[ "$tmp_secrets" == 1 ]] && rm -f "$INFRA/secrets/pg_password" "$INFRA/secrets/gezalink_app_password"
  [[ "$tmp_envs" == 1 ]] && rm -f "$INFRA/env"/{api,portal,scheduler,backup}.env
fi

# ===========================================================================
printf '\n\033[1mB. Dockerfiles for every build: entry\033[0m\n'
# ===========================================================================

for d in "$REPO/apps/api/Dockerfile" "$REPO/apps/portal/Dockerfile" "$REPO/apps/scheduler/Dockerfile" \
         "$INFRA/pgbouncer/Dockerfile" "$INFRA/backup/Dockerfile"; do
  if [[ -f "$d" ]]; then pass "${d#$REPO/} exists"; else fail "${d#$REPO/} MISSING"; fi
done

# ===========================================================================
printf '\n\033[1mC. nginx config\033[0m\n'
# ===========================================================================

if command -v docker >/dev/null; then
  # A minimal cert pair so `nginx -t` gets past `ssl_certificate` existence
  # checks without needing real Let's Encrypt output.
  tmp_certs="$(mktemp -d)"
  mkdir -p "$tmp_certs/live/gezalink.com"
  if command -v openssl >/dev/null; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
      -keyout "$tmp_certs/live/gezalink.com/privkey.pem" \
      -out "$tmp_certs/live/gezalink.com/fullchain.pem" \
      -subj '/CN=localhost' >/dev/null 2>&1
  fi
  if [[ -f "$tmp_certs/live/gezalink.com/fullchain.pem" ]]; then
    # `proxy_pass http://api:4000` resolves "api"/"portal" at config-load time,
    # which only exists via Compose's embedded DNS in the real stack. Stub both
    # to 127.0.0.1 so this test checks syntax, not "is the stack running".
    if docker run --rm \
        --add-host=api:127.0.0.1 --add-host=portal:127.0.0.1 \
        -v "$INFRA/nginx/conf.d:/etc/nginx/conf.d:ro" \
        -v "$tmp_certs:/etc/letsencrypt:ro" \
        nginx:alpine nginx -t >/tmp/phase10-nginx.txt 2>&1; then
      pass "nginx -t: config is syntactically valid"
    else
      fail "nginx -t failed — see /tmp/phase10-nginx.txt"
      cat /tmp/phase10-nginx.txt | sed 's/^/        /'
    fi
  else
    fail "could not generate a throwaway cert (openssl missing?) — skipped nginx -t"
  fi
  rm -rf "$tmp_certs"
else
  fail "docker not found — skipped nginx -t"
fi

# ===========================================================================
printf '\n\033[1mD. Shell scripts parse clean\033[0m\n'
# ===========================================================================

for f in "$INFRA"/backup/*.sh "$INFRA"/pgbouncer/entrypoint.sh \
         "$INFRA"/scripts/restore-drill.sh "$INFRA"/scripts/init-tls.sh; do
  [[ -f "$f" ]] || continue
  if bash -n "$f" 2>/tmp/phase10-shellcheck.txt; then
    pass "bash -n: $(basename "$f")"
  else
    fail "bash -n failed: $(basename "$f") — see /tmp/phase10-shellcheck.txt"
  fi
done

# ===========================================================================
printf '\n\033[1mE. Secrets and env files stay out of git\033[0m\n'
# ===========================================================================

for f in "$INFRA/secrets/pg_password" "$INFRA/secrets/gezalink_app_password" \
         "$INFRA/env/api.env" "$INFRA/env/portal.env" "$INFRA/env/scheduler.env" "$INFRA/env/backup.env"; do
  rel="${f#$REPO/}"
  if git -C "$REPO" check-ignore -q "$f" 2>/dev/null; then
    pass "$rel is gitignored"
  else
    # Only a real failure if the file actually exists and isn't ignored —
    # a nonexistent placeholder path is fine, the pattern still governs it.
    touch "$f" 2>/dev/null
    if git -C "$REPO" check-ignore -q "$f" 2>/dev/null; then
      pass "$rel is gitignored"
    else
      fail "$rel is NOT gitignored — would commit a secret"
    fi
    [[ -s "$f" ]] || rm -f "$f"
  fi
done

for f in "$INFRA/secrets/README.md" "$INFRA/env/README.md" "$INFRA/env/api.env.example"; do
  rel="${f#$REPO/}"
  if git -C "$REPO" check-ignore -q "$f" 2>/dev/null; then
    fail "$rel is gitignored but should be committed"
  else
    pass "$rel is trackable"
  fi
done

# ===========================================================================
echo
if [[ $FAILED -eq 0 ]]; then
  echo "Phase 10 gate OPEN (local checks only) — see §13's runbook for the VPS-side steps"
  echo "this script cannot exercise: infra/scripts/init-tls.sh, provisioning the database,"
  echo "and infra/scripts/restore-drill.sh against a real R2 bucket."
else
  echo "Phase 10 gate CLOSED — fix the FAILs above."
fi
exit $FAILED
