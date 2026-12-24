import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fc, hostileText, fuzzProperty, envInteger, FUZZ_SEED } from './support/fuzz.js';

const SEEDS = ['set sv_hostname "x"', 'map mp_crash'];

test('environment numbers: 0 is a real seed, junk falls back', async () => {
  assert.equal(envInteger('0', 7), 0);
  assert.equal(envInteger('-3', 7), -3);
  assert.equal(envInteger(undefined, 7), 7);
  assert.equal(envInteger('', 7), 7);
  assert.equal(envInteger('abc', 7), 7);
  assert.equal(envInteger('1.5', 7), 7);
  assert.equal(envInteger('0', 500, 1), 500);
  assert.equal(envInteger('20000', 500, 1), 20000);
});

test('the same seed gives the same inputs', async () => {
  const a = await fc.sample(hostileText(SEEDS), { seed: 7, numRuns: 50 });
  const b = await fc.sample(hostileText(SEEDS), { seed: 7, numRuns: 50 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, await fc.sample(hostileText(SEEDS), { seed: 8, numRuns: 50 }));
});

test('hostile text covers empty, control characters, more than 64 KB and __proto__', async () => {
  const samples = await fc.sample(hostileText(SEEDS), { seed: FUZZ_SEED, numRuns: 1000 });
  assert.ok(samples.includes(''), 'empty input');
  assert.ok(samples.some(s => /[\0\r\n]/.test(s)), 'control characters');
  assert.ok(samples.some(s => s.length > 65536), 'more than 64 KB');
  assert.ok(samples.some(s => s.includes('__proto__')), '__proto__');
  assert.ok(samples.some(s => SEEDS.includes(s)), 'a seed unchanged');
});

test('a failing check names the target, the seed and the counterexample', async () => {
  await assert.rejects(
    fuzzProperty('demo target', [hostileText(SEEDS)], text => { if (text.includes('map')) throw new Error('boom'); }, { numRuns: 200 }),
    error => /demo target/.test(error.message) && /FUZZ_SEED=\d+/.test(error.message) && /Counterexample/.test(error.message) && /boom/.test(error.message),
  );
});

test('allowed errors pass, other errors fail', async () => {
  const coded = () => { throw Object.assign(new Error('nope'), { code: 'X_INVALID' }); };
  await fuzzProperty('allowed', [fc.string()], coded, { numRuns: 20, allowed: error => error.code === 'X_INVALID' });
  await assert.rejects(fuzzProperty('not allowed', [fc.string()], coded, { numRuns: 20, allowed: error => error.code === 'OTHER' }), /not allowed/);
});

test('an input slower than the limit fails as slow input', async () => {
  // Spins until 40 ms of CPU time are used (the guard measures CPU time). A 30 ms wall-clock spin failed
  // on the Windows runner under load: the process got almost no CPU in that window, so it measured < 5 ms.
  const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
  const busy = () => { const end = cpu() + 40; while (cpu() < end) { /* spin */ } };
  await assert.rejects(fuzzProperty('slow', [fc.constant('x')], busy, { numRuns: 1, timeLimitMs: 5 }), /slow input/);
});

test('a change to a built-in prototype fails the run and is undone', async () => {
  const original = Array.prototype.includes;
  await assert.rejects(fuzzProperty('pollution', [fc.constant('x')], () => { Object.prototype.polluted = 1; }, { numRuns: 1 }), /Object\.prototype changed: polluted/);
  assert.equal(Object.prototype.polluted, undefined);
  await assert.rejects(fuzzProperty('overwrite', [fc.constant('x')], () => { Array.prototype.includes = () => true; }, { numRuns: 1 }), /changed: includes/);
  assert.equal(Array.prototype.includes, original);
  await assert.rejects(fuzzProperty('read-only', [fc.constant('x')], () => { Object.defineProperty(Array.prototype, 'includes', { writable: false }); }, { numRuns: 1 }), /changed: includes/);
  assert.equal(Object.getOwnPropertyDescriptor(Array.prototype, 'includes').writable, true);
  // Deleting the helpers the restore could have used must not break the restore.
  const ownCheck = Object.prototype.hasOwnProperty, push = Array.prototype.push;
  await assert.rejects(fuzzProperty('delete helpers', [fc.constant('x')], () => { delete Object.prototype.hasOwnProperty; delete Array.prototype.push; }, { numRuns: 1 }), /changed: .*hasOwnProperty/);
  assert.equal(Object.prototype.hasOwnProperty, ownCheck);
  assert.equal(Array.prototype.push, push);
  const iterator = Array.prototype[Symbol.iterator];
  await assert.rejects(fuzzProperty('delete iterator', [fc.constant('x')], () => { delete Array.prototype[Symbol.iterator]; }, { numRuns: 1 }), /changed: Symbol\(Symbol\.iterator\)/);
  assert.equal(Array.prototype[Symbol.iterator], iterator);
  await assert.rejects(fuzzProperty('descriptor field', [fc.constant('x')], () => { Object.defineProperty(Array.prototype, 'includes', { writable: false }); Object.prototype.get = () => 1; }, { numRuns: 1 }), /changed: .*includes/);
  assert.equal(Object.prototype.get, undefined);
  assert.equal(Object.getOwnPropertyDescriptor(Array.prototype, 'includes').writable, true);
  const marker = Symbol('marker');
  await assert.rejects(fuzzProperty('symbol', [fc.constant('x')], () => { Object.prototype[marker] = 1; }, { numRuns: 1 }), /changed/);
  assert.equal(Object.prototype[marker], undefined);
  await assert.rejects(fuzzProperty('delete', [fc.constant('x')], () => { delete Array.prototype.includes; }, { numRuns: 1 }), /changed: includes/);
  assert.equal(Array.prototype.includes, original);
  await assert.rejects(fuzzProperty('pollution then error', [fc.constant('x')], () => { Object.prototype.polluted2 = 1; throw new Error('late'); }, { numRuns: 1 }), /late/);
  assert.equal(Object.prototype.polluted2, undefined);
});

test('a sync check that returns a promise is refused', async () => {
  await assert.rejects(fuzzProperty('promise', [fc.constant('x')], () => Promise.resolve(), { numRuns: 1 }), /declare it as an async function/);
});

test('hugeLength bounds the size-limit inputs and 0 turns them off', async () => {
  const small = await fc.sample(hostileText(['ab'], { maxLength: 16, hugeLength: 0 }), { seed: 1, numRuns: 500 });
  assert.ok(small.every(s => s.length <= 16 * 10 + 64), Math.max(...small.map(s => s.length)));
  const big = await fc.sample(hostileText(['ab'], { hugeLength: 300_000 }), { seed: 1, numRuns: 1000 });
  assert.ok(big.some(s => s.length > 262_144));
});

test('an async check that never settles fails at the time limit', async () => {
  await assert.rejects(fuzzProperty('hang', [fc.constant('a')], async () => { await new Promise(() => {}); }, { numRuns: 1, timeLimitMs: 50 }), /hang/);
});

test('async checks are supported', async () => {
  await fuzzProperty('async', [fc.string()], async () => {}, { numRuns: 5 });
  await assert.rejects(fuzzProperty('async fail', [fc.constant('a')], async () => { throw new Error('late'); }, { numRuns: 1 }), /async fail/);
});
