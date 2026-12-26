# Rights per server (instance access list)

**Goal:** an account such as an operator may be limited to some servers ("operator only for server A").

**Decision (coordinator, 2026-12-26):** a server list per user. The role stays global (what a user may do); the list says where. Rights per server (different role per server) can be built on top later.

## Rules
- `users.json`: optional `instances`. Missing/`null` = all servers. An array = only these ids (local ids and `rmt_<id>`). An **empty array means no server**, never "all". Unreadable stored data stays restricted. Admins ignore the list.
- One middleware (`lib/instance-access.mjs`, mounted on `/api` and on the remote gateway) checks the path: `/instances/:id/*`, `/monitor/instances/:id/*`, `/remote-instances/:id/*` (id `rmt_<id>`). A path with another id answers 403 `INSTANCE_ACCESS_DENIED` (audited like other denied checks, permission `instance.access`). New per-server routes under these prefixes are covered without changes.
- Lists (`GET /api/instances`, `/api/remote-instances`, `/api/monitor/overview`, and the gateway overview) only return the allowed servers.
- A restricted user cannot change anything that belongs to no server (every non-GET outside `/api/auth` and `/api/sessions`, e.g. default runtime, installer, config profiles). Gateway: only the per-server routes exist for writes.
- The list is read per request, so a change applies at once. Admin sets it in Users & roles (`POST/PATCH /api/users` field `instances`, checkbox list in the UI).

- Data that spans all servers (`/api/players`, `/api/bans`: player history and bans with scope all servers) is closed to restricted users: a ban there would act on every server.
- `GET /api/metrics` (Prometheus) is a token credential of its own, not a user, so it is outside this list.

## Not covered (known limits)
- Read-only global data a role may see anyway (audit log, alert settings, push alerts for all servers) is not filtered per server.
- A deleted server's id stays in the list; a new server with the same id would be allowed again.
