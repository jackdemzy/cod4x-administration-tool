# Test coverage 4.18.32

Measured with `npm run coverage` (Node built-in coverage, `node --test --experimental-test-coverage`).
Scope: `lib/**/*.mjs`, `lib/**/*.cjs`, `installer-server.mjs`, `electron-main.cjs`, `scripts/release*.mjs`. JSX views are not counted; they are covered by the E2E tests.

Total: lines 85.01 %, branches 88.49 %, functions 77.84 %.
CI floor (baseline minus one point): lines 84.01 %, branches 87.49 %, functions 76.84 %.

Measurement limits:
- `installer-server.mjs` runs mostly as a child process in the E2E tests (`test/support/e2e-backend.mjs`). V8 writes a child's coverage only on a clean exit, and the tests stop the backend with a signal, so its number is a lower bound.
- `electron-main.cjs` is not measured: needs Electron; checked as text by test/security-electron.test.mjs and natively in phase J.
- Every other source file must have a record; `npm run coverage:check` fails when one is missing, so an unloaded module cannot drop out of the totals.

Risk: 0 = guards secrets, saved data or parses untrusted input; 1 = backend logic; 2 = wording, constants, catalogues.
Sorted by risk, then by branch coverage (lowest first).

| File | Risk | Lines % | Branches % | Functions % |
|---|---|---|---|---|
| lib/config-engine-storage.mjs | 0 | 100.00 | 86.55 | 100.00 |
| lib/credential-vault-storage.mjs | 0 | 100.00 | 87.34 | 78.72 |
| lib/totp.mjs | 0 | 100.00 | 87.80 | 100.00 |
| lib/ssh-transport.mjs | 0 | 100.00 | 89.39 | 96.88 |
| lib/restore-points.mjs | 0 | 100.00 | 89.87 | 95.00 |
| lib/posix-private-group.mjs | 0 | 100.00 | 90.48 | 90.00 |
| lib/runtime-persistence-warning.mjs | 0 | 100.00 | 90.91 | 100.00 |
| lib/instance-restore-points.mjs | 0 | 100.00 | 91.87 | 86.67 |
| lib/windows-process-ownership.mjs | 0 | 100.00 | 91.89 | 100.00 |
| lib/remote-session-pool.mjs | 0 | 100.00 | 92.00 | 100.00 |
| lib/login-throttle.mjs | 0 | 91.84 | 92.31 | 90.00 |
| lib/instance-config-validator.mjs | 0 | 96.81 | 92.39 | 85.71 |
| lib/instance-credential-service.mjs | 0 | 98.18 | 92.49 | 98.15 |
| lib/archive-install.mjs | 0 | 94.81 | 93.37 | 94.59 |
| lib/server-instance-store.mjs | 0 | 96.32 | 93.37 | 93.48 |
| lib/config-engine.mjs | 0 | 93.13 | 93.46 | 100.00 |
| lib/monitor-store.mjs | 0 | 100.00 | 93.59 | 96.15 |
| lib/credential-vault-codec.mjs | 0 | 100.00 | 93.88 | 100.00 |
| lib/rcon-status.mjs | 0 | 100.00 | 94.59 | 100.00 |
| lib/launch-secrets-file.mjs | 0 | 100.00 | 95.24 | 100.00 |
| lib/local-origin-policy.mjs | 0 | 100.00 | 95.24 | 100.00 |
| lib/electron-navigation-policy.cjs | 0 | 100.00 | 95.56 | 100.00 |
| lib/restore-guard.mjs | 0 | 100.00 | 95.83 | 50.00 |
| lib/remote-instance-store.mjs | 0 | 100.00 | 96.46 | 100.00 |
| lib/remote-sessions.mjs | 0 | 100.00 | 96.55 | 92.86 |
| lib/web-push.mjs | 0 | 100.00 | 96.72 | 100.00 |
| lib/rcon-protocol.mjs | 0 | 100.00 | 97.30 | 100.00 |
| lib/pidfd-signal.mjs | 0 | 100.00 | 97.50 | 90.91 |
| lib/remote-host-store.mjs | 0 | 100.00 | 97.80 | 100.00 |
| lib/b3-plugin-validate.mjs | 0 | 100.00 | 98.74 | 83.33 |
| lib/credential-request.mjs | 0 | 100.00 | 100.00 | 100.00 |
| lib/credential-warnings.mjs | 0 | 100.00 | 100.00 | 100.00 |
| lib/desktop-csp.mjs | 0 | 100.00 | 100.00 | 100.00 |
| lib/kick-reason.mjs | 0 | 100.00 | 100.00 | 100.00 |
| lib/remote-safety.mjs | 0 | 100.00 | 100.00 | 100.00 |
| lib/runtime-secret-redaction.mjs | 0 | 100.00 | 100.00 | 100.00 |
| scripts/release-verify.mjs | 1 | 59.48 | 26.09 | 50.00 |
| installer-server.mjs | 1 | 34.87 | 39.53 | 7.79 |
| scripts/release.mjs | 1 | 83.33 | 55.56 | 100.00 |
| lib/runtime-manager.mjs | 1 | 73.57 | 62.22 | 80.00 |
| lib/alert-notifier.mjs | 1 | 94.62 | 77.46 | 70.59 |
| lib/monitor-diagnose.mjs | 1 | 100.00 | 78.38 | 100.00 |
| lib/rcon-client.mjs | 1 | 86.52 | 78.43 | 82.61 |
| lib/remote-container-runtime.mjs | 1 | 98.55 | 79.45 | 100.00 |
| lib/runtime-layout.mjs | 1 | 88.31 | 80.00 | 100.00 |
| lib/monitor-collector.mjs | 1 | 94.68 | 81.01 | 75.00 |
| lib/server-instance-manager.mjs | 1 | 95.14 | 81.40 | 86.96 |
| lib/remote-gateway.mjs | 1 | 91.84 | 81.68 | 81.97 |
| lib/b3-runtime.mjs | 1 | 90.97 | 82.29 | 75.00 |
| lib/game-log-rotation.mjs | 1 | 100.00 | 82.86 | 60.00 |
| lib/capped-log.cjs | 1 | 100.00 | 84.00 | 83.33 |
| lib/remote-host-service.mjs | 1 | 100.00 | 85.37 | 91.67 |
| lib/monitor-host.mjs | 1 | 100.00 | 85.71 | 85.71 |
| lib/remote-rcon-client.mjs | 1 | 100.00 | 86.00 | 100.00 |
| lib/instance-console-log.mjs | 1 | 100.00 | 86.05 | 100.00 |
| lib/b3-manager.mjs | 1 | 100.00 | 86.23 | 100.00 |
| lib/remote-instance-manager.mjs | 1 | 97.56 | 86.36 | 92.91 |
| lib/remote-basegame.mjs | 1 | 89.02 | 86.44 | 100.00 |
| lib/component-versions.mjs | 1 | 100.00 | 86.67 | 100.00 |
| lib/instance-rcon-service.mjs | 1 | 100.00 | 86.67 | 95.92 |
| lib/instance-master-service.mjs | 1 | 100.00 | 86.90 | 85.71 |
| lib/plugin-manager.mjs | 1 | 100.00 | 87.27 | 93.94 |
| lib/backend-ready.cjs | 1 | 100.00 | 87.50 | 100.00 |
| lib/instance-b3-database-service.mjs | 1 | 99.77 | 88.15 | 92.59 |
| lib/gateway-actions.mjs | 1 | 100.00 | 88.24 | 88.89 |
| lib/instance-b3-admin-service.mjs | 1 | 100.00 | 88.64 | 92.50 |
| lib/instance-b3-plugin-service.mjs | 1 | 99.05 | 88.69 | 94.52 |
| lib/instance-b3-service.mjs | 1 | 100.00 | 88.96 | 85.37 |
| lib/monitor-alerts.mjs | 1 | 100.00 | 89.57 | 95.00 |
| lib/discord-webhook.mjs | 1 | 100.00 | 89.58 | 71.43 |
| lib/remote-monitor.mjs | 1 | 81.13 | 90.00 | 90.91 |
| lib/config-activation.mjs | 1 | 96.92 | 90.16 | 85.71 |
| lib/b3-dependencies.mjs | 1 | 100.00 | 90.26 | 92.31 |
| lib/master-list.mjs | 1 | 100.00 | 90.67 | 100.00 |
| lib/remote-linux-routes.mjs | 1 | 93.72 | 90.98 | 73.08 |
| lib/remote-linux-runtime.mjs | 1 | 98.06 | 91.95 | 97.37 |
| lib/b3-plugin-hash.mjs | 1 | 100.00 | 92.31 | 100.00 |
| lib/b3-plugin-registry.mjs | 1 | 100.00 | 92.31 | 100.00 |
| lib/elevation-check.mjs | 1 | 100.00 | 92.31 | 100.00 |
| lib/linux-runtime-adapter.mjs | 1 | 100.00 | 92.47 | 80.95 |
| lib/instance-network.mjs | 1 | 100.00 | 93.02 | 100.00 |
| lib/use-dialog-focus.mjs | 1 | 82.86 | 93.33 | 75.00 |
| scripts/release-lib.mjs | 1 | 99.49 | 93.41 | 98.44 |
| lib/core-launch-args.mjs | 1 | 100.00 | 93.75 | 100.00 |
| lib/b3-database-helper.mjs | 1 | 100.00 | 95.38 | 78.57 |
| lib/b3-config.mjs | 1 | 100.00 | 95.45 | 94.74 |
| lib/b3-admin.mjs | 1 | 100.00 | 96.00 | 96.67 |
| lib/base-game-manager.mjs | 1 | 98.09 | 96.00 | 100.00 |
| lib/remote-runtime-state.mjs | 1 | 100.00 | 96.00 | 100.00 |
| lib/remote-subjects.mjs | 1 | 100.00 | 96.15 | 100.00 |
| lib/docker-commands.mjs | 1 | 100.00 | 96.21 | 100.00 |
| lib/b3-database.mjs | 1 | 100.00 | 96.49 | 100.00 |
| lib/remote-files.mjs | 1 | 100.00 | 96.55 | 84.21 |
| lib/remote-commands.mjs | 1 | 100.00 | 97.62 | 100.00 |
| lib/b3-integration.mjs | 1 | 100.00 | 100.00 | 100.00 |
| lib/b3-plugin-routes.mjs | 1 | 100.00 | 100.00 | 100.00 |
| lib/docker-image.mjs | 1 | 100.00 | 100.00 | 100.00 |
| lib/online-players-state.mjs | 1 | 100.00 | 100.00 | 100.00 |
| lib/remote-actions.mjs | 1 | 100.00 | 100.00 | 100.00 |
| lib/b3-admin-messages.mjs | 2 | 94.55 | 53.85 | 100.00 |
| lib/remote-lang.mjs | 2 | 100.00 | 75.00 | 100.00 |
| lib/b3-integration-messages.mjs | 2 | 100.00 | 80.00 | 100.00 |
| lib/b3-plugin-messages.mjs | 2 | 100.00 | 85.71 | 100.00 |
| lib/b3-database-messages.mjs | 2 | 100.00 | 100.00 | 100.00 |
| lib/b3-integration-constants.mjs | 2 | 100.00 | 100.00 | 100.00 |
| lib/b3-plugin-catalog.mjs | 2 | 100.00 | 100.00 | 100.00 |
| lib/b3-plugin-template.mjs | 2 | 100.00 | 100.00 | 100.00 |
| lib/overview-guide.mjs | 2 | 100.00 | 100.00 | 0.00 |
