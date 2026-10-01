# pgBouncer for the Phase 10 VPS stack (docs/api/migration-to-rest-api.md
# §13.2). A small custom image rather than a third-party one: the userlist
# pgBouncer authenticates against has to be generated from the `pg_password`
# Compose secret at container start (it can't be baked into the image or
# committed to the repo), and doing that with an explicit entrypoint we wrote
# is easier to audit than trusting an unpinned image's own env-var contract.
#
#   docker build -f infra/pgbouncer/Dockerfile -t gezalink-pgbouncer infra/pgbouncer

FROM alpine:3.20
RUN apk add --no-cache pgbouncer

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
USER pgbouncer
ENTRYPOINT ["/entrypoint.sh"]
