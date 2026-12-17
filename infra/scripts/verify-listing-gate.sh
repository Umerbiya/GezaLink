#!/usr/bin/env bash
#
# dec-13 R5.3 (finding F4): regression check for the portal proxy's listing gate, through the edge proxy.
#
#   GATE_BASE=https://staging.gezalink.et \
#   [GATE_LIVE_ID=<uuid of a live listing>] [GATE_GONE_ID=<uuid of a removed listing>] \
#   [GATE_SSH='<user>@<staging-host>' [GATE_CONTAINER=gezalink-staging-portal-1]] \
#     infra/scripts/verify-listing-gate.sh
#
# Why it exists: the proxy asks `/api/listing-availability/<id>` and rewrites a hidden or unknown listing to a 404 and a gone one to a 410.
# It used to ask `request.nextUrl.origin`, which behind Traefik (X-Forwarded-Proto: https) is an address the container cannot reach, so every
# lookup failed open and the gate never ran: the unit tests passed, a request straight to the container returned 404, and the public URL
# returned 200. So this checks BOTH paths, and the one that matters is the public one.
#
#   1  unknown ids (fresh, so the proxy's 10 s memory cannot answer) in en and am, GET and HEAD, through GATE_BASE: 404 + x-robots-tag noindex
#   2  GATE_LIVE_ID answers 200 and GATE_GONE_ID answers 410 (each only when given)
#   3  with GATE_SSH: the same unknown-id request made INSIDE the portal container, once plain and once with Traefik's forwarded headers
#      (X-Forwarded-Proto https, X-Forwarded-Host, X-Forwarded-Port 443, X-Forwarded-For): 404 both times; a 200 on the second is the F4 bug
#
# STAGING ONLY. It refuses a base URL that is not a `staging.` host, and GATE_CONTAINER must be a gezalink-staging-* container.
# Exit 0 = every check passed, 1 = a check failed, 2 = bad usage.

set -uo pipefail

BASE="${GATE_BASE:-}"
[[ -n "$BASE" ]] || { echo "error: set GATE_BASE (it never defaults)" >&2; exit 2; }
[[ "$BASE" =~ ^https://([a-z0-9-]+\.)*staging\.[a-z0-9.-]+$ ]] || { echo "error: GATE_BASE must be an https://...staging.<domain> origin; got '$BASE'" >&2; exit 2; }
CONTAINER="${GATE_CONTAINER:-gezalink-staging-portal-1}"
[[ "$CONTAINER" == gezalink-staging-* ]] || { echo "error: GATE_CONTAINER must be a gezalink-staging-* container; got '$CONTAINER'" >&2; exit 2; }

FAILS=0
ok()   { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
uuid() { cat /proc/sys/kernel/random/uuid; }
code() { curl -s -o /dev/null --max-time 20 -w '%{http_code}' "$@"; }

for loc in en am; do
  id="$(uuid)"
  got="$(code "$BASE/$loc/listings/$id")"
  [[ "$got" == 404 ]] && ok "GET  /$loc/listings/<unknown> -> 404" || fail "GET  /$loc/listings/<unknown> -> $got (want 404)"
  robots="$(curl -sI --max-time 20 "$BASE/$loc/listings/$(uuid)" | tr -d '\r' | grep -i '^x-robots-tag:' | tr 'A-Z' 'a-z')"
  [[ "$robots" == *noindex* ]] && ok "     /$loc/listings/<unknown> carries x-robots-tag noindex" || fail "     /$loc/listings/<unknown> has no noindex ('$robots')"
  got="$(code -I "$BASE/$loc/listings/$(uuid)")"
  [[ "$got" == 404 ]] && ok "HEAD /$loc/listings/<unknown> -> 404" || fail "HEAD /$loc/listings/<unknown> -> $got (want 404)"
done

if [[ -n "${GATE_LIVE_ID:-}" ]]; then
  got="$(code "$BASE/en/listings/$GATE_LIVE_ID")"
  [[ "$got" == 200 ]] && ok "live listing -> 200" || fail "live listing -> $got (want 200)"
fi
if [[ -n "${GATE_GONE_ID:-}" ]]; then
  got="$(code "$BASE/en/listings/$GATE_GONE_ID")"
  [[ "$got" == 410 ]] && ok "removed listing -> 410" || fail "removed listing -> $got (want 410)"
fi

if [[ -n "${GATE_SSH:-}" ]]; then
  host="${BASE#https://}"
  inside() { # $1 = extra wget header args; prints the HTTP status the container's own server answers
    local script b64
    script="wget -S -O /dev/null -T 10 --header='Host: $host' $1 http://0.0.0.0:3000/en/listings/$(uuid) 2>&1 | grep -oE 'HTTP/1.1 [0-9]+' | head -1 | cut -d' ' -f2"
    b64="$(printf '%s' "$script" | base64 -w0)" # ssh flattens quoting, so the script travels encoded
    ssh "$GATE_SSH" "docker exec $CONTAINER sh -c 'echo $b64 | base64 -d | sh'"
  }
  got="$(inside '')"
  [[ "$got" == 404 ]] && ok "inside the container, plain request -> 404" || fail "inside the container, plain request -> '$got' (want 404)"
  got="$(inside "--header='X-Forwarded-Proto: https' --header='X-Forwarded-Host: $host' --header='X-Forwarded-Port: 443' --header='X-Forwarded-For: 203.0.113.9'")"
  [[ "$got" == 404 ]] && ok "inside the container, Traefik's forwarded headers -> 404" || fail "inside the container, Traefik's forwarded headers -> '$got' (want 404; a 200 here is finding F4)"
else
  echo "skip  in-container replay (set GATE_SSH to run it)"
fi

echo "---"
if (( FAILS )); then echo "$FAILS check(s) failed"; exit 1; fi
echo "every check passed"
