import { describe, expect, it } from "vitest";
import { evidenceAtRisk, nextAction, progressOf, waitingOn } from "./domain";
import type { Agreement, Milestone } from "./api/types";

const agreement: Agreement = {
  id: "agr_1",
  code: "AGR-1",
  title: "Test agreement",
  description: "",
  state: "ACTIVE",
  client: { role: "CLIENT", name: "Client Co", address: "0x0000000000000000000000000000000000000001", signedAt: new Date().toISOString() },
  contractor: { role: "CONTRACTOR", name: "Contractor Co", address: "0x0000000000000000000000000000000000000002", signedAt: new Date().toISOString() },
  verifier: { role: "VERIFIER", name: "Verifier Co", address: "0x0000000000000000000000000000000000000003" },
  totalUsdc: "1000.00",
  fundedUsdc: "1000.00",
  paidUsdc: "0.00",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  milestoneCount: 2,
  milestonesPaid: 0,
  policy: { packageId: "0x", registryObjectId: "0x", version: "v2" },
};

function milestone(overrides: Partial<Milestone>): Milestone {
  return {
    id: "mil_1",
    agreementId: "agr_1",
    index: 0,
    title: "Milestone",
    description: "",
    amountUsdc: "500.00",
    state: "LOCKED",
    evidence: [],
    ...overrides,
  };
}

describe("domain", () => {
  it("sends a submitted milestone to the verifier first", () => {
    const milestones = [milestone({ state: "SUBMITTED" }), milestone({ id: "mil_2", index: 1, state: "OPEN" })];
    expect(waitingOn(milestones)).toBe("VERIFIER");
    expect(nextAction(agreement, milestones).role).toBe("VERIFIER");
    expect(nextAction(agreement, milestones).milestoneId).toBe("mil_1");
  });

  it("sends an open milestone to the contractor", () => {
    const milestones = [milestone({ state: "OPEN" })];
    expect(waitingOn(milestones)).toBe("CONTRACTOR");
  });

  it("asks for a signature while the agreement is a draft", () => {
    const draft: Agreement = { ...agreement, state: "DRAFT", contractor: { ...agreement.contractor, signedAt: undefined } };
    expect(nextAction(draft, [milestone({ state: "LOCKED" })]).role).toBe("CONTRACTOR");
  });

  it("counts progress only on paid milestones", () => {
    const progress = progressOf([milestone({ state: "PAID" }), milestone({ id: "mil_2", state: "OPEN" })]);
    expect(progress).toEqual({ paid: 1, total: 2, ratio: 0.5 });
  });

  it("flags evidence within seven epochs", () => {
    const atRisk = evidenceAtRisk(
      [
        milestone({
          evidence: [
            {
              blobId: "soon",
              expiryEpoch: 146,
              uploadedAt: new Date().toISOString(),
              sizeBytes: 1,
              contentType: "text/plain",
              fileName: "a",
              evidenceCommitment: "0x",
              uploader: "0x",
              policyId: "0x",
              status: "EXPIRING",
            },
            {
              blobId: "later",
              expiryEpoch: 160,
              uploadedAt: new Date().toISOString(),
              sizeBytes: 1,
              contentType: "text/plain",
              fileName: "b",
              evidenceCommitment: "0x",
              uploader: "0x",
              policyId: "0x",
              status: "AVAILABLE",
            },
          ],
        }),
      ],
      143,
    );
    expect(atRisk.map((item) => item.evidence.blobId)).toEqual(["soon"]);
  });
});
