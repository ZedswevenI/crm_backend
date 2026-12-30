import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const load = (env) =>
  execFileSync(process.execPath, ['--input-type=module', '-e', "const s = await import('./src/config/secrets.js'); console.log(JSON.stringify(s))"], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, stdio: ['ignore', 'pipe', 'ignore']
  });

test('login keys from .env are used as they are', () => {
  const env = { JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), JWT_SECRET: 'c'.repeat(40) };
  const s = JSON.parse(load(env));
  assert.deepEqual([s.ACCESS_SECRET, s.REFRESH_SECRET, s.RESET_SECRET], Object.values(env));
});

test('a missing or short key becomes a different random one at each start', () => {
  const [a, b] = [JSON.parse(load({ JWT_ACCESS_SECRET: 'short' })), JSON.parse(load({}))];
  const all = [...Object.values(a), ...Object.values(b)];
  assert.equal(new Set(all).size, 6);
  assert.ok(all.every((k) => k.length === 64));
});

test('no login key is written in the code', () => {
  for (const f of ['src/helpers/auth.helper.js', 'src/middlewares/auth.js', 'src/controller/user.controller.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /SECRET\s*\|\|\s*['"`]/);
  }
});
