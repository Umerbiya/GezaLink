#!/usr/bin/env bash
#
# Phase 10 — first-time TLS bootstrap for infra/docker-compose.prod.yml.
#
# Chicken-and-egg: nginx's :443 server blocks (infra/nginx/conf.d/*.conf)
# reference /etc/letsencrypt/live/gezalink.com/{fullchain,privkey}.pem, so
# nginx refuses to even start on a brand-new VPS where that path doesn't
# exist yet — but certbot's webroot plugin needs nginx's :80 block already
# serving /var/www/certbot to prove domain ownership. Standard fix, applied
# here: drop a throwaway self-signed cert at the same path so nginx can boot,
# request the real one over the now-working :80 path, then reload nginx with
# a certificate the real path returns.
#
# Run once, from the VPS, after DNS already points gezalink.com and
# api.gezalink.com at this box:
#
#   infra/scripts/init-tls.sh you@example.com
#
# Safe to re-run: skips straight to a real `certbot certonly` if a
# non-dummy certificate is already present.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA="$(cd "$HERE/.." && pwd)"
COMPOSE=(docker compose -f "$INFRA/docker-compose.prod.yml")

EMAIL="${1:?usage: init-tls.sh you@example.com}"
DOMAINS=(gezalink.com www.gezalink.com api.gezalink.com)
LIVE_DIR="/etc/letsencrypt/live/gezalink.com"

# Run a one-off certbot/certbot container against the same named volumes the
# stack uses, without requiring the `certbot` service to be up.
run_certbot() {
  docker run --rm \
    -v "gezalink-prod_certbot-conf:/etc/letsencrypt" \
    -v "gezalink-prod_certbot-www:/var/www/certbot" \
    certbot/certbot "$@"
}

already_real=$(docker run --rm -v "gezalink-prod_certbot-conf:/etc/letsencrypt" alpine \
  sh -c "test -f $LIVE_DIR/cert.pem && ! grep -q 'Dummy' $LIVE_DIR/cert.pem 2>/dev/null && echo yes || true")

if [[ "$already_real" != "yes" ]]; then
  echo "→ writing a throwaway self-signed cert so nginx has something to load"
  docker run --rm -v "gezalink-prod_certbot-conf:/etc/letsencrypt" alpine sh -c "
    apk add --no-cache openssl >/dev/null
    mkdir -p $LIVE_DIR
    openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
      -keyout $LIVE_DIR/privkey.pem -out $LIVE_DIR/fullchain.pem \
      -subj '/CN=localhost'
  "

  echo "→ starting nginx so certbot's webroot challenge has somewhere to land"
  "${COMPOSE[@]}" up -d nginx

  echo "→ deleting the throwaway cert and requesting a real one"
  run_certbot delete --cert-name gezalink.com --non-interactive || true
  domain_flags=()
  for d in "${DOMAINS[@]}"; do domain_flags+=(-d "$d"); done
  run_certbot certonly --webroot -w /var/www/certbot \
    --email "$EMAIL" --agree-tos --no-eff-email --non-interactive \
    "${domain_flags[@]}"

  echo "→ reloading nginx with the real certificate"
  "${COMPOSE[@]}" exec nginx nginx -s reload
else
  echo "→ a real certificate is already present — nothing to do"
fi

echo "→ starting the long-running certbot renewal loop"
"${COMPOSE[@]}" up -d certbot
