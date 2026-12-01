import fs from "node:fs";
import path from "node:path";

// Block 24 (4.18.32): every check the block added is present and wired. Reads the files of the
// folder given as argument (default: the current one), so a test can run the gate against a copy
// with one point removed.
const root = path.resolve(process.argv[2] || process.cwd());
const read = file => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch { return ""; } };
const ci = read(".github/workflows/ci.yml");
const scorecard = read(".github/workflows/scorecard.yml");
const release = read(".github/workflows/release.yml");
const verify = read("scripts/release-verify.mjs");
const pkg = (() => { try { return JSON.parse(read("package.json")); } catch { return {}; } })();
// The text of one job: its own lines up to the next top-level key. A job that is switched off
// (see below) does not count, and a pattern only matches a line that is not
// commented out.
const jobText = name => (ci.match(new RegExp(`^  ${name}:\\n(?:(?:    .*|\\s*)\\n)*`, "m")) || [""])[0];
const job = (name, body) => {
  const text = jobText(name);
  // Any continue-on-error (also as an expression), any job-level condition, and any condition
  // that names false switch the check off.
  if (!text || /^\s+continue-on-error:/m.test(text) || /^    if:/m.test(text) || /^\s+if:[^\n]*\bfalse\b/m.test(text)) return false;
  return new RegExp(`^[ \\t]+[^#\\n]*${body}`, "m").test(text);
};

const checks = [
  ["CI job zizmor gates findings of medium severity", job("zizmor", "zizmor[^\\n]*--min-severity medium")],
  ["Scorecard workflow runs the Scorecard action", /uses: ossf\/scorecard-action@[0-9a-f]{40}/.test(scorecard)],
  ["CI job coverage runs the suite with coverage and compares with the baseline", job("coverage", "run: npm run coverage\\s*$") && job("coverage", "run: npm run coverage:check") && fs.existsSync(path.join(root, "coverage/baseline.json"))],
  ["CI job a11y runs the accessibility and lazy-section tests and requires a browser", job("a11y", "COD4X_REQUIRE_BROWSER: \"1\"") && job("a11y", "node --test[^\\n]*test/a11y\\.test\\.mjs") && job("a11y", "node --test[^\\n]*test/lazy-sections\\.test\\.mjs")],
  ["release-verify writes and checks the SBOM", /sbomFindings\(/.test(verify) && /PASS SBOM/.test(verify)],
  ["release workflow attests build provenance", /uses: actions\/attest-build-provenance@[0-9a-f]{40}/.test(release) && /attestations: write/.test(release)],
  ["release-verify checks the remote and desktop CSP and inline scripts", /remoteCspFindings\(/.test(verify) && /desktopCspFindings\(/.test(verify) && (read("scripts/release-lib.mjs").match(/inlineScriptFindings\(/g) || []).length >= 3],
  ["release-verify checks the Electron support window", /electronSupportFindings\(/.test(verify)],
  ["release-verify enforces the size budget", /budgetFindings\(/.test(verify) && /RELEASE_BUDGET/.test(verify)],
  ["fuzz tests", read("test/support/fuzz.js").includes("fast-check") && ["test/fuzz-parsers.test.mjs", "test/fuzz-support.test.mjs"].every(file => read(file).includes("./support/fuzz.js"))],
  ["upgrade test from old data", /fixtures\/upgrade/.test(read("test/upgrade.test.mjs"))],
  ["load smoke test", read("test/load-smoke.test.mjs").length > 0 && read("test/load-lib.test.mjs").length > 0],
  ["accessibility and lazy-section tests", read("test/a11y.test.mjs").includes("axe") && read("test/lazy-sections.test.mjs").length > 0],
  ["coverage gap tests of phase I", read("test/coverage-gaps-4.18.32.test.mjs").length > 0],
  ["dev dependencies of the block are pinned", ["axe-core", "playwright-core", "fast-check"].every(name => /^\d+\.\d+\.\d+$/.test(pkg.devDependencies?.[name] || ""))],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
if (checks.some(([, ok]) => !ok)) { console.error("4.18.32 quality gate FAIL"); process.exit(1); }
console.log("4.18.32 quality gate PASS");
