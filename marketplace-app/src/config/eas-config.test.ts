import { describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs';
import * as path from 'node:path';

// The R6.2 (AUD-021) guard: a production profile that cannot say where the API is, or that points
// at a retired host, must fail. The script is plain CommonJS so CI can run it without a build.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkEasConfig, parseEnvList } = require('../../scripts/check-eas-config.cjs') as {
  checkEasConfig: (eas: unknown, options?: { remoteEnv?: Record<string, Record<string, string | null>> }) => string[];
  parseEnvList: (out: string) => Record<string, string | null>;
};

const good = {
  build: {
    production: {
      autoIncrement: true,
      environment: 'production',
      env: { EXPO_PUBLIC_MEDIA_CDN_BASE: 'https://cdn.gezalink.et' },
    },
  },
};
const remoteOk = { production: { EXPO_PUBLIC_API_BASE_URL: 'https://api.gezalink.et' } };

describe('checkEasConfig', () => {
  it('passes when the API URL is an https EAS variable', () => {
    expect(checkEasConfig(good, { remoteEnv: remoteOk })).toEqual([]);
  });

  it('fails a production profile with no API URL anywhere', () => {
    const problems = checkEasConfig(good);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/EXPO_PUBLIC_API_BASE_URL is not set/);
  });

  it('fails when EAS lists the variable but the production environment lacks it', () => {
    expect(checkEasConfig(good, { remoteEnv: { production: { OTHER: 'x' } } })).toHaveLength(1);
  });

  it('accepts a value pinned in the profile env', () => {
    const eas = structuredClone(good);
    (eas.build.production.env as Record<string, string>).EXPO_PUBLIC_API_BASE_URL = 'https://api.gezalink.et';
    expect(checkEasConfig(eas)).toEqual([]);
  });

  it.each([
    'http://api.gezalink.et',
    'https://localhost:4000',
    'https://192.168.1.4:4000',
    'https://gezalink-api.oubi539.workers.dev',
    'not a url',
  ])('rejects the API URL %s', (url) => {
    expect(checkEasConfig(good, { remoteEnv: { production: { EXPO_PUBLIC_API_BASE_URL: url } } })).toHaveLength(1);
  });

  it('accepts a name-only (hidden value) listing', () => {
    expect(checkEasConfig(good, { remoteEnv: { production: { EXPO_PUBLIC_API_BASE_URL: null } } })).toEqual([]);
  });

  it('rejects a workers.dev value in any profile and a missing production profile', () => {
    const bad = { build: { preview: { env: { EXPO_PUBLIC_WEB_BASE_URL: 'https://x.oubi539.workers.dev' } } } };
    const problems = checkEasConfig(bad);
    expect(problems.some((p) => /production" is missing/.test(p))).toBe(true);
    expect(problems.some((p) => /preview: EXPO_PUBLIC_WEB_BASE_URL/.test(p))).toBe(true);
  });

  it('requires autoIncrement on production', () => {
    const eas = structuredClone(good);
    eas.build.production.autoIncrement = false;
    expect(checkEasConfig(eas, { remoteEnv: remoteOk }).some((p) => /autoIncrement/.test(p))).toBe(true);
  });

  it('reads the environment the profile names', () => {
    const eas = structuredClone(good);
    eas.build.production.environment = 'preview';
    expect(checkEasConfig(eas, { remoteEnv: remoteOk })).toHaveLength(1);
  });
});

describe('the committed eas.json', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'eas.json'), 'utf8'));

  it('is safe once EAS holds the production API URL', () => {
    expect(checkEasConfig(eas, { remoteEnv: remoteOk })).toEqual([]);
  });

  it('names an EAS environment for every profile and carries no dead variable', () => {
    for (const [name, profile] of Object.entries<Record<string, unknown>>(eas.build)) {
      expect(profile.environment).toBe(name);
      expect(Object.keys(profile.env as object)).not.toContain('EXPO_PUBLIC_WEB_BASE_URL');
    }
  });

  it('has no stale copy at the repository root', () => {
    expect(fs.existsSync(path.join(__dirname, '..', '..', '..', 'eas.json'))).toBe(false);
  });
});

describe('parseEnvList', () => {
  it('reads NAME=value lines and treats a bare name as hidden', () => {
    expect(parseEnvList('EXPO_PUBLIC_API_BASE_URL=https://api.gezalink.et\nSECRET_KEY\nNOTE: hi\n')).toEqual({
      EXPO_PUBLIC_API_BASE_URL: 'https://api.gezalink.et',
      SECRET_KEY: null,
    });
  });
});
