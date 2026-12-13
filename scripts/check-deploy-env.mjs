// The API silently degrades when a variable the deploy file forgets to forward goes missing: the policy
// compiler drops to the deterministic stub and the demo runner stays off, and only /health says so. This
// gate fails the build when the base compose stops passing the optional compiler settings or the demo
// runner's keys, when the host override starts carrying its own copy of them (a second copy drifts), or
// when they stop being documented. No values here: only names.
import { readFileSync } from "node:fs";

const COMPOSE = "deploy/docker-compose.prod.yml";
const OVERRIDE = "deploy/docker-compose.host.yml";
const ENV_EXAMPLE = "deploy/.env.example";
const REQUIRED = [
  "POLICY_COMPILER_API_KEY",
  "POLICY_COMPILER_MODEL",
  "POLICY_COMPILER_BASE_URL",
  "DEMO_PAYER_KEY",
  "DEMO_PAYEE_KEY",
  "DEMO_VERIFIER_KEY",
  "DEMO_REGISTRY_ADDRESS",
  // Storage is its own network now: a deploy file that stopped forwarding these would write bytes to a
  // chain nobody chose, and only /health would say so.
  "NETWORK",
  "SEAL_NETWORK",
  "SEAL_KEY_SERVERS",
  "ARC_EXPLORER",
  "STORAGE_NETWORK",
  "STORAGE_SUI_RPC",
  "STORAGE_AGGREGATOR",
  "STORAGE_RELAY",
];

/** The `environment:` mapping of one service, as name -> raw value. */
function serviceEnvironment(source, service) {
  const lines = source.split("\n");
  const entry = lines.findIndex((line) => line === `  ${service}:`);
  if (entry === -1) throw new Error(`no ${service} service`);
  const end = lines.findIndex((line, index) => index > entry && /^ {0,2}\S/.test(line));
  const body = lines.slice(entry, end === -1 ? lines.length : end);
  const start = body.findIndex((line) => /^ {4}environment:\s*$/.test(line));
  if (start === -1) return {};
  const env = {};
  for (const line of body.slice(start + 1)) {
    if (/^\s*#/.test(line) || line.trim() === "") continue;
    const match = /^ {6}([A-Z0-9_]+):\s*(.*)$/.exec(line);
    if (!match) break;
    env[match[1]] = match[2].trim();
  }
  return env;
}

const compose = readFileSync(COMPOSE, "utf8");
const override = readFileSync(OVERRIDE, "utf8");
const example = readFileSync(ENV_EXAMPLE, "utf8");
const forwarded = serviceEnvironment(compose, "api");
const overridden = serviceEnvironment(override, "api");

const problems = [];
for (const name of REQUIRED) {
  const value = forwarded[name];
  if (value === undefined) {
    problems.push({ file: COMPOSE, name, reason: "not forwarded to the api service" });
  } else if (!value.includes(`\${${name}`)) {
    // A literal here would put a value in the repository or freeze one into every deploy.
    problems.push({ file: COMPOSE, name, value, reason: "must be interpolated from the environment" });
  }
  if (overridden[name] !== undefined) {
    problems.push({ file: OVERRIDE, name, reason: "repeats the base file's variable; it inherits it already" });
  }
  const documented = example.split("\n").some((line) => line.startsWith(`${name}=`));
  if (!documented) problems.push({ file: ENV_EXAMPLE, name, reason: "not documented" });
}

console.log(JSON.stringify({ checked: [COMPOSE, OVERRIDE, ENV_EXAMPLE], forwarded: REQUIRED, problems }, null, 2));
if (problems.length > 0) process.exit(1);
