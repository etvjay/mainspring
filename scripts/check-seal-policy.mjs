// Proves the vendored Seal policy source still compiles to the bytecode deployed on Sui testnet.
//
// `sui move build` writes the module with the pinned package address substituted, so the module
// bytes are comparable one-to-one with what the chain holds: same length, same sha256. Run
// `make policy` (or `sui move build` in packages/seal-policy) first.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const PACKAGE_ID = process.env.SEAL_PACKAGE_ID ?? "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0";
const MODULE_BYTES = "packages/seal-policy/build/seal_policy/bytecode_modules/policy.mv";
const ENDPOINT = process.env.SUI_GRAPHQL ?? "https://graphql.testnet.sui.io/graphql";

if (!existsSync(MODULE_BYTES)) {
  console.error(`missing ${MODULE_BYTES} — run \`sui move build\` in packages/seal-policy first`);
  process.exit(2);
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const query = `{ object(address: "${PACKAGE_ID}") { asMovePackage { modules { nodes { name bytes } } } } }`;
const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ query }),
});
if (!response.ok) {
  console.error(`graphql ${response.status} from ${ENDPOINT}`);
  process.exit(2);
}
const body = await response.json();
const nodes = body?.data?.object?.asMovePackage?.modules?.nodes ?? [];
const onchain = nodes.find((n) => n.name === "policy");
if (!onchain) {
  console.error(`no \`policy\` module at ${PACKAGE_ID}: ${JSON.stringify(body?.errors ?? body?.data ?? {})}`);
  process.exit(2);
}

const localBytes = readFileSync(MODULE_BYTES);
const chainBytes = Buffer.from(onchain.bytes, "base64");
const result = {
  packageId: PACKAGE_ID,
  module: "policy",
  local: { bytes: localBytes.length, sha256: sha256(localBytes) },
  onchain: { bytes: chainBytes.length, sha256: sha256(chainBytes) },
  identical: localBytes.equals(chainBytes),
};
console.log(JSON.stringify(result, null, 2));
if (!result.identical) process.exit(1);
