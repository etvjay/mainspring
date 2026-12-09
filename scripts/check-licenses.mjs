// Fails when a shipped (production) dependency carries a copyleft licence or an unknown one.
// Reads the resolved tree pnpm already wrote, so it checks what actually ships.
import { execSync } from "node:child_process";

const COPYLEFT = [/^AGPL/i, /^GPL/i, /^SSPL/i, /^OSL/i, /^CC-BY-NC/i, /^EUPL/i, /^CPAL/i];

/** Packages whose manifest omits a licence string, with the evidence that lets us accept them. */
const ALLOWLIST = {
  "@mysten/walrus-wasm":
    "no license field in the published manifest; the package is part of github.com/MystenLabs/ts-sdks, which is Apache-2.0",
};

// Run per package: a bare licenses call at the root only sees root dependencies.
const raw = execSync("pnpm --filter @mainspring/backend licenses list --prod --json", { encoding: "utf8" });
const licenses = JSON.parse(raw);

const offenders = [];
const unknowns = [];
for (const [license, packages] of Object.entries(licenses)) {
  for (const pkg of packages) {
    const name = `${pkg.name}@${pkg.versions?.join(", ") ?? ""}`;
    if (COPYLEFT.some((pattern) => pattern.test(license))) offenders.push({ license, name });
    else if (/unknown/i.test(license) && !ALLOWLIST[pkg.name]) unknowns.push({ license, name });
  }
}

console.log(
  JSON.stringify(
    {
      licenceKinds: Object.keys(licenses).sort(),
      allowlisted: Object.keys(ALLOWLIST),
      offenders,
      unknowns,
      scannedPackages: Object.values(licenses).reduce((sum, list) => sum + list.length, 0),
    },
    null,
    2,
  ),
);
if (offenders.length > 0 || unknowns.length > 0) process.exit(1);
