/** Single source of truth for the route table (served at /api/docs and used by the README). */
export interface RouteDoc {
  method: "GET" | "POST";
  path: string;
  description: string;
}

export const ROUTES: RouteDoc[] = [
  { method: "GET", path: "/health", description: "liveness plus subscriber cursors, lag and error count" },
  { method: "GET", path: "/api/agreements", description: "list agreements with milestone states" },
  {
    method: "POST",
    path: "/api/agreements",
    description:
      "create agreement {title, milestoneCount, amountPerMilestone, rule, termEpochs, agreementEndDays}: creates the per-agreement Seal policy object, approves USDC and registers on Arc",
  },
  {
    method: "GET",
    path: "/api/agreements/:id",
    description:
      "one agreement: escrow, policy hash/version, seal package and policy object, milestones, evidence blob ids",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/open",
    description: "contractor opens the milestone (LOCKED → OPEN)",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/evidence",
    description:
      "submit evidence {manifest}: encrypt with Seal, write to Walrus via relay, commit on Arc (OPEN → SUBMITTED)",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/simulate",
    description: "run the verifier without submitting: fetch, decrypt, evaluate the rule, return the decision",
  },
  {
    method: "POST",
    path: "/api/agreements/:id/milestones/:m/verify",
    description: "run the verifier and submit the EIP-712 attestation (SUBMITTED → PAID or REJECTED)",
  },
  { method: "POST", path: "/api/agreements/:id/withdraw", description: "contractor pulls released escrow" },
  { method: "GET", path: "/api/receipts", description: "the append-only receipt chain (head, count, entries)" },
  { method: "GET", path: "/api/receipts/:eventId", description: "one receipt by Arc eventId" },
  { method: "GET", path: "/api/events", description: "SSE stream: agreement, receipt, sui, receipt-written" },
];
