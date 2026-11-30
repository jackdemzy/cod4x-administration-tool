import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fc, hostileText, fuzzProperty, FUZZ_SEED } from './support/fuzz.js';

const SEEDS = ['set sv_hostname "x"', 'map mp_crash'];

test('the same seed gives the same inputs', () => {
  const a = fc.sample(hostileText(SEEDS), { seed: 7, numRuns: 50 });
  const b = fc.sample(hostileText(SEEDS), { seed: 7, numRuns: 50 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, fc.sample(hostileText(SEEDS), { seed: 8, numRuns: 50 }));
});

test('hostile text covers empty, control characters, more than 64 KB and __proto__', () => {
  const samples = fc.sample(hostileText(SEEDS), { seed: FUZZ_SEED, numRuns: 1000 });
  assert.ok(samples.includes(''), 'empty input');
  assert.ok(samples.some(s => /[\0\r\n]/.test(s)), 'control characters');
  assert.ok(samples.some(s => s.length > 65536), 'more than 64 KB');
  assert.ok(samples.some(s => s.includes('__proto__')), '__proto__');
  assert.ok(samples.some(s => SEEDS.includes(s)), 'a seed unchanged');
});

test('a failing check names the target, the seed and the counterexample', () => {
  assert.throws(
    () => fuzzProperty('demo target', [hostileText(SEEDS)], text => { if (text.includes('map')) throw new Error('boom'); }, { numRuns: 200 }),
    error => /demo target/.test(error.message) && /FUZZ_SEED=\d+/.test(error.message) && /Counterexample/.test(error.message) && /boom/.test(error.message),
  );
});

test('allowed errors pass, other errors fail', () => {
  const coded = () => { throw Object.assign(new Error('nope'), { code: 'X_INVALID' }); };
  fuzzProperty('allowed', [fc.string()], coded, { numRuns: 20, allowed: error => error.code === 'X_INVALID' });
  assert.throws(() => fuzzProperty('not allowed', [fc.string()], coded, { numRuns: 20, allowed: error => error.code === 'OTHER' }), /not allowed/);
});

test('an input slower than the limit fails as slow input', () => {
  const busy = () => { const end = Date.now() + 30; while (Date.now() < end) { /* spin */ } };
  assert.throws(() => fuzzProperty('slow', [fc.constant('x')], busy, { numRuns: 1, timeLimitMs: 5 }), /slow input/);
});

test('a change to Object.prototype fails the run', () => {
  try {
    assert.throws(() => fuzzProperty('pollution', [fc.constant('x')], () => { Object.prototype.polluted = 1; }, { numRuns: 1 }), /Object\.prototype changed/);
  } finally {
    delete Object.prototype.polluted;
  }
});

test('async checks are supported', async () => {
  await fuzzProperty('async', [fc.string()], async () => {}, { numRuns: 5 });
  await assert.rejects(fuzzProperty('async fail', [fc.constant('a')], async () => { throw new Error('late'); }, { numRuns: 1 }), /async fail/);
});
