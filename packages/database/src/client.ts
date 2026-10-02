import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

// Enforce that DB traffic flows through the transaction-mode pgBouncer pooler on
// port 6543. connection_limit=1 is mandatory in serverless-shaped deployments to
// prevent pool exhaustion.
//
// The rule outlives Supabase (see docs/api/migration-to-rest-api.md §1.7). "6543 =
// the pooler, 5432 = direct" started as Supabase's convention and the self-hosted
// VPS keeps it deliberately, so that a connection string carried over from the old
// stack cannot silently change which side of the pooler it lands on. What must NOT
// be dropped after the migration is `?pgbouncer=true`: Prisma uses named prepared
// statements, and under transaction-mode pooling a second statement can arrive on a
// different backend that has never seen the prepare. That surfaces as intermittent
// `prepared statement "s0" does not exist` under load, not at startup — so the
// guard is here rather than in a runbook.
const ensurePoolerUrl = (url: string) => {
  if (process.env.NODE_ENV === 'production') {
    if (!url.includes('pgbouncer=true') || !url.includes(':6543')) {
      throw new Error(
        '[Prisma] FATAL: DATABASE_URL must point at the pgBouncer transaction pooler ' +
        '(port 6543, with ?pgbouncer=true&connection_limit=1). Port 5432 is the direct ' +
        'connection and is reserved for migrations (DIRECT_URL); using it here exhausts ' +
        'the backend connection limit, and omitting pgbouncer=true breaks Prisma prepared ' +
        'statements intermittently under load.'
      );
    }
    if (!url.includes('connection_limit=1')) {
      // Not fatal — but warn loudly so it surfaces in production logs
      console.warn(
        '[Prisma] WARNING: connection_limit=1 is missing from DATABASE_URL. ' +
        'Add it to prevent connection storms in serverless deployments.'
      );
    }
  }
};

const buildClient = (connectionString: string | undefined) => {
  if (!connectionString) {
    const noop = () => Promise.resolve(undefined);
    const arrayOp = () => Promise.resolve([]);
    const countOp = () => Promise.resolve(0);
    const modelProxy = new Proxy({}, {
      get: (_t, method: string) => {
        if (method === 'count') return countOp;
        if (method === 'findMany' || method === 'findUnique' || method === 'findFirst') return arrayOp;
        return noop;
      }
    });
    // `$transaction` has two call signatures and this proxy only ever handled the
    // array form. Handed the *callback* form — which is what the RPC bridge uses,
    // because `SET LOCAL` has to share a transaction with the statement it scopes
    // — it threw `fns.map is not a function`: a TypeError from inside a Proxy,
    // with no mention of DATABASE_URL anywhere in the stack. Both forms are
    // handled now, and the callback form is given a `tx` whose raw-SQL methods
    // answer like the rest of this proxy rather than being undefined.
    const txProxy = new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === '$queryRaw' || prop === '$queryRawUnsafe') return arrayOp;
        if (prop === '$executeRaw' || prop === '$executeRawUnsafe') return countOp;
        return modelProxy;
      }
    });
    return new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === '$queryRaw' || prop === '$queryRawUnsafe') return arrayOp;
        if (prop === '$executeRaw' || prop === '$executeRawUnsafe') return countOp;
        if (prop === '$transaction') {
          return (arg: any) =>
            typeof arg === 'function'
              ? Promise.resolve(arg(txProxy))
              : Promise.all((arg as any[]).map((f: any) => (typeof f === 'function' ? f() : Promise.resolve(f))));
        }
        if (prop === '$disconnect' || prop === '$connect') return noop;
        return modelProxy;
      }
    }) as unknown as PrismaClient;
  }
  ensurePoolerUrl(connectionString);

  // `max: 1` in production was written for the serverless-shaped deployment
  // this codebase no longer has — many short-lived function instances, each
  // needing at most one pooled connection apiece. Phase 7
  // (migration-to-rest-api.md §10) already moved both `apps/api` and
  // `apps/portal` to long-running Node containers, and Phase 10's own
  // runtime verification (phase-10-findings.md §11) is what actually caught
  // that the old value was never updated to match: with `max: 1`, every
  // concurrent request beyond the first one in flight queues for the single
  // connection and only gets it back if whatever is holding it releases in
  // time — in practice, under apps/scheduler's `*/5` tick firing three cron
  // dispatches at once, the 2nd and 3rd always lost that race and hung for
  // the full `connectionTimeoutMillis` before failing, every single time,
  // confirmed by the exact same symptom this comment already describes for
  // dev ("a one-connection pool... cannot service the concurrent queries...
  // Prisma throws 'timeout exceeded when trying to connect'") — the dev
  // case this comment was written for, now also true in production.
  //
  // Both processes are long-running containers now, so both get the same
  // pool size. pgBouncer's `default_pool_size = 25` (infra/pgbouncer/
  // pgbouncer.ini) is the real ceiling this has to fit under, shared across
  // every client that connects to it — 10 here leaves headroom for `api`
  // and `portal` to both run at once with room to spare, not just for one
  // of them alone.
  const isProduction = process.env.NODE_ENV === 'production';

  // ---------------------------------------------------------------------------
  // The session role, set as a connection STARTUP parameter
  // ---------------------------------------------------------------------------
  // `gezalink_app` is `NOINHERIT` and has **zero** direct grants — measured:
  //
  //   has_schema_privilege('gezalink_app','public','USAGE')  → false
  //   information_schema.role_table_grants where grantee=…    → 0 rows
  //
  // It is a *member* of anon/authenticated/service_role but inherits nothing, so a
  // fresh connection cannot read a single table until something switches role.
  // Phase 1 made it that way deliberately (phase-1-findings §1): claims without a
  // matching role must fail closed rather than half-work.
  //
  // The consequence was never followed through, and Phase 3 is where it surfaces.
  // The RPC bridge switches role per transaction, so every mobile route works. But
  // ordinary Prisma model access — `prisma.profile.findUnique(...)`, every portal
  // Server Action, every cron runner, the `job_outbox` drain — switches nothing and
  // fails with `42501 permission denied for schema public`. The Phase 3 gate caught
  // it on `POST /internal/jobs/drain` returning 500.
  //
  // So the session starts as `service_role`, which is the same posture the portal
  // had under Supabase: its Prisma path used the service-role key and RLS did not
  // apply to it. This is parity, not an escalation — and the mobile REST surface
  // never runs here, because `withUser()` switches to `authenticated`/`anon` for
  // every RPC and every direct read.
  //
  // A **startup parameter**, not a `connect`-event `SET ROLE`, exactly as
  // phase-2-findings §2.9 prescribes after `scripts/migrate-auth-users.ts` hit this:
  // nothing can race a query ahead of it. And `SET LOCAL ROLE` inside a transaction
  // reverts to *this* role at commit, which is what keeps `withUser` correct —
  // verified: current_user is `service_role`, `authenticated` inside the
  // transaction, `service_role` again after it.
  //
  // pgBouncer includes `options` in the connection-pool key, so a single constant
  // value is required — do not make this conditional per request or each variant
  // gets its own pool.
  const sessionRole = process.env.DATABASE_SESSION_ROLE ?? 'service_role';
  if (!/^[a-z_][a-z0-9_]*$/.test(sessionRole)) {
    throw new Error(`[Prisma] DATABASE_SESSION_ROLE is not a valid role name: ${sessionRole}`);
  }

  const pool = new Pool({
    connectionString,
    options: `-c role=${sessionRole}`,
    min: 0,
    max: isProduction ? 10 : 15,
    // 0 means "never auto-close an idle connection" (not "release
    // immediately" — pg's own meaning for this option, the opposite of what
    // the old comment here said). Intentional for a long-running container:
    // with `max` now small enough to fit pgBouncer's pool alongside the
    // other process using it, there's no reason to tear a connection down
    // just because it's briefly idle between requests.
    idleTimeoutMillis: isProduction ? 0 : 30_000,
    connectionTimeoutMillis: isProduction ? 10_000 : 30_000,
    allowExitOnIdle: true,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  const adapter = new PrismaPg(pool);

  return new PrismaClient({
    adapter,
    log: [
      { level: 'error',  emit: 'stdout' },
      { level: 'warn',   emit: 'stdout' },
      // Uncomment in staging to catch slow queries:
      // { level: 'query',  emit: 'stdout' },
    ],
  });
};

declare const globalThis: {
  prismaGlobal?: ReturnType<typeof buildClient>;
} & typeof global;

// A shared singleton is correct here: both the portal (Node standalone
// container, Phase 7) and apps/api are long-running Node processes, so one
// pool per process is what we want. Cached on globalThis so dev's module
// hot-reload doesn't leak a new Pool on every edit.
const prisma = (globalThis.prismaGlobal ??= buildClient(process.env.DATABASE_URL));

export default prisma;
