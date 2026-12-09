#!/usr/bin/env node
// Copies the demo mutation tokens out of the crew handoff into the gitignored
// runtime config the dev server serves. Never commit the output.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const handoff = process.env.CREW_HANDOFF ?? `${process.env.HOME}/.capy/drive/captain-captain/handoffs/chain.json`;
const facts = JSON.parse(readFileSync(handoff, "utf8"));
/** @type {{ partyToken?: string, verifierToken?: string, token?: string, demoToken?: string, publicToken?: string, demoScope?: { agreementId?: string } }} */
const auth = facts.api.auth;
const out = resolve(import.meta.dirname, "../public/runtime-config.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify(
    {
      apiBase: facts.api.baseUrl,
      partyToken: auth.partyToken ?? auth.token ?? "",
      verifierToken: auth.verifierToken ?? auth.token ?? "",
      // Public build: the demo token can only upload evidence for this one agreement.
      ...(auth.demoToken ? { demoToken: auth.demoToken } : {}),
      ...(auth.demoScope?.agreementId ? { demoAgreementId: auth.demoScope.agreementId } : {}),
      // A judge's browser drafts with the public token; PUBLIC_ONLY=1 leaves the party token out.
      ...(auth.publicToken ? { publicToken: auth.publicToken } : {}),
    },
    null,
    2,
  )}\n`,
);
console.log(
  `runtime config written to ${out} (party ${facts.api.auth.partyToken.slice(0, 6)}…, verifier ${facts.api.auth.verifierToken.slice(0, 6)}…, public ${facts.api.auth.publicToken ? `${facts.api.auth.publicToken.slice(0, 6)}…` : "none"})`,
);
