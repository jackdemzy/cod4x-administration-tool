// Block 24 phase C: property-based fuzzing with fast-check. Every target gets hostile
// text built from its own valid seeds, a fixed seed so a run can be repeated, a time
// limit per input and a guard against prototype pollution.
//   FUZZ_RUNS=20000 node --test test/fuzz-parsers.test.mjs   longer run
//   FUZZ_SEED=<n>                                             repeat a reported run
// (This file is .js on purpose: OpenSSF Scorecard looks for fast-check imports in .js files.)
import * as fc from 'fast-check';

// User plus system CPU time of this process in milliseconds.
const cpuMs = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

export { fc };
// An unset, empty or non-integer value (or one below `min`) falls back; 0 is a valid seed.
export function envInteger(value, fallback, min = -Infinity) {
  if (value === undefined || String(value).trim() === '') return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number >= min ? number : fallback;
}
export const FUZZ_RUNS = envInteger(process.env.FUZZ_RUNS, 500, 1);
export const FUZZ_SEED = envInteger(process.env.FUZZ_SEED, 0x24c0d4);
// Generous on purpose: the clock also counts GC pauses and a busy CI runner. The limit is
// there to catch catastrophic (super-linear) inputs, which take seconds, not milliseconds.
export const FUZZ_TIME_LIMIT_MS = envInteger(process.env.FUZZ_TIME_LIMIT_MS, 1000, 1);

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
// `maxLength` bounds the random parts; `hugeLength` is the size of the repeated-seed inputs
// that probe size limits (0 turns them off).
export function hostileText(seeds, { maxLength = 2048, hugeLength = 70_000 } = {}) {
  const seed = fc.constantFrom(...seeds);
  const piece = fc.oneof(fc.constantFrom(...SPECIAL), fc.string({ unit: 'binary', maxLength: 8 }));
  const huge = fc.tuple(seed, fc.integer({ min: 1, max: Math.max(1, hugeLength) }))
    .map(([s, n]) => (s || 'x').repeat(Math.ceil(n / Math.max(1, s.length)) + 1));
  return fc.oneof(
    { arbitrary: seed, weight: 2 },
    { arbitrary: fc.tuple(seed, fc.array(fc.tuple(fc.nat(), fc.nat(8), piece), { minLength: 1, maxLength: 6 })).map(([s, e]) => splice(s, e)), weight: 8 },
    { arbitrary: fc.array(fc.oneof(piece, seed), { maxLength: 16 }).map(parts => parts.join('')), weight: 4 },
    { arbitrary: fc.string({ unit: 'binary', maxLength }), weight: 3 },
    ...(hugeLength > 0 ? [{ arbitrary: huge, weight: 1 }] : []),
  );
}

// Snapshot of the built-in prototypes: every own key (strings and symbols) and its descriptor.
const PROTOTYPES = [Object.prototype, Array.prototype, String.prototype, Function.prototype];
// Value, accessors and all three flags: a check that only makes a built-in read-only is a change too.
const FIELDS = ['value', 'get', 'set', 'writable', 'enumerable', 'configurable'];
// The restore must not depend on anything a check can change (it may delete
// Object.prototype.hasOwnProperty, Array.prototype.push or Array.prototype[Symbol.iterator], or
// add Object.prototype.get). So it uses intrinsics captured here, index loops, no iterators or
// destructuring, and null-prototype records that inherit nothing.
const { defineProperty, getOwnPropertyDescriptor, hasOwn, setPrototypeOf } = Object;
const { ownKeys, deleteProperty } = Reflect;
const bare = value => setPrototypeOf(value, null);

function snapshot() {
  const saved = [];
  for (let index = 0; index < PROTOTYPES.length; index++) {
    const proto = PROTOTYPES[index], keys = ownKeys(proto), descriptors = bare({});
    for (let i = 0; i < keys.length; i++) descriptors[keys[i]] = bare(getOwnPropertyDescriptor(proto, keys[i]));
    saved[index] = bare({ keys, descriptors });
  }
  return saved;
}
function sameDescriptor(a, b) {
  for (let i = 0; i < FIELDS.length; i++) if (a[FIELDS[i]] !== b[FIELDS[i]]) return false;
  return true;
}
// A property the check made non-configurable cannot be put back; say so instead of throwing.
function put(proto, key, descriptor, changed) {
  let restored = true;
  try { defineProperty(proto, key, descriptor); } catch { restored = false; }
  changed[changed.length] = restored ? String(key) : `${String(key)} (not restorable)`;
}

function restorePrototypes(before) {
  const changed = [];
  for (let index = 0; index < PROTOTYPES.length; index++) {
    const proto = PROTOTYPES[index], { keys: savedKeys, descriptors } = before[index], keys = ownKeys(proto);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!hasOwn(descriptors, key)) changed[changed.length] = deleteProperty(proto, key) ? String(key) : `${String(key)} (not restorable)`;
      else if (!sameDescriptor(descriptors[key], bare(getOwnPropertyDescriptor(proto, key)))) put(proto, key, descriptors[key], changed);
    }
    // A deleted built-in is missing from the loop above: put it back from the snapshot.
    for (let i = 0; i < savedKeys.length; i++) if (!hasOwn(proto, savedKeys[i])) put(proto, savedKeys[i], descriptors[savedKeys[i]], changed);
  }
  return changed;
}

function guard(name, check, { allowed, timeLimitMs }) {
  const before = snapshot();
  const rejectUnless = error => { if (!allowed(error)) throw error; };
  const finish = (started, failure) => {
    // Restore first, so one polluting input does not fail every later one.
    const changed = restorePrototypes(before);
    if (failure) throw failure;
    if (changed.length) throw new Error(`Object.prototype changed: ${changed.join(', ')}`);
    // CPU time, not wall time (Phase J): under the full suite in WSL one input took 5.6 s of wall time
    // while the process was waiting for a CPU; only work done by the parser itself counts.
    const ms = Math.round(cpuMs() - started);
    if (ms > timeLimitMs) throw new Error(`slow input (${ms} ms, limit ${timeLimitMs} ms)`);
  };
  if (check.constructor.name === 'AsyncFunction') {
    return async (...args) => {
      const started = cpuMs();
      let failure = null;
      try { await check(...args); } catch (error) { try { rejectUnless(error); } catch (thrown) { failure = thrown; } }
      finish(started, failure);
    };
  }
  return (...args) => {
    const started = cpuMs();
    let failure = null;
    try {
      const result = check(...args);
      if (result && typeof result.then === 'function') failure = new Error('check returned a promise; declare it as an async function');
    } catch (error) { try { rejectUnless(error); } catch (thrown) { failure = thrown; } }
    finish(started, failure);
  };
}

function explain(name, seed, error) {
  const reason = error.cause?.message ? `\nGot error: ${error.cause.message}` : '';
  return new Error(`Fuzz target "${name}" failed (repeat with FUZZ_SEED=${seed}).\n${error.message}${reason}`, { cause: error });
}

// Runs `check` on generated inputs. Errors for which `allowed(error)` is true are expected
// rejections; anything else, a slow input or a prototype change fails the test. Always returns a promise (fast-check 5).
export function fuzzProperty(name, arbitraries, check, { numRuns = FUZZ_RUNS, seed = FUZZ_SEED, timeLimitMs = FUZZ_TIME_LIMIT_MS, allowed = () => false } = {}) {
  const wrapped = guard(name, check, { allowed, timeLimitMs });
  const params = { numRuns, seed };
  if (check.constructor.name === 'AsyncFunction') {
    // fast-check's own watchdog fails an async run that does not settle in time. A sync check
    // that never returns cannot be stopped from inside the thread; the CI job timeout is the
    // backstop for that, and the time limit flags anything that returns late.
    return fc.assert(fc.asyncProperty(...arbitraries, wrapped), { ...params, plugins: [fc.timeout(timeLimitMs)] }).catch(error => { throw explain(name, seed, error); });
  }
  return fc.assert(fc.property(...arbitraries, wrapped), params).catch(error => { throw explain(name, seed, error); });
}
