// Single source of truth for the route table (served at /api/docs and in the README).
export const ROUTES = [
  ["GET", "/api/agreements", null, "list agreements with milestone states"],
  ["POST", "/api/agreements", null, "create agreement: { contractor, verifier, milestoneCount, amountPerMilestone, rule, termEpochs, agreementEndDays, title } → registers on Arc and creates the per-agreement Seal policy object"],
  ["GET", "/api/agreements/:id", null, "one agreement: escrow, policy hash/version, seal package + policy object, milestones, evidence blobIds"],
  ["POST", "/api/agreements/:id/milestones/:m/open", null, "contractor opens the milestone (LOCKED → OPEN)"],
  ["POST", "/api/agreements/:id/milestones/:m/evidence", null, "contractor submits evidence: { manifest } → encrypted with Seal, written to Walrus via relay, committed on Arc (OPEN → SUBMITTED)"],
  ["POST", "/api/agreements/:id/milestones/:m/simulate", null, "run the verifier without submitting: fetch, decrypt, evaluate the rule, return the decision and condition detail"],
  ["POST", "/api/agreements/:id/milestones/:m/verify", null, "run the verifier and submit the EIP-712 attestation (SUBMITTED → PAID or REJECTED)"],
  ["POST", "/api/agreements/:id/withdraw", null, "contractor pulls released escrow"],
  ["GET", "/api/receipts", null, "the append-only receipt chain (head, count, all entries)"],
  ["GET", "/api/receipts/:eventId", null, "one receipt by Arc eventId"],
  ["GET", "/api/events", null, "SSE: agreement, receipt, sui events"],
];
