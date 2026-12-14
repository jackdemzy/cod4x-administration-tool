// Native Block 25 check (4.19.0): drives a RUNNING CONTROL over HTTP on a machine with .NET 10 and a CoD4x core.
// The instance must exist, run, and write a game log (g_log, g_logsync 1..3); a bot should be on the server.
//   CONTROL_URL=http://127.0.0.1:<port> CONTROL_TOKEN='<API token>' IW4M_INSTANCE=<id> \
//   IW4M_CLIENT_ID=<owner client id> IW4M_PASSWORD_FILE=<file holding the owner password> node scripts/verify-4.19.0-iw4m-native.mjs
// The password is read from a file and never printed or put on a command line. Steps that need the game
// (an in-game !ban of a bot) are done by hand; the script then waits for the ban to show up and lifts it.
import fs from "node:fs/promises";
const env = process.env;
const missing = ["CONTROL_URL", "CONTROL_TOKEN", "IW4M_INSTANCE", "IW4M_CLIENT_ID", "IW4M_PASSWORD_FILE"].filter(name => !env[name]);
if (missing.length) { console.log(`SKIP native IW4MAdmin check: set ${missing.join(", ")}`); process.exit(0); }
const base = `${env.CONTROL_URL.replace(/\/$/, "")}/api/instances/${encodeURIComponent(env.IW4M_INSTANCE)}/iw4m`;
const headers = { "Content-Type": "application/json", Authorization: `Bearer ${env.CONTROL_TOKEN}` };
const call = async (route, method = "GET", body) => {
  const response = await fetch(route.startsWith("http") ? route : `${base}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};
const checks = [];
const check = (name, ok, detail = "") => { checks.push(Boolean(ok)); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, timeoutMs) { for (const end = Date.now() + timeoutMs; Date.now() < end; await delay(2000)) if (await predicate()) return true; return false; }

let status = (await call("")).data.iw4m;
check("status readable with dependency rows", status?.dependencies?.rows?.length > 0);
check("dependencies satisfied", status?.dependencies?.ready === true, status?.dependencies?.rows?.filter(row => !row.ok).map(row => row.code).join(","));
if (!status?.installed) { const installed = await call("/install", "POST"); check("install", installed.status === 200, installed.data.code); }
const enabled = await call("/settings", "PUT", { enabled: true, port: status?.settings?.port ?? 1624, whitelist: [] });
check("enable the instance", enabled.status === 200, enabled.data.code);
const password = (await fs.readFile(env.IW4M_PASSWORD_FILE, "utf8")).trim();
status = (await call("")).data.iw4m;
const account = await call("/account", "PUT", { account: { clientId: Number(env.IW4M_CLIENT_ID), password }, expectedSha256: status.vaultSha256 });
check("account stored", account.status === 200, account.data.code);
let stopped = null;
try {
  const started = await call("/start", "POST");
  check("start without a prompt", started.status === 200, started.data.code);
  check("health becomes HEALTHY", await until(async () => (await call("")).data.iw4m?.health?.status === "HEALTHY", 120000));
  const servers = await call("/players?search=a");
  check("API answers with the stored account", servers.status === 200, servers.data.code);
  const b3 = await call(`${env.CONTROL_URL.replace(/\/$/, "")}/api/instances/${encodeURIComponent(env.IW4M_INSTANCE)}/b3/start`, "POST", {});
  check("B3 refuses to start next to IW4MAdmin", b3.status === 409 || b3.status === 400, `${b3.status} ${b3.data.code || ""}`);
  console.log("MANUAL: ban a bot in game with !ban; waiting up to 3 minutes for it in the ban list …");
  let ban = null;
  await until(async () => { ban = (await call("/bans")).data.result?.find(entry => entry.active); return Boolean(ban); }, 180000);
  check("ban visible in CONTROL", Boolean(ban));
  if (ban) { const lifted = await call(`/players/${ban.clientId}/unban`, "POST", { reason: "native gate" }); check("lift ban through CONTROL", lifted.status === 200, lifted.data.code); }
} finally { // the webfront binds to 0.0.0.0: never leave IW4MAdmin running after an interruption
  stopped = await call("/stop", "POST").catch(() => ({ status: 0, data: {} }));
}
check("stop", stopped.status === 200, stopped.data.code);
if (checks.includes(false)) process.exit(1);
console.log("4.19.0 IW4MAdmin native check PASS");
