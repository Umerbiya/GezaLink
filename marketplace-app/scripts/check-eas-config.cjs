#!/usr/bin/env node
/**
 * Fails when an EAS build profile could produce a broken binary (dec-13 R6.2, AUD-021).
 *
 * eas.json is strict JSON and eas-cli rejects unknown keys, so it cannot carry a comment. The
 * rules live here instead.
 *
 * WHERE EXPO_PUBLIC_API_BASE_URL COMES FROM
 *   Not from eas.json. It is an EAS environment variable, one value per environment
 *   (expo.dev -> project -> Environment variables, or `eas env:create --environment production`).
 *   Each build profile in eas.json names its environment (`"environment": "production"`), so a
 *   `production` build reads the `production` values. The app throws at start-up without it
 *   (src/lib/api.ts, src/lib/auth-client.ts), so a binary built without it opens to a crash.
 *   It is public by design (inlined into the bundle): use plain-text visibility.
 *
 * WHAT THIS CHECK DOES
 *   1. Static, always: reads eas.json and checks every profile (see `checkEasConfig`).
 *   2. For `production`: EXPO_PUBLIC_API_BASE_URL must be an https URL that is not a loopback,
 *      private or workers.dev host. It is taken from the profile's own `env`, and otherwise from
 *      the EAS environment variables (`eas env:list production`), which needs EXPO_TOKEN
 *      (a repository secret in CI). With neither, the check FAILS: it cannot prove the build is
 *      safe, and a silent pass is how the dead workers.dev host got shipped.
 *
 * Usage (from marketplace-app): node scripts/check-eas-config.cjs [path/to/eas.json]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const API_VAR = 'EXPO_PUBLIC_API_BASE_URL';
const CDN_VAR = 'EXPO_PUBLIC_MEDIA_CDN_BASE';
/** Profiles that go to a store or testers, so need the same guarantees. */
const REQUIRED_PROFILES = ['production'];
/** Variables with no reader in the app; they must not come back (EXPO_PUBLIC_WEB_BASE_URL is read only for its default). */
const DEAD_HOST_PATTERN = /workers\.dev/i;

function problemWithUrl(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return `${name} is not a URL: ${JSON.stringify(value)}`;
  }
  if (url.protocol !== 'https:') return `${name} must be https, got ${url.protocol}//`;
  const host = url.hostname;
  if (
    host === 'localhost' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '::1' ||
    host.endsWith('.local')
  ) {
    return `${name} points at a local or private host (${host})`;
  }
  if (DEAD_HOST_PATTERN.test(host)) return `${name} points at a workers.dev host (${host}), which is retired`;
  return null;
}

/**
 * @param {object} easJson parsed eas.json
 * @param {{ remoteEnv?: Record<string, Record<string, string | null>> }} [options]
 *   remoteEnv: EAS environment name -> variable name -> value (null when only the name is known).
 * @returns {string[]} one message per problem; empty means the config is safe to build
 */
function checkEasConfig(easJson, options = {}) {
  const problems = [];
  const remoteEnv = options.remoteEnv ?? {};
  const profiles = (easJson && easJson.build) || {};

  for (const required of REQUIRED_PROFILES) {
    if (!profiles[required]) problems.push(`build profile "${required}" is missing from eas.json`);
  }

  for (const [name, profile] of Object.entries(profiles)) {
    const env = profile.env || {};
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === 'string' && DEAD_HOST_PATTERN.test(value)) {
        problems.push(`${name}: ${key} points at a workers.dev host, which is retired`);
      }
    }
    if (env[CDN_VAR] !== undefined) {
      const issue = problemWithUrl(`${name}: ${CDN_VAR}`, env[CDN_VAR]);
      if (issue) problems.push(issue);
    }
    if (env[API_VAR] !== undefined) {
      const issue = problemWithUrl(`${name}: ${API_VAR}`, env[API_VAR]);
      if (issue) problems.push(issue);
    }
  }

  for (const name of REQUIRED_PROFILES) {
    const profile = profiles[name];
    if (!profile) continue;
    if (profile.autoIncrement !== true) {
      problems.push(`${name}: autoIncrement must stay true (the store rejects a repeated build number)`);
    }
    const environment = profile.environment || name;
    const inline = profile.env && profile.env[API_VAR];
    const remote = remoteEnv[environment] && remoteEnv[environment][API_VAR];
    if (inline !== undefined) continue; // validated above
    if (remote === undefined) {
      problems.push(
        `${name}: ${API_VAR} is not set. Set it as an EAS environment variable for "${environment}" ` +
          `(eas env:create --environment ${environment}) or in the profile's env; the app crashes at start-up without it`,
      );
    } else if (remote !== null) {
      const issue = problemWithUrl(`${name}: ${API_VAR} (EAS "${environment}")`, remote);
      if (issue) problems.push(issue);
    }
  }
  return problems;
}

/** Parses `eas env:list --format short` output: `NAME=value` per line (sensitive values are hidden). */
function parseEnvList(output) {
  const vars = {};
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^([A-Z][A-Z0-9_]*)(?:\s*=\s*(.*))?$/.exec(line);
    if (!m) continue;
    const value = m[2] === undefined ? null : m[2].replace(/^["']|["']$/g, '');
    vars[m[1]] = value === '' || value === '***' || value === '*****' ? null : value;
  }
  return vars;
}

function loadRemoteEnv(easJson) {
  const remoteEnv = {};
  if (!process.env.EXPO_TOKEN) return { remoteEnv, note: 'EXPO_TOKEN not set: EAS environment variables were not read.' };
  const wanted = new Set(
    REQUIRED_PROFILES.map((name) => (easJson.build && easJson.build[name] && easJson.build[name].environment) || name),
  );
  for (const environment of wanted) {
    const out = execFileSync('npx', ['--yes', 'eas-cli@latest', 'env:list', environment, '--format', 'short', '--non-interactive'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    remoteEnv[environment] = parseEnvList(out);
  }
  return { remoteEnv, note: null };
}

function main() {
  const file = path.resolve(process.argv[2] || 'eas.json');
  const easJson = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { remoteEnv, note } = loadRemoteEnv(easJson);
  const problems = checkEasConfig(easJson, { remoteEnv });
  if (note) console.log(`note: ${note}`);
  if (problems.length > 0) {
    console.error(`eas.json check FAILED (${file}):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`eas.json check passed (${file})`);
}

module.exports = { checkEasConfig, parseEnvList };

if (require.main === module) main();
