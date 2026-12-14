// Self-test for .spectral.yaml: the bad fixture must trigger every custom rule.
// Usage: node scripts/check-spectral-rules.mjs
import { execFileSync } from "node:child_process";

const expected = [
  "nova-operation-security",
  "nova-error-problem-json",
  "operation-operationId",
  "nova-operation-4xx",
];

let out;
try {
  out = execFileSync(
    "npx",
    ["spectral", "lint", "-f", "json", "--quiet", "tests/spectral/bad.yaml"],
    { encoding: "utf8" },
  );
} catch (err) {
  out = err.stdout; // spectral exits 1 when it finds errors, which is what we want
}

const found = new Set(JSON.parse(out).map((r) => r.code));
const missing = expected.filter((code) => !found.has(code));
if (missing.length > 0) {
  console.error(`Spectral rules did not fire: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`OK: all ${expected.length} rules fire on tests/spectral/bad.yaml`);
