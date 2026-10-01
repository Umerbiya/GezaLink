# `infra/env/`

Per-service environment files for `infra/docker-compose.prod.yml`, one per
`env_file:` entry. The `*.env.example` files here are committed and
annotated; the real `*.env` files are not (`.gitignore`: `infra/env/*.env`,
with `*.env.example` explicitly un-ignored).

```bash
for f in api portal scheduler backup; do
  cp "infra/env/$f.env.example" "infra/env/$f.env"
done
# fill each in, then:
chmod 600 infra/env/*.env
```

Each file's header notes which values MUST be byte-identical across
services (`CRON_SECRET` between `api` and `scheduler`; `BETTER_AUTH_SECRET`
between `api` and `portal`; `AUTH_COOKIE_DOMAIN` on both) — a mismatch there
fails silently (every request 401s or every session is rejected) rather than
at boot, so diff the four files against each other before first deploy, not
just against their `.example` templates.
