// node:test (run by `pnpm --filter @Gezalink/database test`); every URL here is fake.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkEnv, loadEffectiveEnv } from './guard-target';

const direct = (url: string, extra: Record<string, string> = {}) => ({ DIRECT_URL: url, ...extra });

describe('guard-target: refused', () => {
  it('localhost:5432 (the production SSH tunnel)', () => {
    const v = checkEnv(direct('postgresql://u:p@localhost:5432/prod'));
    assert.equal(v.ok, false);
    assert.match(String(!v.ok && v.problems[0]), /SSH tunnel/);
  });

  it('a URL with no port is port 5432', () => {
    assert.equal(checkEnv(direct('postgresql://u@localhost/kiraylink?host=/var/run/postgresql')).ok, false);
  });

  it('a remote host, even on an allow-listed port', () => {
    assert.equal(checkEnv(direct('postgresql://u:p@db.example.com:55432/x')).ok, false);
  });

  it('the pgBouncer port', () => {
    assert.equal(checkEnv(direct('postgresql://u:p@localhost:6543/x?pgbouncer=true')).ok, false);
  });

  it('GEZALINK_LOCAL_DB other than exactly 1', () => {
    assert.equal(checkEnv(direct('postgresql://u@localhost:5432/x', { GEZALINK_LOCAL_DB: 'true' })).ok, false);
  });

  it('one bad URL among good ones', () => {
    const v = checkEnv({
      DIRECT_URL: 'postgresql://u@localhost:55432/x',
      DATABASE_URL: 'postgresql://u@localhost:5432/x',
    });
    assert.equal(v.ok, false);
  });

  it('a host or port hidden in the query string', () => {
    assert.equal(checkEnv(direct('postgresql://u@localhost:55432/x?host=db.example.com')).ok, false);
    assert.equal(checkEnv(direct('postgresql://u@localhost:55432/x?hostaddr=10.0.0.5')).ok, false);
    assert.equal(checkEnv(direct('postgresql://u@localhost:55432/x?port=5432')).ok, false);
  });

  it('missing, empty, malformed or non-postgres URLs', () => {
    assert.equal(checkEnv({}).ok, false);
    assert.equal(checkEnv(direct('   ')).ok, false);
    assert.equal(checkEnv(direct('not a url')).ok, false);
    assert.equal(checkEnv(direct('mysql://u@localhost:55432/x')).ok, false);
    assert.equal(checkEnv(direct('postgresql://u@localhost:99999/x')).ok, false);
  });

  it('never prints a password', () => {
    const v = checkEnv(direct('postgresql://u:hunter2@localhost:5432/prod'));
    assert.equal(JSON.stringify(v).includes('hunter2'), false);
  });
});

describe('guard-target: allowed', () => {
  it('localhost:55432 and :55433', () => {
    assert.equal(checkEnv(direct('postgres://gezalink:devpassword@localhost:55432/scratch')).ok, true);
    assert.equal(checkEnv(direct('postgres://gezalink:devpassword@127.0.0.1:55433/scratch')).ok, true);
    assert.equal(checkEnv(direct('postgres://u@[::1]:55432/scratch')).ok, true);
  });

  it('port 5432 only with GEZALINK_LOCAL_DB=1 (the CI service container)', () => {
    const url = 'postgresql://postgres:postgres@localhost:5432/gezalink_lh';
    assert.equal(checkEnv(direct(url, { GEZALINK_LOCAL_DB: '1' })).ok, true);
  });

  it('both URLs are judged', () => {
    const v = checkEnv({
      DIRECT_URL: 'postgresql://u@localhost:55432/x',
      DATABASE_URL: 'postgresql://u@localhost:55432/x',
    });
    assert.deepEqual(v.ok && v.targets, ['localhost:55432/x', 'localhost:55432/x']);
  });

  it('only DATABASE_URL set', () => {
    assert.equal(checkEnv({ DATABASE_URL: 'postgresql://u@localhost:55432/x' }).ok, true);
  });

  it('a Unix-socket directory on an allow-listed port', () => {
    assert.equal(checkEnv(direct('postgresql://u@localhost:55432/x?host=/var/run/postgresql')).ok, true);
  });
});

describe('guard-target: override', () => {
  const tunnel = 'postgresql://u:p@localhost:5432/prod';

  it('is honoured when it names the exact target', () => {
    const v = checkEnv(direct(tunnel, { GEZALINK_ALLOW_REMOTE_PRISMA: 'localhost:5432/prod' }));
    assert.equal(v.ok, true);
  });

  it('covers a remote host', () => {
    const v = checkEnv(
      direct('postgresql://u@db.example.com:5433/app', { GEZALINK_ALLOW_REMOTE_PRISMA: 'db.example.com:5433/app' }),
    );
    assert.equal(v.ok, true);
  });

  it('does not cover a different database, port or host', () => {
    for (const named of ['localhost:5432/other', 'localhost:5433/prod', 'example.com:5432/prod', '1', 'true', '*']) {
      assert.equal(checkEnv(direct(tunnel, { GEZALINK_ALLOW_REMOTE_PRISMA: named })).ok, false, named);
    }
  });

  it('must name every target that needs it', () => {
    const env = {
      DIRECT_URL: 'postgresql://u@localhost:5432/prod',
      DATABASE_URL: 'postgresql://u@localhost:6543/prod?pgbouncer=true',
    };
    assert.equal(checkEnv({ ...env, GEZALINK_ALLOW_REMOTE_PRISMA: 'localhost:5432/prod' }).ok, false);
    assert.equal(
      checkEnv({ ...env, GEZALINK_ALLOW_REMOTE_PRISMA: 'localhost:5432/prod, localhost:6543/prod' }).ok,
      true,
    );
  });

  it('suggests the exact string to set', () => {
    const v = checkEnv(direct(tunnel));
    assert.deepEqual(!v.ok && v.hint, ['GEZALINK_ALLOW_REMOTE_PRISMA=localhost:5432/prod']);
  });
});

describe('guard-target: loadEffectiveEnv', () => {
  it('a URL that only a file supplies is judged, and the shell wins over a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-target-'));
    try {
      const local = join(dir, '.env.local');
      const pkg = join(dir, '.env');
      writeFileSync(local, 'DIRECT_URL=postgresql://u@localhost:55432/from_local\n');
      writeFileSync(pkg, 'DIRECT_URL=postgresql://u@localhost:5432/from_pkg\nDATABASE_URL=postgresql://u@localhost:5432/from_pkg\n');

      const fromFiles = loadEffectiveEnv({}, [local, pkg, join(dir, 'missing.env')]);
      assert.equal(fromFiles.DIRECT_URL, 'postgresql://u@localhost:55432/from_local');
      // DATABASE_URL came only from the file, and it is the tunnel port: refused.
      assert.equal(checkEnv(fromFiles).ok, false);

      const shellWins = loadEffectiveEnv({ DIRECT_URL: 'postgresql://u@localhost:55433/shell' }, [local, pkg]);
      assert.equal(shellWins.DIRECT_URL, 'postgresql://u@localhost:55433/shell');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
