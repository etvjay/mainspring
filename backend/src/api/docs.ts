/** Single source of truth for the route table (served at /api/docs and used by the README). */
export interface RouteDoc {
  method: "GET" | "POST";
  path: string;
  description: string;
}

export const ROUTES: RouteDoc[] = [
  {
    method: "GET",
    path: "/health",
    description:
      "liveness plus subscriber cursors, lag and error count; `chainLogs` reports bounded log reads and the last block range the RPC refused, with its bounds; `wallet` reports the Sui writer's SUI and WAL with a low-balance warning",
  },
  { method: "GET", path: "/api/agreements", description: "list agreements with stage states" },
  {
    method: "POST",
    path: "/api/agreements",
    description:
      "draft an agreement {title, amounts | milestoneCount + amountPerMilestone, contractor, verifier, payer?, releaseOnApproval, rule, termEpochs, agreementEndDays}: creates the per-agreement Seal policy object and returns the registration payload the payer signs. No transaction is sent.",
  },
  {
    method: "GET",
    path: "/api/agreements/:id",
    description:
      "one agreement: escrow, policy hash/version, seal package and policy object, stages, evidence blob ids",
  },
  {
    method: "GET",
    path: "/api/agreements/:id/events",
    description:
      "the agreement's protocol event history (spec v0.2 §5): envelopes in order, each with its id verified against its own committed fields and its previousEventId link checked. ?sync=1 derives it from chain logs when nothing is stored yet.",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/evidence",
    description:
      "seal evidence {manifest}: encrypt with Seal, write to Walrus, return the commitment and expiry the payee signs into submitEvidence. No transaction is sent; the stage becomes SUBMITTED when the chain emits the event.",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/evaluate",
    description:
      "decrypt the sealed evidence, run the policy rule, and return the verdict plus the exact EIP-712 attestation payload for the verifier to sign and send. No signature is produced here.",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/adjudicate",
    description:
      "adjudicate one clause with the LLM juror {clause (verbatim), evidence: [{ref, text?, mime?, url?}], gradingScale?, context?}: the evidence ref must be the decrypted manifest (`manifest`), a `metric:<key>`, a `deliverable:<index>` or an `attachment:<name>` the manifest names. Returns a graded, cited verdict (release_full 10000 / release_partial 1..9999 / reject 0), the committed reasoning artifact and its hash, and the graded EIP-712 attestation payload and typedData for the verifier to sign. ?appeal=1 runs the strict second pass and returns both verdicts; nothing here arbitrates between them.",
  },
  {
    method: "POST",
    path: "/api/policies/compile",
    description:
      "compile agreement prose into a policy rubric {agreement, attachments?, agreementId?}: returns clauses with the exact sentence each came from, a policyHash equal to the value the registry stores, a clarify list for ambiguous prose, and a refused list for clauses that failed the schema or grounding gate. With agreementId it also returns a rendered markdown rubric and its digest. Nothing is signed or registered; the rubric is a proposal the parties sign.",
  },
  {
    method: "POST",
    path: "/api/demo/run",
    description:
      "run the whole create-and-settle demo on Arc testnet {clause, evidence, releaseAmountUsdc? (default 0.02, max 0.05), awaitSignature?} (`awaitSignature: true` registers and funds, then waits on the payee's signature instead of settling): the service registers a one-stage agreement with its escrow, the payee opens and submits the evidence hash, the LLM juror grades it, the verifier signs the graded attestation and the registry settles the split. No token: rate limited per IP and capped in escrow and concurrency. The Walrus storage leg is reported `pending` because testnet writes are unavailable; the evidence travels inline and its hash is committed on Arc.",
  },
  {
    method: "POST",
    path: "/api/demo/agreements/:agreementId/acceptance",
    description:
      "the payee's countersignature on an agreement awaiting it {decision: 'accept' | 'decline', signer, txHash?}: the signer must be the agreement's payee. Accepting submits the payee's acceptAgreement transaction (or records the payee's own txHash), then runs the rest of the settlement; declining records the refusal and starts nothing.",
  },
  {
    method: "GET",
    path: "/api/walrus/clock",
    description: "Walrus epoch clock: epoch, bounds, seconds left, retention limits",
  },
  { method: "GET", path: "/api/receipts", description: "the append-only receipt chain (head, count, entries)" },
  { method: "GET", path: "/api/receipts/:eventId", description: "one receipt by Arc eventId" },
  { method: "GET", path: "/api/events", description: "SSE stream: agreement, receipt, sui, receipt-written" },
];
