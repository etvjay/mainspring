#!/usr/bin/env node
// Copies the demo mutation token out of the crew handoff into the gitignored
// runtime config the dev server serves. Never commit the output.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const handoff = process.env.CREW_HANDOFF ?? `${process.env.HOME}/.capy/drive/captain-captain/handoffs/chain.json`;
const facts = JSON.parse(readFileSync(handoff, "utf8"));
const out = resolve(import.meta.dirname, "../public/runtime-config.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify(
    {
      apiBase: facts.api.baseUrl,
      partyToken: facts.api.auth.partyToken,
      verifierToken: facts.api.auth.verifierToken,
      ...(facts.api.auth.publicToken ? { publicToken: facts.api.auth.publicToken } : {}),
    },
    null,
    2,
  )}\n`,
);
console.log(
  `runtime config written to ${out} (party ${facts.api.auth.partyToken.slice(0, 6)}…, verifier ${facts.api.auth.verifierToken.slice(0, 6)}…, public ${facts.api.auth.publicToken ? `${facts.api.auth.publicToken.slice(0, 6)}…` : "none"})`,
);
