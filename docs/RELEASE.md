# Release bauen, prüfen und veröffentlichen (ab 4.18.30)

Roadmap Block 23. Ein Release entsteht nur über die Pipeline, nie über einen einzelnen `npm run build`.

> Deinstallation: Der NSIS-Uninstaller entfernt nur das Programm. Der Datenordner mit Servern, Tresor und Einstellungen bleibt (`deleteAppDataOnUninstall: false`, ab 4.23.2); für eine Komplettlöschung den Ordner von Hand entfernen. Bis 4.23.1 wurde er mitgelöscht.

## Pipeline

```text
Preflight → volle Testsuite → Build (Vite) → electron-builder → SHA-256 → Artefaktprüfung → Installer-Test
```

| Befehl | Was er tut |
|---|---|
| `npm run release:win` | Pipeline für Windows: Setup (NSIS) und Portable |
| `npm run release:linux` | Pipeline für Linux: AppImage |
| `node scripts/release.mjs --platform win --dry-run` | zeigt nur die Schritte |
| `npm run release:verify -- --platform win` | nur Artefaktprüfung + `SHA256SUMS` + `release-manifest.json` |
| `npm run release:verify -- --check <ordner>` | rechnet die Prüfsummen eines heruntergeladenen Releases nach |
| `COD4X_RELEASE_DIR=dist-installer node scripts/verify-4.18.30-installer-gate.mjs` | Installer-Gate gegen den Build |

`build.cmd` / `build.ps1` unter Windows macht dasselbe wie `release:win` ohne die volle Testsuite
(Dependencies, Preflight, Vite, Setup + Portable, Artefaktprüfung).

## Artefakte

| Datei | Inhalt |
|---|---|
| `COD4X-CONTROL-Setup-<v>-x64.exe` | Windows-Installer (Benutzer-Installation, Ordner wählbar) |
| `COD4X-CONTROL-Portable-<v>-x64.exe` | Windows ohne Installation |
| `COD4X-CONTROL-<v>-x86_64.AppImage` | Linux-Desktop-App |
| `SHA256SUMS` | SHA-256 jeder Datei, Format von `sha256sum` |
| `release-manifest.json` | Version, Commit, Größe, SHA-256, Node- und Electron-Version |
| `sbom-win.cdx.json`, `sbom-linux.cdx.json` | Stückliste (SBOM, CycloneDX) der Produktionsabhängigkeiten, ab 4.18.32 |

Die SBOM schreibt `release-verify` selbst aus `package-lock.json` (CycloneDX 1.5: alle Einträge ohne
`dev`-Markierung mit Version, purl, SHA-512 und Lizenz sowie die Abhängigkeitskanten). `npm sbom` wird nicht
verwendet: mit `--omit dev` fehlen in npm 10.9 und 11 Produktionspakete (darunter `tar`), ohne bricht npm 11
wegen der `minimatch`-Overrides mit `ESBOMPROBLEMS` ab. Die Prüfung bricht ab, wenn eine Abhängigkeit aus `package.json` fehlt, ihre Version nicht zur Lock-Datei passt
oder ein Entwicklungspaket darin steht. Sie steht mit in `SHA256SUMS` und im Manifest.

Die Artefaktprüfung bricht ab, wenn eine Datei fehlt, doppelt da ist oder kleiner als 1 MiB ist, und wenn
`app.asar` eine Pflichtdatei nicht enthält (Backend, Electron-Einstieg, `dist/index.html`,
`dist/remote/remote.html`, Produktionsabhängigkeiten) oder etwas Verbotenes enthält (`.env*`,
`config/users.json`, `config/auth-user.json`, Daten-, Tresor- und Backup-Ordner, `test/`, `docs/`,
`scripts/`, `*.pem`, `*.key`, Electron/electron-builder/Vite).

## Prüfsummen prüfen

```bash
sha256sum -c SHA256SUMS                     # Linux / WSL / Git Bash
node scripts/release-verify.mjs --check .   # überall mit Node
```

```powershell
Get-FileHash .\COD4X-CONTROL-Setup-4.18.30-x64.exe -Algorithm SHA256
```

## Herkunft prüfen (Build-Provenance, ab 4.18.32)

Bei einem Tag bestätigt der Workflow „Release“ für jede EXE, das AppImage, die SBOMs, `SHA256SUMS` und die Manifeste mit einer
signierten Attestierung (SLSA-Provenance über GitHub/Sigstore), aus welchem Commit und welchem
Workflow-Lauf die Datei stammt:

```bash
gh attestation verify COD4X-CONTROL-4.18.32-x86_64.AppImage -R jackdemzy/cod4x-administration-tool
```

Die Attestierung ersetzt die Authenticode-Signatur (SignPath) nicht; sie entsteht nur bei Tags, nicht bei
manuellen Läufen oder Pull Requests.

## Veröffentlichen

1. `main` hat die Version im `package.json`, CI und der Workflow „Release“ sind grün.
2. Native Prüfungen aus `docs/WSL-NATIVE-CHECKLIST.md` Abschnitt 3g sind abgehakt.
3. Tag setzen: `git tag v4.18.30 && git push origin v4.18.30`.
4. Der Workflow „Release“ baut beide Plattformen, führt das Installer-Gate aus und legt einen
   **Entwurf** des GitHub-Releases mit allen Dateien und der gemeinsamen `SHA256SUMS` an.
   Stimmt der Tag nicht mit der Version überein, bricht er ab. Ein erneuter Lauf ersetzt die Dateien
   eines vorhandenen Entwurfs; ein schon veröffentlichtes Release ändert er nicht.
5. Entwurf auf GitHub prüfen und selbst veröffentlichen.

## Code-Signing

Ohne Zugangsdaten sind die Dateien nicht signiert, Windows SmartScreen warnt beim ersten Start
(„Weitere Informationen“ → „Trotzdem ausführen“). Der Workflow „Release“ ist für SignPath vorbereitet:
mit dem Secret `SIGNPATH_API_TOKEN` und der Variable `SIGNPATH_ORGANIZATION_ID` signiert ein Tag-Build
die App-EXE, das Setup und die Portable-EXE und schlägt fehl, wenn eine davon keine gültige Signatur
hat. Einrichtung, Prüfung der Anbieter und Quellen: [`docs/CODE-SIGNING.md`](CODE-SIGNING.md).
Die Pipeline setzt `CSC_IDENTITY_AUTO_DISCOVERY=false`, damit nicht zufällig ein lokales Zertifikat
verwendet wird.

## Linux

Das AppImage ist die volle Desktop-App (die Admin-Oberfläche gibt es nur in der App; das Backend lauscht
nur auf `127.0.0.1`). `chmod +x COD4X-CONTROL-<v>-x86_64.AppImage` und starten. Ohne FUSE:
`./COD4X-CONTROL-<v>-x86_64.AppImage --appimage-extract` und `squashfs-root/cod4x-control` starten.
Ohne Schlüsselbund (libsecret/kwallet) ist „Login merken“ bewusst aus.
