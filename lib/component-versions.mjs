// Versions of the components CONTROL installs or names, checked against the official sources on
// 2026-11-30:
//   CoD4x server  https://github.com/callofduty4x/CoD4x_Server/releases (21.3, 2026-11-14; 21.2, 2022-05-01)
//                 https://cod4x.ovh/ (server downloads 21.2)
//                 21.5 and 21.8 are CoD4x CLIENT versions, not dedicated server releases.
//   FPS Promod    https://dl.fpschallenge.eu/cod4/mods/ (fps_promod_284 ... fps_promod_293)
//   FPSAC         https://dl.fpschallenge.eu/anticheat/ (9.0.0 ... 9.4.0)
// Earlier releases offered CoD4x 21.4 and 21.5 as server versions and FPS Promod 3.00 and 3.02;
// none of them exists. Saved data with those labels stays readable and is migrated (see below).

export const COD4X_SERVER_VERSIONS = Object.freeze(['21.2', '21.3']);
export const DEFAULT_COD4X_VERSION = '21.3';
// Labels earlier releases accepted for a server core. The core file itself is unchanged and is still
// checked by its SHA-256 fingerprint; only the label is moved to the newest official server release.
export const LEGACY_COD4X_VERSIONS = Object.freeze({ '21.4': '21.3', '21.5': '21.3' });

export function normalizeCod4xVersion(value) {
  const version = String(value ?? '');
  return Object.hasOwn(LEGACY_COD4X_VERSIONS, version) ? LEGACY_COD4X_VERSIONS[version] : version;
}
// Current or legacy label; callers store normalizeCod4xVersion(value).
export const isCod4xServerVersion = value => COD4X_SERVER_VERSIONS.includes(normalizeCod4xVersion(value));

export const FPS_PROMOD_VERSIONS = Object.freeze(['2.84', '2.85', '2.86', '2.87', '2.88', '2.89', '2.90', '2.91', '2.92', '2.93']);
export const DEFAULT_FPS_PROMOD_VERSION = '2.85';
// "3.00" and "3.02" were never released; a saved choice of them becomes a manually installed release.
export const LEGACY_FPS_PROMOD_VERSIONS = Object.freeze({ '3.00': 'custom', '3.02': 'custom' });
export function normalizeFpsPromodVersion(value) {
  const version = String(value ?? '');
  return Object.hasOwn(LEGACY_FPS_PROMOD_VERSIONS, version) ? LEGACY_FPS_PROMOD_VERSIONS[version] : version;
}
// Environment variable stem of a version: "2.85" -> "FPS_285".
export const fpsPromodEnvName = version => `FPS_${version.replace('.', '')}`;

export const FPSAC_RELEASES = Object.freeze(['9.0.0', '9.1.0', '9.2.0', '9.2.1', '9.3.0', '9.4.0']);
export const FPSAC_VERSION = '9.4.0'; // newest published release
// The one FPSAC artifact the server hands out (FPSAC_URL + FPSAC_SHA256) is the release named by
// FPSAC_VERSION. Without it the artifact is taken as 9.2.0, the only version earlier releases knew,
// so an existing configuration is never relabeled as a newer release.
export const LEGACY_FPSAC_VERSION = '9.2.0';
export function configuredFpsacVersion(env = {}) {
  const version = String(env.FPSAC_VERSION ?? '').trim();
  return FPSAC_RELEASES.includes(version) ? version : LEGACY_FPSAC_VERSION;
}
