import fs from "node:fs";
import path from "node:path";
import { IW4M_RELEASES, IW4M_DB_BOOTSTRAP_RELEASE } from "../lib/iw4m-release.mjs";
import { IW4M_MESSAGES } from "../lib/iw4m-messages.mjs";

// Block 25 gate (4.19.0): the pinned downloads, the texts, the heartbeat promise and the test registration.
const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const preflight = read("scripts/preflight-4.19.0.mjs");
const tests = fs.readdirSync(path.join(root, "test")).filter(file => /^(iw4m-.*|instance-iw4m.*|process-identity|release-download|safe-file)\.test\.mjs$/.test(file));
const hex = /^[0-9a-f]{64}$/;
const checks = [
  ["every release is pinned by SHA-256 and size", IW4M_RELEASES.every(release => hex.test(release.sha256) && Number.isInteger(release.bytes) && release.url.startsWith("https://github.com/RaidMax/IW4M-Admin/releases/download/"))],
  ["the bootstrap release is pinned by SHA-256", hex.test(IW4M_DB_BOOTSTRAP_RELEASE.sha256) && Number.isInteger(IW4M_DB_BOOTSTRAP_RELEASE.bytes)],
  ["every code has a German and an English text", Object.values(IW4M_MESSAGES).every(entry => Array.isArray(entry) && entry.length === 2 && entry.every(text => typeof text === "string" && text.length > 5) && entry[0] !== entry[1])],
  ["CONTROL never writes MasterUrl (the heartbeat stays on)", !/MasterUrl\s*[:=]/.test(read("lib/iw4m-config.mjs").replace(/\/\/.*$/gm, ""))],
  ["the panel shows the exposure warning and the heartbeat line", read("lib/instance-iw4m.jsx").includes("Iw4mExposure") && read("lib/instance-iw4m.jsx").includes("heartbeatHost")],
  ["every IW4MAdmin test file is registered in the preflight", tests.length >= 12 && tests.every(file => preflight.includes(`test/${file}`))],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log("4.19.0 IW4MAdmin gate PASS");
