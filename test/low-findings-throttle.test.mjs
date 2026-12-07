import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LoginThrottle } from '../lib/login-throttle.mjs';
import { readThrottleState, throttleStateWriter } from '../lib/throttle-state.mjs';

// Native security check 2026-12-07, low finding 4: the brakes survive a restart.
test('snapshot and restore keep a lock and the failures inside the window, and drop what ran out', () => {
  let now = 1_000_000_000;
  const first = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000, now: () => now });
  for (let i = 0; i < 3; i++) first.fail('loopback|owner');
  first.fail('loopback|other');
  const second = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000, now: () => now });
  assert.equal(second.restore(JSON.parse(JSON.stringify(first.snapshot()))), 2);
  assert.equal(second.check('loopback|owner').locked, true);
  second.fail('loopback|other'); second.fail('loopback|other');
  assert.equal(second.check('loopback|other').locked, true, 'restored failures still count');
  now += 121_000;
  assert.equal(second.check('loopback|owner').locked, false);
  assert.deepEqual(second.snapshot(), []);
});

test('restore never trusts a lock longer than configured, nor malformed entries', () => {
  const now = 5_000_000;
  const throttle = new LoginThrottle({ lockMs: 60_000, now: () => now });
  assert.equal(throttle.restore([['a', { failures: [], lockedUntil: now + 10 * 365 * 864e5 }], ['b', null], [7, {}], 'x', ['c', { failures: ['x', Infinity], lockedUntil: 'y' }]]), 1);
  assert.equal(throttle.check('a').retryAfterMs, 60_000);
  assert.equal(throttle.restore('nonsense'), 0);
});

test('onChange fires on a failure and on a success that cleared an entry, not otherwise', () => {
  let changes = 0;
  const throttle = new LoginThrottle({ onChange: () => { changes++; } });
  throttle.succeed('none');
  assert.equal(changes, 0);
  throttle.fail('k');
  throttle.succeed('k');
  assert.equal(changes, 2);
  const broken = new LoginThrottle({ onChange: () => { throw new Error('x'); } });
  assert.doesNotThrow(() => broken.fail('k'));
});

test('the state file is written 0600, collapses parallel saves, and a damaged file reads as empty', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cod4x-throttle-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'security', 'auth-throttle.json');
  const login = new LoginThrottle({ maxFailures: 2 });
  const save = throttleStateWriter(file, { login });
  login.fail('loopback|owner'); login.fail('loopback|owner');
  await Promise.all([save(), save(), save()]);
  const state = await readThrottleState(file);
  assert.equal(state.login.length, 1);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual((await fs.readdir(path.dirname(file))).sort(), ['auth-throttle.json'], 'no temporary file left');
  await fs.writeFile(file, '{');
  assert.deepEqual(await readThrottleState(file), {});
  assert.deepEqual(await readThrottleState(path.join(root, 'missing.json')), {});
  const errors = [];
  const failing = throttleStateWriter(path.join(file, 'not-a-dir', 'x.json'), { login }, { onError: error => errors.push(error.code) });
  await failing();
  assert.equal(errors.length, 1);
});
