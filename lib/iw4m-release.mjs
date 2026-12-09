// Block 25: pinned IW4MAdmin releases (docs/IW4MADMIN-SPIKE.md, plan Global Constraints).
// needsDbBootstrap: 2026.11.23.2 cannot create a fresh SQLite database (upstream RaidMax/IW4M-Admin#421,
// fix 7f36889 unreleased), so a fresh install first runs IW4M_DB_BOOTSTRAP_RELEASE once (Rafiki 2026-12-09).
export const IW4M_RELEASES = Object.freeze([
  Object.freeze({
    tag: '2026.11.23.2',
    url: 'https://github.com/RaidMax/IW4M-Admin/releases/download/2026.11.23.2/IW4MAdmin-2026.11.23.2.zip',
    sha256: '145d1b37ff17ab79303cb2abb61486d943620d3cef0a23988a0600ab7657b2bc',
    bytes: 36056382,
    dotnetMajor: 10,
    needsDbBootstrap: true
  })
]);

// Only used to create the database on a fresh install; never offered for install.
export const IW4M_DB_BOOTSTRAP_RELEASE = Object.freeze({
  tag: '2026.2.4.1-prerelease',
  url: 'https://github.com/RaidMax/IW4M-Admin/releases/download/2026.2.4.1-prerelease/IW4MAdmin-2026.2.4.1.zip',
  sha256: '5c00c45297e3ee80cbc3d042561253a4673319ff3c5e641ab89aae6a1977fe1e',
  bytes: 34671067,
  dotnetMajor: 10
});

export const IW4M_DEFAULT_RELEASE = IW4M_RELEASES[0];

export const IW4M_CONSTANTS = Object.freeze({
  noConfirmFlag: '--no-confirm',
  rconParser: 'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020',
  eventParser: 'CoD4 X - win_mingw-x86 build 1056 Dec 12 2020',
  healthPath: '/api/server',
  banListPath: '/api/penalty',
  defaultWebfrontPort: 1624,
  bootstrapDoneMarker: 'Migrations are complete!'
});

export function iw4mReleaseByTag(tag) {
  return IW4M_RELEASES.find(release => release.tag === tag) || null;
}
