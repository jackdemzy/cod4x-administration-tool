# Assessment of Open Security Alerts (Dependabot)

As of: 2026-10-19 · Branch `control-4.18.11` (4.18.11) · Assessed with `npm audit` (GitHub Advisory Database) against `package-lock.json`, which pins the same dependency versions on `main` and `control-4.18.11`. Dependencies were **not** changed.

On push, GitHub reported 2 alerts on the default branch: 1 high, 1 moderate. `npm audit` lists 9 entries; 7 of them are only packages that inherit these two advisories (`@electron/get`, `app-builder-lib`, `dmg-builder`, `electron-builder`, `electron-builder-squirrel-windows`, `global-agent`, `roarr`).

## Overview

| Advisory | Package (installed) | Severity | Patched version | Shipped? | Assessment |
|---|---|---|---|---|---|
| [GHSA-ch52-4w7c-c8xp](https://github.com/advisories/GHSA-ch52-4w7c-c8xp) / CVE-2026-93748 | `http-cache-semantics` 4.2.0 | high (CVSS 7.5) | none | no (build only) | not exploitable in this project, risk accepted |
| [GHSA-hp3w-g68c-fv3c](https://github.com/advisories/GHSA-hp3w-g68c-fv3c) / CVE-2026-97058 | `sprintf-js` 1.1.3 | moderate (CVSS 5.3) | none | no (build only) | not exploitable in this project, risk accepted |

## Where the packages come from

Both are pulled in exclusively by the installer build tool `electron-builder` (devDependency):

```text
electron-builder 26.15.3
└── app-builder-lib 26.15.3
    └── @electron/get 3.1.0          (downloads Electron binaries during the build)
        ├── got 11.8.6
        │   └── cacheable-request 7.0.4
        │       └── http-cache-semantics 4.2.0
        └── global-agent 3.0.0
            └── roarr 2.15.4
                └── sprintf-js 1.1.3
```

- The application code (`lib/`, `src/`, `installer-server.mjs`, `electron-main.cjs`, `electron-preload.cjs`, `scripts/`) imports none of these packages.
- The only production dependencies are `adm-zip`, `express`, `express-rate-limit` (since 4.18.29, issue #49), `react`, `react-dom`, `ssh2` (since 4.18.23, remote Linux over SSH) and `tar`. `npm ls http-cache-semantics sprintf-js --omit=dev` is empty.
- electron-builder does not package devDependencies into the installer. `build.files` contains only `dist/**`, the Electron entry files, `installer-server.mjs`, `lib/**` and `package.json`.

## 1. GHSA-ch52-4w7c-c8xp – `http-cache-semantics` ≤ 4.2.0 (high)

**Issue according to the advisory:** For client requests with `max-stale`, entries of a **shared** cache that were zeroed for security reasons are not validated correctly. An attacker can thereby retrieve cached responses belonging to other users, such as their `Set-Cookie` session data.

**Assessment for COD4X CONTROL:**
- The package only runs while building the installer, when `@electron/get` downloads Electron archives via `got`/`cacheable-request`. There is no shared cache, no other users and no session cookies; the attack path does not exist in this context.
- The shipped application and the CONTROL backend do not contain the package.

**Why no update to 4.3.0:** `http-cache-semantics` 4.3.0 (npm, published 2026-10-04) formally lies outside the range "≤ 4.2.0". A comparison of the npm packages 4.2.0 → 4.3.0, however, shows only two changes: the `Vary` matching (check via `hasOwnProperty`) and an additional returned status value. **The `max-stale` handling is unchanged.** The advisory lists no patched version. An override to 4.3.0 would therefore make the alert disappear without demonstrably closing the vulnerability, so it was deliberately not applied.

## 2. GHSA-hp3w-g68c-fv3c – `sprintf-js` ≤ 1.1.3 (moderate)

**Issue according to the advisory:** Unbounded precision specifiers in format strings are passed unchecked to `toFixed`/`toExponential`/`toPrecision`. Anyone who controls the format string can trigger a `RangeError` this way (denial of service).

**Assessment for COD4X CONTROL:**
- The package only runs during the build. `roarr` (the logger of `global-agent`) uses it to format log messages whose format strings are fixed in code and never come from outside.
- The shipped application and the CONTROL backend do not contain the package.
- `sprintf-js` 1.1.3 is the latest version; no patched version exists. `@electron/get` 4.x also still lists `global-agent` as an optional dependency, so switching would not remove the chain either.

## Why not `npm audit fix`

The dry run (`npm audit fix --dry-run`) would only install older or alpha components of the build tool, including `app-builder-bin 5.0.0-alpha.12`, and would downgrade `@electron/rebuild` from 4.2.0 to 4.0.1. This does not demonstrably fix either vulnerability and puts the installer build at risk. Even the newest `electron-builder` of the 26 line (26.17.0, tag `v26`) still depends on `@electron/get ^3`.

## Resolution and follow-up

- No change to the dependencies.
- Both alerts were dismissed on GitHub on 2026-10-19 by the repository owner (`jackdemzy`) with the reason "Risk is tolerable to this project" (`tolerable_risk`) and a reference to this document: alerts #48 (`http-cache-semantics`) and #49 (`sprintf-js`).
- **Re-assess as soon as** either advisory lists a patched version, `electron-builder` switches to `@electron/get` ≥ 4 without `global-agent`, or the build runs in an environment with a shared HTTP cache or proxy.
- This assessment will be revisited in roadmap block 20 (Security Audit); block 23 (Release) requires a fresh `npm audit`.

## Update 2026-11-05: GHSA-g3hv-75wg-m249 – `minimatch` ≥ 7.0.0, < 11.0.1 (moderate)

As of 4.18.19, `npm audit` lists 6 entries; all of them inherit this one advisory (`@electron/universal`, `app-builder-lib`, `dmg-builder`, `electron-builder`, `electron-builder-squirrel-windows`, `minimatch`).

**Issue according to the [advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) (CVSS 6.9):** an attacker who can supply a glob pattern can make the preprocessing grow and then run quadratically, which costs CPU and memory (denial of service). No confidentiality or integrity impact.

**Assessment for COD4X CONTROL:**
- `minimatch` 9.0.9 and 10.2.6 are pulled in only by `electron-builder` 26.18.0 (`app-builder-lib`, `@electron/universal`), a devDependency used to build the installer. `npm ls minimatch --omit=dev` is empty, so the shipped app does not contain it.
- During the build the glob patterns come from this repository's own configuration, never from outside, so the attack path does not exist.
- `npm audit fix` would downgrade `electron-builder` to 24.13.3, which is not an option.

**Decision:** no dependency change for now. The patched version 11.0.1 is a new major version published on 2026-10-27, and `electron-builder` 26.18.0 itself still requires `minimatch` ^10.2.5. Forcing 11.x through `overrides` would change the installer build without closing a reachable path. **Re-assess** when `electron-builder` moves to `minimatch` ≥ 11.0.1 (then update normally and run the preflight) or by 2026-11-19 at the latest.

## Update 2026-11-13: production dependencies `ssh2` and `express-rate-limit`, minimatch re-check (4.18.29)

- **`ssh2` 1.17.0** is a production dependency since 4.18.23 (remote Linux servers over SSH, roadmap block 18). It ships with the app. `npm audit --omit=dev` reports 0 vulnerabilities on 2026-11-13. It was missing from this document (security audit 4.18.26, finding A6-5).
- **`express-rate-limit` 8.7.1** (MIT; dependencies `debug`, `ip-address`) is new in 4.18.29: it rate-limits changing requests to the admin API (issue #49). Pinned exactly; 8.7.1 was published on 2026-10-06, the newer 8.7.2 to 8.7.4 were less than two weeks old. `npm audit --omit=dev` reports 0 vulnerabilities after the install.
- **minimatch (issue #21):** re-checked on 2026-11-13. `electron-builder` `latest` (26.18.0), `v26` (26.18.1) and `next` (27.0.0-alpha.14) all still pull `app-builder-lib` with `minimatch` ^10.2.5. The decision above stands until `electron-builder` moves to `minimatch` ≥ 11.0.1, or until 2026-11-19.

## Update 2026-11-30: workflow audit (zizmor) and OpenSSF Scorecard (Block 24, 4.18.32)

- **zizmor** (pinned version, job "Workflow audit (zizmor)" in `ci.yml`) audits every workflow on each
  push and pull request; findings of severity medium or higher fail the job, all findings go to the
  Security tab (category `zizmor`). First run: one high finding, `cache-poisoning` in `release.yml`
  (`setup-node` with `cache: npm` in the job that builds release artifacts); fixed with
  `package-manager-cache: false`. With the stricter `auditor` persona four medium findings remain,
  all `secrets-outside-env` (SignPath token and IDs used without a GitHub environment). Moving them
  into a protected environment `release` with required reviewers is a repository setting for the
  owner; the release job keeps working unchanged until then.
- **OpenSSF Scorecard** (`scorecard.yml`, weekly and on push to `main`) publishes its result. Checks
  that are expected to stay low, with the reason:
  - *Branch-Protection*: `main` has no protection rule yet (owner setting).
  - *Signed-Releases*: needs a published release with signatures or provenance; provenance comes with
    the next tag (Block 24), Authenticode with the SignPath application (owner).
  - *Fuzzing*: the seeded fuzz tests of Block 24 phase C run in the normal suite; Scorecard only
    detects OSS-Fuzz, ClusterFuzzLite or language-native fuzzers, so it may still report 0.
  - *Code-Review*, *Contributors*, *Maintained*: one-person project; not changeable by code.
  - Any further check at 0 is added here with a fix or a reason.
- **Build provenance and SBOM**: see `docs/RELEASE.md` ("Herkunft prüfen", "Artefakte").

## Update 2026-12-07: GHSA-3924-r96c-gp9w – `minimatch` ≥ 11.0.6, ≤ 11.0.9 (low, Dependabot alert #93)

- The npm `overrides` for `app-builder-lib` and `@electron/universal` pinned `minimatch` to `^11.0.8`,
  which resolved to 11.0.8 (affected). Both overrides now ask for `^11.0.10`; the lock file resolves
  `node_modules/minimatch` to 11.0.10. The other copies in the tree (3.1.5 under `@electron/asar`,
  5.1.9 under `filelist`) are outside the affected range.
- Build tooling only: `electron-builder` 26.18.0 is still the latest version, and
  `npm ls minimatch --omit=dev` stays empty, so the shipped app does not contain `minimatch`.
- Not part of this change: `npm audit` also reports GHSA-c6wh-w8c3-cv3g (`glob` ≤ 14.0.5, moderate),
  see the next section.

## Update 2026-12-07: GHSA-c6wh-w8c3-cv3g – `glob` ≤ 14.0.5 (moderate, Dependabot alert #94)

**Decision: tolerable risk, no dependency change.** The alert stays documented here until
`electron-builder` ships a tree without `glob` < 14.0.6.

Where `glob` comes from: only `glob` 7.2.3, only as a dev dependency of `electron-builder` 26.18.0
(still the latest version): `app-builder-lib` → `@electron/asar` 3.4.1 (pinned exactly by
`app-builder-lib`), and `electron-builder-squirrel-windows` → `electron-winstaller` 5.4.0 → `temp`
0.9.4 → `rimraf` 2.6.3. `npm ls glob --omit=dev` is empty, so the shipped app does not contain it.

Why it is not exploitable here:

- **The vulnerable code is not in `glob` 7.** The advisory's root cause is `src/ignore.ts` of the
  rewritten `glob` (v9 and later): the resolved `root` is pasted into absolute `ignore` patterns
  and escaped without `magicalBraces`. `glob` 7 maps each `ignore` pattern to a `Minimatch` of its
  own and never composes `root` into it. Checked on 2026-12-07 with a directory named `proj{7,8}`
  and the advisory's case (`root` set, absolute ignore `/sub/**`): `glob` 14.0.5 returns
  `sub/secret.txt` (bug reproduced), `glob` 7.2.3 with its own `minimatch` 3.1.5 excludes it,
  like the fixed 14.0.6.
- **The build never calls it.** `app-builder-lib` packs `app.asar` with
  `createPackageFromStreams` and checks it with `statFile`; neither path uses `glob`. Only
  `createPackageWithOptions` (via `crawlfs`) does, and the build does not call it.
  `electron-winstaller` (Squirrel) and `@electron/universal` (macOS) are not used: the targets are
  `nsis`, `portable` and `AppImage`.
- **No input from an attacker.** The paths are the repository checkout and the build output on
  the developer machine or the CI runner.

Why no override: there is no patched `glob` 7 to 13 (the fix exists only from 14.0.6 on).
`@electron/asar` 4.x is ESM-only, needs Node ≥ 22.12, and still asks for `glob` ^14.0.2, so
switching would change how every installer is packed for code that is not reached. `rimraf` 2.6.3
needs the callback API of `glob` 7, which `glob` 14 no longer has, so forcing `glob` ^14.0.6 there
would break it.

Re-assess when `electron-builder` moves to `@electron/asar` 4.x with `glob` ≥ 14.0.6, or when a new
advisory affects `glob` 7 itself.

Side note found during this check: because the `minimatch` overrides apply to the whole
`app-builder-lib` subtree, `glob` 7.2.3 resolves the hoisted `minimatch` 11, and a `**` pattern then
throws in `glob.sync`. The build is not affected (it does not call `glob`, see above, and the
Windows and Linux release builds pass); it is one more reason not to start using these code paths.

## Update 2026-12-31: Dependabot bundle after 4.23.3 (PR #184, #186, #187)

- **Shipped packages:** `tar` 8.2.3 (GHSA-q375-c72j-q2hj, affects <= 8.2.0) and `adm-zip` 0.7.2.
  `adm-zip` 0.6.1, as shipped in 4.23.3, has repository advisories fixed in 0.6.2 / 0.7.0 (for
  example GHSA-f3hm-qq2r-x2v4, GHSA-3c3f-4ggw-m73j) that `npm audit` does not list. CONTROL only
  uses `getEntries()` / `getData()` and writes the files itself, so the advisories about adm-zip's own
  extraction do not apply. **Reading is affected** (GHSA-6jqc-qc69-x7x8): with 0.6.1 a 128 KB zip with
  one deeply nested name blocked `getEntries()` for 13 s and 2.5 GB RAM (0.7.2: 12 ms). Reachable in
  4.23.3 through the core package upload and package import (both `server.code`).
- **Build tooling only:** `js-yaml` 4.3.3 (GHSA-2xrw-5p2q-h55j); `minimatch` override raised to
  `^11.0.25` (GHSA-p9q2-3w37-w9wr and four more); `semver` >= 7.0.0 < 7.8.6 overridden to `^7.8.6`
  (GHSA-rfgr-cjwv-66j6). The override is needed because `app-builder-lib` 26.18.0 asks for
  `~7.7.3`, and there is no patched 7.7 release; drop it when `electron-builder` allows 7.8.
- `npm audit` reports 0 vulnerabilities after this change.
