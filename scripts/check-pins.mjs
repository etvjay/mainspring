// Enforces the dependency-pin rule: anything security-relevant (signing, chain clients, DB driver,
// toolchain) must be an exact version, and no manifest may float across major versions.
import { readFileSync } from "node:fs";

const MANIFESTS = ["package.json", "backend/package.json", "packages/shared/package.json", "web/package.json"];
const SECURITY_RELEVANT = [/^viem$/, /^@mysten\//, /^pg$/, /^typescript$/, /^@biomejs\//, /^vitest$/];

const floats = (spec) => /^[*]$|^latest$|^>|^>=|^\|\|/.test(spec);

const problems = [];
for (const manifest of MANIFESTS) {
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  for (const section of ["dependencies", "devDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      if (spec.startsWith("workspace:") || spec.startsWith("file:") || spec.startsWith("link:")) continue;
      if (floats(spec)) problems.push({ manifest, name, spec, reason: "floats across majors" });
      else if (SECURITY_RELEVANT.some((p) => p.test(name)) && !/^\d/.test(spec)) {
        problems.push({ manifest, name, spec, reason: "security-relevant dependency must be pinned exactly" });
      }
    }
  }
}

console.log(JSON.stringify({ checked: MANIFESTS, problems }, null, 2));
if (problems.length > 0) process.exit(1);
