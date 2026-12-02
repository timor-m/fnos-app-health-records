import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));

test('formal FPK packaging refuses missing or incomplete credentials', () => {
  for (const paths of [{}, { FNPACK_KEY_PATH: '/missing/key' }, { FNPACK_CERT_PATH: '/missing/cert' }]) {
    const result = spawnSync('bash', ['scripts/pack-fpk.sh'], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, FNPACK_KEY_PATH: '', FNPACK_CERT_PATH: '', ...paths },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Signed packaging requires/);
    assert.doesNotMatch(result.stdout, /Generated:/);
  }
});

test('missing signing files and invalid flags never fall back to unsigned FPKs', () => {
  for (const args of [[], ['--unsigned'], ['--nosign', '--nosign']]) {
    const result = spawnSync('bash', ['scripts/pack-fpk.sh', ...args], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, FNPACK_KEY_PATH: '/missing/key', FNPACK_CERT_PATH: '/missing/cert' },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, args.length ? /Usage: pack-fpk.sh/ : /Signing key or certificate file is missing/);
    assert.doesNotMatch(result.stdout, /Generated:/);
  }
});
