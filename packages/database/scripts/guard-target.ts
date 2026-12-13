/**
 * Refuses to let a Prisma CLI command that WRITES (db:migrate, db:seed, db:studio) run against
 * anything but an allow-listed local database. Dec-13 R1.2, finding AUD-003.
 *
 * Why the port matters as much as the host: the SSH tunnel to production maps it to
 * localhost:5432, so "the host is localhost" proves nothing. The ports a developer's own
 * databases use are 55432 (infra/docker-compose.dev.yml) and 55433; 5432 is allowed only when
 * the caller says it is a throwaway database (GEZALINK_LOCAL_DB=1, which CI sets).
 *
 * Override, for the rare deliberate case: GEZALINK_ALLOW_REMOTE_PRISMA=<host:port/db>, the exact
 * target (a comma separates several). The error message prints the string to use.
 *
 * `db:migrate:deploy` is deliberately NOT guarded: it is the production release command.
 *
 * The check runs on the EFFECTIVE environment: the shell's variables, then the files the guarded
 * commands themselves load without overriding the shell (packages/database/.env.local, the
 * package's .env that prisma/seed.ts reads through `dotenv/config`, and the root .env that
 * prisma/run-seed.ts reads). A URL that only a file supplies is therefore still judged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseDotenv } from 'dotenv';

export const ALLOWED_LOCAL_PORTS = [55432, 55433] as const;
export const TUNNEL_PORT = 5432;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const URL_VARS = ['DIRECT_URL', 'DATABASE_URL'] as const;

export type Env = Record<string, string | undefined>;

export type Verdict =
  | { ok: true; targets: string[] }
  | { ok: false; problems: string[]; hint: string[] };

interface Target {
  variable: string;
  /** `host:port/db`, never a user name or a password: this is what is printed. */
  label: string;
  hosts: string[];
  port: number;
}

type Parsed = { target: Target } | { problem: string };

function parseTarget(variable: string, raw: string): Parsed {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { problem: `${variable} is not a valid URL` };
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    return { problem: `${variable} is not a postgres:// or postgresql:// URL` };
  }

  // node-postgres lets a query parameter override the URL's own host and port
  // (`postgres://u@good-host/db?host=bad-host`), so every one of them is a candidate.
  const q = url.searchParams;
  const urlHost = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const queryHost = q.get('host')?.toLowerCase() || undefined;
  const queryHostaddr = q.get('hostaddr')?.toLowerCase() || undefined;
  const hosts = [urlHost, queryHost, queryHostaddr].filter((h): h is string => Boolean(h));
  if (hosts.length === 0) return { problem: `${variable} names no host` };

  const portText = q.get('port') || url.port || String(TUNNEL_PORT);
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { problem: `${variable} has an invalid port "${portText}"` };
  }

  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, '')) || q.get('dbname') || '';
  } catch {
    return { problem: `${variable} has an undecodable database name` };
  }

  const shownHost = queryHost ?? urlHost;
  return { target: { variable, label: `${shownHost}:${port}/${database}`, hosts, port } };
}

// A Unix-socket directory (`?host=/var/run/postgresql`) is a local connection by construction.
const isLocalHost = (host: string): boolean => host.startsWith('/') || LOCAL_HOSTS.has(host);

export function checkEnv(env: Env): Verdict {
  const overrides = (env.GEZALINK_ALLOW_REMOTE_PRISMA ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const portOk = (port: number): boolean =>
    (ALLOWED_LOCAL_PORTS as readonly number[]).includes(port) ||
    (port === TUNNEL_PORT && env.GEZALINK_LOCAL_DB === '1');

  const problems: string[] = [];
  const hint: string[] = [];
  const targets: string[] = [];

  for (const variable of URL_VARS) {
    const raw = env[variable]?.trim();
    if (!raw) continue;
    const parsed = parseTarget(variable, raw);
    if ('problem' in parsed) {
      problems.push(parsed.problem);
      continue;
    }
    const { target } = parsed;
    targets.push(target.label);
    if (overrides.includes(target.label)) continue;
    if (target.hosts.every(isLocalHost) && portOk(target.port)) continue;

    const remote = !target.hosts.every(isLocalHost);
    problems.push(
      `${variable} points at ${target.label}: ` +
        (remote
          ? 'not a local host.'
          : target.port === TUNNEL_PORT
            ? 'port 5432 is where the SSH tunnel to production listens.'
            : `port ${target.port} is not an allow-listed local port.`),
    );
    hint.push(`GEZALINK_ALLOW_REMOTE_PRISMA=${target.label}`);
  }

  if (targets.length === 0 && problems.length === 0) {
    problems.push('neither DIRECT_URL nor DATABASE_URL is set, so the target cannot be checked.');
  }
  return problems.length > 0 ? { ok: false, problems, hint } : { ok: true, targets };
}

/** The shell's variables, then each file in turn, none overriding what is already set (dotenv's rule). */
export function loadEffectiveEnv(shell: Env, files: string[]): Env {
  const env: Env = { ...shell };
  for (const file of files) {
    if (!existsSync(file)) continue;
    let values: Record<string, string>;
    try {
      values = parseDotenv(readFileSync(file));
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(values)) {
      if (env[key] === undefined) env[key] = value;
    }
  }
  return env;
}

function main(): void {
  const pkg = resolve(__dirname, '..');
  const env = loadEffectiveEnv(process.env, [
    resolve(pkg, '.env.local'),
    resolve(pkg, '.env'),
    resolve(pkg, '../../.env'),
  ]);
  const verdict = checkEnv(env);
  if (verdict.ok) return;

  const lines = [
    '',
    'Refusing to run: this command writes to its database and the target is not an allow-listed local one.',
    ...verdict.problems.map((p) => `  - ${p}`),
    '',
    `Allowed without an override: a local host on port ${ALLOWED_LOCAL_PORTS.join(' or ')}`,
    `  (infra/docker-compose.dev.yml), or on port ${TUNNEL_PORT} with GEZALINK_LOCAL_DB=1 for a throwaway database.`,
    '',
    'Set DIRECT_URL (and DATABASE_URL) inline to a scratch database, for example:',
    '  DIRECT_URL=postgres://gezalink:devpassword@localhost:55432/scratch pnpm db:migrate',
  ];
  if (verdict.hint.length > 0) {
    lines.push('', 'To run against exactly this target on purpose, name it:', ...verdict.hint.map((h) => `  ${h}`));
  }
  lines.push('');
  process.stderr.write(lines.join('\n'));
  process.exit(1);
}

if (require.main === module) main();
