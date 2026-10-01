# Nightly full dump + 5-minute WAL shipping, offsite to R2 (docs/api/
# migration-to-rest-api.md §13.4). "Supabase did this for us. It is now our
# job, and an untested backup is not a backup."
#
#   docker build -f infra/backup/Dockerfile -t gezalink-backup infra/backup
#
# Based on postgres:17-alpine, not plain alpine: pg_dump has to match the
# server's major version exactly (17, per the same constraint documented in
# provision-selfhost-db.sh — a mismatched client fails on the \restrict /
# \unrestrict meta-commands 17's dumps open with), and Alpine's own package
# index does not reliably carry a postgresql17-client package. The official
# image already bundles the right pg_dump/pg_restore/psql; this just adds the
# two tools they don't.
FROM postgres:17-alpine
RUN apk add --no-cache bash rclone tzdata

COPY run.sh backup-full.sh sync-wal.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh

CMD ["run.sh"]
