# `infra/secrets/`

Docker Compose secrets for `infra/docker-compose.prod.yml`. Both files below
are read by the `postgres`/`pgbouncer` services at container start and are
**never committed** — see the repo `.gitignore` (`infra/secrets/*`, with this
README explicitly un-ignored).

| File | Consumed by | Contents |
|---|---|---|
| `pg_password` | `postgres` (`POSTGRES_PASSWORD_FILE`), `infra/backup/*.sh` (`BACKUP_DATABASE_URL`) | the `postgres` superuser's password |
| `gezalink_app_password` | `pgbouncer`'s entrypoint (hashed into `userlist.txt`) | `gezalink_app`'s password — must be byte-identical to what `infra/scripts/provision-selfhost-db.sh` was run with (`SELFHOST_APP_PASSWORD`), or every connection through pgBouncer fails auth |

Create both before first `docker compose up`. `-hex`, not `-base64`: both
passwords end up interpolated raw (never percent-encoded) into a
`postgres://user:PASSWORD@host` URL in `infra/env/*.env` and on
`provision-selfhost-db.sh`'s command line — `-base64`'s alphabet includes
`/`, `+` and `=`, any of which breaks that URL's parsing the moment it's
generated (found while actually standing the stack up: a `/` in the
password split the connection string and every service failed to connect).
`-hex` can't produce any of them.

```bash
openssl rand -hex 24 > infra/secrets/pg_password
openssl rand -hex 24 > infra/secrets/gezalink_app_password
chmod 600 infra/secrets/pg_password infra/secrets/gezalink_app_password
```

`gezalink_app`'s password has to reach three places and all three must match:
this file, `DATABASE_URL`/`DIRECT_URL` in `infra/env/{api,portal}.env`, and
the `SELFHOST_APP_PASSWORD` given to `provision-selfhost-db.sh` when the
database was provisioned. A mismatch fails closed (every request 401s from
pgBouncer's auth check) rather than open, but it is still an outage — rotate
by updating all three together, not one at a time.
