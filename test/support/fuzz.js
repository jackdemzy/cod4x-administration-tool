// Block 24 phase C: property-based fuzzing with fast-check. Every target gets hostile
// text built from its own valid seeds, a fixed seed so a run can be repeated, a time
// limit per input and a guard against prototype pollution.
//   FUZZ_RUNS=20000 node --test test/fuzz-parsers.test.mjs   longer run
//   FUZZ_SEED=<n>                                             repeat a reported run
// (This file is .js on purpose: OpenSSF Scorecard looks for fast-check imports in .js files.)
import fc from 'fast-check';

export { fc };
export const FUZZ_RUNS = Number(process.env.FUZZ_RUNS) || 500;
export const FUZZ_SEED = Number(process.env.FUZZ_SEED) || 0x24c0d4;
export const FUZZ_TIME_LIMIT_MS = Number(process.env.FUZZ_TIME_LIMIT_MS) || 100;

const SPECIAL = ['\n', '\r', '\r\n', '\0', '\t', ' ', '"', "'", ';', '/', '//', '/*', '*', '\\', '^', '=', ':', '[', ']', '<', '>', '&', '#', '..', '~', '%', 'ÿ', '\ud800', '__proto__', 'constructor'];

function splice(seed, edits) {
  let text = seed;
  for (const [at, remove, insert] of edits) {
    const index = text.length ? at % (text.length + 1) : 0;
    text = text.slice(0, index) + insert + text.slice(index + remove);
  }
  return text;
}

// Strings that start from valid inputs and break them in the ways parsers get wrong.
export function hostileText(seeds, { maxLength = 2048 } = {}) {
  const seed = fc.constantFrom(...seeds);
  const piece = fc.oneof(fc.constantFrom(...SPECIAL), fc.string({ unit: 'binary', maxLength: 8 }));
  return fc.oneof(
    { arbitrary: seed, weight: 2 },
    { arbitrary: fc.tuple(seed, fc.array(fc.tuple(fc.nat(), fc.nat(8), piece), { minLength: 1, maxLength: 6 })).map(([s, e]) => splice(s, e)), weight: 8 },
    { arbitrary: fc.array(fc.oneof(piece, seed), { maxLength: 16 }).map(parts => parts.join('')), weight: 4 },
    { arbitrary: fc.string({ unit: 'binary', maxLength }), weight: 3 },
    { arbitrary: fc.tuple(seed, fc.integer({ min: 1, max: 70_000 })).map(([s, n]) => (s || 'x').repeat(Math.ceil(n / Math.max(1, s.length)) + 1)), weight: 1 },
  );
}

const protoNames = () => Object.getOwnPropertyNames(Object.prototype);

function guard(name, check, { allowed, timeLimitMs }) {
  const before = new Set(protoNames());
  const after = () => {
    const added = protoNames().filter(key => !before.has(key));
    for (const key of added) delete Object.prototype[key];
    if (added.length) throw new Error(`Object.prototype changed: ${added.join(', ')}`);
  };
  const rejectUnless = error => { if (!allowed(error)) throw error; };
  const slow = started => {
    const ms = Date.now() - started;
    if (ms > timeLimitMs) throw new Error(`slow input (${ms} ms, limit ${timeLimitMs} ms)`);
  };
  if (check.constructor.name === 'AsyncFunction') {
    return async (...args) => {
      const started = Date.now();
      try { await check(...args); } catch (error) { rejectUnless(error); }
      slow(started); after();
    };
  }
  return (...args) => {
    const started = Date.now();
    try { check(...args); } catch (error) { rejectUnless(error); }
    slow(started); after();
  };
}

function explain(name, seed, error) {
  const reason = error.cause?.message ? `\nGot error: ${error.cause.message}` : '';
  return new Error(`Fuzz target "${name}" failed (repeat with FUZZ_SEED=${seed}).\n${error.message}${reason}`, { cause: error });
}

// Runs `check` on generated inputs. Errors for which `allowed(error)` is true are expected
// rejections; anything else, a slow input or a prototype change fails the test.
export function fuzzProperty(name, arbitraries, check, { numRuns = FUZZ_RUNS, seed = FUZZ_SEED, timeLimitMs = FUZZ_TIME_LIMIT_MS, allowed = () => false } = {}) {
  const wrapped = guard(name, check, { allowed, timeLimitMs });
  const params = { numRuns, seed };
  if (check.constructor.name === 'AsyncFunction') {
    return fc.assert(fc.asyncProperty(...arbitraries, wrapped), params).catch(error => { throw explain(name, seed, error); });
  }
  try { fc.assert(fc.property(...arbitraries, wrapped), params); } catch (error) { throw explain(name, seed, error); }
  return undefined;
}
