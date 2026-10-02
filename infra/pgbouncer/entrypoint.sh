#!/bin/sh
# Generates userlist.txt from the pg_password Compose secret at container
# start (never baked into the image or committed) and execs pgbouncer.
#
# Required env:
#   GEZALINK_APP_PASSWORD_FILE   path to a file holding gezalink_app's
#                                 plaintext password (Compose secret mount,
#                                 e.g. /run/secrets/pg_password)
set -eu

: "${GEZALINK_APP_PASSWORD_FILE:?GEZALINK_APP_PASSWORD_FILE must point at the pg_password secret}"

# Plaintext, not an md5 hash — found by actually sending a request through:
# `gezalink_app`'s stored password on the real backend is SCRAM-SHA-256
# (Postgres 17's own `password_encryption` default; confirmed with
# `select rolpassword from pg_authid`), and an md5 hash is a one-way function
# of password+username that cannot be turned into a valid SCRAM response —
# pgBouncer relayed exactly that mismatch to every client as "server login
# failed: wrong password type". Holding the plaintext lets pgBouncer
# authenticate correctly to the backend AND serve SCRAM to its own clients
# (see pgbouncer.ini's `auth_type = scram-sha-256`, the matching half of
# this fix) — an md5-hash-only userlist cannot do either once the backend
# requires SCRAM.
password="$(cat "$GEZALINK_APP_PASSWORD_FILE")"

printf '"gezalink_app" "%s"\n' "$password" > /etc/pgbouncer/userlist.txt
chown pgbouncer:pgbouncer /etc/pgbouncer/userlist.txt
chmod 600 /etc/pgbouncer/userlist.txt

# This script itself runs as root (Dockerfile has no USER line) so it can
# read a Compose secret file the host wrote `600 root:root` — see the
# Dockerfile's comment. pgbouncer refuses to start as root, and has no
# reason to run as one: hand off to the unprivileged user for the actual
# listening process.
exec su-exec pgbouncer:pgbouncer pgbouncer /etc/pgbouncer/pgbouncer.ini
