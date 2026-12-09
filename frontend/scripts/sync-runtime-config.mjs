#!/usr/bin/env node
// Copies the demo mutation tokens out of the crew handoff into the gitignored
// runtime config the dev server serves. Never commit the output.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const handoff = process.env.CREW_HANDOFF ?? `${process.env.HOME}/.capy/drive/captain-captain/handoffs/chain.json`;
const facts = JSON.parse(readFileSync(handoff, "utf8"));
const auth = facts.api.auth as { partyToken?: string; verifierToken?: string; token?: string };
const out = resolve(import.meta.dirname, "../public/runtime-config.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify(
    {
      apiBase: facts.api.baseUrl,
      partyToken: auth.partyToken ?? auth.token ?? "",
      verifierToken: auth.verifierToken ?? auth.token ?? "",
    },
    null,
    2,
  )}\n`,
);
console.log(`runtime config written to ${out} (party token ${(auth.partyToken ?? "").slice(0, 8)}…)`);
