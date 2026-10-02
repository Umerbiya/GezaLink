# pgBouncer for the Phase 10 VPS stack (docs/api/migration-to-rest-api.md
# §13.2). A small custom image rather than a third-party one: the userlist
# pgBouncer authenticates against has to be generated from the `pg_password`
# Compose secret at container start (it can't be baked into the image or
# committed to the repo), and doing that with an explicit entrypoint we wrote
# is easier to audit than trusting an unpinned image's own env-var contract.
#
#   docker build -f infra/pgbouncer/Dockerfile -t gezalink-pgbouncer infra/pgbouncer

FROM alpine:3.20
RUN apk add --no-cache pgbouncer su-exec

# The alpine package installs no dedicated user (confirmed: it isn't in
# /etc/passwd after install), and pgbouncer refuses to start as root. Create
# one and own the one directory the entrypoint writes to at start (userlist.txt,
# generated fresh from the Compose secret each time — see entrypoint.sh).
RUN addgroup -S pgbouncer && adduser -S -G pgbouncer pgbouncer \
    && chown -R pgbouncer:pgbouncer /etc/pgbouncer

COPY pgbouncer.ini /etc/pgbouncer/pgbouncer.ini
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 6543
# Stay root into entrypoint.sh, not USER pgbouncer here — Compose's
# (non-Swarm) file secrets are a straight bind-mount of the host file with
# the host's own owner/mode preserved, not re-owned to whatever the
# container runs as. infra/secrets/README.md has the user write the pg_password
# / gezalink_app_password files `600 root:root` on the host; a non-root
# container user then can't open them at all ("Permission denied" reading
# GEZALINK_APP_PASSWORD_FILE — found by actually standing the stack up, not
# read off a man page). Root can always read its own 600 file regardless of
# the host-side owner, so entrypoint.sh reads the secret as root and then
# drops to the unprivileged `pgbouncer` user itself (via su-exec) before
# exec'ing the actual listening process — the same read-as-root-then-drop
# shape the official postgres image uses for POSTGRES_PASSWORD_FILE, which is
# why that service never hit this.
ENTRYPOINT ["/entrypoint.sh"]
